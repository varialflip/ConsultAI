"""
extraction.py — Lecture des documents photographiés par le modèle.
=========================================================================

UN APPEL POUR LE LOT, LE MODÈLE SEGMENTE
----------------------------------------
Le clinicien photographie ce qu'il a sous les yeux pendant la revue du dossier :
liste de médicaments, antécédents, bilan, rapport d'imagerie. Ces pages partent
ensemble, en UN appel, et c'est le modèle qui décide combien de documents
distincts elles contiennent et à quoi chacune appartient. Une heuristique
d'assemblage côté serveur (détection de « page 2 sur 3 », tableau qui continue)
serait moins fiable que la lecture réelle des titres et des en-têtes.

CONTRAT DE COUVERTURE
---------------------
Un appel unique a un mode d'échec redouté : la page oubliée en silence — une
ligne de moins dans une liste de médicaments, et rien ne le signale. Aucune
consigne ne garantit qu'un modèle rende compte de tout. On l'exige donc
explicitement (``coverage`` / ``unreadable``) ET on le VÉRIFIE en code :
chaque entrée envoyée doit apparaître exactement une fois. Une page non
couverte est une erreur détectée, pas une perte silencieuse.

CE QUE LE MODÈLE N'A PAS LE DROIT DE FAIRE
------------------------------------------
Transcrire est permis ; conclure ne l'est pas. « 0 renouvellement » n'est pas
« cessé » — c'est une date de dernière distribution et un compteur, que le
clinicien interprétera. Le modèle restitue le fait imprimé, jamais le statut
qu'il en déduirait. C'est la même règle qu'à la génération : aucune invention.

Les observations (recoupements entre deux documents, contradiction, donnée
surprenante) ont un canal à part, décoché par défaut : le raisonnement reste
visible sans devenir une affirmation clinique dans la note.
"""

from __future__ import annotations

import html
import json
import logging
import re
from typing import Dict, List, Optional, Sequence, Tuple

from sqlalchemy.orm import Session

from app import llm
from app.config import settings
from app.database import Consultation, Document, utcnow

logger = logging.getLogger(__name__)

#: Types de document reconnus. « other » est le repli : le clinicien peut
#: reclasser dans l'onglet Documents, une erreur de classement ne doit jamais
#: bloquer.
KINDS: Tuple[str, ...] = ("medications", "history", "labs", "imaging", "other")

#: Ce que le document EST, au-delà de ce qu'il contient. Un DSQ et une note de
#: consultation sont tous deux « medications » pour leurs items ; seul le
#: premier fait foi sur les médicaments. C'est ce rôle qui décide quelles
#: listes entrent dans la note et laquelle s'applique aujourd'hui.
ROLES: Tuple[str, ...] = (
    "dsq",
    "sejour_cours",
    "ordonnance_active",
    "profil_pharmacologique",
    "consultation",
    "resume_discharge",
    "bilan",
    "imagerie",
    "autre",
)

#: Rôles dont la liste de médicaments FAIT FOI. Une consultation ou un résumé
#: de sortie n'en sont pas : des erreurs s'y glissent, et le DSQ ou l'ordonnance
#: active reste la référence.
ROLES_SOURCE_MEDICAMENTS = (
    "dsq",
    "sejour_cours",
    "ordonnance_active",
    "profil_pharmacologique",
)

KIND_LABELS = {
    "medications": ("Médicaments", "Medications"),
    "history": ("Antécédents", "Medical history"),
    "labs": ("Laboratoire", "Laboratory"),
    "imaging": ("Imagerie", "Imaging"),
    "other": ("Autre", "Other"),
}


class ExtractionError(RuntimeError):
    """Échec de lecture : fournisseur sans vision, réponse invalide, couverture
    incomplète. Le message est destiné à l'usager."""


#: Fournisseurs capables de lire un document. Volontairement restrictif : seul
#: Gemini reçoit ici le PDF natif (pages paginées, 258 jetons par page). Un
#: autre fournisseur n'est pas « moins bien » — il est simplement hors du
#: chemin implémenté, et on le dit plutôt que d'envoyer des images à un modèle
#: qui n'en veut pas.
DOCUMENT_CAPABLE_PROVIDERS = ("gemini",)


def capable(provider: Optional[str] = None) -> bool:
    return (provider or llm.active_provider()) in DOCUMENT_CAPABLE_PROVIDERS


_PROMPT_FR = """\
Tu lis des documents photographiés fournis par un médecin pendant la revue de \
dossier : listes de médicaments, listes d'antécédents, bilans de laboratoire, \
rapports d'imagerie.

Tu reçois UN document de %(count)d page(s), numérotées de 1 à %(count)d dans \
l'ordre du fichier. Chaque page peut contenir un document différent (une \
liste de médicaments, un bilan, un rapport) : c'est à toi de le voir.

## 1. SEGMENTATION
Décide combien de DOCUMENTS distincts contiennent ces entrées — c'est toi qui \
tranches. Une liste de médicaments sur deux pages est UN document ; un bilan \
puis un rapport d'imagerie sont DEUX documents. Attribue chaque entrée à un \
document et donne dans ``pages`` les numéros de PAGE dans l'ordre de lecture : \
pour un PDF, le numéro de page DANS LE FICHIER (1 = première page) ; pour une \
simple photo, son numéro d'entrée.

Pour chaque document, donne aussi son ``role`` — ce qu'il EST, pas ce qu'il \
contient : ``dsq`` (liste de la pharmacie, « médicaments actifs ou complétés \
derniers 30 jours »), ``sejour_cours`` (liste de médicaments du séjour en \
cours), ``ordonnance_active`` (ordonnance en vigueur), \
``profil_pharmacologique`` (profil du pharmacien), ``consultation`` (note de \
consultation, la tienne ou celle d'une autre spécialité), ``resume_discharge`` \
(résumé de sortie d'hospitalisation), ``bilan``, ``imagerie``, ``autre`` — et \
sa ``date``, celle DU document (date d'impression, de consultation, de sortie) \
au format ``AAAA-MM-JJ``. Elle est toujours imprimée, et c'est elle qui dit \
quelle liste est la plus récente.

## 2. COUVERTURE — OBLIGATOIRE
Chaque PAGE reçue doit apparaître EXACTEMENT UNE FOIS, soit dans \
``coverage`` (champ ``page``), soit dans ``unreadable`` (champ ``page``). Une \
page que tu n'as pas lue doit y être déclarée avec sa raison (« page \
tournée », « floue », « vide », « page de garde »). Ne l'omets JAMAIS en \
silence : c'est la seule erreur qu'on ne peut pas réparer après coup. Une page \
que tu as LUE mais qui ne produit aucun élément (page de garde, continuation \
sans nouvel élément, doublons) reste dans ``coverage`` avec une ``note`` \
courte qui l'explique (« continuation », « doublons », « page de garde »). Une \
page qui contient du texte clinique (médicament, résultat, antécédent, \
conclusion d'imagerie) doit produire au moins un item : ne la laisse pas dans \
``coverage`` sans item ni note.

## 3. EN-TÊTES ADMINISTRATIFS — NE PAS EXTRAIRE
Le nom du patient, la date de naissance, le NAS, l'adresse, le numéro de \
dossier et les coordonnées ne sont PAS du contenu clinique : ne les extrais \
pas comme élément, ne les recopie nulle part. L'application ne collecte pas \
l'identité du patient.

**EXCEPTION — le médecin de famille et la clinique GAP.** L'en-tête de la \
liste de médicaments (« Groupe méd. : », « P.L. », en-tête de clinique) porte \
le MÉDECIN DE FAMILLE et son numéro de pratique : recueille ce nom tel \
qu'imprimé dans ``family_doctor``, avec le numéro dans ``license``. Un DSQ \
peut imprimer EN PLUS une clinique GAP (« Clinique … (GAP) ») : elle va dans \
``prescriber``, ``type`` = ``clinique``, son nom suivi de « (GAP) ». Ne les \
confonds pas — une clinique n'est jamais le médecin de famille, et un médecin \
nommé ne devient jamais une clinique. Le nom du patient reste interdit.

**Le médecin de famille NOMMÉ.** Quand un document nomme explicitement le \
médecin de famille (« MDF : », « Médecin de famille : », « Médecin \
traitant : »), recueille-le aussi dans ``family_doctor`` — nom imprimé et \
numéro de pratique. C'est lui qui fait foi ; une clinique « (GAP) » n'est \
jamais un nom de médecin.

## 4. TRANSCRIPTION FIDÈLE
Transcris ce qui est IMPRIMÉ, sans corriger, sans compléter, sans traduire. \
Un passage illisible s'écrit exactement ``[illisible]``. Ne complète JAMAIS \
une posologie, une date, un chiffre ou un nom manquant.

## 5. MISE EN PAGE — NE PAS RECOPIER LES PUCES
Aucun ``text`` ne commence par une puce, un glyphe de liste ou un numéro \
d'énumération (``•``, ``◇``, ``-``, ``1.``, ``a)``) : ces marques appartiennent \
à la page, pas à l'énoncé. Et une phrase qui se poursuit à la ligne suivante \
est prise entière — on ne coupe jamais un item au milieu.

## 6. CE QUE TU N'AS PAS LE DROIT DE FAIRE
Tu n'es pas clinicien. Tu ne déduis aucun statut : « 0 renouvellement » n'est \
PAS « cessé », une date de dernière distribution n'est PAS une date d'arrêt. \
Tu restitues le fait imprimé ; l'interprétation appartient au médecin.

## 7. CHAMPS PAR TYPE

**medications** — un item par ligne de la liste :
``text`` = la ligne telle qu'imprimée — médicament ET posologie — VERBATIM \
(préfixe fabricant compris, majuscules comprises) ; c'est la provenance, elle \
est conservée telle quelle. AUCUN ``fields`` pour les médicaments : la liste \
réconciliée de §8 porte tout ce dont la note a besoin.

Un médicament qui apparaît sur DEUX pages (liste qui continue, ou photo qui \
recouvre la précédente) est UN seul item, jamais deux. Range sa page de \
première apparition.

**history** — un item par problème de santé, intervention, hospitalisation ou \
allergie : ``text`` = l'énoncé COMPLET tel qu'imprimé, en une phrase, SANS \
puce ni glyphe (``•``, ``◇``, ``-``, ``1.``) et sans numéro de liste ; si la \
phrase continue à la ligne suivante, prends la suite plutôt que de la couper \
au milieu. ``fields`` = {``year`` (l'année imprimée, MÊME si elle figure aussi \
dans le texte), ``category`` (``condition`` | ``surgery`` | ``hospitalization`` \
| ``allergy`` | ``family``)}.

Un rapport contient plusieurs rubriques : ne retiens comme antécédents que ce \
qui est un problème de santé, une intervention ou une hospitalisation. \
N'extrais PAS un identifiant de dossier, un titre de rubrique, ni les données \
de vie quotidienne (AVQ, AVD, habitudes, situation de vie) — celles-là vont en \
``other``. Un constat d'examen rattaché à un problème reste UN item, et un \
problème cité deux fois n'en fait qu'un, celui qui en dit le plus.

Dans une ``consultation`` ou un ``resume_discharge``, un diagnostic de \
l'impression (ou de la conclusion) est un PROBLÈME CONNU du patient : il \
figure dans les antécédents, jamais dans l'impression ni dans le plan de la \
note d'aujourd'hui — un document du dossier ne décrit que ce qui précède la \
rencontre. Rédige-le au présent, daté par l'année du document (« connue pour \
une maladie d'Alzheimer depuis 2024 »), et ne le présente comme résolu, guéri \
ou remplacé que si le document le dit. Le plan, les recommandations et les \
prescriptions d'un document ne s'extraient pas.

**labs** — un item par analyte : ``text``, ``fields`` = {``analyte``, \
``value``, ``unit``, ``reference``, ``flag``, ``date``, ``pertinence``}. \
``pertinence`` vaut ``pertinent``, ``routine`` ou ``anormal``.

Tu n'es pas clinicien, mais une note ne recopie pas un panneau entier. \
``pertinent`` : ce qu'un médecin citerait DANS CETTE NOTE — les analyses \
qu'il retient toujours quand elles figurent au bilan (formule sanguine, ions, \
fonction rénale, calcium, albumine, TSH, B12, sérologies demandées, HbA1c, \
urine, cultures), et toute valeur dont l'écart à la référence imprimée pèse \
cliniquement (une bilirubine à 90, une INR à 4,5). ``anormal`` : hors \
références imprimées sans portée clinique (un TIBC ou un fer à la limite) — un \
classement d'affichage, jamais un laissez-passer. ``routine`` : le reste, \
c'est-à-dire dans les références et hors de cette liste. Le drapeau du \
laboratoire n'est pas un critère de pertinence : c'est un fait imprimé, pas un \
jugement.

Si le tableau donne PLUSIEURS colonnes datées, crée UN item par analyte ET par \
date : ``date`` porte la date de la colonne, jamais celle du prélèvement \
global — deux valeurs d'une même analyte à deux dates sont deux faits, pas un.

**imaging** — UN seul item par rapport : ``text`` = la CONCLUSION du rapport \
telle qu'imprimée (2 à 4 lignes, c'est ce qui entre dans la note), \
``fields`` = {``study``, ``date``, ``body`` = le texte intégral des résultats, \
verbatim}. Si le rapport s'étend sur plusieurs pages, la conclusion complète — \
même imprimée sur la dernière page — doit figurer dans cet unique item.

**other** — un item par bloc de texte cohérent.

## 8. LISTE RÉCONCILIÉE DES MÉDICAMENTS

Produis aussi ``med_list`` : la liste finale des médicaments, telle qu'elle \
paraîtra dans la note. Elle se construit UNIQUEMENT à partir des items \
``medications`` lus ci-dessus — jamais d'une autre source.

**Ordre imposé** — les lignes se suivent dans cet ordre, chacune avec son \
``group`` : cognition, impact SNC (antiparkinsoniens, psychotropes, \
prégabaline), diabète (antidiabétiques), cardiovasculaire, autres (IPP, \
analgésique, os), puis laxatifs, vitamine D + calcium, et cours terminés en \
dernier. C'est l'ordre du gabarit « Gériatrie | Inversé ». ``group`` est une \
métadonnée interne : elle n'est jamais recopiée dans la note, et le \
regroupement final appartient au gabarit.

**Deux listes dans le même envoi.** Quand les pages portent une liste \
d'HOSPITALISATION EN COURS et un DSQ, ``med_list`` est la liste de \
l'hospitalisation — celle qui s'applique aujourd'hui. ``med_divergences`` \
décrit alors en une ou deux phrases ce qui diffère de l'autre liste : ajouté, \
cessé, dose changée. Rien à dire sur ce qui concorde, et rien quand il n'y a \
qu'une liste.

**Seuls les documents qui font foi donnent une liste.** ``med_list`` n'est \
produite que si le document a un ``role`` de source : ``dsq``, \
``sejour_cours``, ``ordonnance_active`` ou ``profil_pharmacologique``. Une \
``consultation`` ou un ``resume_discharge`` ne produit AUCUNE ligne — ses \
médicaments restent des items, décochés, parce qu'une note de consultation \
n'est pas une source de vérité sur ce que prend le patient.

- **Un médicament, une ligne.** Une molécule garde UNE ligne, quels que soient \
ses schémas ; les prises se joignent par « et », celles d'un même moment \
s'additionnent : ``2 × 50 mg + 1 × 25 mg au coucher`` → ``Prégabaline 125 mg \
po hs`` ; ``Clonidine 0,05 mg po bid et 0,1 mg po hs``. Deux forces de la même \
molécule aux mêmes prises se fondent en une ligne, force puis nombre, sans la \
voie : ``Lévodopa/bensérazide 100/25 mg 1 co tid + 50/12,5 mg 1 co tid``. Une \
ligne qui n'est pas un médicament (bandelettes, matériel, consigne \
d'ajustement du genre « ajuster la dose selon le RIN ») ne produit aucune \
ligne.
- **Remplacement.** Deux lignes de la même molécule — mêmes forces ou non, même \
si le nom commercial diffère — se tranchent par la colonne « Dernière \
délivrance » : la plus récente REMPLACE l'autre, et leurs posologies ne \
s'ADDITIONNENT jamais. ``Furosémide 20 mg 1 co die`` délivré le 2026-11-09 et \
``½ co die en plus du 20 mg`` délivré le 2025-11-30 → une seule ligne, ``20 mg \
po die`` : la vieille mention « en plus du 20 mg » décrit l'ordonnance \
remplacée, pas la dose d'aujourd'hui. Des dates IDENTIQUES signifient une \
association : garde les deux et additionne.
- **Couverture.** Recopie dans ``qty`` la quantité délivrée imprimée (nombre de \
comprimés, capsules, grammes — ``14``) et dans ``units_per_day`` le nombre d'unités \
prises par jour selon la posologie (``1 co 2 fois par jour`` → ``2`` ; ``½ co die`` → \
``0,5`` ; ``2 co aux 6 heures`` → ``8`` ; un « prn » se compte à son maximum \
imprimé). ``0`` quand l'un des deux n'est pas lisible, et **``0`` aussi quand les \
unités diffèrent** (``5 ml`` de gouttes pour « 1 goutte 2 fois par jour » : les deux \
champs incommensurables) : la couverture se calcule en code, jamais à l'œil.
- **Dernière délivrance.** Recopie dans ``last_fill`` la SEULE date imprimée \
dans la colonne « Dernière délivrance » (``AAAA-MM-JJ``). **Ne recopie JAMAIS \
la date « Ord. »** : une ligne dont la colonne « Dernière délivrance » est \
vide garde ``last_fill`` VIDE, quelle que soit la date « Ord. » — c'est le cas \
de toute ligne « En att » qui n'a pas encore été servie. Un statut imprimé \
dans la colonne « Statut » (« En att », « Cessé », « Refusé ») se recopie tel \
quel dans ``status``, et lui seul porte alors l'information. Deux lignes de la \
même molécule, l'une délivrée et l'autre « En att » : garde la ligne \
DÉLIVRÉE, sa date et sa quantité ; « En att » ne décrit que le renouvellement \
à venir, jamais une absence de traitement. Cette date est un FAIT, jamais un \
arrêt : n'en déduis rien, ne la commente pas dans la ligne.
- **Posologie complète.** Une posologie en deux temps s'écrit en entier sur la \
même ligne : ``½ co (= 0,05 mg) matin et dîner, puis 1 co au coucher`` → \
``Clonidine 0,05 mg po bid et 0,1 mg po hs``. Une condition (« si \
constipation », « si besoin ») donne ``prn``, en dernier. Une dose AJOUTÉE PLUS \
TARD (« si besoin ajouter ½ co le midi dans 1 à 2 semaines ») s'écrit à part, \
avec son moment et son délai : ``+ 12,5 mg po prn le midi dans 1 à 2 \
semaines`` — jamais ``die`` en plus de ``prn``. Une fourchette s'écrit en dose \
ADMINISTRÉE, ses deux bornes comprises : ``1 à 2 co de 500 mg`` → ``500 à \
1000 mg``. « aux 6 heures » → ``q6h``, même avec « au besoin » : ``q6h prn``. \
Un maximum imprimé se garde : ``max 6 co/jour``.
- **La fréquence ne multiplie JAMAIS la dose.** ``1 co 2 fois par jour`` de \
75 mg → ``75 mg po bid`` — jamais ``150 mg``. La dose écrite est celle d'UNE \
prise ; seule une quantité supérieure à 1 dans la même prise multiplie \
(``2 co de 500 mg`` → ``1000 mg``). ``½ comprimé`` de 10 mg → ``5 mg``.
- **Dose administrée** : quantité × force, espace avant l'unité, virgule \
décimale et espace des milliers (``650 mg``, ``12,5 mg``, ``10 000 UI`` ; \
jamais ``10000``). Injectable : volume × concentration → ``210 mg``, voie \
``SC`` ; durée imprimée conservée avec le caractère ``×`` (jamais la lettre x) : \
``210 mg SC q mois × 12 mois``. Un produit COMBINÉ garde ses DEUX valeurs : \
``Valsartan + sacubitril 26+24 mg`` à 1½ comprimé → ``Sacubitril/valsartan 39/36 \
mg`` — jamais ``39 mg`` seul. LÉVODOPA : jamais la dose totale ni la voie, \
le nombre s'écrit ``1 co``, la plus forte force d'abord — exemple ci-dessus.
- **Fréquence seulement** : die, bid, tid, qid, hs, qsem, q mois, q8h, prn. \
Supprime le moment (« aux repas », « au déjeuner », « le matin », « matin et \
dîner », « régulièrement », « (dimanche) »). « Au coucher » → ``hs`` quand la \
prise du soir est le sens de la prescription (somnifère, sédatif, comme la \
quétiapine) ; ``die`` pour toute autre prise unique quotidienne, même au \
coucher — ``Rosuvastatine 40 mg po die``, JAMAIS ``po hs``. ``prn`` en dernier. \
La voie reste (``po``, ``SC``).
- **Cours récents** : un médicament dont la posologie imprime une DURÉE \
(« pour 7 jours ») calcule sa fin comme la date de dernière distribution PLUS \
cette durée. Fin ANTÉRIEURE à la date de consultation (%(date)s) → en fin de \
liste, « terminé le <jour mois année> », en toutes lettres (jamais \
``2026-10-20``). Fin POSTÉRIEURE → traitement EN COURS : garde la durée \
(« × 12 semaines »). **« terminé le » ne s'écrit JAMAIS avec une date \
postérieure à %(date)s** — une date future est une contradiction. Ne déduis \
JAMAIS un arrêt de « 0 renouvellement » ni d'une date de dernière distribution \
seule.
- **Molécule seule, en français** : aucun nom commercial (``Metformine``, \
``Carbonate de calcium``, ``Acétaminophène``, ``Lévodopa/bensérazide``, \
``Sennosides A-B``).
- **``sources``** : les ``id`` des items dont la ligne est issue. Chaque item \
``medications`` qui est un médicament apparaît dans exactement une ligne ; \
aucune ligne ne cite un item absent.

## 9. OBSERVATIONS
``observations`` est le plus souvent VIDE. N'y écris qu'un recoupement \
FACTUEL qui change la lecture d'un fait (deux posologies contradictoires, une \
date incohérente entre deux documents), en UNE phrase courte. Ne raconte jamais \
ta réconciliation, les pages lues ni les fusions faites. Jamais de diagnostic, \
jamais de conduite à tenir.

## 10. RÉPONSE
Un seul objet JSON, aucun texte autour, aucune clôture de code, AUCUNE
indentation ni saut de ligne (JSON compact, sur une seule ligne) :
{
  "documents": [{"id": "d1", "kind": "medications|history|labs|imaging|other",
                 "role": "dsq|sejour_cours|…", "date": "AAAA-MM-JJ",
                 "pages": [1, 2], "title": "…", "confidence": 0.0}],
  "items": [{"id": "i1", "document_id": "d1", "kind": "…", "text": "…",
             "fields": {}, "source_page": 1}],
  "med_list": [{"group": "…", "line": "…", "sources": ["i1", "i2"],
                "last_fill": "2025-10-02", "status": ""}],
  "coverage": [{"page": 1, "document_id": "d1", "note": ""}],
  "unreadable": [{"page": 3, "reason": "…"}],
  "observations": [{"text": "…", "pages": [1, 2]}]
}
"""

_PROMPT_EN = """\
You are reading documents photographed by a physician during chart review: \
medication lists, medical history lists, lab reports, imaging reports.

You receive ONE document of %(count)d page(s), numbered 1 to %(count)d in \
file order. Each page may hold a different document (a medication list, a lab \
report, an imaging report): spotting that is your job.

## 1. SEGMENTATION
Decide how many distinct DOCUMENTS these inputs contain — that is your call. \
A medication list spanning two pages is ONE document; a lab report followed by \
an imaging report are TWO documents. Assign each input to a document and list \
in ``pages`` the PAGE numbers in reading order: for a PDF, the page number \
INSIDE THE FILE (1 = first page); for a plain photograph, its input number.

## 2. COVERAGE — MANDATORY
Every PAGE must appear EXACTLY ONCE, either in ``coverage`` (field ``page``) \
or in ``unreadable`` (field ``page``). A page you did not read must be \
declared there with a reason ("upside down", "blurry", "blank", "cover \
page"). NEVER drop one silently: it is the one error that cannot be repaired \
afterwards. A page you READ but that yields no item (cover page, continuation \
with nothing new, duplicates) stays in ``coverage`` with a short ``note`` \
explaining it ("continuation", "duplicates", "cover page"). A page containing \
clinical text (medication, result, history, imaging conclusion) must produce \
at least one item: do not leave it in ``coverage`` without an item or a note.

## 3. ADMINISTRATIVE HEADERS — DO NOT EXTRACT
The patient's name, date of birth, health insurance number, address, record \
number and contact details are NOT clinical content: do not extract them as \
items and do not copy them anywhere. The application does not collect patient \
identity.

**EXCEPTION — the family physician and the GAP clinic.** The header of the \
medication list ("Groupe méd. :", "P.L.", clinic letterhead) carries the \
FAMILY PHYSICIAN and their practice number: record that name as printed in \
``family_doctor``, with the number in ``license``. A DSQ may ALSO print a GAP \
clinic ("Clinique … (GAP)"): it goes in ``prescriber``, ``type`` = \
``clinique``, its name followed by "(GAP)". Never confuse the two — a clinic \
is never the family physician, and a named physician never becomes a clinic. \
The patient's name remains forbidden.

**The NAMED family physician.** When a document explicitly names the family \
physician ("MDF :", "Médecin de famille :", "Médecin traitant :"), record \
that too in ``family_doctor`` — printed name and practice number. It takes \
precedence; a "(GAP)" clinic is never a physician's name.

## 4. FAITHFUL TRANSCRIPTION
Transcribe what is PRINTED, without correcting, completing or translating. An \
illegible passage is written exactly ``[illisible]``. Never fill in a missing \
dosage, date, number or name.

## 5. LAYOUT — DO NOT COPY BULLETS
No ``text`` starts with a bullet, a list glyph or an enumeration number \
(``•``, ``◇``, ``-``, ``1.``, ``a)``): those marks belong to the page, not to \
the statement. And a sentence continuing on the next line is taken whole — an \
item is never cut mid-sentence.

## 6. WHAT YOU MUST NOT DO
You are not a clinician. Infer no status: "0 renewals" is NOT "stopped", a \
last-dispensed date is NOT a stop date. Report the printed fact; \
interpretation belongs to the physician.

## 7. FIELDS BY TYPE

**medications** — one item per list line:
``text`` = the line as printed — medication AND directions — VERBATIM \
(manufacturer prefix included, capitalisation included); that is the \
provenance, kept unchanged. NO ``fields`` for medications: the reconciled \
list of §8 carries everything the note needs.

A medication appearing on TWO pages (a list that continues, or a photograph \
overlapping the previous one) is ONE item, never two. Give its first page.

**history** — one item per health problem, procedure, hospitalization or \
allergy: ``text`` = the COMPLETE statement as printed, as a sentence, WITHOUT \
bullet or glyph (``•``, ``◇``, ``-``, ``1.``) and without list numbering; if \
the sentence continues on the next line, take the continuation rather than \
cutting it mid-sentence. ``fields`` = {``year`` (the printed year, EVEN if it \
also appears in the text), ``category`` (``condition`` | ``surgery`` | \
``hospitalization`` | ``allergy`` | ``family``)}.

A consultation report contains several headings: keep as history only what is \
a health problem, a procedure or a hospitalization. Do NOT extract a record \
identifier, a section heading, or daily-life data (ADL, IADL, habits, living \
situation) — those go to ``other``. An examination finding attached to a \
problem stays ONE item, and a problem stated twice is one item, the fuller one.

In a ``consultation`` or a ``resume_discharge``, a diagnosis from the \
impression (or conclusion) is a KNOWN PROBLEM of the patient: it belongs in \
past medical history, never in today's impression or plan — a dossier document \
only describes what precedes the encounter. Write it in the present, dated by \
the document's year ("known to have Alzheimer disease since 2024"), and \
present it as resolved, cured or superseded only if the document says so. The \
plan, recommendations and prescriptions of a document are not extracted.

**labs** — one item per analyte: ``text``, ``fields`` = {``analyte``, \
``value``, ``unit``, ``reference``, ``flag``, ``date``, ``pertinence``}. \
``pertinence`` is ``pertinent``, ``routine`` or ``anormal``.

You are not a clinician, but a note does not copy a whole panel. \
``pertinent``: what a physician would cite IN THIS NOTE — the results he \
always keeps when they appear in the panel (blood count, electrolytes, renal \
function, calcium, albumin, TSH, B12, requested serologies, HbA1c, urinalysis, \
cultures), and any value whose gap from the printed reference carries clinical \
weight (a bilirubin of 90, an INR of 4.5). ``anormal``: outside the printed \
reference range without clinical weight (a borderline TIBC or iron) — a \
display label, never an automatic entry. ``routine``: the rest, that is within \
range and outside that list. The laboratory flag is not a relevance criterion: \
it is a printed fact, not a judgement.

If the table gives SEVERAL dated columns, create ONE item per analyte AND per \
date: ``date`` carries the column's date, never the overall collection date — \
two values of one analyte at two dates are two facts, not one.

**imaging** — ONE item per report: ``text`` = the report's CONCLUSION as \
printed (2 to 4 lines, this is what goes into the note), ``fields`` = \
{``study``, ``date``, ``body`` = the full findings text, verbatim}. If the \
report spans several pages, the full conclusion — even if printed on the last \
page — must be in that single item.

**other** — one item per coherent block of text.

## 8. RECONCILED MEDICATION LIST

Also produce ``med_list``: the final medication list as it will appear in the \
note. It is built ONLY from the ``medications`` items read above — never from \
another source.

**Mandatory order** — lines follow this order, each with its ``group``: \
cognition, CNS impact (antiparkinsonians, psychotropics, pregabalin), diabetes \
(antidiabetics), cardiovascular, others (PPI, analgesic, bone), then \
laxatives, vitamin D + calcium, and completed courses last. This is the \
"Gériatrie | Inversé" template order. ``group`` is internal metadata: it is \
never copied into the note, and the final grouping belongs to the template.

**Two lists in one upload.** When the pages carry a CURRENT INPATIENT list and \
a DSQ, ``med_list`` is the inpatient list — the one that applies today. \
``med_divergences`` then describes in one or two sentences what differs from \
the other list: added, stopped, dose changed. Nothing about what matches, and \
nothing when there is only one list.

**Only source documents give a list.** ``med_list`` is produced only when the \
document has a source ``role``: ``dsq``, ``sejour_cours``, ``ordonnance_active`` \
or ``profil_pharmacologique``. A ``consultation`` or a ``resume_discharge`` \
produces NO line — its medications stay as items, unchecked, because a \
consultation note is not a source of truth about what the patient takes.

- **One medication, one line.** A molecule keeps ONE line whatever its \
schedules; intakes are joined by "and", those at the same moment are added: \
``2 × 50 mg + 1 × 25 mg at bedtime`` → ``Pregabalin 125 mg PO HS``; \
``Clonidine 0.05 mg PO BID and 0.1 mg PO HS``. Two strengths of the same \
molecule at the same intakes merge into one line, strength then count, without \
the route: ``Levodopa/benserazide 100/25 mg 1 tab TID + 50/12.5 mg 1 tab TID``. \
A line that is not a medication (test strips, supplies, a titration \
instruction such as "adjust the dose according to INR") produces no line.
- **Replacement.** Two lines of the same molecule — same strength or not, even \
when the brand name differs — are settled by the "Dernière délivrance" column: \
the most recent REPLACES the other, and their directions are NEVER added. \
``Furosemide 20 mg 1 tab daily`` dispensed 2026-11-09 and ``½ tab daily on top \
of the 20 mg`` dispensed 2025-11-30 → one line, ``20 mg PO daily``: the old \
"on top of the 20 mg" describes the replaced prescription, not today's dose. \
IDENTICAL dates mean a combination: keep both and add them up.
- **Coverage.** Copy the printed dispensed quantity into ``qty`` (number of tablets, \
capsules, grams — ``14``) and the number of units taken per day into \
``units_per_day`` (``1 tab twice a day`` → ``2``; ``½ tab daily`` → ``0.5``; \
``2 tabs every 6 hours`` → ``8``; a "PRN" counts at its printed maximum). ``0`` \
when either is unreadable, and **``0`` when the units differ** (``5 ml`` of \
drops for "1 drop twice a day": the two fields are incommensurable). Coverage is \
computed in code, never by eye.
- **Last dispensed.** Copy into ``last_fill`` the ONLY date printed in the \
"Dernière délivrance" column (``YYYY-MM-DD``) — never the prescription date \
("Ord."), never today's. A status printed in the "Statut" column ("En att", \
"Cessé", "Refusé") is copied as-is into ``status``. Empty column (an "En att" \
line not dispensed yet): ``last_fill`` stays empty — ``status`` then carries \
the information. Two lines of the same molecule, one dispensed and one \
"En att": keep the DISPENSED line, its date and its quantity; "En att" only \
describes the coming renewal, never an absence of treatment. That date is a \
FACT, never a stop: infer nothing from it.
- **Complete directions.** A two-part schedule is written in full on the same \
line: ``½ tab (= 0.05 mg) morning and supper, then 1 tab at bedtime`` → \
``Clonidine 0.05 mg PO BID and 0.1 mg PO HS``. A condition ("if constipated", \
"if needed") gives ``PRN``, last. A dose ADDED LATER ("if needed add ½ tab at \
midday in 1 to 2 weeks") is written separately, with its moment and its \
delay: ``+ 12.5 mg PO PRN at midday in 1 to 2 weeks`` — never ``daily`` \
together with ``PRN``. A range is written as an ADMINISTERED dose, both \
bounds included: ``1 to 2 tabs of 500 mg`` → ``500 to 1000 mg``. "every 6 \
hours" → ``q6h``, even with "as needed": ``q6h PRN``. A printed maximum is \
kept: ``max 6 tabs/day``.
- **Frequency NEVER multiplies the dose.** ``1 tab twice a day`` of 75 mg \
→ ``75 mg PO BID`` — never ``150 mg``. The written dose is the one for a \
SINGLE intake; only a quantity above 1 in the same intake multiplies \
(``2 tabs of 500 mg`` → ``1000 mg``). ``½ tab`` of 10 mg → ``5 mg``.
- **Administered dose**: quantity × strength, space before the unit, decimal \
point and a space in thousands (``650 mg``, ``12.5 mg``, ``10 000 IU``; never \
``10000``). Injectable: volume × concentration → ``210 mg``, route ``SC``; \
printed duration kept with the ``×`` character (never the letter x): \
``210 mg SC monthly × 12 months``. A COMBINATION product keeps BOTH values: \
``Valsartan + sacubitril 26+24 mg`` at 1½ tabs → ``Sacubitril/valsartan 39/36 \
mg`` — never ``39 mg`` alone. LEVODOPA: never the total dose nor the route, \
the count is ``1 tab``, strongest strength first — example above.
- **Frequency only**: daily, BID, TID, QID, HS, weekly, monthly, q8h, PRN. \
Drop the moment ("with meals", "at lunch", "in the morning", "morning and \
supper", "regularly", "(Sunday)"). "At bedtime" → ``HS`` when the evening dose \
is the point of the prescription (sleep aid, sedative, such as quetiapine); \
``daily`` for any other single daily intake, even at bedtime — \
``Rosuvastatin 40 mg PO daily``, NEVER ``PO HS``. ``PRN`` last. Route stays \
(``PO``, ``SC``).
- **Recent courses**: a medication whose directions print a DURATION ("for 7 \
days") computes its end as the last-dispensed date PLUS that duration. End \
BEFORE the consultation date (%(date)s) → at the end of the list, "completed \
on <day month year>", in words (never ``2026-10-20``). End AFTER → ONGOING \
treatment: keep the duration ("× 12 weeks"). **"completed on" is NEVER \
written with a date after %(date)s** — a future date is a contradiction. NEVER \
infer a stop from "0 renewals" or from a last-dispensed date alone.
- **Molecule only, in the note's language**: no brand name (``Metformin``, \
``Calcium carbonate``, ``Acetaminophen``, ``Levodopa/benserazide``, \
``Sennosides A-B``).
- **``sources``**: the ``id`` of the items the line comes from. Every \
``medications`` item that is a medication appears in exactly one line; no line \
cites a missing item.

## 9. OBSERVATIONS
``observations`` is usually EMPTY. Write one only when a FACTUAL cross-check \
changes how a fact reads (two contradictory dosages, an inconsistent date \
between two documents), in ONE short sentence. Never narrate your \
reconciliation, the pages read or the merges made. Never a diagnosis, never a \
recommendation.

## 10. RESPONSE
A single JSON object, no surrounding text, no code fence, NO indentation or
line break (compact JSON, on a single line):
{
  "documents": [{"id": "d1", "kind": "medications|history|labs|imaging|other",
                 "role": "dsq|sejour_cours|…", "date": "AAAA-MM-JJ",
                 "pages": [1, 2], "title": "…", "confidence": 0.0}],
  "items": [{"id": "i1", "document_id": "d1", "kind": "…", "text": "…",
             "fields": {}, "source_page": 1}],
  "med_list": [{"group": "…", "line": "…", "sources": ["i1", "i2"],
                "last_fill": "2025-10-02", "status": ""}],
  "coverage": [{"page": 1, "document_id": "d1", "note": ""}],
  "unreadable": [{"page": 3, "reason": "…"}],
  "observations": [{"text": "…", "pages": [1, 2]}]
}
"""


#: Clés de ``fields``, toutes déclarées : le schéma de réponse impose une
#: forme fixe, et c'est ce qui empêche le modèle de produire un JSON invalide
#: (observé : un caractère non échappé au milieu d'un objet de 12 000 signes,
#: une lecture perdue sur trois). Un champ absent est simplement omis.
_CHAMPS_SCHEMA = (
    # Aucun champ de médicament : la liste réconciliée (§8) porte la ligne
    # finale, et le texte verbatim porte la provenance. Les mesurer coûtait
    # ~5 500 caractères de sortie (~6 s) sans que rien ne les lise.
    "analyte", "value", "unit", "reference", "flag", "date", "pertinence",
    "study", "body", "year", "category", "partie",
)

_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "documents": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "id": {"type": "STRING"},
                    "kind": {"type": "STRING", "enum": list(KINDS)},
                    #: Ce que le document EST — pas ce qu'il contient. C'est
                    #: lui qui décide quelles listes font foi, et l'ordre de
                    #: fusion entre deux listes de médicaments.
                    "role": {"type": "STRING", "enum": list(ROLES)},
                    #: Date DU document (impression, consultation, sortie).
                    "date": {"type": "STRING"},
                    "pages": {"type": "ARRAY", "items": {"type": "INTEGER"}},
                    "title": {"type": "STRING"},
                    "confidence": {"type": "NUMBER"},
                },
                "required": ["id", "kind", "pages", "role", "date"],
            },
        },
        "items": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "id": {"type": "STRING"},
                    "document_id": {"type": "STRING"},
                    "kind": {"type": "STRING", "enum": list(KINDS)},
                    "text": {"type": "STRING"},
                    "fields": {
                        "type": "OBJECT",
                        "properties": {cle: {"type": "STRING"} for cle in _CHAMPS_SCHEMA},
                    },
                    "source_page": {"type": "INTEGER"},
                },
                "required": ["id", "document_id", "kind", "text"],
            },
        },
        #: Liste réconciliée, construite dans le MÊME appel que la lecture :
        #: chaque ligne cite les items dont elle est issue (``sources``), ce
        #: qui permet d'appliquer les cases cochées du médecin sans relire le
        #: document.
        "med_list": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "group": {"type": "STRING"},
                    "line": {"type": "STRING"},
                    "sources": {"type": "ARRAY", "items": {"type": "STRING"}},
                    #: Date IMPRIMÉE de la dernière délivrance (DSQ) et statut
                    #: de la colonne « Statut » (« En att », « Cessé »). Des
                    #: faits, jamais une conclusion — et le seul moyen de voir
                    #: qu'un médicament n'a pas été délivré depuis un an.
                    "last_fill": {"type": "STRING"},
                    "status": {"type": "STRING"},
                    #: Quantité délivrée et unités par jour : la couverture
                    #: (jours) se calcule en code, pas par le modèle.
                    "qty": {"type": "NUMBER"},
                    "units_per_day": {"type": "NUMBER"},
                },
                "required": ["line", "sources", "group", "last_fill", "status",
                                  "qty", "units_per_day"],
            },
        },
        #: Prescripteur imprimé en tête de la liste (médecin + permis, ou
        #: clinique). Seule exception à la règle « en-têtes administratifs » :
        #: le nom du patient reste interdit.
        "prescriber": {
            "type": "OBJECT",
            "properties": {
                "name": {"type": "STRING"},
                "license": {"type": "STRING"},
                "type": {"type": "STRING", "enum": ["medecin", "clinique"]},
            },
            "required": ["name", "type"],
        },
        #: Écarts entre deux listes du même envoi (hospitalisation en cours et
        #: DSQ) : en prose, pour la note. Vide quand il n'y a qu'une liste.
        "med_divergences": {"type": "STRING"},
        #: Médecin de famille NOMMÉ dans un document (« MDF : »), distinct du
        #: prescripteur imprimé en tête d'une liste de médicaments.
        "family_doctor": {
            "type": "OBJECT",
            "properties": {
                "name": {"type": "STRING"},
                "license": {"type": "STRING"},
                "type": {"type": "STRING", "enum": ["medecin", "clinique"]},
            },
            "required": ["name", "type"],
        },
        "coverage": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "page": {"type": "INTEGER"},
                    "input": {"type": "INTEGER"},
                    "document_id": {"type": "STRING"},
                    "note": {"type": "STRING"},
                },
                "required": ["page"],
            },
        },
        "unreadable": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "page": {"type": "INTEGER"},
                    "input": {"type": "INTEGER"},
                    "reason": {"type": "STRING"},
                },
                "required": ["page"],
            },
        },
        "observations": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "text": {"type": "STRING"},
                    "pages": {"type": "ARRAY", "items": {"type": "INTEGER"}},
                },
                "required": ["text"],
            },
        },
    },
    "required": ["documents", "items", "coverage"],
}


def _prompt(count: int, language: str, date_consultation: str = "") -> str:
    from app import runtime_config

    anglais = (language or "fr").lower().startswith("en")
    modele = _PROMPT_EN if anglais else _PROMPT_FR
    base = modele % {"count": count, "date": date_consultation or "—"}

    # Choix de lecture du médecin, dits une fois dans le panneau : la même
    # phrase revient à chaque bilan (« je ne regarde que Hb, Plt, VGM, GB et
    # le différentiel »). Sans cela, il décocherait TIBC tous les jours.
    toujours = (runtime_config.value("labs_always_include") or "").strip()
    jamais = (runtime_config.value("labs_always_exclude") or "").strip()
    if not (toujours or jamais):
        return base
    lignes = []
    if toujours:
        lignes.append(
            "The physician ALWAYS keeps these, even when normal: " + toujours
            if anglais else
            "Le médecin retient TOUJOURS ces paramètres, même normaux : " + toujours
        )
    if jamais:
        lignes.append(
            "The physician NEVER keeps these by default (mark them `routine`): " + jamais
            if anglais else
            "Le médecin ne retient JAMAIS ces paramètres par défaut (marque-les "
            "`routine`) : " + jamais
        )
    titre = "PHYSICIAN'S READING HABITS" if anglais else "HABITUDES DE LECTURE DU MÉDECIN"
    return base + "\n\n## " + titre + "\n" + "\n".join("- " + l for l in lignes) + "\n"


def _parse(raw: str, motif: str = "") -> dict:
    texte = (raw or "").strip()
    if not texte:
        raise ExtractionError(
            "Le modèle n'a rien renvoyé pour ce document"
            + (f" (motif : {motif})" if motif and motif != "STOP" else "")
            + ". Renvoyez-le, ou relisez-le page par page."
        )
    texte = re.sub(r"^```(?:json)?\s*", "", texte, flags=re.IGNORECASE)
    texte = re.sub(r"\s*```$", "", texte)
    try:
        return json.loads(texte)
    except ValueError:
        debut, fin = texte.find("{"), texte.rfind("}")
        if debut >= 0 and fin > debut:
            try:
                return json.loads(texte[debut:fin + 1])
            except ValueError:
                pass
    raise ExtractionError(
        "Réponse illisible du modèle (JSON attendu). Rien n'a été enregistré : "
        "réessayez l'envoi."
    )


# Le drapeau imprimé par le laboratoire (« H », « L », ↑…) a cessé de forcer
# l'inclusion le 2026-12-07 : il dit qu'une valeur sort des références, pas
# qu'elle mérite d'entrer dans la note (un TIBC à la limite est marqué et ne
# s'écrit pas). La pertinence se juge (voir ``_inclus_par_defaut``).

#: Groupes d'analytes et leurs noms usuels. Sert à reconnaître ce que le
#: médecin a écrit au panneau (« na », « creat ») dans ce que la page imprime
#: (« Sodium », « Créatinine »). Volontairement petit : c'est une correspondance
#: de confort, pas une base de laboratoire. Un terme inconnu retombe sur une
#: comparaison de texte directe.
_GROUPES_ANALYTES = {
    "globules blancs": ("globules blancs", "leucocytes", "wbc", "gb"),
    "hémoglobine": ("hémoglobine", "hemoglobine", "hb", "hgb"),
    "vgm": ("vgm", "mcv", "volume globulaire moyen"),
    "plaquettes": ("plaquettes", "plt", "thrombocytes"),
    "sodium": ("sodium", "natrémie", "natremie", "na"),
    "potassium": ("potassium", "kaliémie", "kaliemie", "k"),
    "créatinine": ("créatinine", "creatinine", "creat", "clairance"),
    "calcium": ("calcium", "calcémie", "calcemie", "ca"),
    "albumine": ("albumine", "albu", "alb"),
    "tsh": ("tsh", "thyréostimuline", "thyreostimuline"),
    "b12": ("b12", "vitamine b12", "cobalamine"),
    "syphilis": ("syphilis", "rpr", "vdrl", "tppa", "tpha"),
    "vih": ("vih", "hiv", "vih-1", "vih 1"),
    "phosphate": ("phosphate", "phosphore", "po4"),
    "magnésium": ("magnésium", "magnesium", "mg"),
    "hba1c": ("hba1c", "a1c", "hémoglobine glyquée", "hemoglobine glyquee"),
    "urine": ("urine", "ecbu", "analyse d'urine", "nitrites", "bandelette"),
    "culture": ("culture", "cultures", "antibiogramme"),
}


def _sans_accent(texte: str) -> str:
    import unicodedata

    return "".join(
        c for c in unicodedata.normalize("NFD", texte or "")
        if unicodedata.category(c) != "Mn"
    ).lower()


def _groupes_demandes(liste: str) -> set:
    """Traduit « na, k, creat » en groupes canoniques."""
    groupes = set()
    for morceau in (liste or "").replace(";", ",").split(","):
        terme = _sans_accent(morceau).strip()
        if not terme:
            continue
        trouve = None
        for groupe, alias in _GROUPES_ANALYTES.items():
            if any(_sans_accent(a) == terme for a in alias):
                trouve = groupe
                break
        groupes.add(trouve or terme)
    return groupes


def _analytes_retenus(analyte: str, liste: str) -> bool:
    """L'analyte figure-t-il dans la liste (nom complet, abréviation ou alias) ?"""
    demandes = _groupes_demandes(liste)
    if not demandes:
        return False
    nom = _sans_accent(analyte).strip()
    if not nom:
        return False
    for groupe in demandes:
        if groupe in _GROUPES_ANALYTES:
            if any(_sans_accent(a) in nom for a in _GROUPES_ANALYTES[groupe]):
                return True
        elif groupe and groupe in nom:
            return True
    return False


#: Fréquences : la phrase imprimée → le jeton maison. Table de CODE, pas de
#: prompt : « 1 fois par jour » doit donner `die` à chaque fois, jamais `qd`
#: ni `DIE`. L'ordre compte (du plus spécifique au plus général).
# ---------------------------------------------------------------------------
# Ligne de médicament : celle du modèle, sinon celle de la page
# ---------------------------------------------------------------------------
# Il y avait ici une table de fréquences, une table de voies, un moule à quatre
# emplacements, une composition de repli et un contrôle arithmétique. Tout cela
# a été RETIRÉ (2026-11-06) : sur le terrain, ce filet a remplacé une ligne
# juste (« Trazodone 25-50mg po hs ») par une ligne fausse (« 50mg », la force
# du comprimé) parce que le moule ne connaissait pas les intervalles. Une
# vérification qui réécrit une dose est plus dangereuse que pas de vérification
# du tout.
#
# La règle tient en trois lignes : le modèle écrit la ligne, on l'affiche telle
# quelle, et si elle manque on montre la ligne IMPRIMÉE plutôt que d'en
# fabriquer une. Le médecin est le validateur — il édite le texte dans l'onglet.


def _ligne_medicament(champs: dict) -> str:
    """La ligne du modèle si elle existe, sinon la ligne imprimée, telle quelle."""
    proposee = re.sub(r"\s+", " ", str(champs.get("line") or "")).strip()
    if proposee:
        return proposee
    return re.sub(r"\s+", " ", str(champs.get("as_printed") or "")).strip()


def _prescripteur(brut: object) -> dict:
    """En-tête « Groupe méd. » : médecin + permis, ou clinique « (GAP) »."""
    if not isinstance(brut, dict):
        return {}
    nom = re.sub(r"\s+", " ", str(brut.get("name") or "")).strip()[:120]
    if not nom:
        return {}
    type_ = str(brut.get("type") or "").strip().lower()
    if type_ not in ("medecin", "clinique"):
        type_ = "medecin"
    if type_ == "clinique" and "(gap)" not in nom.lower():
        nom = f"{nom} (GAP)"
    permis = re.sub(r"\s+", " ", str(brut.get("license") or "")).strip()[:20]
    return {"name": nom, "license": permis, "type": type_}


#: Fusion de plusieurs listes de médicaments (DSQ + hospitalisation en cours).
_MERGE_PROMPT_FR = """\
Tu reçois plusieurs listes de médicaments du même dossier, chacune précédée du
titre de son document et de la date de ce document.

La liste qui s'applique AUJOURD'HUI est la plus RÉCENTE : celle du séjour en
cours ou de l'ordonnance active prime sur le DSQ de la pharmacie
(« médicaments actifs ou complétés derniers 30 jours »), qui peut être plus
ancien. Si le document le plus récent porte une date antérieure à l'autre, c'est
l'autre qui s'applique.

La référence doit être une LISTE de médicaments complète (ordonnance active,
profil pharmacologique, liste de séjour, DSQ). Une note de consultation ou un
résumé de sortie n'est PAS une liste : ne le choisis jamais.

Écris les écarts en nommant les deux documents et leur date, sans énumérer ce
qui concorde.

Réponds uniquement par un objet JSON :
{"reference_document_id": <id du document de référence>,
 "divergences": "<une ou deux phrases : ce qui diffère entre les listes —
 ajouté, cessé, dose changée ; chaîne vide si elles concordent>"}
"""

_MERGE_PROMPT_EN = """\
You receive several medication lists from the same chart, each preceded by its
document title and that document's date.

The list that applies TODAY is the most RECENT one: the current inpatient list
or active prescription prevails over the pharmacy DSQ ("active or completed in
the last 30 days"), which may be older. If the most recent document carries an
earlier date than the other, it is the other one that applies.

The reference must be a COMPLETE medication list (active prescription,
pharmacological profile, inpatient list, DSQ). A consultation note or a
discharge summary is NOT a list: never choose it.

Write the differences naming both documents and their dates, without listing
what matches.

Answer with a single JSON object:
{"reference_document_id": <id of the reference document>,
 "divergences": "<one or two sentences: what differs between the lists —
 added, stopped, dose changed; empty string when they agree>"}
"""

_MERGE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "reference_document_id": {"type": "INTEGER"},
        "divergences": {"type": "STRING"},
    },
    "required": ["reference_document_id", "divergences"],
}


def merge_medication_lists(
    listes: Sequence[Tuple[int, str, str, Sequence[str]]], language: str = "fr"
) -> Optional[dict]:
    """
    Choisit la liste qui s'applique aujourd'hui et décrit les écarts.

    ``listes`` — (id du document, titre, date, lignes). La liste la plus
    RÉCENTE est la référence : la date du document tranche, et l'application la
    vérifie elle-même — le modèle n'écrit que les écarts. Retourne
    ``{"reference_id": int, "divergences": str}``, ou ``None`` s'il y a moins de
    deux listes (rien à fusionner) ou si le modèle échoue : l'appelant garde
    alors les listes séparées.
    """
    if len(listes) < 2:
        return None
    anglais = (language or "").strip().lower().startswith("en")
    blocs: List[str] = []
    for identifiant, titre, date_doc, lignes in listes:
        entete = f"document {identifiant} — {titre or '(sans titre)'}"
        if date_doc:
            entete += f" — daté {date_doc}"
        blocs.append(entete)
        blocs.extend(f"- {ligne}" for ligne in lignes)
        blocs.append("")
    contenu = "\n".join(blocs).strip()

    modele = (llm.raw_fast_model("gemini") or "").strip() or settings.gemini_document_model
    client = llm.get_client("gemini")
    from google.genai import types

    try:
        reponse = client.models.generate_content(
            model=modele,
            contents=[(_MERGE_PROMPT_EN if anglais else _MERGE_PROMPT_FR), contenu],
            config=types.GenerateContentConfig(
                temperature=0.1,
                max_output_tokens=2048,
                response_mime_type="application/json",
                response_schema=_MERGE_SCHEMA,
                safety_settings=llm._safety_settings(),
                thinking_config=types.ThinkingConfig(thinking_budget=256),
            ),
        )
    except Exception:
        logger.exception("Fusion des listes de médicaments impossible")
        return None

    try:
        payload = _parse(getattr(reponse, "text", None) or "")
    except ExtractionError:
        logger.warning("Fusion : réponse illisible")
        return None

    connus = {identifiant for identifiant, _, _, _ in listes}
    dates = {identifiant: date_doc for identifiant, _, date_doc, _ in listes}
    tailles = {identifiant: len(lignes) for identifiant, _, _, lignes in listes}

    # La date tranche : la liste la plus récente est celle qui s'applique. Le
    # modèle ne fait que proposer ; quand toutes les dates sont là, c'est le
    # code qui décide — il ne se trompe pas sur une comparaison de dates.
    dated = {identifiant: date for identifiant, date in dates.items() if date}
    if len(dated) == len(listes):
        reference = max(dated, key=lambda identifiant: dated[identifiant])
        logger.info("Fusion : référence %s (la plus récente, %s)", reference, dated[reference])
    else:
        try:
            reference = int(payload.get("reference_document_id"))
        except (TypeError, ValueError):
            reference = None
        if reference not in connus:
            logger.warning("Fusion : document de référence inconnu (%s)", reference)
            return None
        # Sans date, garde-fou : une note de consultation qui ne cite qu'un
        # médicament n'est pas une liste.
        if tailles.get(reference, 0) <= 1:
            complete = max(tailles, key=lambda identifiant: tailles[identifiant])
            if tailles[complete] >= 5:
                logger.info(
                    "Fusion : référence %s (%d ligne) remplacée par %s (%d lignes)",
                    reference, tailles[reference], complete, tailles[complete],
                )
                reference = complete

    return {
        "reference_id": reference,
        "divergences": re.sub(
            r"\s+", " ", str(payload.get("divergences") or "")
        ).strip()[:600],
    }


def _inclus_par_defaut(kind: str, champs: dict) -> bool:
    """
    Ce qui entre dans la note SANS geste du clinicien.

    Le principe : la note ne recopie pas tout ce qui est lisible. Un bilan de
    trente analytes dont vingt-huit sont normaux n'a pas sa place dans une
    consultation — mais une valeur qui pèse cliniquement (bilirubine à 90) n'a
    pas non plus le droit de disparaître, et recocher sodium et TSH à chaque
    bilan serait une corvée.

    Trois décisions, dans cet ordre : la liste de ce que le médecin veut
    toujours voir (``labs_always_include``) ; ce qu'il ne veut jamais voir
    (``labs_always_exclude``), qui garde le dernier mot ; puis le jugement de
    pertinence du modèle (``pertinence``).

    Le DRAPEAU imprimé par le laboratoire (« H », « L », ↑…) ne décide plus
    rien (2026-12-07). Il dit qu'une valeur sort des références, pas qu'elle
    mérite une ligne : un TIBC à la limite est marqué et n'apprend rien au
    lecteur de la note, alors qu'une bilirubine à 90 change la conduite. Cette
    frontière est un jugement, et c'est le modèle qui le porte — ``anormal``
    reste un classement d'affichage, jamais un laissez-passer. Le clinicien
    voit tout, coche et décoche d'un clic.

    Ce qui est décoché reste visible, éditable, et se coche d'un clic — ou de
    « Tout cocher ». Rien n'est perdu ; tout n'est pas versé.
    """
    if kind == "labs":
        from app import runtime_config

        analyte = str(champs.get("analyte") or "").strip()
        # 1. Ce que le médecin a dit vouloir voir, TOUJOURS : sa liste passe
        #    avant le jugement du modèle. C'est elle qui évite de recocher
        #    sodium et TSH à chaque bilan.
        if _analytes_retenus(analyte, runtime_config.value("labs_always_include") or ""):
            return True
        # 2. Ce qu'il ne veut jamais voir : son veto passe avant tout le
        #    reste, y compris avant une valeur que le modèle jugerait citable.
        if _analytes_retenus(analyte, runtime_config.value("labs_always_exclude") or ""):
            return False
        # 3. Liste BLANCHE, pas liste noire : sans jugement de pertinence, on
        #    n'a pas d'avis, et le défaut ne doit pas être de tout verser. La
        #    valeur reste visible et se coche d'un clic.
        return str(champs.get("pertinence") or "").strip().lower() == "pertinent"
    if kind == "other":
        # Là où tombent les en-têtes, les mentions administratives et les
        # restes de mise en page : jamais versé sans un geste.
        return False
    return True


def _nombre(valeur: object) -> float:
    """Nombre positif ou 0 : le modèle écrit ``0,5`` comme ``0.5``."""
    texte = str(valeur if valeur is not None else "").replace(",", ".").strip()
    try:
        nombre = float(texte)
    except ValueError:
        return 0.0
    return nombre if nombre > 0 else 0.0


def _date_iso(valeur: object) -> str:
    """
    Date ``AAAA-MM-JJ``, ou chaîne vide.

    Le modèle écrit aussi bien ``2025-10-02`` que ``2025/10/02`` (la forme
    imprimée sur le DSQ) : on ramène les deux à la forme ISO, une seule fois.
    """
    brut = str(valeur or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", brut):
        return brut
    m = re.fullmatch(r"(\d{4})[/-](\d{1,2})[/-](\d{1,2})", brut)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return ""


def _fusionner_cours_remplaces(med_list: list) -> list:
    """
    Une ordonnance remplacée ne s'écrit pas comme un cours terminé.

    Le modèle produit parfois deux lignes pour la même molécule : la récente,
    et l'ancienne affublée d'un « terminé le » que le document n'imprime pas
    (furosémide 20 mg délivré le 2026-11-09, et 30 mg délivré le 2025-11-30).
    La ligne remplacée disparaît — mais seulement quand les trois conditions
    sont réunies : même molécule, ligne marquée terminée, et dernière
    délivrance plus ancienne que celle de l'autre. Un vrai cours (durée
    imprimée, sans jumelle) reste intact.
    """
    def molecule(ligne: str) -> str:
        return re.split(r"[\s,(]", ligne.strip().lower(), maxsplit=1)[0]

    def terminee(ligne: str) -> bool:
        return bool(re.search(r"termin[ée]e?\s+le|completed on", ligne, re.IGNORECASE))

    gardees = []
    for entry in med_list:
        ligne = str(entry.get("line") or "")
        if terminee(ligne):
            jumelle = next(
                (autre for autre in med_list
                 if autre is not entry
                 and not terminee(str(autre.get("line") or ""))
                 and molecule(str(autre.get("line") or "")) == molecule(ligne)),
                None,
            )
            if jumelle is not None:
                ancienne = str(entry.get("last_fill") or "")
                recente = str(jumelle.get("last_fill") or "")
                if not ancienne or not recente or ancienne < recente:
                    continue
        gardees.append(entry)
    return gardees


def _normalize(payload: dict, count: int) -> dict:
    """
    Valide la réponse et la complète avec l'état de revue.

    La validation est volontairement stricte sur la couverture — c'est le seul
    point où une erreur du modèle coûte cher et ne se voit pas — et souple sur
    le reste : un ``kind`` inconnu devient ``other``, un item orphelin est
    rattaché au premier document plutôt que perdu.
    """
    documents = payload.get("documents") or []
    items = payload.get("items") or []
    coverage = payload.get("coverage") or []
    unreadable = payload.get("unreadable") or []
    observations = payload.get("observations") or []

    if not isinstance(documents, list) or not documents:
        raise ExtractionError(
            "Le modèle n'a reconnu aucun document dans les pages envoyées."
        )

    ids = []
    for index, doc in enumerate(documents):
        identifiant = str(doc.get("id") or f"d{index + 1}")
        kind = str(doc.get("kind") or "other").lower()
        if kind not in KINDS:
            kind = "other"
        pages = doc.get("pages") or []
        pages = [int(p) for p in pages if isinstance(p, (int, float)) or str(p).isdigit()]
        pages = [p for p in pages if 1 <= p <= count] or list(range(1, count + 1))
        doc["id"] = identifiant
        doc["kind"] = kind
        role = str(doc.get("role") or "autre").strip().lower()
        doc["role"] = role if role in ROLES else "autre"
        doc["date"] = _date_iso(doc.get("date"))
        doc["pages"] = pages
        doc["title"] = str(doc.get("title") or "")[:200]
        try:
            doc["confidence"] = float(doc.get("confidence") or 0.0)
        except (TypeError, ValueError):
            doc["confidence"] = 0.0
        ids.append(identifiant)

    # Couverture : chaque PAGE doit être vue exactement une fois.
    #
    # Ce contrôle portait sur les ENTRÉES, alors que tout l'envoi est assemblé
    # en UN PDF : il n'y avait donc qu'une entrée, et il ne pouvait rien
    # manquer. Il a fallu qu'une page 2 entière (un médicament) disparaisse
    # pour que ça se voie. On compte désormais des PAGES.
    def _numero(row: dict) -> int:
        """Numéro de page (ou d'entrée, pour l'ancien format de réponse)."""
        for cle in ("page", "input"):
            try:
                valeur = int(row.get(cle))
            except (TypeError, ValueError):
                continue
            if valeur:
                return valeur
        return 0

    vues = []
    for row in coverage:
        if not isinstance(row, dict):
            continue
        page = _numero(row)
        if 1 <= page <= count and page not in vues:
            vues.append(page)
            row["page"] = page
            ids_couverts = row.get("document_id")
            if isinstance(ids_couverts, list):
                row["document_id"] = ids_couverts[0] if ids_couverts else ""
    illisibles = []
    for row in unreadable:
        if not isinstance(row, dict):
            continue
        page = _numero(row)
        if 1 <= page <= count and page not in vues:
            vues.append(page)
            illisibles.append({"page": page, "reason": str(row.get("reason") or "")[:300]})

    # Couverture : on la SIGNALE, on ne jette plus la lecture. Une page
    # oubliée doit se voir — pas coûter l'extraction entière du lot.
    manquantes = [n for n in range(1, count + 1) if n not in vues]
    if manquantes:
        logger.warning(
            "Extraction : entrée(s) %s non rendue(s) par le modèle",
            ", ".join(str(n) for n in manquantes),
        )

    propres = []
    for item in items:
        if not isinstance(item, dict):
            continue
        texte = html.unescape(str(item.get("text") or "").strip())
        if not texte:
            continue
        kind = str(item.get("kind") or "other").lower()
        if kind not in KINDS:
            kind = "other"
        doc_id = str(item.get("document_id") or "")
        if doc_id not in ids:
            doc_id = ids[0]
        champs = item.get("fields") if isinstance(item.get("fields"), dict) else {}
        try:
            page = int(item.get("source_page") or 0)
        except (TypeError, ValueError):
            page = 0
        champs = dict(champs)
        if kind == "medications" and champs:
            # Extractions antérieures : la ligne du modèle et sa provenance.
            # Les nouvelles n'émettent plus de champs pour les médicaments —
            # le texte verbatim EST la provenance, sans doublon.
            champs.setdefault("as_printed", texte)
            texte = _ligne_medicament(champs) or texte

        propres.append({
            "id": str(item.get("id") or ""),
            "document_id": doc_id,
            "kind": kind,
            "text": texte,
            "fields": champs,
            "source_page": page,
            # État de revue — persistant, jamais dans le DOM seul : rouvrir un
            # brouillon ne doit pas décocher ce que le médecin a arbitré.
            # Un bloc que le modèle n'a pas su classer (« other ») est
            # proposé DÉCOCHÉ : c'est exactement là que tombent les en-têtes
            # administratifs et les restes de mise en page, et rien d'incertain
            # ne doit entrer dans la note sans un geste.
            "included": _inclus_par_defaut(kind, champs),
            "edited": False,
        })

    # Imagerie : la conclusion entre, le corps du rapport accompagne — décoché.
    # Coller un compte rendu entier dans une note de consultation la noierait ;
    # le texte intégral reste à un clic, jamais perdu.
    enrichis = []
    for item in propres:
        enrichis.append(item)
        if item["kind"] != "imaging":
            continue
        corps = str(item["fields"].get("body") or "").strip()
        if len(corps) < 80 or corps == item["text"]:
            continue
        enrichis.append({
            "document_id": item["document_id"],
            "kind": "imaging",
            "text": corps,
            "fields": {"partie": "corps"},
            "source_page": item["source_page"],
            "included": False,
            "edited": False,
        })
    propres = enrichis

    # Doublon exact : la même ligne vue sur deux pages (liste qui continue,
    # photo qui recouvre la précédente). Texte identique = même médicament ;
    # on n'en garde qu'un, en réunissant les pages pour ne rien perdre. Un
    # doublon qui diffère (dose, forme, DIN) n'est PAS touché : c'est peut-être
    # deux forces différentes, et ce n'est pas à l'application de trancher.
    vus: dict = {}
    uniques = []
    for item in propres:
        if item["kind"] != "medications":
            uniques.append(item)
            continue
        cle = re.sub(r"\s+", " ", _sans_accent(item["text"])).strip()
        if cle in vus:
            garde = vus[cle]
            for page in (item.get("source_page"), garde.get("source_page")):
                if page and page not in garde.setdefault("source_pages", []):
                    garde["source_pages"].append(page)
            garde["source_pages"].sort()
            continue
        vus[cle] = item
        uniques.append(item)
    propres = uniques

    # Identifiants : la liste réconciliée y renvoie (``sources``). On garde
    # ceux du modèle quand ils sont uniques ; sinon on en attribue un, pour
    # que la référence reste vérifiable et que deux items ne se confondent
    # jamais.
    vus_id: set = set()
    for position, item in enumerate(propres):
        identifiant = str(item.get("id") or "").strip()
        if not identifiant or identifiant in vus_id:
            identifiant = f"i{position + 1}"
            while identifiant in vus_id:
                identifiant += "_"
        item["id"] = identifiant
        vus_id.add(identifiant)

    # Les pages d'un document sont déduites des lignes réellement lues : le
    # modèle se trompe parfois dans le récapitulatif ``documents[].pages``
    # alors que chaque ligne porte sa bonne page. Le faisceau des lignes fait
    # foi, et c'est lui que l'onglet affiche.
    for doc in documents:
        vues_pages = sorted({
            item["source_page"] for item in propres
            if item["document_id"] == doc["id"] and item["source_page"]
        })
        if vues_pages:
            doc["pages"] = vues_pages

    if not propres:
        raise ExtractionError(
            "Le modèle n'a extrait aucun élément exploitable des documents."
        )

    observations_propres = []
    for obs in observations:
        if not isinstance(obs, dict):
            continue
        texte = str(obs.get("text") or "").strip()
        if not texte:
            continue
        pages = obs.get("pages") or []
        pages = [int(p) for p in pages if isinstance(p, (int, float)) or str(p).isdigit()]
        observations_propres.append({
            "text": texte,
            "pages": [p for p in pages if 1 <= p <= count],
            # Une observation est une lecture du modèle, pas un fait du
            # document : décochée par défaut.
            "included": False,
            "edited": False,
        })

    # Liste réconciliée construite dans le même appel que la lecture.
    #
    # Garde-fou : une note de consultation ou un résumé de sortie ne fait pas
    # foi sur les médicaments. Si AUCUN document de l'envoi n'est une source
    # (DSQ, séjour, ordonnance, profil), la liste est jetée et ses items
    # arrivent décochés — visibles, mais jamais versés d'office dans la note.
    roles = {doc["role"] for doc in documents}
    non_sources = {"consultation", "resume_discharge", "bilan", "imagerie"}
    # « autre » = rôle inconnu : on ne dégrade pas le comportement d'avant, on
    # n'applique le garde-fou que si TOUS les documents sont explicitement
    # d'un type qui ne fait pas foi sur les médicaments.
    source_medicaments = not (roles and roles <= non_sources)
    if not source_medicaments:
        for item in propres:
            if item["kind"] == "medications":
                item["included"] = False

    med_list = []
    connu = {item["id"] for item in propres if item["kind"] == "medications"}
    for entry in (payload.get("med_list") or []) if source_medicaments else []:
        if not isinstance(entry, dict):
            continue
        ligne = re.sub(r"\s+", " ", html.unescape(str(entry.get("line") or ""))).strip()
        if not ligne:
            continue
        sources = [str(s) for s in (entry.get("sources") or []) if str(s) in connu]
        med_list.append({
            # ``group`` reste une métadonnée de lecture : elle n'est PAS
            # transmise à la note, qui regroupe selon son gabarit.
            "group": re.sub(r"\s+", " ", str(entry.get("group") or "")).strip()[:60],
            "line": ligne,
            "sources": sources,
            # Dernière délivrance imprimée (DSQ) et statut de la colonne
            # « Statut » : des FAITS, portés jusqu'à la note. L'écart en jours
            # est calculé en code (main.py), jamais par le modèle.
            "last_fill": _date_iso(entry.get("last_fill")),
            "status": re.sub(r"\s+", " ", str(entry.get("status") or "")).strip()[:40],
            # Quantité délivrée et unités par jour : des nombres, jamais
            # une conclusion. 0 = non lisible.
            "qty": _nombre(entry.get("qty")),
            "units_per_day": _nombre(entry.get("units_per_day")),
            # L'unité d'arbitrage est désormais la LIGNE, pas l'item : c'est
            # elle qui entre dans la note, et une case la coche.
            "included": True,
        })

    med_list = _fusionner_cours_remplaces(med_list)

    return {
        "documents": documents,
        "items": propres,
        # Liste réconciliée : chaque ligne cite ses items d'origine. Une ligne
        # qui cite un item disparu (doublon fusionné, id inventé) reste
        # affichée — mieux vaut un médicament de trop, visible et éditable,
        # qu'un médicament perdu. Seules les sources connues servent à
        # appliquer les cases cochées du médecin.
        "med_list": med_list,
        "med_divergences": re.sub(
            r"\s+", " ", str(payload.get("med_divergences") or "")
        ).strip()[:600],
        "prescriber": _prescripteur(payload.get("prescriber")),
        "family_doctor": _prescripteur(payload.get("family_doctor")),
        "coverage": coverage,
        # Pages non rendues : affichées dans l'onglet, jamais bloquantes.
        "missing": manquantes,
        "unreadable": illisibles,
        "observations": observations_propres,
    }


def extract_documents(
    db: Session,
    consultation: Consultation,
    documents: Sequence[Document],
    language: str = "fr",
) -> Dict[str, object]:
    """
    Lit les documents en UN appel et renvoie la réponse structurée validée.

    Best-effort assumé côté appelant : ce qui a déjà été enregistré reste, et
    un échec ne doit jamais emporter le brouillon.
    """
    if not documents:
        raise ExtractionError("Aucun document à lire.")
    provider = llm.active_provider()
    if not capable(provider):
        raise ExtractionError(
            "Le fournisseur de modèle actif (« %s ») ne lit pas les documents. "
            "Choisissez Gemini (Vertex) dans le panneau pour utiliser les "
            "photos et les PDF." % provider
        )

    blobs: List[Tuple[bytes, str]] = []
    for doc in documents:
        try:
            with open(f"{settings.documents_dir}/{doc.filename}", "rb") as handle:
                blobs.append((handle.read(), doc.mime_type))
        except OSError as exc:
            raise ExtractionError(
                f"Document {doc.id} illisible sur le disque ({exc})."
            ) from exc

    # Nombre de pages réel du document : c'est lui que le modèle doit couvrir.
    # ``Document.pages`` vient du compte de pages du PDF (ou 1 pour une photo).
    pages_total = sum(max(1, int(d.pages or 1)) for d in documents)
    # La date de consultation sert à la liste réconciliée : un cours de sept
    # jours terminé avant cette date s'écrit « terminé le… ». La date du
    # dossier fait foi ; à défaut, celle du jour.
    date_consultation = str(getattr(consultation, "consultation_date", "") or "").strip()
    if not date_consultation:
        date_consultation = utcnow().date().isoformat()
    prompt = _prompt(pages_total, language, date_consultation)
    # Modèle RAPIDE pour la lecture : le modèle de rédaction (gemini-2.5-pro
    # sur l'instance) mettait 72 s sur un dossier de quatre pages, contre 15 s
    # ici, pour une lecture identique. Le réglage « Modèle rapide » du panneau
    # fait foi ; vide = le défaut livré.
    modele = (
        (llm.raw_fast_model("gemini") or "").strip()
        or settings.gemini_document_model
    )

    from google.genai import types

    client = llm.get_client("gemini")
    parts: List[object] = [
        types.Part.from_bytes(data=data, mime_type=mime) for data, mime in blobs
    ]
    # Budget de sortie PROPRE à l'extraction : une liste de médicaments de
    # douze lignes plus un bilan et un rapport produisent un JSON de plusieurs
    # milliers de jetons, et le plafond de la note (8 192) le tronquait — un
    # JSON coupé est illisible, donc une lecture perdue. Le raisonnement est
    # par ailleurs borné : lire une page est une tâche mécanique, le budget de
    # réflexion du panneau est réglé pour la rédaction clinique.
    plafond = max(int(settings.gemini_max_output_tokens), 16384)
    # Température 0 : une lecture est une transcription, pas une rédaction —
    # deux lectures du même DSQ doivent rendre la même liste. C'est le
    # furosémide à 30 mg un coup sur trois qui l'a fait passer à zéro.
    config_kwargs = dict(
        temperature=0.0,
        max_output_tokens=plafond,
        safety_settings=llm._safety_settings(),
        response_mime_type="application/json",
        # Sortie CONTRAINTE : le modèle ne peut plus produire un JSON
        # syntaxiquement invalide. C'était le vrai mode d'échec — pas la
        # troncature.
        response_schema=_SCHEMA,
    )
    try:
        # Réflexion BORNÉE, pas coupée — mais courtement bornée. Mesuré sur
        # le scan DSQ réel et le dossier de quatre pages :
        #   0 jeton    : 5,1 s / 39,1 s — et « HbAlc » au lieu de « HbA1c »
        #   256 jetons : 6,8 s / 21,8 s — tout juste
        #   1 024      : 11,8 s / 30,4 s — pas mieux
        # Un peu de réflexion paie (fidélité des unités, cas tordus) ; audelà
        # de 256, on paie sans rien gagner. Le panneau garde la main pour la
        # rédaction de la note, pas pour la lecture.
        config_kwargs["thinking_config"] = types.ThinkingConfig(
            thinking_budget=min(llm._gemini_thinking_budget(), 256)
        )
    except Exception:  # pragma: no cover - très défensif
        pass

    logger.info(
        "Extraction : %d entrée(s), modèle %s, %s",
        len(blobs), modele,
        ", ".join(f"{d.id}:{d.mime_type}" for d in documents),
    )
    try:
        try:
            response = client.models.generate_content(
                model=modele,
                contents=parts + [prompt],
                config=types.GenerateContentConfig(**config_kwargs),
            )
        except Exception as exc:
            # Certains modèles (gemini-3.5-flash) refusent thinking_budget :
            # c'est un réglage, pas une panne. On bascule sur thinking_level
            # BAS — sans quoi la réflexion par défaut mange le plafond de
            # sortie et le JSON est tronqué (constaté : MAX_TOKENS à 16k).
            if "thinking_config" not in config_kwargs or not llm._est_think_refusee_gemini(exc):
                raise
            logger.info(
                "Extraction : %s refuse thinking_budget — bascule sur "
                "thinking_level LOW.", modele,
            )
            config_kwargs["thinking_config"] = types.ThinkingConfig(
                thinking_level="LOW"
            )
            try:
                response = client.models.generate_content(
                    model=modele,
                    contents=parts + [prompt],
                    config=types.GenerateContentConfig(**config_kwargs),
                )
            except Exception as exc2:
                if not llm._est_think_refusee_gemini(exc2):
                    raise
                logger.info(
                    "Extraction : %s refuse aussi thinking_level — relance sans "
                    "réflexion.", modele,
                )
                config_kwargs.pop("thinking_config", None)
                response = client.models.generate_content(
                    model=modele,
                    contents=parts + [prompt],
                    config=types.GenerateContentConfig(**config_kwargs),
                )
    except Exception as exc:
        logger.exception("Extraction refusée par le fournisseur")
        raise ExtractionError(
            "Le modèle n'a pas pu lire les documents : %s" % exc
        ) from exc

    usage = llm._gemini_usage(getattr(response, "usage_metadata", None))
    candidats = getattr(response, "candidates", None) or []
    motif = str(getattr(candidats[0], "finish_reason", "") or "") if candidats else ""
    if "MAX_TOKENS" in motif:
        raise ExtractionError(
            "Lecture interrompue : le document produit plus de contenu que le "
            "modèle ne peut en rendre d'un coup. Envoyez-le en deux fois (les "
            "pages d'un même rapport peuvent rester ensemble)."
        )
    payload = _parse(getattr(response, "text", None) or "", motif)
    result = _normalize(payload, pages_total)
    result["model"] = modele
    result["usage"] = usage
    result["version"] = 1
    return result
