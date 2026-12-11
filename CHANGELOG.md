# Changelog

Changements livrés, entrées datées. À maintenir à chaque version publiée

## 2026-12-11 — Dictée : un renvoi local ne peut plus écraser le brouillon

*Après un rechargement pendant une dictée, le navigateur renvoie au serveur
les fragments restés dans IndexedDB. Leur texte s'ajoutait bien au brouillon,
mais l'onglet, lui, ne le recevait jamais : une mise en forme lancée ensuite
renvoyait sa copie — partielle — et le serveur l'écrivait par-dessus. Le
2026-12-11 sur `test.dictai.ca`, la fin d'un passage (l'impression et le plan)
a ainsi disparu du brouillon de la consultation 184 ; l'audio, lui, était
entier, et « Re-transcrire » a restitué le texte.*

- **L'onglet reprend la version du serveur.** Une fois les renvois terminés,
  le brouillon ouvert est relu (`GET /api/consultations/{id}`) et son
  transcript remplacé par la version durable. La copie de l'écran n'est plus
  jamais la source d'une mise en forme après un renvoi.
- **Les renvois se font dans l'ordre de la dictée.** `listSessions` rendait le
  plus récent en tête : plusieurs copies locales rejoignaient le brouillon à
  l'envers. Elles sont triées du plus ancien au plus récent.
- **Aucun geste pendant un renvoi.** `state.recovering` désactive
  l'enregistrement, l'import, « Mettre en forme » et l'ouverture d'un autre
  brouillon tant que le serveur reçoit des fragments — et la sauvegarde
  automatique n'y renvoie pas `raw_transcript` (le serveur l'écrit lui-même).
  Un onglet ne peut donc plus photographier un brouillon à moitié renvoyé.
- **Aucun renvoi vide qui se répète.** Une copie locale sans parole est
  retirée au lieu d'être rejouée à chaque rechargement.

## 2026-12-11 — Dictée : un passage muet n'arrête plus la transcription

*Un double clic sur « Enregistrer », un faux départ ou un micro coupé
laissait un passage de quelques dixièmes de seconde. À sa clôture, le serveur
répondait « aucune parole détectée », la file s'arrêtait et « Réessayer »
rejouait indéfiniment le même silence — le bouton « Mettre en forme » restait
désactivé, donc plus aucune note possible sans recharger la page.*

- **Refus métier distinct.** Les dix fournisseurs lèvent désormais
  `NoSpeechError` (sous-classe de `TranscriptionError`) quand l'audio ne
  contient aucune parole. `POST /api/dictation/{id}/finish` la renvoie en 422
  avec l'en-tête `X-ConsultAI-Error: no_speech` — le message reste affichable,
  le type décide du comportement. Un import ou une retranscription muette
  gardent leur traitement habituel.
- **Le passage est écarté, pas mis en échec.** Le navigateur reconnaît le
  code, annule la session serveur et retire l'audio local ; la file continue
  avec les passages suivants et `Mettre en forme` fonctionne. Les passages
  déjà transcrits ne sont pas touchés (un refus « aucune parole » ne survient
  que sur une session qui n'a produit aucune part). La reprise au démarrage
  (fragments restés dans le navigateur) applique le même sort : une copie
  locale muette est retirée au lieu d'être rejouée à chaque rechargement.
- **Micro muet toujours signalé.** Si le transcript est vide après l'écart,
  l'écran affiche « Passage ignoré : aucune parole détectée. Vérifiez le
  micro et le volume. » — le silence ne passe jamais inaperçu.
- **La raison d'un échec réel est visible.** La ligne d'état et le toast de
  « Mettre en forme » reprennent le message du serveur (« Échec de la
  transcription d'un passage : … ») au lieu du seul « échec » générique.

## 2026-12-11 — Documents : plus de première lecture, un aperçu des pages

*Envoyer un dossier déclenchait un appel Gemini par lot pour « lire » les
pages — alors qu'en mode pages la note ne s'en servait déjà plus : elle reçoit
le PDF. Cette lecture n'alimentait que l'onglet Documents (et l'audit), et elle
coûtait quelques dizaines de secondes à chaque envoi. Elle est retirée ; à la
place, l'onglet montre les pages et dit ce qu'on peut en savoir sans modèle.*

- **Aucun appel au modèle à l'envoi.** Le client n'appelle plus
  `/api/documents/{id}/extract` après le téléversement. Le PDF est enregistré,
  l'onglet s'ouvre, c'est tout. Le seul appel que le dossier provoque encore
  est la note, qui reçoit les pages — comme avant.
- **Un aperçu par page, généré localement.** Chaque page est une vignette
  tirée du JPEG déjà présent dans le PDF (ffmpeg, déjà dans l'image), avec ses
  dimensions. Un clic l'ouvre en grand. Une page sous 1 600 px de côté long est
  signalée **basse résolution** ; un PDF sans JPEG affiche **PDF texte** ou
  **aperçu indisponible** ; une vignette qui ne se décode pas affiche **aperçu
  impossible**. Le statut est un fait sur le fichier, jamais un verdict de
  lisibilité : c'est le clinicien qui regarde.
- **L'onglet ne fait plus de revue.** Les éléments extraits, les cases à
  cocher, la liste réconciliée, les observations, le type corrigeable et le
  bouton « Relire » disparaissent avec la lecture. Rien de tout cela n'entrait
  dans la note en mode pages — le PDF y entrait à la place.
- **En-têtes administratifs.** La consigne des pages livrée interdit
  désormais de recopier dans la note le nom du patient, sa date de naissance,
  son numéro d'assurance maladie, son adresse et son numéro de dossier ; le
  médecin de famille imprimé en tête reste la seule exception. Le texte reste
  éditable sous « Documents du dossier ».
- **Ce qui est supprimé avec la passe.** `app/extraction.py`, les routes
  `/api/documents/{id}/extract` et `/review`, le `PATCH` du type et du titre,
  la fusion des listes (`med_merged_json`), les réglages **Bilan : valeurs
  toujours retenues / à ne jamais retenir** (la liste vit désormais dans la
  consigne des pages) et le **Modèle de lecture des documents**
  (`*_model_fast`, `GEMINI_DOCUMENT_MODEL`).
- **Base de données.** Nouvelle colonne `documents.pages_json` (dimensions et
  aperçu des pages, calculée à l'envoi). Les colonnes de l'ancienne lecture
  (`extraction_json`, `extraction_version`, `extracted_at`, `kind`,
  `med_merged_json`) restent physiquement en place — un retour à l'image
  précédente doit démarrer — mais leur **contenu dérivé du patient est effacé
  au démarrage**.
- **Conséquences assumées.** La revue clinique ne reçoit plus de bloc de
  documents : elle relit la note seule (elle ne vérifiait pas la fidélité).
  « Validation », si elle est activée, ne voit pas les documents et peut
  signaler la liste de médicaments comme une invention — le panneau le dit.
  En mode texte (« Envoyer les pages à la note » désactivé), les documents
  n'entrent pas dans la note ; l'écran prévient avant de générer. La note en
  mode pages est inchangée.
- **Tests.** Les tests d'assemblage PDF et de consigne des pages restent ; les
  tests d'extraction, de couverture, de normalisation et de sélection du bilan
  sont retirés ; `inspect_pages` (dimensions, page basse résolution, PDF texte,
  PDF image non JPEG) est couvert.

## 2026-12-07 — Note : les pages vont au modèle jusqu'à 40 Mo, pas 15

*Le réglage « Envoyer les pages à la note » abandonnait les pages au-delà de
15 Mo et retombait sur le texte relu. Or les dossiers de cette clinique font
15 à 25 Mo : les plus gros — donc ceux où la liste de médicaments compte le
plus — étaient lus en texte, sans que rien ne le dise à l'écran.*

- **Plafond mesuré, pas documenté.** Sonde sur le Vertex de l'instance, même
  chemin que la note : 235 pages / 48,8 Mo passent, 24 pages / 51,2 Mo sont
  refusées en `400 INVALID_ARGUMENT`. C'est donc la **taille** de la requête
  qui tranche, pas le nombre de pages — et le vrai plafond est 50 Mio ; les
  20 Mo de la documentation qui avaient motivé « 15 Mo avec marge » valent
  pour l'API publique, pas pour Vertex.
- **`MAX_PAGES_INLINE` : 15 → 48 Mo**, et le budget des pages se **réduit de
  l'audio** quand la dictée part avec la note (`_documents_attachments` reçoit
  la part restante) : la limite porte sur la requête entière, un dossier de
  48 Mo avec 11 Mo de dictée serait parti en 400.
- **Un dossier trop lourd rétrécit au lieu de basculer en texte.** Au-delà du
  budget, `documents.shrink_to_fit` ré-encode les pages avec **ffmpeg**
  (déjà dans l'image, aucune dépendance ajoutée) : paliers (échelle 0,8 →
  0,5, qualité 4 → 8), jusqu'à tenir sous le budget. Mesuré sur 15 pages /
  19,4 Mo : 7,1 Mo en 3,2 s au premier palier, 3,2 Mo au dernier, et le modèle
  lit toujours les 15 pages. Fichiers d'origine intacts (réduction éphémère).
- **Plus de repli sur le texte relu.** Si même le dernier palier ne tient pas
  (PDF sans JPEG à ré-encoder, ou dossier énorme), la génération est refusée
  avant l'appel (413, avec le nombre de documents, le poids des pages et celui
  de l'audio) : une note bâtie sur le texte n'est pas la même note — mise en
  page, doublons d'ordonnances, colonne « Dernière délivrance » — et rien à
  l'écran ne le disait.
- Conséquence pour la passe de lecture : sur un dossier d'un seul document,
  les pages partent maintenant à la note — la lecture des documents ne sert
  plus qu'à l'onglet Documents.

## 2026-12-07 — Documents : un lot trop lourd se resserre, il ne casse plus

*Un téléphone récent produit des pages de 2 à 3 Mo : quinze prises atteignaient
la limite d'envoi, et le lot entier échouait en 413 après le téléversement —
« Document trop volumineux », alors que rien n'était trop gros sur l'appareil.
Un cas plus silencieux existait aussi : quand le décodeur rapide du navigateur
refusait une image de 48 Mpx, l'original partait tel quel au serveur.*

- **Le poids du lot s'affiche** dans la barre des prises (« 18 page(s) ·
  24 Mo ») : c'est lui qui décide si l'envoi passe, et il n'était visible nulle
  part avant le clic.
- **Réencodage avant l'envoi**, seulement quand le lot dépasse
  `MAX_DOCUMENT_MB` (transmis par `/api/config`) : page par page, d'abord la
  qualité (0,75 puis 0,66), ensuite la résolution (2560, 2304, plancher
  2048 px). Les paliers commencent par la qualité parce qu'un petit caractère
  de posologie se perd plus vite en résolution qu'en compression. Un lot
  ordinaire garde ses 3072 px à 0,85 ; un dossier de vingt pages tient
  maintenant sous la limite.
- **Refus avant le téléversement** quand même le plancher ne suffit pas :
  message avec le nombre de pages et le poids à retirer, au lieu du 413 du
  serveur après l'attente. Les prises restent dans IndexedDB.
- **Repli de décodage par `<img>`** : `createImageBitmap` échoue sur les
  images très grandes (48 Mpx et plus, surtout sur un téléphone) et sur les
  formats qu'il ignore (HEIC hors Safari). Dans ce cas l'original partait au
  serveur — deux clichés suffisaient à tout faire échouer. Le repli décode,
  applique l'EXIF et redimensionne comme la voie rapide. Une photo que le
  navigateur ne sait vraiment pas décoder est **nommée** — à la prise de vue,
  ou à l'envoi pour une prise déjà en file.
- **Toiles libérées** : chaque canvas est vidé après encodage (3072 px garde
  ~28 Mo de pixels) ; trois photos suffisaient sinon à faire tomber un
  téléphone d'entrée de gamme.

## 2026-12-07 — Documents : ce qu'on relève d'un côté, le statut de l'autre

*La consigne des pages avait perdu, en gagnant une liste de contenu, les deux
règles qui empêchaient un document de remplir l'Impression et de présenter un
diagnostic lu comme actif. Et le bilan n'y était pas décrit du tout : le modèle
gardait ce qu'il jugeait « marqué », TIBC compris, ou n'en gardait rien.*

- **Deux textes, deux rôles.** La consigne éditable sous « Documents du dossier »
  dit **ce qui se relève et dans quelle rubrique** — médecin de famille,
  antécédents datés, histoire sociale, `Investigation / Laboratoires` et
  `Imagerie`. Le **statut** (un document ne remplit jamais l'Impression ni le
  Plan, un diagnostic lu est un problème connu et daté, l'HMA reste la rencontre
  du jour, la dictée l'emporte en cas de divergence) vit dans le paragraphe de
  cadrage de `app/llm.py` : il vaut désormais dans les **deux** modes, pages
  jointes comme bloc de texte relu.
- **Le bilan : liste fermée par défaut, puis jugement.** Une ligne par analyte
  **et par date**. Écrites toujours : les analyses de `labs_always_include`
  (formule sanguine, ions, fonction rénale, calcium, albumine, TSH, B12, HbA1c,
  syphilis, VIH, urine, cultures). Les autres seulement si l'écart à la
  référence pèse cliniquement — le drapeau du laboratoire ne verse plus rien à
  lui seul (`_inclus_par_defaut`) : un TIBC à la limite est marqué et n'apprend
  rien. `labs_always_exclude` garde le dernier mot.
- **Pas de ligne de synthèse.** « Reste du bilan sans particularité » et
  « bilan normal » sont interdits : une valeur non citée est simplement absente.
  C'est une omission, pas une affirmation sur ce qu'on n'a pas relevé.
- **Clinique à défaut de médecin.** Aucun médecin nommé sur la page → la
  clinique GAP remplit le champ du médecin de famille, mention « (GAP) »
  comprise, et le bloc le dit (`_documents_context`) pour que la note ne la
  présente jamais comme un médecin.
- **Alias d'analytes** (`phosphate`, `magnésium`, `HbA1c`, `urine`, `culture`) :
  sans eux, la liste du médecin ne reconnaissait ni PO4, ni Mg, ni une analyse
  d'urine imprimée « ECBU ».
- **Tests** : `tests/test_family_doctor_prompt.py` vérifie que le bloc des pages
  ne porte plus le statut, que le cadrage système le porte dans les deux modes,
  et que le drapeau ne suffit plus à verser un résultat.

## 2026-11-25 — « Texte simple » : les médicaments restent une liste, sans colonnes

*Le bouton « Texte simple » avait hérité du rendu en deux colonnes de la
rubrique Médicaments. Collé dans un champ qui n'aligne rien, ce rendu perd sa
seconde colonne et brouille l'ordre de lecture : une liste de puces se lit
toujours, des colonnes non.*

- **Liste des médicaments linéaire** (`markdownToPlainText`) : les puces de la
  rubrique « Médicaments » sortent une par ligne, dans l'ordre du modèle, sans
  rembourrage ni espaces insécables. Le bouton « Aligné » conserve, lui, les
  deux colonnes.
- **Tableaux de médicaments** (« | Médicaments || ») : même traitement — une
  puce par cellule pour une grille (lecture colonne par colonne, ordre du
  gabarit) ou par rangée quand les colonnes sont des champs liés par « : ».
- **Autres tableaux inchangés** : les résultats d'investigation gardent leur
  alignement ASCII dans « Texte simple ».

## 2026-11-25 — La consigne des pages jointes se règle dans le panneau

*Les règles de lecture des documents photographiés vivaient dans `app/llm.py` :
quarante lignes de texte, en français et en anglais, qu'aucun réglage ne
montrait. On les voyait à l'œuvre sans pouvoir les corriger.*

- **Nouvelle section « Documents du dossier »** dans l'onglet Note : deux
  consignes (`documents_prompt_fr` / `documents_prompt_en`), une par langue,
  comme la consigne générale. La langue du gabarit décide de la version
  employée ; vider le champ rétablit le texte livré.
- **Défauts inchangés** : le texte est recopié à l'identique de `app/llm.py`
  vers `app/default_prompts.py` (2 016 caractères en français, 1 898 en
  anglais). Tant que le champ n'est pas modifié, la requête envoyée au modèle
  est la même qu'avant.
- **Seul le mode pages est concerné** (« Envoyer les pages à la note ») : le
  bloc de texte relu garde sa propre introduction, plus courte, parce qu'il ne
  transporte pas la page mais une lecture déjà réconciliée.
- **Test de non-régression** : `tests/test_family_doctor_prompt.py` vérifie que
  le texte réglé est bien celui qui part, et que les défauts restent sous le
  plafond de taille.

## 2026-11-24 — Pages jointes : le statut des documents se règle dans la consigne, pas en la démentant

*Une note bâtie sur un DSQ donnait « Amitriptyline 10 mg po hs » là où la
posologie imprimée dit un demi-comprimé de 10 mg — 5 mg. Le prompt des pages
s'allongeait d'une exception à chaque erreur : 3 090 caractères pour 8 règles,
et la dernière ajoutée n'avait rien corrigé.*

- **La consigne système délimite la règle, une fois.** Quand des pages
  accompagnent la requête, elle porte un dernier paragraphe : les documents du
  dossier font partie des sources, et « ce qui ne figure pas dans la dictée est
  retiré » s'entend de la dictée ET des documents. C'est ce paragraphe qui
  remplace les trois démentis que le message utilisateur devait répéter.
- **Le bloc des pages est ramené de 3 090 à 2 016 caractères** : en-tête du
  médecin de famille, règle d'Impression/Plan, et les huit règles de lecture
  du DSQ, sans les rappels de provenance. Le message utilisateur passe de
  8 905 à 7 831 caractères (12 431 jetons au total, contre 12 564).
- **La dose écrite est celle PRISE** : la fraction ou le nombre pris multiplie
  la force du comprimé, les unités prises ensemble s'additionnent, et la
  posologie imprimée fait foi sur la dose comme sur la voie.
- Vérifié sur la même page, même gabarit, même dictée : « Amitriptyline 5 mg
  po HS » (au lieu de 10 mg), « Duloxetine 90 mg po die (1x 60 mg + 1x
  30 mg) » (au lieu de 60 mg), et le champ du médecin de famille rempli depuis
  l'en-tête imprimé, sans aucune donnée venue de la lecture.
- Test de non-régression : `tests/test_family_doctor_prompt.py` — cadre
  présent avec les documents, absent sans eux, placé en dernier, et bloc de
  pages plafonné à 2 300 caractères.

## 2026-11-24 — Médecin de famille : la note le lit sur la page, pas dans la lecture

*Le DSQ imprime le médecin de famille, et la note le perdait : le champ du
gabarit disparaissait du document. Sur les brouillons récents, 5 notes sur 6
bâties sur un DSQ n'avaient pas le nom.*

- **La génération ne dépend pas de la lecture des documents.** En mode
  « Envoyer les pages à la note », la consigne dit de lire l'en-tête imprimé et
  d'en tirer le médecin de famille et son numéro de pratique. Elle ne transporte
  aucune valeur : que la lecture des documents ait tourné, échoué ou jamais eu
  lieu, la page suffit — c'était précisément le défaut, une note privée de son
  en-tête parce qu'une passe AMONT n'avait pas fourni le nom.
- En mode texte (pages non envoyées), le médecin connu de la lecture accompagne
  le bloc de documents comme avant : là, ce bloc EST la lecture, il n'y a pas
  d'autre source.
- La consigne désigne le champ **par sa fonction** et ne donne **aucun libellé
  d'exemple** — un exemple est une donnée que le modèle peut recopier sans
  qu'on puisse la repérer.
- Si la dictée nomme explicitement un autre médecin de famille, la dictée
  l'emporte : un seul nom, jamais deux.
- Même nettoyage des valeurs illustratives voisines (« Non renouvelés :
  cyclobenzaprine (2025-10-02) », « En attente de délivrance : polyéthylène
  glycol 3350 », « pour 7 jours », « terminé le 22 juin 2026 ») au profit de la
  règle de forme. Les noms de colonnes du DSQ et ses statuts restent : ce sont
  des faits du document, pas des exemples.
- Test de non-régression : `tests/test_family_doctor_prompt.py` (consigne
  présente avec les pages, absente en mode texte, sans valeur d'exemple, et
  aucun paramètre d'en-tête à la génération).

## 2026-11-23 — Documents : « Mettre en forme » ne réclame plus de dictée en mode pages

*Une consultation bâtie sur un PDF — 12 pages de CT et d'angioscan — refusait
de partir : « La transcription est vide : rien à mettre en forme », alors que
la note avait tout ce qu'il fallait.*

- **Mode « Envoyer les pages à la note »** : les pages jointes comptent
  désormais comme source au même titre que la dictée, l'audio ou le bloc de
  texte relu. Le garde-fou de génération ne regarde plus seulement
  `documents_block`, vidé par construction dans ce mode — le PDF partait bien
  au modèle, mais l'appel était refusé avant.
- Les pages ne comptent que pour un fournisseur qui sait les lire (Gemini) :
  avec un autre fournisseur, elles ne partent pas et la génération reste
  refusée quand il n'y a rien d'autre.
- Côté écran, « Mettre en forme » s'active sur la seule présence d'un document
  quand ce mode est effectif (`llm_note_pages` dans `/api/config`) : plus de
  message « cochez des éléments de documents » alors que rien ne se coche.

## 2026-11-20 — Documents : la liste se lit, et le scan ne fournit que des antécédents

*Un DSQ photographié était recopié ligne par ligne : « En att » passait pour un
médicament courant, une délivrance ancienne pour un traitement actif, et les
diagnostics d'une vieille consultation atterrissaient dans l'Impression — ou
devenaient des maladies révolues.*

- **Pages envoyées à la note** (`gemini_note_pages`) : le message qui les
  accompagne porte maintenant les règles de lecture d'un DSQ — seule la colonne
  « Dernière délivrance » fait date (« Ord. » n'est ni un début ni un arrêt),
  « En att » n'est ni un médicament courant ni un arrêt, deux lignes du même
  médicament n'en font qu'une, une ligne qui n'est plus couverte s'écrit en une
  phrase « Non renouvelés : … (date) », un cours avec sa fin imprimée est
  terminé, et plusieurs listes se tranchent par la date.
- **Un document du dossier ne remplit jamais l'Impression ni le Plan** : il
  décrit ce qui précède la rencontre. Un diagnostic qui y est imprimé est un
  problème CONNU — aux antécédents, au présent et daté, jamais « résolu »,
  « guéri » ni « antécédent de » quand le document ne le dit pas. L'ancienneté
  du document ne le rend jamais résolu.
- **En-tête du DSQ** : le médecin de famille et son numéro de pratique sont
  recueillis comme tels (`family_doctor`) ; une clinique GAP imprimée en plus
  reste une clinique (`prescriber`, type `clinique`) et n'évince plus le médecin
  nommé.
- Consigne générale FR de l'instance de test remise au défaut livré : le
  paragraphe « noms déformés » n'y figure plus deux fois, et la règle « aucun
  changement purement typographique signalé » est rétablie.

## 2026-11-20 — Brouillons : le vert clair signale une ligne vraiment vide

*Deux brouillons du même gabarit se ressemblent trait pour trait dans « Mes
brouillons ». Ouvrir celui de la veille et y dicter une consultation entière
ne se voit qu'après coup.*

- La liste porte désormais `is_empty`, décidé par le serveur : statut
  **`brouillon`**, et **ni audio, ni document, ni texte**. Une seule règle,
  calculée en deux compteurs groupés pour toute la page.
- Ces lignes s'affichent sur un **fond vert clair** ; le survol est neutralisé
  pour que la couleur reste lisible. « Abandonnée » garde son rouge pâle.
  Infobulle : « Brouillon vide — ni audio, ni document, ni texte ».
- Un brouillon qui a reçu ne serait-ce qu'un PDF, quelques secondes d'audio ou
  un texte reste sur le fond normal.
- Le même vert couvre les **deux panneaux** (Dictée et Note) tant que la note
  ouverte est vide. C'est là qu'il sert : « + nouvelle » ne crée pas de
  brouillon — celui-ci n'existe qu'au premier fragment, document ou
  caractère —, donc la liste ne peut pas le montrer. L'espace de travail est
  vert dès l'ouverture et le reste jusqu'au premier contenu : plus de dictée
  lancée dans la note de la veille.
- Les deux panneaux et non le seul panneau Note : sur mobile, un seul est
  visible à la fois et c'est **Dictée** qui s'ouvre par défaut — teinter la
  note ne montrait rien au moment de lancer l'enregistrement.

## 2026-11-19 — Dictée : un fragment manquant ne bloque plus la suite

*Le serveur n'accepte qu'une suite continue de numéros ; le client réessayait
le même numéro indéfiniment. Un seul trou arrêtait la dictée entière — 361
tentatives en 14 minutes sur la session du matin — puis la session était
ramassée comme abandonnée et le client bouclait sur des 404.*

- **409** : le client lit `X-Expected-Seq`, retire de la file les fragments
  déjà reçus et **renumérote** le reste à partir du numéro attendu. L'audio ne
  change pas, seule sa place dans la suite — le serveur concatène dans l'ordre
  d'arrivée.
- **404** : session disparue côté serveur → ouverture d'une session neuve et
  renvoi de la file depuis zéro, au lieu de boucler.
- Les erreurs HTTP portent désormais leur statut et le numéro attendu :
  `api()` les transmettait en texte seul, et l'appelant ne pouvait rien décider.

## 2026-11-19 — Note : les pages du dossier peuvent remplacer le texte relu

*Essai grandeur nature : le modèle de rédaction reçoit le PDF, pas la liste
réconciliée. L'arbitrage se fait à la relecture de la note.*

- **Réglage « Envoyer les pages à la note »** (Gemini seulement, panneau →
  Note, désactivé par défaut) : les documents de la consultation sont joints
  tels quels à la génération, et le bloc de texte n'est plus construit — ni
  liste relue, ni médecin de famille, ni écarts.
- Le modèle voit ce que la page imprime : deux ordonnances du même médicament,
  la colonne « Dernière délivrance », les dosages tels qu'écrits.
- **Repli** : fournisseur incapable de lire un PDF, ou plus de 15 Mo de pages
  → retour au bloc de texte relu, journalisé.
- Coût : chaque régénération renvoie les pages (~250 jetons par page) —
  mesuré sur le dossier du 2026-11-18 : 10 713 jetons de prompt au lieu
  d'environ 9 000.

## 2026-11-18 — Documents : une ligne non délivrée n'est plus un médicament courant

*Le DSQ date chaque ligne ; la note les présentait toutes comme actuelles.
Cyclobenzaprine, délivrée 406 jours plus tôt en 14 comprimés, figurait entre
l'apixaban et le pantoprazole.*

- **Dernière délivrance et statut lus** : `last_fill` et `status` par ligne de
  `med_list`, repris des colonnes « Dernière délivrance » et « Statut » du DSQ.
  Le délai est calculé en code contre la date du document, jamais par le
  modèle.
- **Au-delà de 180 jours**, ou dès qu'un statut d'arrêt est imprimé (« Cessé »,
  « Refusé »), la ligne sort de la liste courante : la note l'écrit en une
  phrase juste après la liste — « Non renouvelés : cyclobenzaprine
  (2025-10-02), dimenhydrinate (2025-12-17) ». Aucun jugement : « cessé » ne
  s'écrit jamais à la place de la date.
- **Onglet Documents** : le délai s'affiche sous la ligne, en ambre quand il
  dépasse le seuil.
- **« En att » n'est pas un arrêt** : un statut imprimé ne pèse jamais contre une délivrance récente. Vitamine D3 et B12, servies le 05/11 avec un renouvellement demandé le 11/11, s'étaient retrouvées « non renouvelées ». Une ligne « En att » sans délivrance récente rejoint désormais une phrase distincte : « En attente de délivrance ».
- **Couverture, pas un seuil** : la quantité délivrée et les unités par jour sont lues, et le code calcule les jours de couverture. Sertraline (11 comprimés à 1 par jour, délivrée il y a 166 jours) sort de la liste courante ; un seuil fixe de 180 jours la laissait passer.
- **Ordonnance remplacée** : deux lignes de la même molécule sont tranchées par la date de dernière délivrance — furosémide 20 mg du 09/11 et « ½ en plus du 20 mg » du 2025-11-30 donnent 20 mg, pas 30 ni 50. Un « terminé le » inventé sur la vieille ligne est retiré.
- **Produit combiné** : les deux valeurs se gardent (sacubitril/valsartan 39/36 mg, jamais 39 mg seul).
- **Dose doublée, règle renforcée** : « 1 co 2 fois par jour » de 75 mg
  sortait `150 mg po bid` sur quatre lectures consécutives (apixaban 5 mg →
  10 mg sur l'une d'elles). La règle dit maintenant que la fréquence ne
  multiplie jamais la dose et que « ½ comprimé » de 10 mg donne 5 mg. Vérifié
  sur deux lectures : 75 mg po bid, 5 mg po bid.

## 2026-11-16 — Documents seuls : la note se génère sans dictée

*La revue du dossier précède la dictée : les photos et PDF lus, il fallait
encore dicter pour activer « Mettre en forme ». Les éléments cochés suffisent
désormais.*

- « Mettre en forme » s'active dès qu'au moins un élément de document est
  coché (médicament, résultat, imagerie, observation), même sans transcription
  ni audio.
- Le serveur recevait déjà les documents seuls ; seul le bouton les ignorait.
- Le message « rien à mettre en forme » mentionne les documents, et la note
  générée depuis les documents ne recopie pas la mention de reconnaissance
  vocale du gabarit.

## 2026-11-16 — Documents : une page lue sans élément n'est plus « rien d'exploitable »

*Les pages 3 et 9 d'un PDF de 12 pages s'affichaient en ambre « rien
d'exploitable — vérifier la photo » alors que le modèle les avait lues : la
page 3 reprenait des doublons de venlafaxine, la page 9 portait la conclusion
de l'angioscan.*

- Une page présente dans `coverage` mais sans élément affiche désormais son
  type et « (0) », avec l'infobulle « page lue — aucun élément extrait » (ou
  la note du modèle). L'alerte ambre reste réservée aux pages illisibles ou
  non rendues.
- Le prompt d'extraction exige une note pour une page lue sans élément
  (continuation, doublons, page de garde) et la conclusion complète d'un
  rapport d'imagerie, même imprimée sur la dernière page.

## 2026-11-16 — Dictée : un seul bouton, la pause clôt le passage

*Le mode dictaphone parti, la barre d'outils restait un mini-lecteur média :
Enregistrer, Pause/Reprendre, Terminer, Arrêter. Il ne reste qu'un bouton, et
la transcription se poursuit en arrière-plan pendant que le médecin continue
de dicter.*

- **Un seul contrôle** : `Enregistrer` / `Pause` / `Reprendre`. Aucun bouton
  « Terminer » ni « Arrêter sans envoyer » ; quitter pendant une dictée la
  laisse simplement devenir abandonnée.
- **La pause clôt le passage après 3 s** : reprendre avant continue le même
  passage ; après, le passage est mis en file et un nouveau démarre. La
  transcription du passage précédent rattrape pendant la dictée du suivant.
- **File ordonnée** : un seul passage est transcrit à la fois, dans l'ordre,
  pour que le transcript et le brouillon restent alignés. Un passage qui
  démarre derrière un autre enregistre localement puis rattrape en direct.
- **« Mettre en forme » bloque la dictée** : il clôt le passage actif, attend
  la fin de la file, puis génère. Le bouton principal est désactivé ; seul un
  nouveau clic sur « Mettre en forme » relance la génération.
- **Enregistrements séparés** : chaque passage clôturé devient un
  enregistrement distinct dans la liste ; la durée du brouillon reste la
  somme des passages.
- **Échec** : la file s'arrête sur le passage en échec et un bouton
  « Réessayer » apparaît dans la ligne d'état ; la dictée peut continuer.

## 2026-11-16 — Retrait du mode dictaphone

*Le calque plein écran « téléphone retourné » est retiré de l'instance de
test : l'enregistrement se fait uniquement par la barre d'outils habituelle.*

- Suppression du bouton « Mode retourné » de la barre d'outils et du calque
  plein écran (gros bouton, minuteur, waveform, carnet de transcription,
  pilule « Quitter », bouton Terminer).
- Suppression des modes Toucher / Maintenir (push-to-talk), du réglage
  mémorisé `consultai.dictaphoneMode` et des clics mécaniques de
  démarrage / pause / arrêt qui accompagnaient le calque.
- Aucun changement de données : les dictées existantes restent intactes.

## 2026-11-13 — Documents : les pages illisibles sont nommées

*Cinq pages déclarées floues par le modèle ne se voyaient nulle part : la
lecture semblait complète alors qu'elle sautait la moitié du document.*

- L'onglet Documents affiche « Pages illisibles : 5, 6, 8, 9, 10 —
  reprenez-les », et page par page « Page 5 — illisible » avec la raison
  donnée par le modèle (« floue »).
- Une page illisible n'échoue pas : le reste du document reste utilisable,
  mais la reprise saute aux yeux.

## 2026-11-13 — Documents : la photo est prise à l'instant de l'appui

*Cinq pages sur dix sont revenues filées alors que l'aperçu était net : la
capture partait après l'appui, quand le téléphone bougeait déjà.*

- **Android : l'image vient du flux** (canvas) au moment de l'appui, et non de
  `ImageCapture.takePhoto()`, qui reconfigure la caméra et déclenche 300 à
  800 ms plus tard — le temps de passer à la page suivante.
- **Voile blanc** à chaque prise : sans retour immédiat, on croit que l'appui
  n'a pas pris et on bouge.
- **Aperçu demandé en 4:3** (4032×3024) plutôt qu'en 16:9 : une page y tient
  en entier, sans bandes.
- **Safari et ordinateur inchangés** : `takePhoto()` y reste la voie native,
  avec le canvas en repli.

## 2026-11-13 — Documents : choix de l'objectif de la caméra

*Sur Android, l'aperçu ouvrait l'ultra grand-angle : une page photographiée y
perdait de sa netteté, et rien ne permettait d'en changer.*

- **Sélecteur d'objectif** dans l'aperçu de prise de vue : « Objectif 1/2 ».
  Un appui passe à la lentille suivante ; le choix est mémorisé dans le
  navigateur et repris à l'ouverture suivante.
- **Grand-angle principal par défaut** : Chrome sur Android expose chaque
  lentille arrière comme une caméra et, avec `facingMode: environment`, ouvre
  souvent `camera2 2` (ultra grand-angle) plutôt que `camera2 0`. L'application
  demande désormais explicitement le principal au premier usage.
- **Aucun changement sur iOS ni sur ordinateur** : le bouton n'apparaît que si
  l'appareil expose plusieurs objectifs arrière, et la bascule automatique est
  réservée aux appareils qui numérotent leurs lentilles (`camera2 N`).

## 2026-11-13 — Consigne générale : registre québécois, abréviations, pas de nom de patient

*Les notes gagnent en densité et perdent le ton littéraire. Aucun contenu dicté
n'est retiré : les règles visent la prose que le modèle ajoute.*

- **Observation plutôt qu'interprétation** : comportement observable et verbatim
  (« a les larmes aux yeux, soupire et dit : “Je ne suis plus capable” ») plutôt
  que l'émotion déduite ; un jugement dicté par le médecin reste intact.
- **Constat cognitif ancré** dans l'exemple dicté, jamais dans une formule
  vague (« troubles de mémoire notables »).
- **Conflit et refus en prose neutre** : déclencheur, réaction exacte,
  intervention, résultat ; aucun qualificatif sans le comportement qui le montre.
- **Vocabulaire du réseau** : TNC, SCPD, proche aidant, milieu de vie (RPA, RI,
  RTF, CHSLD) — un diagnostic nommé reste écrit au long.
- **Abréviations obligatoires** (§ 2.5 réécrit) : tout terme qui a une
  abréviation usuelle s'écrit abrégé (Pt, MID, FSC, Ca, Creat, Bili, B12, TNC,
  SCPD, DB type 2…), sauf ambiguïté (« MI » seul) ou diagnostic nommé.
- **Le nom du patient ne figure jamais** dans la note : l'exemple de la règle
  d'ellipse du sujet l'enseignait (« M. Bouchard ») et est réécrit.
- **Régression corrigée le même jour** : la réécriture de la règle d'ellipse avait fait disparaître l'interdiction testable (« ne commence pas deux phrases consécutives par il/elle »), remplacée par « poursuis en segments sans pronom ». Les notes se sont remises à répéter le pronom (8 paires consécutives sur la note 85). L'interdiction est rétablie, avec un exemple de conversion dans la vérification finale.
- **Ellipse du sujet, contrôle mécanique** : la vérification finale demande de *compter* les phrases qui commencent par « il » ou « elle » (aucune, sauf la première d'une rubrique) et donne trois conversions mot pour mot, avec la liste des tournures impersonnelles à ne pas toucher. Mesuré sur quatre générations du même dossier : 12 → 1 à 4 phrases fautives.
- Coût : +3 163 caractères (~904 jetons) sur la consigne générale (20 642 → 23 805).

## 2026-11-13 — Documents : le rôle et la date décident, pas le titre

*Un DSQ et une note de consultation se ressemblent pour le modèle : tous deux
parlent de médicaments. Ce qui les distingue, c'est ce qu'ils SONT et la date
qu'ils portent.*

- **`role` et `date` par document** : DSQ, séjour en cours, ordonnance active,
  profil pharmacologique, consultation, résumé de sortie, bilan, imagerie. La
  date du document tranche la fusion.
- **Seuls les documents qui font foi donnent une liste** : une consultation ou
  un résumé de sortie ne produit plus de `med_list`, et ses médicaments
  arrivent décochés. C'est ce qui avait fait disparaître la liste du
  2026-11-12 (une note d'une ligne retenue comme référence).
- **Antécédents** : dans une consultation ou un résumé de sortie, les
  diagnostics de l'impression deviennent des antécédents ; le plan et les
  recommandations n'en sont pas.
- **Médecin de famille résolu une fois** : médecin nommé > clinique « (GAP) » ;
  champ « MDF : » explicite > en-tête du DSQ ; à rang égal, document le plus
  récent. Un médecin privé nommé dans une vieille consultation n'est plus
  effacé par un DSQ qui n'imprime qu'une clinique.
- **Fusion par date** : la liste la plus récente est la référence, et le code
  vérifie la comparaison — le modèle n'écrit que les écarts.

## 2026-11-13 — Documents : prise de vue multiple dans l'application

*Le sélecteur de fichiers du système ne peut pas garder la caméra ouverte :
iOS la referme après chaque photo, Android redemande à chaque fois quelle
application employer. La prise de vue se fait maintenant dans l'application.*

- **Aperçu caméra intégré** (`getUserMedia`) : un seul flux, autant de prises
  qu'on veut, chacune ajoutée à la file d'attente ; une croix retire une prise
  pour la reprendre.
- **`ImageCapture.takePhoto()`** quand il existe (Safari 18.4+, Chrome 60+),
  sinon une image du flux dessinée dans un canvas — même résultat, un peu moins
  fidèle.
- **`capture="environment"` retiré** du champ de fichier : c'est lui qui
  ouvrait l'application caméra du système et provoquait le choix d'application
  sur Android. Le champ reste le chemin de secours et l'import de PDF.
- **Écran maintenu allumé** pendant la prise de vue (`wakeLock`), flux coupé
  dès que l'application passe en arrière-plan.

## 2026-11-11 — Revue clinique : un appel séparé, sans audio

*L'audit factuel dit « ceci n'est pas dans l'audio ». Il ne dit pas « ceci
mérite votre attention ». La revue clinique ajoute cette seconde lecture —
interactions médicamenteuses et pistes à évaluer.*

- **Revue clinique** (nouveau réglage `clinical_review_enabled`, désactivé par
  défaut) : relit la note en clinicien et signale les **interactions
  médicamenteuses** et les **éléments à considérer** absents de la note
  (diagnostic différentiel non évoqué, bilan manquant, risque pour l'aidant,
  autonomie surestimée). Chaque élément est préfixé `[note]` ou `[document]`
  selon sa provenance et formulé comme une **piste à évaluer** — jamais comme
  une conclusion.
- **Réglage du bruit (2026-11-11, après la première note réelle)** : la
  première version rendait 10 éléments et ~400 mots pour un seul patient, avec
  un même problème compté trois fois et des rappels de gériatrie de base. Le
  lecteur est un gériatre : il connaît son métier. Quatre corrections :
  - **plafond de 5 éléments AU TOTAL** (3 interactions au plus, les
    considérations remplissent le reste) — appliqué côté serveur, pas seulement
    dans la consigne, un modèle bavard ignorant la limite ;
  - **trois conditions obligatoires** pour signaler : spécifique à ce patient,
    non déjà tranché par le Plan ou l'Impression, et cela changerait la
    conduite aujourd'hui ou avant le congé ;
  - **une phrase de 25 mots maximum**, constat puis action, sans question
    rhétorique ni explication de cours ;
  - **mécanisme exigé** pour une interaction (QT, saignement, sédation
    cumulative, accumulation rénale, hyponatrémie…) : une association seulement
    « plausible » n'est pas signalée — c'est ce qui produisait le faux positif
    « hydromorphone + insuffisance rénale » alors que l'hydromorphone est
    justement le choix sûr à ClCr 54.
  Résultat sur la même note : 10 éléments / 397 mots → **5 éléments / 122
  mots**, sans perte de contenu utile (et un nouveau constat : congé annoncé
  alors que la chirurgie plastique est en attente).
- **Cadrage « consultant » (2026-11-11)** : le lecteur est un médecin
  CONSULTANT — il donne un avis, un autre médecin assure les soins courants.
  Tout ce qui relève de l'équipe traitante (prescrire un bilan, décider une
  transfusion, planifier une chirurgie, organiser un congé, ajuster un
  antihypertenseur pour la cible) est explicitement **hors périmètre** : la
  revue ne le signale plus, même si c'est pertinent pour le patient. Le test
  imposé au modèle : *un gériatre consultant changerait-il son évaluation, sa
  recommandation, ou sa conversation avec la famille ?* Restent dans le
  périmètre le jugement gériatrique — pertinence et déprescription des
  médicaments, chute et delirium, cognition et capacité, fragilité, nutrition,
  objectifs de soins, soutien de l'aidant, et les risques gériatriques d'une
  transition de soins (non sa logistique).
- **Ton de pair (2026-11-11)** : la revue a écrit « L'affirmation « pas de
  notion de trouble cognitif » est insuffisante après un delirium ; une
  évaluation cognitive formelle est indiquée » — condescendant, et en
  contradiction avec une décision pourtant écrite au Plan (« je n'ai pas
  d'investigation supplémentaire à faire »). Deux corrections :
  - une phrase à la **première personne** dans la note (« je n'ai pas de
    notion de… », « je n'ai pas d'investigation à faire ») est traitée comme
    une décision réfléchie, jamais comme un oubli : on ne la contredit pas et
    on ne la qualifie jamais d'insuffisante ;
  - **registre de pair** imposé : aucune formule qui juge le travail du
    clinicien (« insuffisant », « incorrect », « il faut », « est indiqué »,
    « devrait »). On propose (« à considérer », « à discuter », « pourrait être
    envisagé ») ; si l'élément revient sur un choix déjà écrit, on le reconnaît
    d'abord ou on s'abstient.
  Vérifié sur trois passes consécutives de la même note : aucun terme de
  jugement, et l'élément condescendant ne revient plus.
- **Appel SÉPARÉ, sans audio** : la note et les documents suffisent à un regard
  clinique, l'audio ne servant qu'à vérifier la fidélité. Mesuré sur une
  consultation réelle : ~1 400 jetons de prompt et 21-26 s, contre ~9 500
  jetons si l'audio était renvoyé. **Indépendante de « Validation »**.
- **Deux approches mesurées puis écartées** (A/B hors application, 2026-11-11) :
  - *dans l'appel de génération* : la revue hérite de la posture « n'invente
    rien » de la mise en forme et rend des listes vides — 0 interaction sur une
    patiente sous donépézil + candésartan pourtant à risque de chute ;
  - *dans l'appel d'audit* : la qualité est bonne mais impose de renvoyer
    l'audio et lie la revue à `second_pass_enabled`.
  L'appel séparé donne la meilleure qualité des trois (2 interactions, dont une
  réévaluation de la pertinence du donépézil argumentée).
- **Méthode imposée au modèle** : relever d'abord TOUS les médicaments avec
  leurs doses, puis chercher les interactions — corrige le biais où le modèle
  concluait « aucune interaction » sans avoir énuméré les médicaments.
- **Affichage séparé** : section distincte sous l'audit, liseré ambre, avec un
  avertissement explicite — suggestions indicatives, ni diagnostic ni
  recommandation. Diffusion en direct (SSE `review_chunk` / `review_result`),
  stockage propre (`consultations.review_json`), filet de relecture au
  rechargement comme l'audit.

## 2026-11-10 — Dictée : la sonde STT ne se contredit plus

*L'instance de test annonçait « service vocal indisponible » au milieu d'une
dictée qui transcrivait parfaitement. Le cache de la sonde rendait le résultat
brut de la sonde au lieu du verdict de la fonction — donc l'inverse.*

- **Cache inversé corrigé** : `stt_unavailable` mémorisait « le service
  répond » (`ok`) et le rendait tel quel, alors que la fonction renvoie
  « injoignable » (`not ok`). Pendant les 15 s du cache, un service en pleine
  forme passait donc pour injoignable. Comme chaque passe de dictée sonde à
  nouveau, l'avis « service vocal indisponible » clignotait toutes les deux
  passes ; le texte, lui, continuait d'arriver — le verdict n'est
  qu'informationnel et ne bloque jamais la transcription.
- **Une entrée de cache = un verdict** : le cache garde désormais exactement
  ce que la fonction renvoie, avec un commentaire qui nomme le piège.
- **Régression** : `tests/test_stt_probe_cache.py` (service joignable et
  injoignable, premier appel et appel servi par le cache).

## 2026-11-10 — Documents : la liste de médicaments arrive réconciliée

*La lecture d'une liste de médicaments rend maintenant la liste finale, prête
pour la note : conditionnements fondus, dose administrée, fourchettes et
maximums conservés, cours terminé replacé en fin de liste — dans le MÊME appel
que la lecture.*

- **`med_list` dans l'appel d'extraction** : une ligne par médicament, chaque
  conditionnement de la même molécule fondu, dose administrée (`1 à 2 co de
  500 mg` → `500 à 1000 mg`), `q6h prn` conservé avec son maximum. Chaque
  ligne cite les `id` de ses items : décocher ces items la retire de la note.
- **Aucun champ structuré pour les médicaments** : le texte verbatim est la
  provenance, la ligne réconciliée est le contenu. Mesuré : 5 785 → ~3 000
  jetons de sortie, ~20 s → ~10 s pour deux pages, ~14 s pour quatre.
- **Les libellés de catégorie restent internes** : la note ne les reçoit pas ;
  c'est le gabarit qui regroupe et ordonne.
- **Observations muettes par défaut** : plus de récit des fusions ni des pages
  lues — seulement un recoupement qui change la lecture d'un fait.
- **Repli « réflexion » pour les modèles qui refusent `thinking_budget`**
  (gemini-3.5-flash) : bascule sur `thinking_level` BAS, sans quoi la réflexion
  mange le plafond de sortie et le JSON est tronqué.
- **Correction** : l'enregistrement de la revue conserve l'`id` des items —
  sans lui, décocher un médicament cessait de filtrer sa ligne.
- **Prompt allégé** : 12 770 → 9 900 caractères (champs de médicaments retirés,
  exemples redondants coupés).
- **Prescripteur de l'en-tête** : le médecin (nom + numéro de permis) ou la
  clinique « (GAP) » imprimés en tête de la liste entrent dans `prescriber` et
  sont transmis à la note pour le champ « Médecin de famille » — seule
  exception à la règle des en-têtes administratifs, le nom du patient restant
  interdit.
- **Remplacement** : deux forces de la même molécule avec des dates de
  « Dernière délivrance » différentes — la plus récente remplace l'autre.
  Règle écrite dans le prompt ; gemini-2.5-flash ne l'applique pas de façon
  fiable (constaté sur deux AAS, 80 et 81 mg), le doublon restant décochable à
  la relecture. gemini-3.5-flash l'applique.
- **Modèle de lecture : 2.5-pro par défaut.** Lire n'est pas transcrire —
  fusion des conditionnements, dose administrée, dates de « Dernière
  délivrance ». Mesuré sur des DSQ réels : 2.5-pro applique le remplacement
  (un seul citalopram, un seul AAS) et lit « ½ comprimé 2 fois par jour »
  comme 12,5 mg, là où 2.5-flash conserve les doublons et double la dose ;
  ~24 s contre ~13 s. Le panneau dit désormais « Modèle de lecture des
  documents » (vide = `gemini-2.5-pro`).
- **Toast de lecture** : l'envoi d'un document affiche « Lecture des documents
  en cours… » (toast persistant) au lieu de laisser croire que rien ne se
  passe.
- **Numéro de permis entre parenthèses** : le prompt général écrit
  « Dr Gabriel Daignault (04965) » pour le médecin référent comme pour le
  médecin de famille, dès que le numéro est dicté ou imprimé sur un document
  (en-tête du DSQ). Jamais de parenthèses vides.
- **Documents : prescripteur affiché.** L'onglet Documents montre le médecin de
  famille (nom + numéro de permis) ou la clinique « (GAP) » lu en tête du
  document, à côté du décompte des éléments — il n'était visible nulle part
  avant la note.
- **« Relire » rafraîchit l'écran** : la réponse de la ré-extraction remplace
  le document dans l'état local. La base était mise à jour mais l'onglet
  réaffichait l'ancien texte — le bouton semblait ne rien faire.
- **Liste réconciliée dans l'onglet Documents** : le bloc affiche les lignes
  qui entrent dans la note (conditionnements fondus, dose administrée),
  au-dessus des cases. Une ligne dont toutes les sources sont décochées
  apparaît barrée — l'onglet ne montre plus seulement le texte OCR.
- **Arbitrage par ligne** : les médicaments ne se cochent plus item par item.
  Une case par ligne réconciliée (celle qui entre dans la note), **éditable**
  comme le texte des items ; l'historique, le laboratoire et l'imagerie gardent
  leurs cases et leur texte. Le texte brut des médicaments reste stocké comme
  provenance, sans être affiché.
- **Deux listes (DSQ + séjour en cours)** : **fusionnées à l'import**. Une
  passe de fusion choisit la liste qui s'applique aujourd'hui (l'hospitalisation
  prime sur le DSQ) et écrit les écarts en prose (ajouté, cessé, dose changée).
  Résultat stocké sur la consultation (`med_merged_json`), recalculé à chaque
  lecture ou suppression ; la note ne reçoit qu'une liste, suivie des
  divergences. Sous deux listes, rien n'est fusionné.
- **Correctif** : une liste dont toutes les lignes sont décochées (ou écartée
  par la fusion) ne fait plus réapparaître les lignes brutes dans la note — le
  garde-fou porte sur la présence d'une liste, pas sur son contenu.
- **L'onglet Documents montre la fusion** : un badge « Liste retenue pour la
  note » sur le document de référence, « Comparée » sur l'autre, et les
  divergences en italique sous la liste retenue.

## 2026-11-06 — Documents photographiés : listes de médicaments, bilans, rapports

*Le dossier se lit avant la consultation : on photographie la liste de
médicaments, les antécédents, un bilan, puis on dicte. Jusqu'ici ces pages
devaient être retapées ou dictées. Elles entrent maintenant dans le brouillon
comme documents lus par le modèle, relus et cochés par le médecin.*

- **Caméra dans la barre d'outils**, à gauche du micro (côté chronologique du
  travail). Les prises restent en **IndexedDB** jusqu'au bouton « Envoyer » :
  rien ne part au serveur avant ce geste, et un téléphone qui s'endort
  n'emporte pas six pages.
- **Un document, pas une photo** : les photos d'un même envoi sont assemblées
  en **un PDF multipage** (Python pur, sans nouvelle dépendance ; un PDF du
  DME passe tel quel). Le modèle reçoit un document cohérent — 258 jetons par
  page — au lieu de N images indépendantes.
- **Le modèle segmente** : il décide combien de documents distincts contiennent
  les pages, leur type (médicaments / antécédents / laboratoire / imagerie /
  autre) et les pages de chacun. Aucune heuristique d'assemblage côté serveur.
- **Contrat de couverture vérifié en code** : chaque page envoyée doit être
  rendue (lue ou déclarée illisible). Une page manquante fait **échouer**
  l'extraction avec un message — une liste de médicaments ne perd jamais une
  ligne en silence.
- **Onglet « Documents »** : texte éditable et case à cocher par élément,
  provenance (page source), type reclassable, relecture ciblée. L'arbitrage est
  **persisté en base** (texte et cases) : rouvrir le brouillon ne défait rien.
- **Médicaments** : la ligne de la note porte la **molécule**, pas le préfixe
  du distributeur (« APO-RAMIPRIL » → « Ramipril 5 mg ») ; la ligne imprimée
  est conservée en provenance. Les statuts ne sont repris que s'ils sont
  **imprimés** — « 0 renouvellement » n'est jamais traduit par « cessé ».
- **Aucune image à la génération** : les éléments cochés entrent dans la note
  en TEXTE, avec une consigne qui les exempte de la règle « aucune invention »
  (ils ne sont pas dans la dictée) et un garde-fou quand **aucune dictée**
  n'accompagne les documents — sinon le modèle remplissait les rubriques vides
  par invention. L'audit « Validation » reçoit le même bloc : il ne signale
  plus la liste du médecin comme une invention.
- **Identité** : les en-têtes administratifs (nom, NAS, adresse, numéro de
  dossier) ne sont pas extraits ; un bloc que le modèle n'a pas su classer
  (« autre ») arrive **décoché**.
- **Lignes de médicaments : le modèle les écrit, l'application ne les
  retouche pas.** Un scan DSQ donnait « POLYETHYLENE-GLYCOL-3350 100% —
  DISSOUDRE 17 GRAMMES… ». Le modèle rend désormais la ligne finale
  (`PEG 3350 17g po die`, `Acétaminophène 650mg po q6h prn`,
  `Trazodone 25-50mg po hs`) et elle est affichée **telle quelle**.
  La dose est la dose ADMINISTRÉE par prise, pas la force du comprimé
  (« 2 comprimés de 325 mg » → 650mg ; « 1/2 à 1 comprimé de 50 mg » →
  25-50mg). La ligne imprimée reste dans `as_printed` (infobulle).
- **La couche de vérification a été RETIRÉE (2026-11-06).** Un moule à quatre
  emplacements, une table de fréquences, une composition de repli et un
  contrôle arithmétique avaient été ajoutés ; sur le terrain ils ont remplacé
  une ligne juste (`Trazodone 25-50mg po hs`) par une ligne fausse (`50mg`,
  la force du comprimé) — le moule ne connaissait pas les intervalles. Une
  vérification qui réécrit une dose est plus dangereuse que pas de
  vérification : le texte affiché est éditable, **le médecin est le
  validateur**. Seule la page oubliée reste signalée (et n'emporte plus toute
  la lecture du lot).
- **Antécédents (2026-11-06)** : un rapport de consultation photographié
  donnait des fragments de liste — « • HTA », « • 2025/12 récidive… », puces
  recopiées, années perdues, `ID: F84` pris pour un problème. Le prompt dit
  maintenant : énoncé complet sans puce ni glyphe, phrase qui continue reprise
  entière, année dans le champ `year` MÊME si elle figure dans le texte,
  catégories réellement utilisées, et **rien d'administratif** (identifiant de
  dossier, titre de rubrique, AVQ/AVD, situation de vie) — ces lignes vont en
  `other`. Un problème cité deux fois reste un seul item, le plus complet.
- **Doublon de médicament (2026-11-06)** : un médicament vu sur deux pages
  (« Magnésium-gluconate 1g po tid », pages 1 et 2) sortait deux fois. Le
  prompt demande maintenant UN seul item avec sa page de première apparition,
  et un doublon **exact** est fusionné à l'extraction (pages réunies dans
  `source_pages`). Un doublon qui DIFFÈRE — dose, forme, DIN — n'est pas
  touché : c'est peut-être deux forces différentes, et ce n'est pas à
  l'application de trancher.
- **Documents en direct (SSE, 2026-11-06)** : l'envoi, la lecture, le
  reclassement et la suppression d'un document publient `documents_changed`,
  et le DÉBUT d'une lecture publie `documents_reading`. Le navigateur écoute
  les deux : un second onglet ou un autre appareil voit « Lecture en cours… »
  puis le résultat, sans recharger. Un échec de lecture referme aussi
  l'attente — sinon les autres écrans restaient bloqués dessus.
- **Une page qui ne donne rien, ça se voit (2026-11-06).** Une photo floue
  (page 2 d'un scan) a produit zéro élément ; le modèle avait même écrit
  « texte non clinique, fragment d'adresse » dans sa réponse, mais rien de
  tout cela n'atteignait l'écran. L'onglet Documents affiche maintenant une
  ligne par PAGE : type reconnu et nombre d'éléments, et en ambre
  « page N — rien d'exploitable, vérifier la photo » quand une page ne rend
  aucun élément. L'explication du modèle reste en infobulle.
- **Dictée iOS : pause puis changement d'application (2026-11-07).** En
  enregistrement, pause, puis sortie de l'app : au retour, impossible de
  reprendre — il fallait terminer et recommencer. iOS suspend la PWA et
  reprend le micro ; `resume()` levait alors `InvalidStateError` hors de tout
  `try`, l'interface restait « en pause » et le bouton d'enregistrement
  désactivé, seuls « Terminer » et « Abandonner » répondant.
  Désormais : le micro et le recorder sont surveillés (`ended`, `mute`), le
  retour d'arrière-plan **réarme la capture sur la même dictée** (nouvelle
  piste, nouveau `MediaRecorder`, même session serveur et même compteur de
  fragments), `resume()`/`pause()` sont encadrés, et si le micro ne revient
  pas l'écran le DIT — « Terminer » transcrit tout ce qui a déjà été reçu.
- **Tout n'entre pas : le modèle juge la pertinence.** Un bilan de trente
  analytes n'a pas sa place dans une note. Chaque valeur reçoit une
  `pertinence` (`pertinent` / `anormal` / `routine`) et seule la partie
  pertinente est cochée par défaut ; le reste est lu, affiché, décoché, coché
  d'un clic. Trois garde-fous, dans cet ordre : la **liste du médecin**
  (`labs_always_include` — GB, Hb, VGM, plaquettes, Na, K, créatinine,
  calcium, albumine, TSH, B12, syphilis, VIH par défaut) passe avant tout ;
  un **drapeau imprimé** par le laboratoire force l'inclusion ; une liste
  `labs_always_exclude` écarte le reste. Le compteur « N/M dans la note » et
  « Tout cocher » sont dans l'en-tête de chaque document.
- **Imagerie** : la **conclusion** entre dans la note, le corps du rapport
  accompagne décoché — coller un compte rendu entier noierait la note.
- **Vitesse** : la lecture emploie le **modèle rapide** du panneau
  (« Modèle rapide (lecture des documents) », vide = `gemini-2.5-flash`) et
  non celui de la rédaction, avec la réflexion coupée et un JSON compact :
  un dossier de quatre pages passe de 72 s à ~19 s, une liste d'une page à
  ~5 s. Le modèle principal continue de rédiger la note ; le plafond de
  sortie de la lecture est distinct de celui de la note (16 k), sinon un
  dossier de quatre pages tronquait son JSON en plein objet.
- **Rétention** : les documents s'effacent avec le brouillon (suppression et
  purge), fichiers compris ; un nettoyage des fichiers orphelins tourne à
  chaque purge. `DOCUMENTS_DIR=/data/documents`, `MAX_DOCUMENT_MB=25`,
  `GEMINI_DOCUMENT_MODEL=gemini-2.5-flash`.

## 2026-10-01 — Levers de réflexion oMLX dans le panneau (point de terminaison personnalisé)

*Un modèle à raisonnement auto-hébergé (oMLX) bouclait sans fin : le panneau
envoyait `reasoning.effort` (convention OpenRouter), que oMLX ignore — il lit
`enable_thinking` / `thinking_budget` / `reasoning_effort` en racine du corps.
Le modèle réfléchissait donc à fond, ne produisait jamais la note, et le chien
de garde tuait la génération. On expose les leviers natifs et on relève le
chien de garde.*

- **Deux nouveaux réglages sous Note → Point de terminaison personnalisé** :
  « Réflexion (interrupteur) » (`custom_llm_enable_thinking`, auto/activé/
  désactivé) et « Budget de réflexion (jetons) » (`custom_llm_thinking_budget`).
  Envoyés en RACINE du corps via `extra_body` (les clés natives oMLX), plus
  sous forme `reasoning:{effort}` que le serveur ignore.
- **`reasoning_effort` envoyé en racine** pour le personnalisé (oMLX l'honore ;
  la forme OpenRouter `reasoning:{effort}` ne passait jamais). En mode JSON /
  extraction (tâche mécanique) on coupe la réflexion (`enable_thinking:false`).
- **Chien de garde « raisonnement seul » relevé** : 24 000 → 60 000 caractères,
  180 → 300 s (mesures in vivo : `reasoning_effort:low` = 24 757 car./86 s
  avant la note). Le levier réglé au panneau fait foi, le garde ne le tranche
  plus.
- **Vérifié sur l'instance de test** (prompt gériatrique plein, oMLX 0.7.0) :
  `enable_thinking:false` → note en 16 s sans réflexion ; `thinking_budget:1500`
  → ~6 000 car. de pensée puis note en 23 s ; `reasoning_effort:low` → note en
  86 s. Recommandation : `enable_thinking:désactivé` (ou un budget borné) pour
  un modèle qui boucle.

## 2026-09-17 — Copie « Aligné » : tableaux en liste pointée deux colonnes ; largeur 89

*Les tableaux Markdown de la note ne sortent plus encadrés — les cadres
Unicode se rendaient mal dans le dossier médical. La copie « Aligné » les
convertit en liste pointée sur deux colonnes, et la largeur de ligne revient à
89 caractères (largeur d'origine).*

- **Tableaux en liste pointée deux colonnes** (`renderBulletTable`) : selon la
  rangée d'en-tête, le tableau est traité de deux façons. **En-tête à libellé
  unique ou répété** (grille de médicaments, p. ex. « | Médicaments || », les
  colonnes ne servant qu'à économiser la hauteur) : le libellé devient un titre
  de rubrique et CHAQUE cellule non vide une puce, lue colonne par colonne pour
  retrouver la disposition du tableau. **En-tête à libellés distincts**
  (rangées de champs, p. ex. « | Médicament | Dose | Indication | Commentaire | ») :
  chaque rangée devient une puce, ses cellules liées par « : ». Les puces
  s'écoulent en deux moitiés indépendantes en lecture verticale — même
  disposition que la rubrique Médicaments —, avec repli et retrait suspendu.
- **Retrait de la boîte Unicode** : `renderUnicodeTable` et la lecture des
  alignements de colonnes (les « : » du Markdown) sont supprimés — les filets
  (`┌ ┬ ┐ │ ├ ┼ ┤ └ ┴ ┘`) se rendaient mal dans le champ du DME.
- **Largeur ramenée à 89 caractères** (`LINE_WIDTH`) : un caractère sous la
  limite du dossier médical. Les colonnes de la liste pointée deux colonnes
  passent à 43 (`MEDS_COLUMN_WIDTH`, partagée avec les médicaments) :
  43 + 2 + 43 = 88 tient sous la marge (un total de 92 débordait et cassait la
  liste des médicaments).
- Alignement avec `main`, où la même présentation et la même largeur sont
  appliquées.

## 2026-09-16 — Gemini 3.5 Flash ; Validation pilotée par l'administration

*Gemini 2.5 Pro étant en fin de vie, la mise en forme de la note passe au
modèle courant de la famille Flash, servi par Vertex AI à Montréal
(`northamerica-northeast1`). La bascule « modèle pro » disparaît : elle
n'ajoutait qu'un second nom de modèle, sans équivalent dans la famille 3.5.*

- **Modèle par défaut : `gemini-3.5-flash`** (Vertex AI, région Montréal,
  audio envoyé directement au modèle multimodal — inchangé). Vérifié en réel :
  génération texte et entrée audio fonctionnelles.
- **`gemini-3.5-flash` ajouté d'office à la liste des modèles disponibles** :
  Vertex le sert à Montréal mais ne l'expose pas dans `models.list()` de la
  région — sans cette injection, le bouton « Modèles disponibles » du panneau
  le tairait alors qu'il fonctionne.
- **Suppression de la bascule « pro »** (`GEMINI_MODEL_PRO`, `GEMINI_USE_PRO`,
  champ `use_pro` de l'API) : un seul modèle, choisi dans le panneau.
- **Raisonnement** : `gemini-3.5-flash` accepte la coupure réelle (budget 0) et
  la plage 1 à 32768 ; le minimum de 128 propre à 2.5 Pro est retiré, un budget
  au-dessus du maximum est ramené au lieu d'échouer.
- **Tarifs** : entrée 1,65 $/M, entrée en cache 0,165 $/M, sortie 9,90 $/M
  (tarif « non-global » de Vertex, la région Montréal n'étant pas l'endpoint
  global) ; l'audio entre au tarif du texte.
- Redéploiement : tag `v2.0.0-rc.3`.

*La « Validation » (audit factuel audio↔note) passe d'une préférence par
usager à un interrupteur GLOBAL : elle est désactivée pour tous par défaut, et
seul l'administrateur l'active — la bascule à côté de « Mettre en forme »
disparaît.*

- **Réglage d'administration « Validation (audit de la note) »**
  (`second_pass_enabled`, onglet Note), désactivé par défaut. Il vaut pour
  tous les usagers ; le serveur s'y fie aussi, un client périmé ne peut donc
  pas forcer l'audit.
- **Retrait de la bascule par usager** (boutons bureau et mobile) et de la
  route `PUT /api/me/second_pass` : plus de préférence individuelle.
- Redéploiement : tag `v2.0.0-rc.4`.
## 2026-09-09 — Les tests dictés restent dans leur rubrique d'origine

- **Correction** : un test cognitif dicté (MoCA, MMSE…) finissait toujours
  dans l'Examen, même énoncé pendant l'énumération des antécédents ou dans
  l'HMA — les consignes exigeaient en gras que « tous les scores dictés »
  figurent dans la liste de l'Examen, « y compris les scores ANCIENS dictés
  dans la même dictée ». La règle s'inverse : **le placement des tests suit
  la dictée** — un test énoncé pendant la portion examen physique figure dans
  l'Examen avec sa date ; dicté dans les antécédents il y reste comme
  antécédent ; évoqué dans l'HMA ou le Résumé il y reste. Jamais déplacé,
  jamais dupliqué, et aucun score dicté n'est omis (un score douteux reste
  dans sa rubrique ET est signalé « à confirmer »).
- Appliqué à la consigne générale FR/EN (module + valeur en base) et aux
  quatre gabarits verrouillés (source rafraîchie au démarrage) ; les copies
  modifiables déjà en service sont migrées au démarrage, les versions
  personnalisées des consignes/gabarits sont laissées intactes.

## 2026-09-09 — Fusion des candidats phonétiques : un fragment fort n'est jamais fusionné

- **Correction** : la fusion des candidats qui se disputent une même posologie
  (apixaban → « Applique, ça bande » → Eliquis) fusionnait par erreur DEUX
  médicaments légitimes dictés à la suite quand ils partageaient la dose
  (« télénol, l'irrita 100 mg trois fois par jour ») : la « name » soudait
  « l'irrita télénol » → Tylenol et **Lyrica disparaissait** de la liste des
  suggestions (note : « Tylenol 100 mg tid », jamais de Lyrica). Même
  re-soudage « Lexilan Privacide » → Prevacid pour Dexilant (!) + Prevacid.
- **Garde** `_FUSION_FRAG_FORT = 0.80` : deux voisins ne sont fusionnés QUE si
  AUCUN fragment ne résout à ≥ 0.80 — un fragment fort est un nom de
  médicament autonome (le STT l'a presque écrit), donc deux voisins forts à
  même dose sont deux médicaments distincts. Un nom scindé n'a que des
  fragments faibles (apixaban, calibré sur la consultation 38 : Eliquis 0.71,
  Banzel 0.67).
- Re-validé sur la consultation 38 (toujours fusionné : « Applique bande » →
  Eliquis), sur les 4 transcripts de référence (aucun couple à fusionner) et
  sur la consultation 48 (Lyrica réapparaît, Dexilant/Prevacid distincts) ;
  tests dédiés `tests/test_fusion_candidats.py`.

## 2026-09-08 — Fenêtre glissante : mesures, croissance et fin de dictée sans relecture complète

- **Mesures** (`tests/simul_sliding_window.py`, balayage sur deux dictées
  réelles de 5-7 min) : plateau de similarité face à la transcription
  complète — tranches 10 s : 81 %, fenêtres 60 s/90 s : **91,7-92 %**, 120 s
  **dégrade** (81 %, 8 rattrapages). Le résiduel est de la variance du
  modèle, dans les deux sens (la passe complète a aussi ses garbles).
- **Réglage retenu** : fenêtre 90 s, pas 15 s (6× l'audio) — paramétrable
  (45 s/pas 30 s = 3×, qualité identique) ; 120 s explicitement déconseillé.
- **Premier texte à ~15 s** : les fenêtres CROISSENT (15→90 s) au début de la
  dictée au lieu d'attendre la fenêtre pleine avant tout affichage.
- **« Terminer » sans retranscription complète** : la queue restante part en
  UNE passe à plein contexte (≤ 90 s) ; **vérification résiduelle bornée**
  (`stt_verify_max_seconds`, 60 s d'audio) : seules les plages à risque
  (parts portant un garble de médicament, frontières d'alignement marginales
  — pic < 0.87, plages rattrapées) sont re-écoutées en une passe à plein
  contexte, et remplacées en place si la lecture diffère. Fin de dictée ~
  quelques secondes.
- **Fiabilité de la fusion durcie** : l'alignement renvoie désormais le RATIO
  du pic ; une frontière douteuse (0.75-0.87) marque la plage pour la
  vérification résiduelle au lieu de passer inaperçue.
- **Régressions** (`tests/test_sliding_window.py`, STT moqué) : croissance,
  conservation exacte (0 jeton perdu sur 450 s simulées), frontière
  marginale, rattrapage, budget de vérification.
 —

## 2026-09-08 — Détection de la zone médicaments et du titre fiables

- **Correction** : le réglage « Raisonnement » du panneau (minimal, low…) annulait
  silencieusement la détection LLM de la zone médicaments ET du libellé de titre —
  l'onglet Validation perdait sa carte violette et le brouillon son titre. Le gate
  « modèle à thinking » est retiré : l'appel de région désactive lui-même le
  raisonnement (`reasoning.effort=none`, vérifié sur DeepSeek v4 — 0 jeton de
  pensée), donc la détection reste courte quels que soient les réglages du modèle
  principal.
- **Diagnostic** : tout échec de détection est désormais journalisé (clé absente,
  réponse vide, région non retrouvée dans la transcription) au lieu d'un repli
  local muet.


## 2026-09-08 — Connexions de dictée résilientes

- **Correction** : des écritures concurrentes de l'état JSON d'une dictée
  pouvaient entrelacer le fichier de session et faire répondre `500` aux
  fragments suivants. Les sauvegardes sont maintenant sérialisées, écrites
  dans un fichier temporaire propre à chaque opération, puis remplacées
  atomiquement ; les fragments en attente peuvent reprendre après une coupure.

## 2026-09-08 — Fiabilité de la dictée live : récupération des fenêtres perdues

- **Correction** : une fenêtre lue comme silencieuse pendant l'écriture d'un
  WebM pouvait faire avancer définitivement le curseur alors que le fichier
  complet contenait de la parole. Ces fenêtres sont maintenant re-vérifiées à
  la passe suivante et réinsérées à leur position chronologique.
- **Sécurité** : le filet de fin est disponible dans tous les modes, avec un
  budget configurable (`stt_sweep_max_seconds`, 300 secondes par défaut), et
  les trous récupérés ne sont plus ajoutés en fin de transcription.

## 2026-09-08 — Correction de la réponse finale de génération

- **Correction** : après la suppression de la relecture séparée des métadonnées,
  la génération pouvait afficher la note en continu puis répondre `500` à cause
  d'une variable résiduelle. La note est maintenant renvoyée normalement ; en
  cas d'erreur ultérieure, elle reste récupérable dans le brouillon.

## 2026-09-07 — « Terminer » : une seule passe de normalisation (scan ⇄ pré-calcul partagés) ; région médicaments isolée par thread

- **Problème** : la chaîne du « Terminer » exécutait `normalize(inline_safe=True)`
  DEUX fois sur le même texte — le scan (dans `extract_med_items`) jetait le
  texte corrigé qu'il venait de produire, et le pré-calcul de
  `normalized_transcript` re-normalisait tout depuis zéro (~3-6 s de plus sur
  les longues dictées, mesuré sur les consultations 4/10/11/21/26). La
  parallélisation par fils d'exécution (levier envisagé au départ) a été
  **mesurée à ~0 s de gain** dans le conteneur : les passes sont liées au GIL,
  lancer scan et pré-calcul en parallèle ne fait que ralentir chacune.
- **Règle** : le scan récupère désormais son texte déjà corrigé —
  `extract_validation_items(..., _detail=True)` (et `extract_med_items(...,
  _detail=True)`) renvoient `(items, fixed, inline_fixed)` de la MÊME passe
  `normalize`, et `precompute_normalization(deja_normalise=..., inline_med=...)`
  saute sa passe 1 pour n'appliquer que les termes gériatriques (~0 s).
  `inline_fixed` est filtré comme `med_grounding.normalize` (auto-
  correspondances exclues) : les caches `normalized_transcript` et
  `inline_fixed_json` sont **strictement identiques** à l'ancien chemin
  (vérifié sur les consultations 4/10/11/21/25/26). `grounding_scan_ms`
  inclut désormais la passe `normalize` ; `precompute_normalize_ms` ne mesure
  plus que le tail gériatrique.
- **Sûreté** : la zone médicaments (`set_med_region`/`clear_med_region`/
  `_medlist_regions`) passe en **thread-local** (`matcher()._region_tls`) —
  le `Matcher` est un singleton de processus partagé entre plusieurs dictées,
  et un état d'instance se volait la fenêtre de focus entre threads (une
  génération pouvait hériter de la région d'un « Terminer » concurrent). Les
  setters doivent rester dans le thread des passes qui consomment la région.
- **Backfill `precompute_lang`** (génération) : une génération qui devait
  re-résoudre (langue de gabarit changée, cache absent — import, cache effacé)
  persistait bien `normalized_transcript` + `inline_fixed_json`… mais JAMAIS
  `precompute_lang` : l'ancienne valeur du « Terminer » (ou son absence)
  restait gravée dans `compute_stats_json`, et la génération suivante du même
  brouillon re-résolvait ENCORE (~2,5-7 s à chaque clic, `normalize_source`
  resté `compute`). La génération re-persiste désormais `precompute_lang`
  (= langue du gabarit courant) : après un changement de langue ou un import,
  on ne re-normalise qu'UNE fois, les re-générations repassent en
  `precomputed` (~0 s).
- **Gain mesuré** : pire cas de la chaîne « Terminer → Générer » ~19 s →
  ~12 s sur les longues dictées, sans aucun changement de résultats ni de
  prompt.
- **Déploiement** : commit simple et recréation du conteneur de test, sans tag.

## 2026-09-07 — Titre du brouillon via la détection de région ; fin de l'appel « petit modèle » de métadonnées

- **Problème** : la génération faisait un **appel LLM séparé** (modèle rapide)
  juste pour relire les métadonnées d'identification (date, raison, demandeur,
  accompagnant) dont la seule utilité reconnaissable était le `title` pour
  retrouver un brouillon. Cet appel ajoutait une latence complète au wall clock,
  et rien n'était changé au fait que ces champs étaient rarement complétés.
- **Règle** : l'appel séparé (`llm.extract_metadata`) est **supprimé**. La
  détection de la région médicaments — déjà en tâche de fond au « Terminer » —
  rapporte en plus un **libellé de titre** (ligne finale `TITRE:`, ≤ 8 mots,
  `_parse_region_response` → `med_region_json.titre`). Le titre du brouillon
  est désormais : **raison tapée au clavier > titre de région > nom du gabarit**
  (posé par `_finalize_grounding` et `_apply_grounding`, sans écraser une raison
  ou un titre existants). Les champs `reason`, `requester`, `accompanied_by`,
  `consultation_date` sont passés en saisie manuelle stricte. Le prompt de
  région reste court : une seule ligne `TITRE:` en plus du texte de région.
- **Gain** : un aller-retour LLM de moins au « Terminer », sans perte de
  fonctionnalité (le titre suffit à retrouver un brouillon).
- **Déploiement** : commit simple et recréation du conteneur de test, sans tag.

## 2026-09-07 — Course « Terminer → Générer » : attente par paliers au lieu du double scan

- **Problème** : si l'usager clique « Générer » pendant que le scan de fond du
  « Terminer » cherche encore (détection de région LLM + scan phonétique, pire
  cas ~46 s), l'attente initiale de 30 s pouvait expirer et le filet synchrone
  `_apply_grounding` **re-détectait la région et re-scannait le plein texte**
  dans la fenêtre de clic — plusieurs dizaines de secondes de travail en double
  avant le premier jeton.
- **Règle** : la génération attend l'événement du scan de fond **par paliers**,
  jusqu'au budget total `_GROUNDING_WAIT_TOTAL_SECONDS` (60 s,
  `main._GROUNDING_WAIT_SECONDS` reste le pas de 30 s). Le filet synchrone ne
  prend le relais que si le job de fond est réellement terminé (événement
  retiré du registre sans liste posée) ou a dépassé le budget — plus jamais de
  double travail pendant que le fond travaille encore.
- **Déploiement** : commit simple et recréation du conteneur de test, sans tag.

## 2026-09-07 — Bloc CONFIANCE_MOTS : regroupement en spans de prose

- **Problème** : le bloc listait chaque mot douteux un à un, jusqu'à 152–193 entrées par dictée, surtout des mots courants répétés. L'ordre du texte localisait chaque doute mais le modèle ne peut pas fiablement compter des jetons dans un mur de texte — et un garble multi-mots comme « deux nez persil » ou « Applique, ça bande » vers apixaban était éclaté en entrées séparées sans lien.

- **Règle** : `med_grounding.grouper_doutes_pour_prompt` regroupe les doutes par proximité, écart de 2 jetons maximum, le même seuil que la fusion des candidats de posologie. Puis :
  - un span sans aucun mot non-courant, coïncidence de mots courants et zéro signal de garble, est supprimé ;
  - un span mono-jeton garde la forme `mot → XX %` ;
  - un span multi-jetons devient un **extrait verbatim** du texte avec un mot de contexte de chaque côté, les mots douteux marqués de `*astérisques*`, et la confiance du minimum du span. L'extrait localise le doute exactement dans la dictée, sans index numérique fragile.

- **`llm._bloc_confiance`** simplifié : il reçoit des lignes déjà prêtes au lieu de reformater des dictionnaires — le formatage vit dans `med_grounding`, ce qui évite à `llm` d'importer le moteur complet. Le compteur `confiance_words` continue de compter les doutes bruts.
- **Consignes §2.7** : précisé dans les deux langues que certaines entrées du bloc sont un extrait, avec `*…*` pour les mots douteux, le reste étant du contexte de localisation.

- **Déploiement** : commit simple et recréation du conteneur de test, sans tag.

voir `/opt/dictai/AGENTS.md` (cycle de déploiement).

## 2026-09-07 — Rapatriement de `main` + copie « Aligné » : tableaux en boîte Unicode pleine largeur

- **Merge de `origin/main`** (7 commits, 2026-08-28 → 09-04) dans `selfhosted` :
  bouton de copie « **Aligné** » (listes à puces et numérotées au retrait
  suspendu, étiquettes « N. » élargies, repli à 89 colonnes pour la marge du
  DME), « Texte » redevenu linéaire, clics mécaniques « on/off » du
  dictaphone, texte simple à l'alinéa, audio comme référence lors des
  lectures douteuses.
- **Tableaux en boîte Unicode pleine largeur dans « Aligné »** (`renderUnicodeTable`) :
  les tableaux Markdown (ex. la « Médication actuelle » de la révision de
  pharmacothérapie, `| Médicament | Dose et posologie | Indication | Commentaire |`)
  sortent encadrés de filets simples (`┌┬┐│├┼┤└┴┘`), une colonne par glyphe en
  monospace, et s'étalent sur **toute la largeur de la note** — même nombre de
  caractères par ligne que les listes alignées (89 colonnes, la marge du DME).
  Un tableau plus étroit que la page est étiré (la dernière colonne pompe le
  surplus jusqu'à la marge) ; un tableau plus large voit sa colonne la plus
  large rabotée, puis la suivante, et ses cellules **repliées** (`wrapText`,
  comme les listes) pour que le cadre tienne toujours en 89 — plus aucun
  dépassement (le tableau de médication à double colonne du DME, par ex.,
  qui s'étalait à ~108 caractères, rentre désormais). Les **alignements de
  colonnes du Markdown sont respectés** : « `|:---:|` » → centré,
  « `|---:|` » → droite (lu sur la ligne de la séparatrice), gauche par
  défaut. Le remplissage reste sur des espaces insécables — un champ riche
  du DME les préserve. « Texte » et la copie riche gardent le rendu
  ASCII/NBSP d'origine (`renderPlainTable` inchangé) ; les listes de la
  rubrique Médicaments restent sur deux colonnes.
- Redéploiement : commit simple + `--force-recreate consultai-test` (aucun
  tag — source servie par le bind mount).

## 2026-09-07 — Fix grounding : Diamicron MR 90, Vitamine B12, import manquant `time`/`settings`

- **`diamicron MR90` → `Diamicron MR 90 mg`** (consultation 12) : le STT fusionne
  le code de formulation MR (Modified Release) au chiffre de dose `90` en un
  seul jeton « MR90 ». `norm_phon` avale le chiffre, le fuzzy ortho réécrit
  le span en « Diamicron Mr » et la dose 90 mg disparaît. Fix :
  `_RELEASE_FUSED_RE` coupe les codes MR/SR/XR/XL/CD/PB du chiffre qui suit
  (« MR90 » → « MR 90 ») dans `normalize()`, `phonetiques_texte()` et
  `suggestions_texte()` — « B12 », « D5W », « Q1SEM » ne sont pas touchés.
  `norm_phon` ne résout plus « MR » seul → `_lookup_exact` bigramme marche
  via la clé `norm_phon(nspace)`.
- **`_lookup_exact` composés de marque** (bug historique) : les composés de
  marque à espaces (« Diamicron MR », « Effexor XR ») ne se résolvent plus
  via le chemin bigramme — `m.exact[nspace]` utilisait une clé orthographique
  alors que les clés exact sont en `norm_phon` (concatené). Fix : lookup via
  `norm_phon(nspace)` + vérification `BRAND` / `BASE_GENERIC` non-leaf.
- **`Vitamine B12`** (common_meds.json) : `norm_orth("Vitamin B12")` = `"vitamin b"`
  (anglais, jamais matché) → remplacé par `"Vitamine B12"` (français). Le
  `_lookup_exact` compound cherche maintenant le vrai base (avec chiffres) dans
  `exact` via `norm_phon(nspace)` au lieu de retourner le normalisé tronqué.
- **`import time` manquant** : `detect_med_region()` crashait sur `NameError: name 'time' is not defined` — attrapé par `except Exception: pass` → fallback silencieux.
- **`from app import settings`** : `settings` vit dans `app.config`, pas `app.__init__` — 4 occurrences dans `_call_openrouter_region`, `_call_gemini_region`, `_call_http_region` corrigées.
- **Réponses HTTP + SSE** : `med_region` ajouté aux réponses HTTP (retranscribe, import), à `to_dict()`, et à `loadDraft()` côté JS — la carte violette s'affiche maintenant au retranscribe, import, et rechargement de page.
- **`clearSecondPassView()`** : `renderMedRegion(null)` efface la carte au début de chaque génération.
- **i18n** : clé `validation.med_region` ajoutée (fr/en).

## 2026-09-07 — Zone médicaments (LLM) : détection de la région par le modèle actif

- **Nouvelle fonctionnalité** : le modèle LLM actif (OpenRouter/Gemini/Cohere/Mistral/Custom/Qwen Omni) identifie la zone médicaments dans la transcription brute. La région est persistée (`med_region_json`), affichée dans l'onglet Validation (carte violette), et utilisée pour cibler le scan phonétique (`extract_validation_items` et `precompute_normalization`).
- **Implémentation** : `detect_med_region()` dans `med_grounding.py` — appel HTTP synchrone (30 s timeout), prompt identique pour tous les fournisseurs, sortie texte brut. Le `token_start`/`token_end` sont dérivés côté serveur par correspondance de sous-chaîne sur `full_text.split()`.
- **Modèle** : `llm.active_model()` + `llm.active_provider()` — jamais de modèle en dur. Si le modèle a le thinking activé (`_openrouter_reasoning_effort() != "none"`), le chemin LLM est annulé et le fallback local `_medlist_regions` s'exécute.
- **Persistance** : `med_region_json` sur `Consultation` (colonne ajoutée, migration automatique). Effacé sur retranscription/import/édition manuelle ; redétecté paresseusement par `_apply_grounding()`.
- **Affichage** : carte violette distincte dans l'onglet Validation (`#secondPassMedRegion`), effacée au début de chaque génération (`clearSecondPassView()` appelle `renderMedRegion(null)`).
- **Fallback** : toute erreur → `None` → `_medlist_regions` (règle locale) s'exécute normalement.
- **i18n** : clé `validation.med_region` ajoutée (fr/en).
- **Tests** : 6 modèles testés sur 18 consultations (Ministral-8B, Gemma-4-31b, DS v4 flash, Qwen3.5-9B, DS v3) — résultats dans `tests/med_regions/`.

## 2026-09-06 — Med_grounding : fusion des candidats phonétiques portés par une même posologie

- **Bug rapporté (consultation n° 38)** : « apixaban » dicté est éclaté par le
  STT en « Applique, ça bande 5 mg deux fois par jour ». Le canal
  orthographique suggérait DEUX médicaments distincts (« Applique » → Eliquis
  sim 0.71, « bande » → Banzel sim 0.67), tous deux portés par la MÊME
  posologie adjacente. Le LLM intégrait « Eliquis 5 mg bid, Banzel 5 mg bid »
  — deux anticoagulants pour un seul garble segmenté → note erronée.
- **Fix (`Matcher._fusionner_candidats_posologie`, appelé en fin de
  `suggestions_texte`)** : deux candidats phonetic qui se DISPUTENT une même
  posologie (``posology`` strictement identique, non vide, positions
  ``_i`` à écart ≤ 2 jetons dans le texte) sont FUSIONNÉS en un seul. Le
  survivant est le MÉDICAMENT COURANT (règle produit 2026-09-05), sinon le
  score le plus haut ; sa ``name`` concatène les deux fragments (« Applique
  bande ») pour que l'onglet Validation et le prompt LLM affichent la locution
  complète. Le LLM reçoit désormais « Applique bande » → Eliquis conf 0.595 —
  un seul médicament.
- **Non-fusion protégée** : deux médicaments distincts à même dose mais à
  positions éloignées (gap > 2) restent deux candidats (« lirica 5 mg … puis
  norvasque 5 mg »). Les items déterministes (`source` absent, déjà
  dédupliqués par base) ne sont jamais fusionnés. Clé interne ``_i`` retirée
  avant retour (le contrat de ``suggestions_texte`` ne change pas).
- **Coût** : O(n²) sur ≤ 25 items phonetic par consultation — mesuré
  <= 1.3 ms à n=100, négligeable devant le scan BK-tree.
- Revalidé : consultation 38 (2 candidats → 1 : « Applique bande » → Eliquis),
  consultation 37 (mms→MMSE, ISOSNAF→ISO-SMAF), 4 transcripts de référence
  (consult7 : apixaban déterministe + Eliquice→Eliquis ; consultai4 :
  Retour→Crestor ; dictee1 ; dictee6) — aucune fusion indue.
- **`_medlist_regions` : gap 6 → 12, ratio 0.5 → 0.3, strong ≥ 1**. Validation
  croisée sur 18 consultations annotées manuellement (25 régions) : les listes
  de médicaments dictées comportent des phrases intercalées (« une fois par
  jour », « au coucher », « ainsi que ») qui séparent deux entrées de 7-12
  tokens — l'ancien gap de 6 fragmentait systématiquement les listes en régions
  multiples. Le ratio abaissé (0.3) et le seuil `strong ≥ 1` (contre `≥ 2`)
  permettent de capturer les runs où un seul nom résolu est présent parmi des
  tokens de dose/fréquence. Résultat : précision 80.6%, couverture 68.1% — le
  prochain levier est le filtrage des faux positifs de `_resolve_single` (seuil
  de similarité phonétique).

## 2026-09-06 — Termes gériatriques : convert presque tout en profils phonétiques + fenêtres 1–3 jetons

- **`phonetic_profiles` absorbe la majorité des `deterministic_replacements`.**
  « mini mental », « miny mental », « mini mental status », « izo-smaff »,
  « maison aloi », « maison à lois », « corps de louis », « pet scan »,
  « pet-scan », « qu'y aissante », « qu'y aissant », « brady kinétique »,
  « hypo kinétique » passent en `phonetic_profiles` (= **suggestions** au
  modèle, le texte n'est PAS réécrit — l'onglet « Termes gériatriques à
  valider » les affiche avec confiance `%`). Les 4 `deterministic_replacements`
  restants sont UNIQUEMENT les formes qu'un profil ne peut pas capturer :
  `mms` → `MMSE` (force), `mo ca` → `MoCA` (force), `iso smaf` →
  `ISO-SMAF` (force) — leur canon collé bloque la suggestion profil — et
  la locution « clinique d'évaluation des capacités cognitives » → `CLSC`
  (5 jetons, hors fenêtre).
- **Noms d'hôpitaux retirés** : « hôtel dieu du québec », « hôtel dieu de
  québec », « hôtel dieu », « hôpital régional de saint jérôme ». Les
  établissements passent par la génération LLM plutôt qu'un
  réécriture/suggestion phonétique étroite (les fenêtres courtes
  ramassaient du français courant en faux positif — « la maison. Le… »).
- **Locutions retirées** : « aide au tovertan » → HTO (acronyme épelé
  lettre par lettre, sans ancre phonétique stable), « bras tikinétiques »
  → bras akinétiques (sonde trop courte au milieu d'un texte
  Parkinson) ; « mms exam » déjà retiré. Les médecins reçoivent une cote
  ISO-SMAF et un examen akinétique via la cotation Parkinson standard,
  pas un mapping hard-codé.
- **`_FENETRES = (1, 2, 3)`** : le balayage phonétique monte à 3 jetons
  pour capter les locutions à 3 mots (« maison à lois », « corps de
  louis », « mini mental status », « aide au tovertan » quand il passe).
  Coût du scan ~×1.5 (mesuré : 12 k caractères en ~500 ms, sous le
  budget d'attente de la dictée).
- **Gate « no-op » corrigé** : le canon ne rejoint `desigs_plain` QUE
  s'il porte un séparateur non-espace (tiret, apostrophe — ex. « ISO-SMAF »
  → canon collé « isosmaf »). Les canons multi-mots à espaces (« Maison
  Aloïs », « bradykinétique ») ne bloquent plus leur propre fenêtre
  déformée (« maison à lois » / « brady kinétique »). Le pré-filtre de
  longueur à ± 2 sur la sonde purgée sans espace reste en place pour
  éviter le bruit du français courant (« qui sont », « m. le »).
- **Départage par canonique** : préférence à la fenêtre la plus proche
  phonétiquement (la locution pleine « maison à lois » sim 0.83 bat la
  troncature « maison à » sim 0.67) ; à sim égale, la plus courte
  d'abord (« mms » 1.0 bat « mms a » < 1.0). Le dedup par canonique
  continue d'éviter les redondances.
- **Cote à 3 jetons** : `_a_une_cote` regarde maintenant les 3 jetons
  suivant la fenêtre (au lieu de 2) pour les profils `require_score` —
  une cote « 22 » après « mini mental est à 22/30 » est désormais vue
  par la fenêtre 2 jetons « mini mental » (au lieu d'être manquée et de
  pousser le 3 jetons « mini mental est » à fausser la suggestion).
- **min_sim des nouveaux profils remonté à 0.75** : « maison aloi »,
  « maison à lois », « corps de louis », « pet scan » / « petscan »,
  « qu'y aissante » / « qu'y aissant », « brady kinétique »,
  « hypo kinétique ». Les MMSE / MoCA / ISO-SMAF conservent leurs
  `min_sim` ajustés (0.60–0.80), `require_score` filtre le bruit.
- Revalidé : transcripts de référence consult7 / consultai4 /
  dictee-1 / dictee-6 (faux positifs `maison. Le`, `qui sont` éliminés ;
  vrais positifs `mini mental est à 22/30`, `MMSE 28`, `ISOSNAF`
  conservés) + consultation n° 37 (mms→MMSE inline, ISOSNAF→ISO-SMAF
  suggestion 0.866).

## 2026-09-06 — Termes gériatriques : matching phonétique des échelles MMSE / MoCA / ISO-SMAF

- **`phonetic_profiles`** dans `geriatric_terms.json` : au lieu d'énumérer
  chaque déformation des noms d'échelles cognitives, un profil porte une sonde
  phonétique (`probes` + `min_sim` par sonde) — MMSE, MoCA et ISO-SMAF.
  `matcher_profils` découpe le transcrit en fenêtres de 1–2 jetons, applique un
  **triple pré-filtre orthographique** (écart de longueur ≤ 2, premier
  caractère, ≥ 1 bigramme commun — scan ~100 ms sur ~2000 mots) puis compare au
  G2P. Des variantes jamais rencontrées (« izosnaf », « smaph », « moka »…)
  sont désormais proposées au modèle, deduplicées par canonique (fenêtre la
  plus courte d'abord).
- **`require_score`** : MMSE et MoCA n'exigent une cote ≤ 30 dans les ~2 jetons
  suivants (« mms 18 sur 30 ») ; ISO-SMAF reste libre (souvent dicté sans).
  **`force`** : les entrées sûres des échelles réécrivent inline sans le gate de
  confiance < 0.98 (déjà en place pour « mms » → MMSE, étendu à « mo ca »,
  « izo-smaff »…).
- **Forme réduite « SMAF »** (« son dernier SMAF est à 10 ») : ajoutée en
  réécriture inline `force` (couvre la dictée) ET comme sonde `smaf`
  (min_sim 0.75 — variantes « smaphe », « smaph », « snaf »…).
  `corrections_et_hints` (rollover dictée + génération + brouillon) émet
  l'inline `{garble, correct}` puis le candidat flou avec confiance combinée.
- **Garde-fous** : seuil ISO-SMAF relevé à 0.60 (un antidépresseur NOTÉ « ISRS »
  n'est plus proposé comme ISO-SMAF ; les vraies variantes ≥ 0.625 passent) ;
  frontières de mot strictes — le « SMAF » sous-mot de « ISO-SMAF » ne
  corrompt plus la forme canonique (Python inline et surlignage JS), « ISO-SMAF
  est à 10 » reste intact.
- **Onglet Validation** : les suggestions phonétiques gériatriques floues
  (MMSE, MoCA, ISO-SMAF… avec `confidence`) sont désormais listées sous leur
  propre rubrique « Termes gériatriques à valider », à côté des médicaments
  normalisés — dictée (flux live), fin de dictée/génération (résultat), import
  audio, retranscription et réouverture du brouillon. Les réécritures inline
  sûres (déjà dans le texte) n'y figurent pas ; la bascule automatique sur
  l'onglet Validation après génération tient compte des suggestions
  gériatriques seules (sans médicaments).
- Revalidé : 25 réécritures inline (24/24 non-régression + « smaf »),
  24 hints, 3 profils ; références consult7 / consultai4 / dictee-1 / dictee-6
  (inline et matcher), consultation n° 37 (mms→MMSE, MMS→MMSE conf 0.864,
  ISOSNAF→ISO-SMAF 0.68), faux positifs « ISRS », « mme », « mais », « mise »,
  « mse » exclus.

## 2026-09-06 — Grounding : vitamines B12 et nicotine intégrable en dictée

- **Base `meds.sqlite`** : lignes BASE_GENERIC `vitamine b12` (+ alias `vitamine B12` / `vitamine b`, même clé phonétique — couvre les deux segmentations du STT : « vitamine B12 » et « vitamine B, 12 ») et `nicotine` (+ alias `nicotine`). Les marques B12 inactives (RUBRAMIN…) existaient déjà mais sans générique ni alias, aucun candidat ne pouvait se résoudre — le JSON seul n'y pouvait rien (les clés « courant » ne font que baisser des seuils sur des résolutions existantes).
- **Crédit de dose complété** : `microgram` au singulier (`_DOSE_WORDS`, la capture s'arrêtait à « 1 200 »), et `microgram/microgramme/microgrammes`, `fois`, `q1sem` ajoutés aux regex de preuve de posologie (LAB/poso_credible + canal phonétique) — une « vitamine B12, 1 200 microgram PO DIE » passe désormais le garde des électrolytes/valeurs de lab (les vitamines restent du lab sans posologie crédible : « vitamine D réduite à 41 »).
- **`common_meds.json`** : l'entrée « Vitamin B12 » existante (morte — sans `brand_name`, skippée par `load_common_json`) reçoit la marque `Rubramin` ; ajout de Nicotine/Nicorette.
- Consultation 15 et 31 : « vitamine B12 » et « vitamine B, 12 200 microgrammes » apparaissent enfin en liste. (Le « timbre de nicotine » sans dose reste un cas de prose sûre — écarté sans posologie, doctrine inchangée.)

- **`prune_molecule.py --dictable`** : la base passe de 7 988 à **5 977 lignes** (11 898 au départ). Constat mesuré : aucun sel (« erbumine », « cilexetil », « chlorhydrate »…) n'apparaît dans les 31 transcripts réels — le clinicien dicte « perindopril » ou « atacand », jamais « perindopril erbumine » ni « TEVA-CANDESARTAN ». Tout le reste n'est qu'une surface de faux positifs phonétiques.
- **Génériques renommés au nu** (259) : « candesartan cilexetil » → `candesartan`, « perindopril erbumine » → `perindopril` — c'est ce nom que le LLM lit, et la liste courante JSON lui correspond directement. Sels et doublons FR/EN fusionnés (« metformine »/« metformin » → une ligne, repli du -e final).
- **FULL_GENERIC supprimés** (707) — noms chimiques complets jamais dictés ; **marques fabricant supprimées toutes** (1 106 — simples et combinaisons ; vocabulaire de préfixes complété par audit : novo, nra, ran, penta, abbott, lupin, euro, orb…).
- **Conservés** : marques propriétaires ± variantes de libération (« Seroquel XR »), OTC, marques legacy distinctives, 210 seeds STT_GARBLE (garde post-application : zéro seed perdu).
- **Filet anti-régression** : tout alias d'une ligne retirée est remappé vers le générique nu survivant (clé nouvelle uniquement — jamais une feuille, qui masquerait l'alias BASE et casserait `_lookup_exact`), purge des feuilles fabricant/sel et des alias orphelins préexistants.
- **Revalidé** sur les 4 transcripts de référence et les 31 consultations : **zéro molécule dictée perdue** — les seuls diffs sont des assainissements (doublons garble doublant le nom correct dicté dans la même consultation sortent ; « perindopril erbumine » s'affiche « perindopril ») ; les 4 formes à sel quittent `common_meds.json` (devenues mortes après renommage, les formes nues y sont déjà).

## 2026-09-05 — Médicaments courants : une seule source de vérité (JSON)

- **`app/common_meds.json` devient la source UNIQUE des « médicaments courants »** : la table DPD `common_meds` (et `med_grounding/seed_common.py`) est supprimée du moteur et de `build_db.py` / `prune_molecule.py`. Elle doublonnait la liste JSON avec un décalage (5 formes à sel présentes d'un côté, 21 génériques de l'autre) et obligeait à rejouer un seed à chaque refonte de base.
- **Les 5 formes à sel migrées dans le JSON** : « Candesartan cilexetil », « Perindopril erbumine », « Oxybutynin chloride », « Pramipexole dihydrochloride », « Levodopa » — sans quoi `perindopril` (qui se résout en `base_generic='perindopril erbumine'`) et ses semblables perdaient le statut « courant » (bonus / seuils abaissés `COMMON_*`).
- **Table `common_meds` droppée** des bases `app/` et `med_grounding/` ; `self.common` alimenté uniquement par `load_common_json()`.
- Revalidé sur les transcripts de référence (33 items, textes inline identiques) et les 31 consultations du corpus — aucun changement de résolution.

## 2026-09-05 — Refonte maximale de la base : une molécule = un générique ± marques utiles

- **`meds.sqlite` : 11 898 → 7 980 lignes** (`med_grounding/prune_molecule.py`). Au-delà des doublons de fabricants déjà purgés, la base ne retient plus que l'essentiel dictable par molécule. Retirés : les **copies exactes** du générique (« DIAZEPAM », « FOLIC ACID », « THYROID », « CHLORDIAZEPOXIDE »), les **« générique + décor »** (« CODEINE PHOSPHATE », « METOPROLOL-L », « HALOPERIDOL LA », « METHOTREXATE SODIUM », « CISPLATIN BP », « GENTAMICIN(E) » — sel/dose/forme galénique/libération/pharmacopée/parenthèse retirés → noyau générique), les **FULL_GENERIC couverts par un BASE_GENERIC**, les **doublons BASE par noyau**, et les marques inactives ré-couvertes par un générique.
- **Invariant de résolution** : aucun alias ne devient orphelin — chaque alias d'une ligne retirée est **remappé vers le générique noyau survivant**, et une ligne est conservée si un seul de ses alias deviendrait irrésolu. Cibles `STT_GARBLE` (136), noms de `common_meds.json`, clés `OTC_DISPLAY`/`FR_COMMON` du moteur et médicaments observés dans les consultations réelles (`--corpus-json`) sont intouchables.
- **Validation zéro perte** : transcripts de référence (4 notes) et les 31 consultations du corpus (`consultai-test`) rescanés avant/après — listes et textes inline **identiques**, sauf 3 artefacts phonétiques corrigés (dont la double quetiapine de la consultation 42 : Seroquel + quetiapine, plus de doublon « AG-/VAN-QUETIAPINE »).
- **`seed_common.py` rejoué** : la table `common_meds` référençait les ids de l'ancienne base (périmés) ; elle repointe désormais 118 génériques valides.
- REJOUER `seed_common.py` après tout nouveau `prune_molecule.py --apply`.

## 2026-09-05 — Grounding : posologies fantômes éliminées + garde prose du canal phonétique

- **Fin des posologies fantômes « 1 »** (`_dose_posology`, consultation 42) : la ponctuation forte COLLÉE au jeton brut (« denépésil. », « …à 1,25. ») clôt désormais la capture — le scan ne traverse plus le point vers la phrase suivante ; et un cardinal écrit en lettres (« Un trouble… », « une petite dose ») n'est une dose QUE s'il est suivi d'une preuve de posologie (mot de `_DOSE_WORDS`) dans les 3 jetons suivants. Les 4 items fantômes « 1 » (Seroquel, quetiapine, denépésil, la ketiapine) sortent de la liste, la vraie dose « 1,25 » de Zyprexa est conservée, et les doses en lettres légitimes (« vingt-cinq mg ») restent captées.
- **Garde prose conf-élastique du canal phonétique** (`phonetiques_texte`) : un mot entendu avec confiance par le STT (absent des clés douteuses) n'est proposé comme piste médicament que s'il colle phonétiquement comme un vrai garble — miroir des seuils `CONF_PHON_PROSE_DOUTEUSE`/`COMMON_PHON_PROSE`. Un score moyen est de la prose (« renouvelé » → Renvela 0.75 ne sort plus comme piste avec posologie « 30 jours ») ; les vrais garbles mal entendus restent exemptés, et la garde est inactive sans métadonnée de confiance (conf-élasticité).
- **Zone de liste : la queue de dose séparée par une ligne vide reste dans la liste** : un transcrit « …atorvastatine 40 puis metformine 850  \n bid » n'isole plus la dose (« 850 BID » sortait du bloc `encadrer`) — chaque bloc est étendu sur les jetons de dose (nombre/unité) qui le suivent immédiatement.
- Revalidé sur les transcripts de référence (33 items, aucun changement) et sur la consultation 42 (zéro perte collatérale).

## 2026-09-05 — Grounding : déduplication élargie des marques de fabricants génériques

- **20 préfixes fabricants ajoutés au prune et à la canonicalisation** (`accel, ach, alti, ava, bio, gd, gen, med, nat, ntp, nu, odan, phl, priva, pro, reddy, rhoxal, riva, torrent, van`) — désormais reconnus à la fois par `prune_generic_mfg.py` (déduplication 1 marque/molécule à la refonte de `meds.sqlite`) et par `_canonicalize` (règle 1/1b du moteur app + du moteur de référence `match_meds.py`). Un clinicien dictant « van-quetiapine » ou « riva-metformin » reçoit le générique (`quetiapine`, `metformine`) au lieu de la marque de fabricant.
- **Canonicalisation bornée par tokens** (`Rule 1b`) : le préfixe n'est élagué que s'il est suivi d'une limite de mot — corrige la fausse canonnaisation `AVAPRO` → `pro` (l'irbésartan Sanofi commençait par `ava` mid-word). Les marques de combinaisons (VAN-LOSARTAN-HCTZ…) restent intactes (molécule non couverte par un générique).
- **Contrainte vérifiée** : après refonte, les 5 483 lignes génériques (`BASE_GENERIC`/`FULL_GENERIC`) sont conservées et chaque molécule dédupliquée garde au moins un générique. Marques `VAN-*` : 38 → 9 (représentants de combinaisons uniquement), jamais de générique retiré.

## 2026-09-05 — Grounding : zone de médicaments englobante + privilège « common med » 0.1

- **Les doses dictées EN LETTRES comptent comme preuve de dose** (`_nb_lettres` / `_drapeaux_dose` : « vingt-cinq », « trente-cinq », cap 999) dans les quatre constructeurs de drapeaux (`normalize`, `phonetiques_texte`, `_region_medlist`, `suggestions_texte`). Une liste « Synthroid, vingt-cinq microgrammes. Risée de renate, trente-cinq par semaine » étend désormais sa région confirmée au garble multi-mots (n° 39/43 : région `[117..127]` au lieu de `[117..119]`). Les dates (« deux mille vingt-six » = 2026) restent exclues (cap 999).
- **Règle produit « à sim semblable, le common med l'emporte »** (`_classer_candidats`, `COMMON_PRIVILEGE_GAP = 0.10`) : un MÉDICAMENT COURANT à moins de 0.10 de similarité du meilleur candidat passe en tête — sur les quatre chemins (rewrite phrase, rewrite mono-token, hints phonétiques, suggestions). Corrige « Risée de renate » → risedronate 0.769, qui était REJETÉ car son 2e voisin Q-RISEDRONATE (même molécule) tombait dans l'ancien écart `COMMON_JOIN_GAP` 0.08. Le rejet « voisin similaire » disparaît.
- **Déduplication par molécule** (`_molecule_cle`) : générique + marques du même principe actif (risedronate / Q-RISEDRONATE / Actonel) ne se concurrencent plus — le LLM reçoit les 2 meilleures MOLÉCULES distinctes, courant priorisé, jamais de doublon de marque.
- **Common meds plus sensibles** : planchers phonétiques des courants abaissés (`COMMON_PHON_FLOOR`/`COMMON_PHON_NOPOSO` 0.68→0.62) — les hints faux positifs sont préférés aux courants manqués (le LLM fait le tri sémantique avec le contexte clinique).
- **Passe phrase multi-mots dans le canal hints** (`_phrase_candidats_multi`) : dans une région de liste confirmée, une jointure ortho ≤ 3 mots + articles émet la piste « Risée de renate » → risedronate (`source: "phonetic"`, posologie « 35 par semaine ») SANS jamais réécrire le transcrit.
- **`suggestions_texte` réparé** : il passait `[False]*n` à `_medlist_regions` (région inerte) ; il utilise maintenant les vrais drapeaux + un **canal région** (un courant situé dans une liste confirmée est suggéré même sans dose ni doute STT).
- **Posologie captée avec les nombres en lettres** : `_dose_posology` exprime « trente-cinq par semaine » → « 35 par semaine » ; « par » n'est retenu que suivi d'une fréquence (jamais « … gérée par autrui … »).
- **Régression lab corrigée** : hors région confirmée, un nombre en lettres après un ion de laboratoire (« Sodium cent quarante et un ») n'est plus crédité comme dose — l'électrolyte n'est plus réécrit (`posology`, branche « nombre » réservée aux chiffres hors région).
- Revalidé sur les transcripts de référence (régions, hints et réécritures identiques) + n° 39/43 (région étendue, piste risedronate présente, transcrit non réécrit).

## 2026-09-05 — Génération plus rapide : normalisation pré-calculée + télémesure des calculs

- **Le pré-traitement déterministe sort de la fenêtre d'attente.** Au « Terminer », `_finalize_grounding` PRÉ-CALCULE désormais en tâche de fond le texte déjà normalisé (inline sûr médicamenteux + termes gériatriques) et le persiste (`normalized_transcript` + `inline_fixed_json`) : `api_generate` le réutilise quand le transcrit n'a pas changé, au lieu de re-résoudre ~5-14 s au clic. Le cache est invalidé sur édition du transcrit, retranscription et import, et re-persisté à chaque génération (valable pour la suivante).
- **Un seul scan plein texte en cas de course « Terminer » → « Générer ».** La génération ATTEND maintenant (bornée, ~30 s) le scan de fond déjà armé par le « Terminer` (`_grounding_events`) plutôt que d'en lancer un second synchrone : même résultat, et les ~10-17 s de phonétique ne sont plus payées deux fois au pire moment. Le scan synchrone ne sert plus que de filet (aucun scan de fond).
- **Statistiques de calcul dans les métadonnées de la consultation** (`compute_stats_json`) : durées du scan plein texte et du pré-calcul (« Terminer ») + durées déterministes de la génération (audio, normalisation avec `normalize_source` precomputed/compute, gériatrique, mots douteux) + télémétrie LLM (`llm_ttft_ms` — premier jeton — et `llm_total_ms`). Timings et compteurs uniquement, aucune donnée clinique.
- **Affichage.** Le panneau « Informations techniques » ajoute « pré-traitement déterministe / modèle (1er jeton) / total » (fr/en, `debug.compute`) ; l'onglet admin « Statistiques » affiche `deterministic_seconds` et `ttft_seconds` à chaque ligne du journal de génération — valeurs figées SUR L'ÉVÉNEMENT (`usage_events.compute_stats_json`) pour montrer chaque génération telle qu'elle s'est déroulée, et non la dernière connue de la consultation.
- Colonnes ajoutées automatiquement (migration `_ADDED_COLUMNS` : `compute_stats_json`, `normalized_transcript`, `inline_fixed_json` sur `consultations` ; `compute_stats_json` sur `usage_events`).

## 2026-09-05 — Vocabulaire curaté : élargissement des médicaments courants + termes gériatriques

- **`app/common_meds.json` — 38 entrées ajoutées** (100 → 138, après dédoublonnage, catégories nouvelles) : inhibiteurs de la pompe à protons (Pantoprazole/Pantoloc, Oméprazole/Losec, Rabéprazole/Pariet, Lansoprazole/Prevacid, Ésoméprazole/Nexium), anticoagulants/antiplaquettaires (Apixaban/Eliquis, Rivaroxaban/Xarelto, Dabigatran/Pradaxa, Édoxaban/Lixiana, Warfarine/Coumadin, Clopidogrel/Plavix, Ticagrélor/Brilinta, Aspirine), opioïdes (Hydromorphone/Dilaudid, Morphine/Statex, Oxycodone/OxyNEO, Fentanyl/Duragesic, Tramadol/Ultram), vessie hyperactive (Oxybutynine/Ditropan, Solifénacine/Vesicare, Tolterodine/Detrol, Mirabégron/Myrbetriq, Darifénacine/Enablex), HBP (Tamsulosine/Flomax, Finastéride/Proscar, Dutastéride/Avodart, Alfuzosine/Xatral), santé osseuse (Alendronate/Fosamax, **Risédronate/Actonel**, Cholécalciférol/D-Tabs), transit (Polyéthylène glycol/RestoraLAX, Docusate/Colace, Séné/Senokot), rythme cardiaque (Digoxine/Lanoxin) et « other » (Lévothyroxine/Synthroid, Acétaminophène/Tylenol, Ibuprofène/Advil, Vitamine B12).
- **`app/geriatric_terms.json` — 7 entrées ajoutées** : réécritures déterministes « corps de Louis » → corps de Lewy, « qu'y aissante/qu'y aissant » → quiescente/quiescent, « brady/hypo kinétique » → bradykinétique/hypokinétique, « bras tikinétiques » → bras akinétiques ; hint phonétique « noïka » → signe de Noïka (manœuvre de renforcement, examen Parkinson).
- Revalidé sur les transcripts de référence (médicaments en liste reconnus, garbles réels corrigés, prose non touchée).

## 2026-09-04 — Grounding : liste définitive = scan plein texte au « Terminer » + seuil de paire 0.78

- **Les hints médicaments du LLM partent désormais toujours d'une liste COMPLÈTE.** La liste persistée au « Terminer » était l'ACCUMULATION live par fenêtre de queue (~600 derniers mots, `maxi_phon=8`) : les garbles dictés en début de note n'atteignaient jamais les hints — n° 42 : « sérocoïl » → Seroquel absent, le modèle inventait « sertraline ». `_finalize_grounding` exécute maintenant un **scan plein texte** (`extract_validation_items` sur le transcript complet, avec la confiance STT complète), persisté dans `med_grounding_json` avec la marque `grounding_finalized_at`.
- **Garde de fraîcheur à la génération.** Sans `grounding_finalized_at`, le `med_grounding_json` ne provient que de l'accumulation live (brouillon) : la génération recalcule alors en synchrone (`_apply_grounding`) avant de bâtir `MEDICAMENTS_SOUPCONNES`/`MEDICAMENTS_PHONETIQUES`. Le LLM ne reçoit plus jamais une liste partielle, même dans la course « Terminer » → « Générer » (coût ~10-17 s, une seule fois par brouillon). Colonne ajoutée automatiquement (migration `_ADDED_COLUMNS`).
- **Seuil de paire abaissé à 0.78** (`CONF_PHON_PAIRE_PROSE_DOUTEUSE` 0.80→0.78) : « donné pésil » → donepezil (score 0.79, le « s » sourd final de « pésil ») rejoint « Donné Pézil » dans les candidats phonétiques. Revalidé : un seul couple ajouté en pire cas (tout-douteux) sur 5 transcripts, zéro régression sur les 4 transcripts de référence (pas de `transcript_conf` → chemin paire inerte).

## 2026-09-04 — Dictée live : fin des phrases répétées (contexte cross-tranche + dédup des redites)

- **Cause** : la dictée découpe l'audio en tranches de ~10-11 s transcrites
  ISOLÉMENT (aucun retour du transcript précédent). Un modèle ASR qui reçoit
  le début d'une phrase sans son contexte la « répare » en réinventant la fin
  → la même phrase ressort en queue de tranche N puis en tête de tranche N+1
  (« Sur 30, puis a augmenté à 23 sur 30. » / « **Et puis, il** a augmenté à
  23 sur 30. », « l'**hyprexa** » / « l'**hyper-exa** »), souvent avec un
  sujet inventé. Vérifié par re-transcription du webm entier en UNE passe sur
  le même modèle : 0 doublon → c'est bien le découpage sans contexte.
- **Contexte cross-tranche** (`stt.transcribe_payload(..., contexte_precedent)`) :
  chaque tranche envoie la QUEUE du transcript stable (`_contexte_tranche`) au
  fournisseur via la clé `prompt` (contrat OpenAI, accepté par l'endpoint Cohere
  testé). Le modèle ASR garde la continuité au lieu de réinventer la phrase
  coupée. Appliqué au chemin live (`_transcribe_one`), à la stabilisation
  (`_rewrite_boundary`) et au filet de fin (`_transcribe_region`).
- **Dédup des redites** (`_dedupe_adjacent`, appliqué en fin de dictée par
  `_assainir_doublons` et à chaque bloc réécrit) : retire les échos adjacents
  (phrase tronquée reprise, phrase identique/reformulée, reprise de frontière
  queue/tête) tout en PRÉSERVANT les anaphores légitimes (« suivie pour une
  HTA » / « suivie pour un diabète » — une donnée clinique distincte d'un seul
  côté bloque la fusion). Le transcript propre n'est jamais modifié (NO-OP).

## 2026-09-04 — Suggestions médicaments : le LLM les applique (consigne + migration)

- **Les blocs `MEDICAMENTS_SOUPCONNES` / `MEDICAMENTS_PHONETIQUES` sont désormais
  à APPLIQUER, plus à « confirmer sans les recopier normalement ».** Un modèle
  rapide SANS raisonnement (DeepSeek v4 flash, reasoning off) lisait les
  candidats comme des « pistes à ne pas copier aveuglément » et les écartait
  tous. La consigne générale (§ 4, FR + EN) dit maintenant : en cas
  d'**incertitude sur un nom** — terme déformé, douteux ou inconnu — **écris
  d'office le candidat suggéré** (lecture la plus probable) ; n'écarte un
  candidat QUE s'il contredit manifestement la posologie, le principe attendu
  ou la pathologie — un simple doute, une hésitation ou une orthographe
  inhabituelle ne justifie jamais de revenir au terme brut de la dictée.
  Migrations `migrate_general_prompt_meds_apply_hints` puis
  `migrate_general_prompt_meds_favor_suggestions` portent la consigne dans la
  version personnalisée en base (idempotentes, dédupliquent le tiret « noms
  déformés », laissent intact un fragment retravaillé par le médecin) ; la
  migration `migrate_general_prompt_meds_resolution` évite de ré-insérer
  l'ancien bloc quand la nouvelle consigne est déjà présente. Les libellés des
  blocs (`MEDICAMENTS_PHONETIQUES`, FR + EN) portent la même règle de défaut.
- **G2P français : le « c » doux devant e/i/y se prononce /s/.** La règle naïve
  « c »→/k/ codait « cinémète » comme /kinemete/ — à égalité phonétique avec
  KINERET (anakinra), dont le hint contredisait Sinemet dans le prompt
  (note 39). Avec les règles `ce/ci/cy/cé/cè/cê`→/s/, « cinémète » → /sinemete/
  et Sinemet (lévodopa) devient le candidat phonétique UNIQUE (KINERET écarté,
  régression nulle sur les 4 transcripts de référence ; Eliquice→eliquis
  75→88 et Citagliptine→sitagliptine 92→100 par simulation assainie).
- **La cible d'un hint phonétique est CE QUI A MATCHÉ.** Les items
  `MEDICAMENTS_PHONETIQUES` portent désormais la clé `canonical` = le nom
  canonisé par le moteur : une marque matchée affiche la marque
  (« cinémète » → **Sinemet**, « motylium » → **Motilium**) ; un générique
  matché affiche le générique (« Visoprolol » → bisoprolol). Le niveau de
  correspondance réel (`level`) remplace le `BASE_GENERIC` codé en dur dans la
  passe G2P. Rappel : sans lui, un modèle rapide voyait « Cinémette →
  levodopa » et écrivait « Levodopa (Cinémette) » en conservant le garble —
  la consigne § 4 interdit désormais explicitement de conserver le mot dicté
  (ni entre parenthèses, ni accolé).

## 2026-09-04 — Transcription : persistance des info-bulles au rechargement

- **Les tooltips du transcrit persistent désormais après refresh / réouverture
  d'un brouillon.** `GET /api/consultations/{id}` renvoie le champ `geriatric`
  (termes gériatriques recalculés) aux côtés du `med_grounding_json` existant,
  et `openDraft` (frontend) reconstruit le registre `transcriptCorrections` à
  partir de `draft.geriatric` + des médicaments persistés puis ré-affiche le
  surlignage. Auparavant la persistance s'appuyait uniquement sur
  `med_grounding_json` (onglet Validation), et l'onglet Transcription perdait
  ses tooltips au rechargement.

## 2026-09-04 — Transcription : surlignage + info-bulles (termes gériatriques ET médicaments)

- **L'onglet Transcription surligne désormais les cibles au rollover.** La
  transcription affiche le texte **brut** ; chaque terme gériatrique **et**
  chaque médicament détecté est **souligné et en italique**, et l'info-bulle au
  survol montre `[garble] → [lecture]` avec la confiance (score `%` + posologie
  des médicaments, `(à confirmer)` pour les pistes phonétiques, valeur combinée
  des hints gériatriques). Le texte brut reste la source — l'info-bulle révèle
  la correction sans réécrire ce qui a été dicté.
- **Correctifs du surlignage** : `renderTranscriptHtml` marque désormais la
  forme **garble** effectivement présente dans le texte (au lieu de chercher la
  forme corrigée, introuvable → aucun span → pas d'info-bulle), les
  `med_grounding` / `med_grounding_result` (SSE + HTTP) alimentent un registre
  **unifié** termes gériatriques + médicaments, et les spans `.term-corr` ont
  `pointer-events: auto` pour que le survol fonctionne malgré le conteneur
  `pointer-events: none` (le textarea reste scrollable).

## 2026-09-04 — Termes gériatriques : enrichissement du vocabulaire

- **Nouvelles entrées curatées** dans `geriatric_terms.json` :
  - **Réécrits inline** (déterministe) : ISO-SMAF (multi-désignations
    « izo-smaff » / « iso smaf »…), Maison Aloïs, TEP-Scan (dicté « pet scan »
    ou « TEP-Scan »), et le CLSC déjà présent.
  - **Suggestions phonétiques** (`phonetic: true`, avec confiance combinée) :
    TDM, CHSLD, TUG, Reisberg, leucopencéphalopathie → leuco-encéphalopathie,
    leucopatie → leucopathie, UTRF, URFI, RI, LSPA.
  - **Équivalences pré-orthographiées** : leucoaraïose, leucopathie.

## 2026-09-04 — Termes gériatriques : confiance des hints + LLM aveugle aux corrections inline

- **Confiance combinée sur les hints gériatriques de type « garble ».** Les
  entrées marquées `phonetic: true` (ex. « tep scan » → TEP-Scan) portent
  désormais une **confiance `sqrt(min_stt × sim)`** — même convention que les
  suggestions phonétiques des médicaments : **plus basse = piste plus forte**
  (STT incertain + phonétique proche → garble probable). Le bloc
  `<<<HOMOPHONIES_CE_CALL>>>` l'affiche (`— confiance X.XXX`) quand elle est
  présente. Les **équivalences autoritaires** (sans `phonetic`, ex. « mini
  mental » → MMSE) restent **sans confiance** : le mapping est de référence,
  pas un doute.
- **Le LLM est aveugle aux corrections inline.** Les formes déjà corrigées en
  inline — médications et termes gériatriques — sont retirées du bloc
  `<CONFIANCE_MOTS>` (`doutes_pour_texte(..., ignores=inline_fixed)`) : le
  modèle ne re-seconde-guess pas une correction déjà faite et auditable, et les
  hints gériatriques GARBLE sont calculés sur le même texte corrigé que le
  `<<<DICTEE`. Le calcul de `CONFIANCE_MOTS` est déplacé après la construction
  de `inline_fixed` (médicaments **et** termes gériatriques).

## 2026-09-04 — Termes gériatriques : module à part, réécriture déterministe + surlignage

- **Nouveau module `geriatric_terms`** (`app/geriatric_terms.py` + `geriatric_terms.json`),
  séparé de la correction des médicaments (`med_grounding`) : établissements,
  abréviations et tests cognitifs du réseau québécois (Hôtel-Dieu de Québec,
  HTO, CLSC, MMSE…). Le fichier ne porte **aucun nom de médicament**, et un mot
  déjà corrigé par la correction des médicaments est **protégé de collision**
  (le médicament gagne) — il n'est donc jamais réécrit deux fois.
- **Réécriture déterministe dans le texte (canal 1)** : les termes au sens
  unique (`mini mental`/`MMS`/`mini mental status` → `MMSE`, multi-désignations
  convergées) sont corrigés AVANT le modèle, zéro attention de l'LLM. À la
  génération, une réécriture n'est appliquée que si la reconnaissance vocale
  était incertaine (confiance < 0.98) — on ne « corrige » pas un mot bien
  entendu. Pendant la dictée, les termes corrigés apparaissent **surlignés en
  italique-souligné** dans la transcription avec un rollover `[garble] →
  [correction]`.
- **Canaux homophones repensés** : `homophones.py` est supprimé ; ses entrées
  migrent dans `geriatric_terms.json` — les **homophonies ambiguës** (canal
  `prompt_hints`, lecture possible multiple) restent injectées au modèle dans
  le bloc `<<<HOMOPHONIES_CE_CALL>>>` (jugement clinique), et seules les lignes
  pertinentes de la dictée voyagent dans le prompt.

## 2026-09-04 — Retrait du pipeling « deux passes » : retour à la passe unique

- **Le pipeling « deux passes » est retiré** (`note_renderer.py`, le réglage
  `note_pipeline`, l'extraction structurée JSON de la passe 1 et
  `tools/regression_pipeline.py` sont supprimés). La génération repose de
  nouveau sur **une seule passe** : le modèle lit le gabarit et rédige la note
  Markdown complète, structure comprise. Le retrait élimine les régressions
  constatées (JSON invalidé, perte de contenu à la traversée
  dictée → JSON → Markdown, gabarits à tableaux inéligibles à la passe 2) au
  profit de la fiabilité éprouvée de la passe unique.

## 2026-09-04 — Grounding : réutilisation de la liste live, dictée inline harmonisée

- **Corrections localisées par rubrique + contexte** : chaque ligne de
  « Corrections et éléments à valider » commence désormais par la rubrique du
  gabarit (entre crochets) suivie d'un extrait de contexte, pour retrouver
  aisément l'élément dans le document (« [Médicaments] ...Xanax 0,5... →
  à confirmer »). Consigne générale et schéma d'extraction mis à jour, avec
  migration en base respectant les consignes personnalisées.
- **Corrections : regroupement par rubrique, contexte complet, anti-doublons** :
  pour alléger la lecture quand beaucoup d'items partagent la même rubrique,
  tous les éléments d'une rubrique sont désormais regroupés sur une seule
  ligne (séparés par « ; ») ; le contexte demandé est un extrait complet et
  grammatical, jamais une tranche inintelligible ; et chaque élément
  n'apparaît qu'une seule fois (aucun doublon, quelle que soit sa répétition
  dans la dictée). Consigne générale (FR/EN) et user prompt mis à jour,
  migration en base respectant les consignes personnalisées.
- **Corrections : un simple retrait de virgule n'est plus signalé** : le STT
  insère des virgules entre les entrées de la liste de médicaments, que le
  modèle retirait ensuite et pouvait signaler sans sens clinique (« Amatine,
  7,5 mg, TID » → « Amatine 7,5 mg TID »). La consigne (§ 6 + user prompt)
  interdit désormais de signaler un retrait/ajout purement typographique de la
  liste (virgule, point-virgule, point, normalisation d'abréviation/unité
  **sans changement de sens clinique**) — seuls comptent les éléments à sens
  clinique (nom, dose, voie, fréquence à confirmer).
- **Corrections : liste pointée** : la section « Corrections et éléments à
  valider » est désormais rendue en **puces** (`- …`), une par correction, au
  lieu d'un pavé continu. Le rendu refend chaque entrée quand le modèle groupe
  plusieurs rubriques sur une ligne (« …→ à confirmer ; [Plan] … »), au
  point-virgule qui précède une nouvelle rubrique « […] », sans jamais casser
  un « ; » de contexte.
- **Réutilisation de la liste pointée (latence au « Terminer »)** : la liste
  des médicaments est désormais calculée **une seule fois**, en continu pendant
  la dictée (`med_grounding_json`, accumulée par frontière à `maxi_phon=8`) et
  **réutilisée telle quelle** au lieu de relancer des scans phonétiques pleins
  texte (~17 s × 2) à la génération et au « Terminer ». Le grounding final
  (``_finalize_grounding``) publie l'accumulé sans re-scan — ~0 s au lieu de
  ~17 s — et la génération lit les hints dans la liste persistée au lieu de la
  recalculer. La retranscription et l'import gardent la passe exhaustive
  (``_apply_grounding``), qui est leur seule source. La liste live retrouve
  tous les candidats des scans pleins (rétrotest sur les transcriptions de
  référence) ; les items concordent donc entre l'onglet Validation, la dictée,
  le « Terminer » et la note.
- **Dictée corrigée en inline dans les DEUX pipelines (harmonisation)** : en
  **passe unique comme en deux passes**, le texte envoyé au modèle est la
  transcription corrigée par l'inline sûr (`normalize(inline_safe=True)`) — la
  passe unique envoyait du brut. Le **coût de ~5-14 s de ce `normalize`
  déterministe est conservé** à la génération (résolution mot-à-mot), les scans
  phonétiques ayant, eux, été remplacés par la réutilisation.
- **Hints mutés pour l'inline** : un item déjà écrit littéralement dans la
  DICTÉE (corrigé en inline) n'est **plus re-suggéré au modèle** (redondant /
  confusant) — son `garble` et sa correction restent affichés dans l'onglet
  Validation. Les candidats phonétiques des garbles non corrigés en inline
  continuent d'être proposés.

## 2026-09-03 — Grounding : récuration prose/STT très confiant, lab, base régénérée

- **Composés multi-mots** : la TÊTE d'un composé déjà résolu est bloquée dans
  les pistes phonétiques/suggestion (`Hamelot d'épine` → amlodipine, sans que
  `Hamelot` seul repasse vers ADMELOG) ; une paire portant un mot de protocole
  ou une ancre n'est jamais un médicament (`BID oméprazole`).
- **`BAN_ORTH` étendu à la passe des paires** : « La vitamine » → `vitamin e`
  (anglais) ne sort plus d'aucune voie.

27 faux positifs constatés sur le corpus récent, traités en quatre axes :

- **Garde « prose très confiante »** (`SUGGEST_HIGH_SIM = 0.85`) : un jeton
  capté par le STT avec quasi-certitude (≥ 0.95) mais à similarité faible est
  un mot français stable, pas un garble — exclu même sous un canal dose de
  forme (« timbre », « crème »). Élimine `commencé→CALQUENCE`,
  `Retour→CRESTOR`, `façon→YOCON`, `applique→ELIQUIS`, `composante→acamprosate`.
- **Pluriel + prose STT déformée** : `_HINTS_PROSE` reconnaît les pluriels
  (`nausées`, `douleurs`) et les formes STT déformées (`vicelle` = « vit
  seule », `peritine` = ferritine, `viales` = flacons). La marque OTC **NAUSEX**
  est **bannie** de la base (impossible de résoudre le symptôme en dimenhydrinate).
- **`dillé`/`dillée` = DIE** : mots de fréquence posologique normalisés
  (`DOSE_FREQ_SINGLE`) et jamais des médicaments (`PROTOCOL_WORDS`).
- **Laboratoire vs médicament** : gate `LAB_ION` étendu (fonctionne désormais
  aussi pour les entrées à espaces : « vitamine d ») + appliqué aux pistes
  phonétiques/suggestion — « La vitamine D est réduite à 41 » est traitée comme
  bilan, « vitamine D 10 000 UI » reste un supplément. Le générique **anglais**
  `vitamin e` est banni des sorties (`BAN_ORTH`) : en clinique française on
  écrit « vitamine E », pas « vitamin e » ; le français `vitamine e` reste un
  ion de laboratoire.

Base régénérée (`build_db` → `seed_common` → `seed_aliases` → `prune_db` →
`ban_terms` → `fix_inactive_otc` → `prune_scope` → `prune_otc` →
`prune_generic_mfg`) : les **sels manquants** (acetate/valerate/carbonate/
nitrate/gluconate/lactate…) font enfin de `fludrocortisone`, `formoterol`,
`leuprolide`… des génériques nus (résolution exacte, plus de repli phonétique
vers hydrocortisone). `d'excellent → Exelon` (timbre rivastigmine) seedé en
STT_GARBLE déterministe.

## 2026-09-03 — Validation « Médicaments normalisés » : format uniforme + faux positifs chassés

L'onglet « Validation » affiche désormais chaque médicament de façon uniforme —
garble d'origine en italique → nom corrigé en gras (marque en capitale initiale,
générique en minuscules), dose en clair, confiance en fin de ligne
(`%` + « à confirmer » pour les pistes), tri par confiance décroissante. Une
correction inline porte aussi le garble dicté (`ketapine` → `_ketiapine_ →
**quétiapine**`).

Durcissement du moteur de grounding contre les faux positifs de prose portés
par une dose ou un doute STT bas :
- mots de fréquence français (`trois`… `fois`, `besoin`, `coucher`) et
  organisationnels (`service`) exclus des candidats médicaments ;
- `SUGGEST_DOUBT_SIM = 0.75` : une piste sans dose voisine exige une forte
  similarité (ortho ou phonétique) — élimine `coupe→copper`, `Godette→MODECATE`,
  `section→pectin`, `Robert→ROTER`, `débuté→DOBUTREX` sans perdre `Tépin`/
  `physothérodine` ;
- un jeton déjà médicament courant n'est jamais remappé vers un autre
  (`Fludrocortisone`→cortisone) ni une queue de composé (`folique`→ELIQUIS
  quand `acide folique` est déjà résolu) ;
- `hemine` (déformation de « mini » dans « mini mental ») bloqué via
  `_HINTS_PROSE` (`hémine mentale` ≠ clométhiazole).

## 2026-09-03 — Marqueurs de liste épurés au rendu (plus de « - - » ni « 1. 1. »)

Le renderer de la passe 2 (`note_renderer.py`) re-marque chaque item de liste
(puce `- ` ou numéro `N. `) selon le gabarit, mais ne retirait pas les
marqueurs de tête que le modèle de la passe 1 peut déjà avoir émis malgré la
consigne. Certains modèles renvoyaient des items préfixés (« - Alerte… »,
« 1. Trouble… ») : le rendu aboutissait à « - - … » (Examen, Investigation) et
« 1. 1. … » (Impression, Plan) — observé sur la Note 8 (gemma). Un nettoyage
idempotent (`_nettoyer_item`) retire désormais tout marqueur de tête
(numéroté, puce, au besoin répété) avant re-marquage, sur tous les chemins de
liste (liste pure, rubrique mixte phrases/items, texte multi-lignes). La
normalisation est universelle : quel que soit le modèle, exactement un
marqueur. Les dosages en tête d'item (« 2.5 mg », « 1.5 ») ne sont pas touchés.

## 2026-09-03 — Correction médicaments : liste « courants » priorisée + seuils abaissés

Les médicaments les plus dictés en consultation (ordonnance géronto/gériatrique
& ambulatoire : metformine, quétiapine, ramipril, levothyroxine…) sont aussi
les plus déformés par la reconnaissance vocale et les plus coûteux à manquer.
Une table `common_meds` curatée (~118 médicaments, renseignée par
`med_grounding/seed_common.py`) les distingue désormais dans le moteur de
grounding (`app/med_grounding.py`) :

- **Bonus de score** (`COMMON_BONUS`) : un médicament courant franchit le seuil
  de réécriture avec UN SEUL signal de contexte au lieu de deux.
- **Barrières abaissées** (`COMMON_ORTHO_FLOOR`, `COMMON_PHON_FLOOR`,
  `COMMON_PHON_PROSE`, `COMMON_PHON_NOPOSO`) : un nom courant légèrement
  déformé entre plus facilement en piste phonétique « à confirmer » et en
  prose douteuse.
- **Confiance STT** : un candidat courant porté par une dose est corrigé même
  un cran au-dessus de la barre de prose sûre (plancher de rejet remonté à 0.96
  vs 0.92), seuls les tokens presque sûrs restant refusés.
- Les garde-fous restent intacts : les mots de prose (`FRENCH_STOP`,
  `_HINTS_PROSE`, prose sûre) restent bloqués et les médicaments hors liste
  conservent leurs seuils historiques — pas de nouvelle source de faux positifs
  (vérifié sur les transcripts de référence).
- Correction d'une collision de prose : « des prochains dents » (dictée =
  « proches aidants »/« prothèses dentaires ») flouait phonétiquement sur
  « protein s ». Les formes manquantes `prochain`/`prochaine`/`prochains`/
  `prochaines` sont ajoutées à `FRENCH_STOP` auprès de `proche`/`proches`.
- **Résolution multi-mots des courants** : le join orthographique de phrase
  (`_resolve_phrase` — « Périn de prille » → perindopril) est désormais
  « common-aware » : un médicament courant y est admis un cran en dessous
  (`COMMON_JOIN_FLOOR` 0.62 vs 0.70, `COMMON_JOIN_GAP` 0.08 vs 0.12). C'est le
  plus prescrit, donc le plus déformé. Seed `perin de prille` → perindopril
  ajouté en parallèle (`med_grounding/seed_aliases.py`).
- **Réécriture inline agressive des courants** (`COMMON_INLINE_MINLEN/SIM/STT`):
  au-delà du mode `inline_safe` historique, un jeton COURANT est réécrit dans le
  corps du texte même pour une correspondance imparfaite quand il passe trois
  garde-fous : longueur phonétique ≥ 5, similarité ≥ 0.80, confiance STT < 0.98.
  « quetzapine »→quetiapine, « méthormine »→metformin, « Dapamide »→indapamide,
  « Hydrochlorothiadide »→hydrochlorothiazide. Le garde de longueur (5) bloque
  des faux positifs courts que le plafond de confiance seul ne suffisait pas à
  arrêter (« six »→Lasix dans des dates « vingt-six », prose, STT 0.955-0.977).
- **Piste SUGGESTION étiquetée en confiance** (`suggestions_texte` +
  `SUGGEST_CONF_MAX`/`CONF_SUGGEST_SIM`) : toute résolution vers un médicament
  (courant ou non) est proposée au modèle — jamais réécrite — quand elle est
  portée par une dose/forme voisine OU très douteuse sans dose. Chaque piste
  porte une **confiance combinée** `√(STT × similarité)` rendue dans
  `MEDICAMENTS_PHONETIQUES` (« confiance 0.871 ») : plus elle est basse, plus le
  nom est probablement déformé. Le canal dose (mg/BID/« timbre »…) sauve les
  vrais garbles NON courants (activant→ativan, Poumadin→warfarine,
  Piclone→zopiclone, d'hertapenem→ertapenem) ; le canal doute (sans dose,
  confiance combinée < 0.72) ne retient que les noms nus très mal entendus.
Vérifié sur 12 dictées réelles : ~60 % de bruit de prose en moins (les mots
   ordinaires flouentaient vers des noms obscurs de la BDP) sans perdre un seul
   garble réel.
- **Priorité COURANTS renforcée sur les listes de médicaments, selon confiance** :
  la liste `common_meds` (curatée + JSON) coupe davantage de garde-fous quand la
  confiance STT le justifie —
  - la réécriture inline agressive d'un COURANT passe désormais avec **ou une
    dose voisine, ou une confiance STT < 0.95** (au lieu du seul plafond 0.98) :
    la dose est la preuve physique qui sépare un vrai garble dicté (« myrtazapine »
    →mirtazapine, « Dapamide »→indapamide, « méthormine »→metformin, tous portés
    par une posologie) de la prose parfaitement entendue ;
  - l'admission en liste Validation (anti-fantôme) cède pour un COURANT nu porté
    par une dose ou une confiance < 0.95, et pour une résolution EXACTE à
    confiance faible — sauve les listes dictées SANS doses individuelles
    (« il prend du Lyrica, de la trazodone, du tilénol… » qui apparaissaient
    auparavant comme « fantômes » rejetés) ;
  - la passe des paires phonétiques n'exclut plus les paires collées à une entrée
    EXACTE de la base quand les deux mots ne résolvent pas seuls (bug
    « Doné Pézil » → donepezil, normalisé `donepezil` = clé exacte, écarté à
    tort ; « donné Pézil » de l'autre dictée passait par chance orthographique).
  Vérifié sur les 20 transcripts de référence : +lyrica/+trazodone/+acetaminophen
  (cid 6), +insuline (cid 22), +metformin (cid 24), +donepezil (cid 27), zéro faux
  positif nouveau.
- **Filet de prose élargi à la réécriture inline** : `_HINTS_PROSE` (mots de
  prose clinique qui colisent avec un nom de marque) s'applique désormais aussi à
  la réécriture inline agressive et à l'admission d'item, pas seulement à la piste
  phonétique. Corrige une corruption de prose préexistante (le corpus n'en
  montrait qu'un seul cas, porté par `_resolve_single` à 0.83) : « nausée »
  → dimenhydrinate/NAUSEX était réécrit dans le corps du texte (« Il n'y a pas de
  nausée » devenait « … de dimenhyDRINATE ») et listé dans l'onglet Validation.

## 2026-09-02 — Pipeling « deux passes » : extraction LLM + rendu applicatif

*La mise en forme reposait sur UNE passe unique : le modèle corrigeait la
dictée et rédigeait la note complète, mise en page comprise. La longueur
d'instructions croissante (chaque bogue ajoutait une consigne) dépassait le
problème de transcription : c'est la fidélité d'une génération longue à un
gros jeu de règles structurales qui devenait fragile. Le pipeling est scindé.*

- **Passe 1 (LLM) — extraction/correction** : le modèle corrige la dictée
  (homophonies, doutes, style par rubrique) et renvoie un objet structuré
  (en-tête, sections, corrections) — la partie médicalement difficile, sans
  jamais voir la mise en page.
- **Passe 2 (application) — rendu déterministe** (`note_renderer`) : l'objet
  est mis en page dans le gabarit par du code, sans modèle. La structure du
  gabarit (titres, ordre, listes, numérotation du Plan) ne peut plus être
  déformée, « complétée » ni meublée ; une rubrique sans contenu disparaît.
  Rubriques à paragraphes, à puces, numérotées, blocs à libellés
  (AVQ/AVD/Mobilité) et rubriques mixtes (résumé + plan de la gériatrie)
  sont gérées ; typographie jointe sans lignes vides parasites.
- **Bascules et repli** : nouveau réglage `note_pipeline`
  (panneau → Note, défaut « two_pass ») ; **« single » = trajectoire
  historique intégrale**. Toute extraction en échec (JSON invalide, appel
  vide) ou mise en page incompatible (gabarit à tableau) retombe
  automatiquement sur la passe unique — une dictée n'est jamais perdue.
  Repli immédiat aussi au git (`two-pass-fallback`) et par le réglage.
- **Homophonies extériorisées** (`homophones.py`) : la table du § 2.1 de la
  consigne générale (qui grandissait à chaque erreur captée, pour toutes les
  générations, pertinente ou non) devient une DONNÉE injectée par appel :
  seules les lignes dont le fragment fautif figure dans la dictée arrivent au
  modèle (`<<<HOMOPHONIES_CE_CALL>>>`). La consigne garde la méthode, plus
  deux exemples canoniques ; la liste vit en code, sous contrôle de version.
- **Contrôle de non-régression** : `tools/regression_pipeline.py` (hors
  ligne) rend un rapport synthétique sur les QUATRE gabarits verrouillés et
  vérifie l'ordre des rubriques, la disparition des sections vides, l'absence
  de texte de remplissage, l'en-tête filtré, Plan numéroté, puces, blocs à
  libellés, pied « Rédigé à l'aide de la reconnaissance vocale. » et rubrique
  finale de corrections.
- **Changement d'affichage prévu** : en « two_pass », la note n'arrive plus
  au fil de l'eau pendant la génération (la passe 2 est instantanée) : l'écran
  affiche « Traitement en cours… » puis la note complète d'un bloc.

## 2026-09-02 — Retranscription : suggestions de l'onglet Validation pour les méd nommés en prose

*La retranscription de la consultation 19 (polypharmacie dictée en prose, sans
doses : « du maxéran, de la ricepte, de la benzetropine et du ziprexa ») ne
produisait **aucune** suggestion dans l'onglet Validation. La confiance
mot-à-mot, elle, était bonne (268 clés, 28 douteuses < 0.95) : ce n'était pas
le bug « tout à 1.0 », mais la suppression systématique des noms de méd nus
dictés en prose — chaque médicament réel (déformé ou non) était écarté.*

- **P0 — pistes phonétiques en « prose douteuse »** (`phonetiques_texte`) :
  un jeton DOUTEUX (< 0.95) sans dose à portée n'était admis qu'au sein d'une
  région « liste de médicaments » confirmée ; en prose (« la ricepte »), il
  retombait muet. Un nouveau garde autorise la piste hors région, mais
  uniquement pour une similarité phonétique **très élevée**
  (`CONF_PHON_PROSE_DOUTEUSE = 0.85`) : les vrais garbles passent (ziprexa→
  Zyprexa 1.0, benzetropine→benztropine 0.92, ricepte→Aricept 0.875, maxérant→
  Maxeran), tandis que le bruit de prose douteux reste filtré (Lontin→Celontin
  0.75, continent→Cortiment 0.78, visuelle→Vivelle 0.80).
- **P1 — paire de mots scindés en prose** : « Donné Pézil » (les deux mots
  douteux, chacun >= 5 lettres mais ne résolvant pas seul) est reconnu comme
  le **donepezil** scindé par le STT — la passe des paires ré-admet un couple
  dont les deux membres sont DOUTEUX, même hors dose et hors région, pour une
  similarité >= `CONF_PHON_PAIRE_PROSE_DOUTEUSE` (0.80, le doute sur les DEUX
  mots étant un signal bien plus fort que le doute isolé). Balayage du corpus :
  « Donné Pézil » est le seul couple de ce type, aucun faux positif.
- **Méd correctement entendu non listé** : « maxéran » (0.999, exact) reste
  écarté par le gate « prose sûre » — il est déjà bien écrit, le LLM le voit
  tel quel ; seul le variant déformé « maxérant » obtient une piste.
- **Vérifié** : consultation 19 → **6 suggestions** (Aricept, benztropine,
  Zyprexa, olanzapine, Maxeran, donepezil), zéro faux positif de prose ;
  consultations 17 et 21 **inchangées** (pas de Lontin/continent/visuelle).

## 2026-09-02 — Grounding des listes de méd « transfert TNC vasculaire » (consultation 21)

*La liste dictée (zone « Dans ses médicaments ») n'était détectée qu'à 4/9 :
« Lipar » nulle part, « l'Aldactone »/« la Six »/« Doxazocin »/« Serpaline »
perdus, Calcium absent. Cause racine : un crash `float()` sur les doses
ponctuées (« 6,25, ») tuait silencieusement TOUS les hints phonétiques, et le
repérage de liste exigeait une dose juste après chaque nom.*

- **P0 — crash phonétique réparé** (`phonetiques_texte`) : les doses en fin de
  liste (« 6,25, », « Doxazocin. 4. ») portent la ponctuation de liste ; le
  `float()` brut sur « 6.25. » levait une exception que `extract_validation_items`
  avalait — **plus aucun hint phonétique**. Helper `_dose_nb()` + `_dose_posology`
  qui élaguent la ponctuation avant conversion : les pistes Aldactone, Doxazosin
  et Sertraline remontent au modèle.
- **P1 — seeds nouveaux** (`seed_aliases.py`, DB regénérée) : « lipar → Lipitor »
  (phonétiquement 0,57, sous tout seuil — seed exact indispensable) et
  « la Six → Lasix » (bigramme STT). Les deux DB (`app/` + `med_grounding/`)
  remises à jour ensemble.
- **P2a — article soudé** : « l'Aldactone » (STT colle l'article au nom) décodé
  via `_strip_glued_article` — la forme découpée n'est essayée que si la forme
  complète ne résout pas déjà, pour ne jamais tronquer un vrai nom
  (« lasix » ≠ « la »+« six »).
- **P2b — bigramme garble « la Six » → Lasix** : la voie multi-mots de
  `_lookup_exact` testait maintenant `exact_garble` sur tout le bigramme,
  là où elle ne craquait que les composés génériques — Lasix 20 détecté.
- **P2c — formes galéniques** : « 1 comprimé »/« 1 capsule »… comptent comme
  une vraie posologie (`_DOSE_WORDS` + `_append_item`) — Calcium 1 comprimé
  n'est plus un électrolyte de lab écarté.
- **P3 — liste permissive « transfert de dossier »** : une liste confirmée
  (≥ 2 noms résolus + doses) étend son repérage aux noms nus avoisinants qui
  résolvent en vrai médicament (`_extend_medlist_bare`).
- **Anti-faux-positif de prose** : les hints phonétiques n'admettent plus un
  jeton porté par un simple voisin numérique (« Lontin »+n° dossier,
  « glycée 5,8 ») ni hors région confirmée (« continent », « visuelle ») ;
  la posologie doit être crédible (`_poso_credible`) hors liste.
- **Vérifié** : consultation 21 complète → les **9/9 médicaments** détectés,
  zéro faux positif de prose ; les 4 consults de référence (dictee-1,
  dictee-6, consult7, consultai4-gemini) **inchangées**.
- **Persistance de l'onglet Validation en cours de dictée** : la liste du
  med-matcher n'était écrite en base qu'au « Terminer » (`_finalize_grounding`)
  — un `Refresh` en pleine dictée la vidait. Elle est désormais persistée au
  même rythme que le transcrit (transaction de `_append_part`), puis écrasée
  par la version définitive du grounding final.
- **Affichage canonique dans l'onglet Validation** : une résolution EXACTE
  (déterministe) affiche désormais le **nom canonique** et non la lettre du
  STT — « la Six » apparaît comme **Lasix**, pas comme le garble. Les
  candidats phonétiques, eux, gardent le nom dicté + flèche vers la cible
  (« l'Aldactone » → ALDACTONE), qu'ils servent de piste à confirmer.

## 2026-09-02 — Copie « Aligné » : les listes respectent l'alinéa

*Coller la note dans le champ riche du DME aplatissait l'indentation des listes
(pointées et numérotées) et ne repliait pas le texte long : les items partaient
à la marge gauche et leurs lignes de continuation repartaient sous la puce/le
numéro.*

- **Nouveau bouton « Aligné »** (4e bouton de copie, entre « Texte » et
  « Markdown ») : texte simple avec listes alignées, fait pour le champ riche
  du DME —
  - **Alinea d'entrée conservé** : l'indentation des puces et des listes
    numérotées utilise des espaces insécables (comme les tableaux et les
    colonnes Médicaments) — elle survit à un champ riche qui aplatit les
    espaces ordinaires.
  - **Repli avec retrait suspendu** : les items trop longs sont repliés à
    ~89 colonnes (marge du DME : il restait ~10 caractères de marge) ; les
    lignes de continuation s'alignent sous le texte après la
    puce/le numéro, jamais sous la puce ni à la marge.
  - **Numérotées alignées verticalement** : les étiquettes « N. » sont élargies
    à la largeur du plus grand numéro (1., 10., 100.) pour que le texte des
    items commence à la même colonne.
- **Le bouton « Texte » retrouve son comportement d'origine** (rendu linéaire
  simple) ; la copie riche (« Mise en forme ») garde la version alignée pour
  son repli texte.
- Redéploiement : commit simple (source servie par le bind mount).

## 2026-09-01 — G2P : la règle « gu+voyelle » répare admelogue / proguanil

*« admelogue » (STT) restait hors des pistes phonétiques : le G2P français
encodait « gue » final comme « gu »+« e » → /admelɔgye/, à distance 0,78
d'« admelog » (/admelɔg/), sous le seuil des hints — le LLM recopiait donc
« admelogue » tel quel. Or les deux mots se prononcent à l'identique : c'est
une règle d'orthographe française manquante, pas un problème de seuil ni un
besoin de tool-call.*

- **Règle G2P « gu+voyelle » ajoutée** (runtime `app/med_grounding.py` et
  scripts `med_grounding/match_meds.py` alignés) : « u » de « gu » muet devant
  e/i/é (`gue/gui/gué/gü` → /g/), /w/ devant a/o (`gua/guo` → /gwa//gwɔ/ pour
  « proguanil », « guanfacine »). « admelogue » et « admelog » codent
  désormais le même phonème /admelɔg/ (sim 1,0) — la piste Admelog remonte au
  modèle.
- **Une refonte complète du G2P a été testée puis écartée** : c/g doux,
  s/z, nasales, e muet amélioraient la phonétique mais CASSENT les hints
  existants (tresiba, solifumacine) par l'interaction avec les seuils de
  l'arbre BK. La correction **additive** (gu+voyelle seulement) règle le cas
  sans régression : vérifié sur les 4 consultations réelles (tresiba,
  solifumacine, ricepte… conservés ; aucun faux positif de prose nouveau).
- **Règle dialecto-neutre** : « gue » = /g/ est l'orthographe française
  standard, indépendante de l'accent régional — documentée comme telle.

## 2026-09-01 — Hints : déformations éclatées en deux mots (bigramme phonétique)

*Sur l'enregistrement 22, « insuline trsè bas » était dicté — le STT a rendu
« très bas » (deux mots courts dont chacun est filtré par la passe
unigramme) et Tresiba n'était jamais proposé. La passe unigramme sonde
désormais les paires adjacentes quand chaque token est court (< 5 lettres).*

- **Passe bigramme phonétique** (`Matcher.phonetiques_texte`) : après la passe
  unigramme, les paires de tokens courts adjacents sont re-sondées collées
  — « très bas » → **Tresiba** (score 75, posologie « 17 unités »). Réservée
  aux paires en **contexte de dose** (ou douteuses) et à chaque token < 5
  lettres (déjà couvert sinon par l'unigramme) : « très bien », « tout bas »
  sans dose ne deviennent pas un médicament. Aucun faux positif sur les 4
  consultations de référence (seules paires nouvelles : Tresiba).
- **`admelogue` → Admelog reste hors pistes** (sim 0,78) : la zone 0,72-0,80
  contient les vrais gains (admelog 0.78, solifénacine 0.75, florinef 0.75)
  mais aussi des noms propres de prose (« Lontin » → Celontin 0.75,
  « Multiples » → Multipax 0.78) qu'on refuse d'introduire. Le transcript
  brut porte le mot au modèle.

## 2026-09-01 — Confiance mot-à-mot : plus de perte à la retranscription

*Le confidence map disparaissait après une retranscription : le client re-
sauve automatiquement (debounce de 1,5 s) le transcript fraîchement écrit
par le serveur, et `patch_consultation` effaçait `transcript_conf` dès que
`raw_transcript` figurait dans le PATCH — même quand le texte était
identique. Sans confiance, la génération perdait le bloc <CONFIANCE_MOTS>, le
gate de « prose sûre » et les pistes phonétiques des mots douteux (d'où, sur
l'enregistrement 22, l'absence de « Tresiba »).*

- **`patch_consultation` — préserver la confiance quand le texte est
  inchangé** : on ne détruit `transcript_conf` que si le nouveau
  `raw_transcript` diffère réellement de celui stocké (comparaison après
  normalisation des espaces — le client reformate les phrases en lignes via
  `formatSentences`, le serveur stocke les blocs STT). Un PATCH qui re-
  sauvegarde le texte de la dernière retranscription ne fait plus perdre la
  confiance ; une édition réelle du contenu l'efface toujours.
- **Transcript non éditable à l'écran** : le textarea reste `readonly` — le
  cas « édition manuelle » ne se pose donc plus par l'interface ; le garde
  serveur reste néanmoins pour les autres voies (import, API).

## 2026-09-01 — Prose sûre : pas de suggestion pour un mot déjà correct et bien entendu

*Complément du fix « air — 2026 » : au-delà de l'alignement de la posologie,
un jeton entendu par le STT avec une confiance élevée (≥ 0.95,
`CONF_PROSE_SURE`), résolu exactement par le moteur (déjà bien écrit), hors
région de liste confirmée et sans vrai signal de posologie, est traité comme
de la prose sûre — on ne suggère rien (« Air Canada » ne produit plus d'item
« air », et un chiffre parasite n'en fabrique pas une dose).*

- **Gate « prose sûre » dans l'extraction des items** (`_append_item`) :
  refus d'un jeton confiant + résolution exacte + hors ancrage/poser. Les
  vrais médicaments en liste (calcium 500 DIE, Crestor 5 mg) restent retenus
  (ancrage de région), et les vrais noms déformés (ricepte, ziprexa, confiance
  < 0.95) restent suggérés.
- **Validation ≡ LLM** : `_apply_grounding` passe désormais le même
  `conf_map` que la génération (`med_hints`) : l'onglet Validation affiche
  exactement ce qui sera envoyé au modèle, plus de seconde lecture divergente.
- **⚠ Critère arbitraire** : le seuil 0.95 est calibré sur ~4 consultations
  réelles (déformé max. 0.928 lanzapine, légitime min. 0.952 Hydrocortisone,
  faux positif « air » 0.998) — à re-calibrer quand le corpus grossit
  (`CONF_PROSE_SURE` dans `app/med_grounding.py`).

## 2026-09-01 — Validation : plus de faux médicament « air — 2026 » (alignement posologie)

*L'onglet Validation d'une consultation affichait « air — 2026 » comme
médicament résolu : le nom « Air » de « Air Canada » (prose) réside comme
générique dans la BDP, et la posologie était inventée.* 

- **`_dose_posology` recherche le nom en MOT ENTIER, pas en sous-chaîne** —
  `find('air')` matchait « aire » dans « métastatique ganglionnaire » et
  alignait la posologie du bilan suivant (« calcium normal, TSH 3.2 ») sur le
  mauvais nom → « air — 2026 ». Le vrai « air » (Air Canada) n'a pas de dose à
  portée, donc plus d'item fantôme. Le fix est case-sensitive (comme avant) :
  le « Calcium » des labos (majuscule) n'est pas confondu avec « calcium 500
  DIE » de la liste des médicaments.

## 2026-09-01 — Prompt : bloc CONFÍANCE propre + hints phonétiques des noms douteux

*Suite de l'A/B sur les consultations réelles du jour : le pipeline test
(transcription sans audio) restituait mal les noms déformés (« ricepte » →
Risperidone au lieu d'Aricept) parce que (1) le bloc <CONFIANCE_MOTS> était
mal formé et (2) les candidats phonétiques n'étaient proposés qu'avec une dose
à portée — une énumération de médicaments sans dose restait muette.*

- **Formatage du bloc <CONFIANCE_MOTS> corrigé** — une concaténation implicite
  de chaînes plaçait l'en-tête et la balise d'ouverture après le premier mot
  douteux (le séparateur « | » absorbait le libellé). Le bloc suit désormais
  la forme `libellé\n<<<CONFIANCE_MOTS\n mot → % | mot → % | …\nCe bloc
  final>>>` : un seul en-tête, items séparés par « | ».
- **Hints phonétiques sur les noms DOUTEUX même sans dose** —
  `extract_validation_items` propage les clés de confiance < 0,95 à
  `phonetiques_texte` ; un jeton entendu avec incertitude se voit proposer sa
  piste phonétique sans exiger de dose à portée (seuil 0,80), le doute STT
  étant la preuve d'un nom possiblement déformé. Sur l'enregistrement 23 :
  « ricepte → Aricept », « ziprexa → Zyprexa », « lanzapine → olanzapine »,
  « maxérant → Metoclopramide (Maxeran) » remontent au modèle (avant : seul
  benzetropine).
- **Effet (consult 23, Mme Gauthier)** — le plan passe de « Je cesse la
  risperidone » (nom inventé) à « Je cesse l'Aricept », et la liste
  Médicaments porte Aricept / Zyprexa / Benztropine / Metoclopramide, les 4
  noms corrects, en cohérence avec la note de production Gemini.

## 2026-09-01 — Transcrit brut au modèle : suggestions-only

*Parité de comportement entre dictée, import et génération : le texte envoyé
au modèle est la transcription brute, la correction des médicaments passe par
les suggestions (liste pointée) plutôt que par une réécriture inline.* Suite de
l'A/B « inline vs suggestions » sur trois consultations réelles : les deux
bras se valent, mais les suggestions corrigent mieux les noms
déformés et rendent la correction traçable (« Corrections et
éléments à valider »).

- **Suppression de la réécriture inline du transcript à la génération** —
  `main.py` n'appelle plus `normalize(..., inline_safe=True)` sur le texte
  adressé au modèle : il part brut. Le bloc <CONFIANCE_MOTS> gagne les noms
  de médicaments déformés jusque-là exclus (suppression de `ignores`) : le
  modèle voit le doute et le lève avec posologie et contexte.
- **Dictée en direct en brut** — le texte affiché et le brouillon conservent
  la transcription telle que reconnue (`_normalize_part_text` supprimée) ;
  la correction apparaît dans la liste pointée sous le transcrit (SSE
  `med_grounding`, hors champ du texte).
- **Retranscription en brut** — même logique : le texte réécouté n'est plus
  normalisé en place, la liste Validation est seule à porter la correction.
- **Source unique des hints** — la génération réutilise
  `extract_validation_items` (déterministes + phonétiques, dédupliqués) au
  lieu de re-réunir `extract_med_items` + `phonetiques_texte` : même liste
  que l'onglet Validation, la dictée, le « Terminer » et la retranscription.
- **Note de l'A/B** : bras Y (brut + suggestions + confiance) non-inférieur
  au bras X (inline), et supérieur sur le cas 13 (Zyprexa prescrit retenu là
  où l'inline gravait l'ancien médicament arrêté) ; 13 noms correctement
  résolus contre 7 en inline sur l'enregistrement 15.

## 2026-09-01 — Import audio : confiance mot-à-mot alignée sur la dictée

*Parité de comportement entre les enregistrements importés et les dictées en
direct pour le signal de confiance envoyé au LLM — sans changement de
résultat observable dans le corps des notes.* 

- **Confiance mot-à-mot pour les fichiers importés** — `api_transcribe`
  fusionnait le texte mais jetait les `words[].confidence` du STT. Il œuvre
  désormais `conf_par_token` sur le segment importé et fusionne le résultat
  dans `transcript_conf` (même accumulation « la plus basse gagne » que la
  dictée par tranches) : le bloc <CONFIANCE_MOTS> atteint le modèle pour un
  import comme pour une dictée, quand le service STT fournit la confiance par
  mot. Aucun changement quand l'endpoint n'émet pas `words[]`.
- **Mesure (Gemma 4, OpenRouter)** — à bloc identique au niveau du corps,
  le bloc confiance fait BASCULER la correction d'un med lui-même déformé
  (l'épival) vers la liste des corrections signalées, au lieu d'une
  normalisation silencieuse : l'effet est réel mais limité à la traçabilité
  des corrections, pas au contenu clinique.
- **Correction d'alignement de la confiance mot-à-mot** — `conf_par_token`,
  qui aligne les `words[]` du STT aux tokens du texte, déraillait dès un
  token non alphabétique (« 72 », symbole) : `norm_phon` vide au lieu de
  faire avancer le marcheur, laissait `wpos` en arrière, et la sous-chaîne
  vide (`tok.startswith("")`) avalait le mot suivant — le reste du texte
  tombait alors dans la confiance par défaut (~1.0) et le bloc
  <CONFIANCE_MOTS> restait vide même avec 34 mots douteux. Les tokens
  numériques sont désormais consommés positionnellement (sans être ajoutés au
  mapping, clé inexploitable) et les amorces vides exclues de la jointure :
  sur l'enregistrement 13, 24 mots douteux atteignent le modèle (kézapine,
  ketapine → quétiapine restent exclus car déjà corrigés par le grounding,
  mais Zyprexa à 0.78 est maintenant signalé).

## 2026-09-01 — Dictée : passe ffmpeg fusionnée, cache G2P et grounding allégé

*Optimisation du coût CPU et de la latence par tranche de dictée, sans
changement de comportement observable (mêmes transcriptions, même facturation
« à la durée »).*

- **Fusion des passes ffmpeg** — `extract_segment` coupe (`-ss`/`-t`),
  plafonne les silences (`silenceremove`) et encode (OGG/Opus) en **une seule
  invocation**, au lieu de deux (`compress_silence` après coup). La durée
  réelle est désormais lue sur l'horloge `time=` de la même passe de
  `find_cut_point` (nouveau `_decode_time_from_log`) : on supprime aussi la
  mesure `probe_duration` redondante. Le curseur de lecture est piloté par la
  durée **non plafonnée** (`min(longueur, durée réelle)`), jamais par la durée
  raccourcie — aucune dérive, donc aucune re-transcription.
- **Cache G2P** — la conversion phonétique française (`phonetic_fr`) est
  mémoïsée (`lru_cache`, 4096) : les mêmes tokens sont re-phonétisés à chaque
  grounding/frontière, plus besoin de les recalculer.
- **Grounding incrémental allégé** — `_merge_and_publish_meds` court-circuite
  la phonétique coûteuse tant que la queue de transcript n'a pas bougé, et
  plafonne à 8 les candidats phonétiques par frontière en cours de dictée
  (  l'exhaustivité reste réservée au grounding final « Terminer »).

### 2026-09-01 — Correction des médicaments : faux positifs de prose éliminés, exactitude des arborescences STT

*Passe sur les 18 dictées de test (audio réel consommé via l'endpoint custom
Cohere) : on a purgé les faux médicaments de prose et seedé les coquilles du
STT réel pour une résolution déterministe.*

- **Faux positifs de prose éliminés** — ajout à `FRENCH_STOP` (vecteur source,
  `match_meds.py` + `app/med_grounding.py`) des mots français courants qui
  tombaient au flou sur des marques DPD rares : `comprimé(s)` → Colprone,
  `prescrites` (verbe) → pyrethrines, « l'avion » → acide alginique,
  `savant` → Sylvant, « l'alcool » → alcool. Double ceinture : ces marques
  sont aussi ajoutées à `BAN_ORTH` (pays cible bloquée, défense en profondeur).
- **Coquilles STT seedées pour résolution EXACTE** — nouvelles entrées
  `STT_GARBLE` observées sur les notes réelles : `guipitar`→Lipitor,
  `tilinol`→Tylenol, `antoloch`→Pantoloc, `éliquée`/`eliquee`/`éliqué`→Eliquis,
  et toute la famille quétiapine (`ketapine`, `kézapine`, `kétyapine`,
  `kitapine`, `kitsapine`, « qui tapine ») qui matchetait de façon
  INCONSISTANTE d'une note à l'autre. Résultats vérifiés sur les 18 notes :
  plus de Colprone/Pyrethrines/« acide alginique »/Sylvant ni d'« alcool »
  listés, et chaque faux négatif (Lipitor, Tylenol, quétiapine, Pantoloc)
  retrouvé. Aucune régression sur les 4 références rangées (dictées 1/6,
  consult 7, consultai 4).
- **`Sipradex` seedé en `STT_GARBLE` → Cipralex** — le STT (notes 5/8, Mme
  Marcotte) rendait Cipralex « Sipradex » (S initial + D sourd). Sans seed,
  la résolution floue est désactivée en mode inline (gate
  `FRENCH_STOP`/inline_safe) : la liste affichait donc « Sipradex » à
  confirmer au lieu du nom résolu. Seed `sipradex`/`sipravex`/`siprodex` →
  Cipralex (escitalopram) : désormais corrigé en ligne, item confirmé
  « Cipralex — 20 HS ».
- **Rappel image** — `rapidfuzz` figure dans `requirements.txt` mais manquait
  dans l'image de test : le grounding in-app y lève `RuntimeError`. La
  reconstruction de l'image rétablit la correction des médicaments dans le
  conteneur.

### 2026-09-01 — LLM : raisonnement borné (Gemma 4 & co) — stop à la boucle « Raisonnement du modèle… »

*Avec le raisonnement activé (même « low »), Gemma 4 via OpenRouter sature son
budget de sortie commun (pensée + texte) et renvoie une note vide ET tronquée
(« finish_reason: length ») — ce qui faisait reboucler la relance automatique
(doublement du budget, puis nouvel échec) et l'écran restait sur
« Raisonnement du modèle… » sans jamais produire de note.*

- **Borne de raisonnement explicite** — au lieu de `reasoning.effort` (relatif
  au budget de sortie, donc sans vraie limite), on envoie désormais
  `reasoning.max_tokens` (4096 jetons de pensée par défaut,
  `_OPENROUTER_REASONING_BUDGET`) : la réflexion a une borne stricte et le
  texte visible garde toujours sa part. OpenRouter mappe cette valeur en effort
  sur les modèles « effort-only » (Gemma) et la respecte rigoureusement sur
  ceux qui acceptent un budget (Gemini, Anthropic, certains Qwen).
  « none » reste envoyé tel quel (coupe explicite du raisonnement).
- **Chien de garde « raisonnement seul »** — chaque morceau de pensée comptait
  comme « progrès », donc l'anti-blocage silencieux (90 s) ne se déclenchait
  jamais et seule la note visible fixait la fin. On borne désormais la
  réflexion isolée : au-delà de 24 000 caractères cumulés SANS texte, ou de
  180 s de réflexion continue, la génération est déclarée bloquée
  (le raisonnement a débordé du budget — signalé comme tel, avec le conseil de
  réduire l'effort). Le raisonnement n'est plus compté quand le texte a repris.
- Retour sur expérience : pour Gemma 4 sur OpenRouter, « sans raisonnement »
  reste le réglage le plus stable/rapide ; si l'on tient au raisonnement,
  garder `openrouter_llm_reasoning_effort` sur **low** et la note reste courte
  (la borne de 4096 jetons coupe la réflexion bien avant l'épuisement).

## 2026-09-01 — Dictaphone : clics mécaniques « on/off » (hors de l'enregistrement)

- Le dictaphone (seul, pas le bouton principal) émet désormais de brefs clics
  mécaniques pour confirmer l'état d'enregistrement sans regarder l'écran :
  - **clic on** — démarrage et reprise après pause : plus brillant ;
  - **clic off** — mise en pause **et** arrêt : plus sourd (même « interrupteur »).
- Cliquetis organique (pas un bip sinusoïdal) : court transitoire de bruit
  filtré par un passe-bande, ~35 ms, attaque quasi instantanée et chute rapide
  — l'équivalent d'un bouton physique, sans être fatigant.
- Le clic on passe par les haut-parleurs **avant** `mediaRecorder.start()` /
  `resume()` ; le clic off avant `pause()` et après `stop()` : aucun clic
  n'entre jamais dans l'enregistrement.
- Aucun clic sur le bouton d'enregistrement principal (comportement inchangé).
- Redéploiement : commit simple (source servie par le bind mount).
## 2026-08-31 — Grounding : le générique écrase la marque-leaf homonyme (Trasodone → trazodone)

*La dictée « Trasodone » affichait la marque parasite **NU-TRAZODONE** au lieu du
générique attendu. Cause : un alias `BRAND_LEAF` « trazodone » (manufacturier)
précédait dans la base le `BASE_GENERIC` du même nom, et la déduplication
orthographique retenait la **première** occurrence (la feuille). Or les
candidats phonétiques excluent les feuilles — la validation retombait donc sur
une marque morte (`is_active=0`) au lieu du générique exact.*

- **Précédence générique > feuille appliquée à toute la déduplication
  orthographique** : désormais, pour un même `norm_phon`, un niveau
  `BASE_GENERIC`/`FULL_GENERIC` écrase une `BRAND_LEAF` (même règle déjà
  appliquée à la table exacte). « trasodone » → **trazodone** (hint exact,
  plus de marque parasite). ~230 génériques autrefois shadowés par une feuille
  (furosemide, morphine, diazépam, prednisone…) en bénéficient.
- Impact réel mesuré sur les 4 transcripts de référence : les seules
  différences sont bénignes et correctes — `dictee-6` « métoprolol » (accent
  retiré, devient le générique exact) et `consult7` « perindopril » (le nom
  générique complet de la base s'affiche à la place du leaf manufacturier).
- Port appliqué aux deux modules (`app/med_grounding.py` et
  `med_grounding/match_meds.py`).

## 2026-08-31 — Grounding : métrique pondérée qui départage les substitutions de lettres proches

*Les erreurs du STT sont surtout **auditives** : la substitution entre lettres
proches (`/s/↔/z/`, `/f/↔/v/`) est plus plausible qu'une insertion. Or la
métrique de similarité (Levenshtein, `1 - max(len)`) départage mal deux noms à
distance égale — « Esétrol » (ézétimibe) était rendu « estetrol » (hormone),
simple insertion d'un t, alors qu'il s'agissait du « s→z » attendu vers
« ezetrol ».*

- **Tie-break pondéré (orthographe)** : à distance de Levenshtein **minimale
  égale**, les candidats sont départagés par une distance pondérée qui pénalise
  moins les lettres articulatoirement proches (`s/z, f/v, c/k, c/s, g/j, b/d,
  p/t, i/y` à coût réduit) — « esétrol » → **Ezetrol**, les autres noms
  (`norvasque`→Norvasc, `lirica`→Lyrica, `dilote`→Dilaudid,
  `kitsapine`→quetiapine, `Antoloque`→Pantoloc) **inchangés**. `sim` reste le
  filtre principal (rapidfuzz en C, performance quasi neutre) ; la pondération
  ne s'applique qu'au départage.
- **Phonétique pondérée comme départage, pas comme filtre** : la pondération
  abaisse les coûts `s/z, f/v, ʃ/ʒ, plosives voisées, r/l` — appliquée *brutale*
  au seuil, elle faisait franchir les seuils à des mots de **prose**
  (`droite`→thyroide, `corps`→Corax, `copie`→Tobi, `action`→Halcion,
  `l'ivire`→« l lysine »). On conserve donc `sim` (non pondéré) comme filtre
  au seuil (0.72 hints, 0.6 résolution), et la pondération ne **départage** que
  les candidats déjà retenus. « esétrol » garde ainsi ses deux candidats
  (estetrol 0.875 / ezetrol 0.857 ≥ seuil) puis ezetrol gagne par la pondération
  — sans aucun faux positif de prose.
- **Régression** : aucune différence sur les 4 transcripts de référence
  (`dictee-1`, `dictee-6`, `consult7`, `consultai4-gemini`). Limite connue,
  préexistante : `cholesterol` → `colestipol` (faux positif hors portée, la
  phonétique + le LLM doivent le résoudre).
- Port appliqué aux deux modules (`app/med_grounding.py` et
  `med_grounding/match_meds.py`).

## 2026-08-31 — Validation : candidats phonétiques affichés + fréquences dictées en chiffre

*Suite à la dictée de production importée en test (diverticulite avec abcès,
consult. 16) : la liste Validation ne montrait que les médicaments résolus
par le moteur, et « trois fois par jour » transcrit en chiffre (« 3 fois par
jour ») devenait « 3 DIE » au lieu de « TID ».*

- **Candidats phonétiques dans l'onglet Validation** : désormais la liste
  (« Médicaments normalisés ») rejoint les noms normalisés aux pistes du G2P —
  « Lirica » → LYRICA, « Norvasque » → NORVASC — affichées en italique avec la
  mention « à confirmer » (puce `_Lirica_ → **LYRICA**`). Même source partagée
  entre la liste live de dictée, le final « Terminer », la génération et la
  retranscription (`extract_validation_items`, dédupliqué par substance) ; le
  JSON d'audit `med_grounding_json` porte l'étiquette `source: "phonetic"`.
- **Préfixe numérique de fréquence** : « N fois par jour » dicté en chiffre
  (1–4) est normalisé comme la variante en lettres — « 2 fois par jour » → BID,
  « 3 fois par jour » → TID, « 4 fois par jour » → QID, « 1 fois par jour » →
  DIE. Le chiffre est absorbé dans le run, jamais isolé ; un chiffre nu ou ≥ 5
  reste inchangé. Fini le « Tylenol 3 DIE » produit par un « 3 » laissé seul
  devant le motif générique « fois par jour » → DIE.

## 2026-08-31 — Grounding : approche « donner des outils au LLM »

*Le moteur orthographique réécrivait des noms bien transcrits en voisins
orthographiques lointains de la base BDP (« Monocore » → « nitrate de
miconazole »). Ajouter une exception par faux positif devenait intenable. Le
moteur ne réécrit plus inline que ce qu'il sait déterministiquement ; les
noms déformés restants sont résolus par le modèle de langage, qui reçoit les
candidats sûrs *et phonétiques* comme hints.*

- **Fini la correction inline inventive** : `normalize(..., inline_safe=True)`
  ne réécrit plus que les correspondances **exactes** (nom réel, non-feuille)
  et les garbles STT **seedés**. Toute résolution orthographique floue
  (« Monocore » → nitrate de miconazole, « comprimé » → acétaminophène) est
  laissée telle quelle dans le texte envoyé au modèle.
- **Le modèle de langage devient le résolveur** : la consigne générale (§ 4
  MÉDICAMENTS, fr/en) lui demande explicitement de reconnaître le
  médicament réel derrière le nom déformé (posologie + contexte clinique) et
  d'écrire le nom correct, en signalant en « Corrections et éléments à
  valider » ce qu'il ne peut pas trancher. Application : « Monocore 1,25 mg »
  → Monocor (bisoprolol) 1,25 mg ; « pantoloque 40 » → Pantoloc 40.
- **Hints structurés au modèle** :
  - la liste **sûre** du moteur (extraction `inline_safe`) accompagne la
    dictée dans un bloc `MEDICAMENTS_SOUPCONNES` ;
  - **candidats phonétiques** : le G2P français du moteur (arbre BK,
    `phonetiques_texte`) remonte pour chaque jeton non résolu et « dosé » le
    meilleur voisin phonétique (dist ≤ 3, sim ≥ 0,72, non feuille, non
    cosmétique), injecté dans un bloc `MEDICAMENTS_PHONETIQUES` étiqueté
    « à confirmer ». « dilote » → Dilaudid, « kitsapine » → quetiapine,
    « Antoloque » → Pantoloc, « phézothérodine » → fesoterodine.
- **Correctif arbre BK** : `phonetic_fr(" ".join(n))` (éclaté en caractères)
  rendait la phonétique inopérante — remplacé par `phonetic_fr(n)` + index
  inverse `bk_node`. L'index ortho est balayé une fois à la construction
  (~3 s au démarrage, une seule fois).
- **Liste Validation alignée** : `extract_med_items` passe aussi en mode sûr
  pour qu'aucune inventon du moteur n'apparaisse dans l'onglet Validation ni
  dans les hints — fini les fantômes du STT canonisés (diclofenac
  diethylamine, nitrate de miconazole).
- **Migration consigne en base** (ancrage « Liste pointée, nom + dose »,
  idempotente, consigne personnalisée intacte).
- **Régression** : sortie `normalize()` **non** `inline_safe` (mode de
  compat) inchangée sur les 4 transcripts de référence ; le mode sûr ne
  conserve que les corrections déterministes. Le transcript corrompu de la
  note 15 (« nitrate de miconazole » déjà écrit) se nettoie par
  **retranscription** (le code de retranscription passe aussi en mode sûr).
- **Base d'ancrage épurée — purge des marques OTC de comptoir** (`prune_otc.py`) :
  les marques OTC grand public non dictées (TUMS, BILEX, « TUMS CHERRY »,
  « DIMETAPP NIGHTTIME », « 24 HOUR ALLERGY »…) sont retirées de `meds.sqlite`.
  Seules les substances cliniquement dictables et une **ligne représentative
  par famille** sont conservées — une seule variante TYLENOL / ADVIL / GRAVOL
  au lieu de leurs multiples forces/parfums (dedup). Un **benchmark de garde**
  (Tylenol, Advil, Gravol, Benadryl, Voltaren — tels quels, aucune exception
  codée en dur) refuse d'appliquer si un nom court ne résout plus ; les
  garbles seedés ne sont jamais retirés. Toujours intacts : marques Rx,
  génériques (BASE/FULL_GENERIC). Base : 15 792 → 13 852 médications, les
  alias suivent (18 291 → 16 166). Sortie `match_meds.py` inchangée sur les
  4 transcripts de référence.
- **Dedup des marques de fabricants génériques** (`prune_generic_mfg.py`) :
  les marques préfixées (APO-, TEVA-, PMS-, SANDOZ-…) redondantes sont
  ramenées à **une ligne par molécule** couverte par un générique («
  furosemide », pas « TEVA-FUROSEMIDE »). Les produits uniques sans générique
  de secours (combinaisons OXYCOCET, TECNAL) et les grables seedés restent
  intacts ; les génériques ne sont jamais touchés. Base : 13 852 → 12 599
  médications (16 166 → 14 801 alias). Sortie `match_meds.py` identique sur
  les 4 transcripts de référence (seul le score ortho d'un candidat concurrent
  varie, le texte normalisé est identique).

## 2026-08-31 — Grounding : fin des faux médicaments de prose et des équivoques de dose

*Suite à l'analyse de la note 13 (dictée réelle) : des mots de prose étaient
réécrits en noms de médicaments en raflant une posologie voisine, et des noms
hallucinés par le STT étaient canonisés dans la liste de l'onglet
« Validation » puis repris par le LLM.*

- **Posologie directionnelle** : un marqueur de dose placé **après** un nom
  ne suffit plus, seul ou presque, à valider sa substitution — un nom est
  réécrit si la dose vient d'**avant** (la preuve la plus probante), d'un
  chiffre collé, ou d'une région de liste confirmée. La prose « de façon
  régulière HS » ne transforme plus « régulière » en REGULEX (docusate), le
  « HS » restant au vrai médicament qui précède (quétiapine).
- **La fenêtre de dose arrière s'arrête à la ponctuation de phrase** :
  « … au coucher régulièrement. Prochain point. … » — le « coucher » d'avant
  le point ne crédite plus « point. » (fini le faux « point. → diclofenac
  diethylamine »).
- **Gate de confiance mot-à-mot renforcé** : la haute confiance STT d'un mot
  le protège d'une substitution floue quand elle n'est portée que par une
  dose **en avant** ; seules une preuve arrière, une ancre verbale ou une
  région confirmée la lèvent.
- **Liste anti-fantôme (Validation / import)** : un nom de médicament n'entre
  dans la liste que muni d'un signal de dosage (posologie captée, chiffre de
  dose adjacent, région de liste confirmée, nom composé). Un nom nu
  halluciné par le STT et canonisé (« diclofenac diethylamine »,
  « naproxene ») n'apparaît plus dans la liste — le texte inline reste
  intact.
- **Consigne générale (§ Impression et Plan, fr/en)** : un nom de médicament
  dicté sans verbe d'action, sans dose ni voie n'est jamais écrit comme une
  ligne de Plan affirmée — il passe en « Corrections et éléments à valider ».
  Migré en base (ancienne puce intacte exigée — une consigne personnalisée
  n'est pas écrasée).
- **Collisions exactes bannies** : la conjonction anglaise « and » (le STT
  sort parfois des tokens EN, « on and off ») frappait exactement la marque
  BDP « AND » (naproxène) ; ajoutée à `FRENCH_STOP`, comme les adjectifs de
  fréquence (« régulière », « aiguë », « couchée »).
- **Régression** : aucun changement sur les 4 transcripts de référence
  (`dictee-1`, `dictee-6`, `consult7`, `consultai4-gemini`) à l'exception
  voulue du retrait d'un nom nu de prose hors liste (« apixaban à vie » dans
  les antécédents). Port appliqué aux deux modules (`app/med_grounding.py` et
  `med_grounding/match_meds.py`).

## 2026-08-31 — Endpoint personnalisé : envoi en un seul bloc par défaut

- **Plus de découpage en tranches par défaut** : `custom_stt_chunk_seconds`
  est désormais vide (auparavant 60 s), l'audio part en une seule requête —
  le découpage n'était utile que pour les endpoints plafonnant la durée par
  passe (Parakeet/ONNX) et se règle toujours explicitement dans le panneau.

## 2026-08-31 — Confiance STT mot-à-mot envoyée au LLM (génération sans audio)

- **Mieux corriger sans inventer** : quand le fournisseur de note ne reçoit pas
  l'audio, la confiance `words[].confidence` du STT (persistée tranche par
  tranche) est transmise au modèle — seuls les mots entendus avec incertitude
  (< seuil) sont signalés, et le modèle y concentre son effort de correction,
  en marquant « à confirmer » les doutes persistants. Le reste de la
  transcription (mots sûrs) est préservé fidèlement, prévenant la sur-correction.
- Les noms de médicaments déjà corrigés par le grounding déterministe sont
  exclus du signalement : le modèle ne re-discusse pas une correction auditable.
- Sans `words[]` (fournisseur STT qui n'en fournit pas) ou sans confiance
  persistée, le comportement historique s'applique (aucun signal, sans
  ralentissement).

## 2026-08-31 — « Validation » : 2e passe de validation pour tous les fournisseurs LLM

*La 2e passe de validation n'était utilisable qu'avec Gemini (seul chemin qui
recevait l'audio). Elle s'applique désormais à n'importe quel fournisseur de
modèle de langage, avec un modèle de 2e passe choisi par fournisseur dans le
panneau d'administration.*

- **Disponible pour tous les modèles** : fin de la restriction Gemini. Pour les
  fournisseurs qui reçoivent l'audio (Gemini, Qwen Omni, point de terminaison
  personnalisé, OpenRouter), l'audit croise toujours la note avec l'AUDIO
  (source de vérité) ; pour les autres (Anthropic, OpenAI, Cohere, Mistral), il
  croise la note avec la **transcription**, sous des consignes volontairement
  plus permissives (la transcription du moteur vocal peut se tromper : seuls
  les écarts certainement prouvés sont signalés).
- **Modèle de 2e passe par fournisseur** : nouveau champ « Modèle de 2e passe
  (Validation) » sous chaque fournisseur de Note (Note → *fournisseur*). Laissé
  vide, c'est le **même modèle que la mise en forme** qui audite ; il alimente
  le sous-menu « Modèles disponibles ».
- **Journalisation de l'usage corrigée** : la consommation de la 2e passe est
  dorénavant imputée au fournisseur et au modèle réellement utilisés (et non
  plus systématiquement « gemini »).
- Sans audio **ni** transcription à croiser, la bascule affiche toujours un
  « rien à signaler » immédiat (pas de roue qui tourne dans le vide).

## 2026-08-31 — Correction des médicaments : gate de confiance mot-à-mot (STT custom)

*L'endpoint STT personnalisé (`response_format=json`) renvoie désormais la
confiance de chaque mot (`words[].confidence`). Elle devient un levier pour
distinguer les vrais noms de médicaments déformés des mots de prose à
l'orthographe voisine : un mot dicté avec une confiance très élevée n'est
jamais « corrigé » par simple proximité orthographique, sauf si une dose, un
verbe d'administration ou une liste de médicaments le porte.*

- **`CONF_HARD_FLOOR = 0.92`** (mesuré sur 8 dictées réelles, corpus Cohere
  MLX) : substitution orthographique *floue* d'un token confiant refusée hors
  contexte fort (dose/ancre/région de liste). Élimine les faux positifs de
  prose `laisse → Latisse`, `diabète → Diabeta`, `d'autres → Dobutrex` (conf
  ~1,00) sans perdre un seul vrai nom déformé du corpus (`pivale → Epival`,
  `neurontain → Neurontin`, `l'aldol PRN → Haldol`, `aspirine 80`…). Sans
  confiance disponible (fournisseurs sans `words[]`), comportement historique
  inchangé.
- **Propagation de la confiance** : endpoint custom demande
  `response_format=json` et remonte `words[]` ; `dictation` stocke une carte
  `norm_phon → conf` par part (persistée en session) et l'applique au
  grounding des frontières, à la retranscription et à l'extraction de la
  liste (`extract_med_items(text, conf=…)`) — un faux positif bloqué dans le
  texte ne resurgit donc pas dans la liste de l'onglet Validation.
- **Seuil réglable** : constante unique `CONF_HARD_FLOOR` dans
  `app/med_grounding.py` (pas de champ admin : réglé au code, comme le reste
  du moteur).
- **Garbles multi-mots commençant par un nombre** : « 13 IBA » (homonyme
  phonétique de **Tresiba**, « treize » ≈ « trési ») est désormais consommé
  comme un **nom unique** (`exact_garble_num`, clé conservant les chiffres) —
  le « 13 » n'est pas une dose mais l'amorce du nom. Le mot isolé « IBA » en
  prose reste inchangé. Posologie captée (« 13 IBA, 9 UI HS » → Tresiba, 9 UI
  HS).
- **Garble seedé franchissant `FRENCH_STOP` à condition de dose** : « faire »
  (consult 10, « Médication, faire 300 mg PO Q2J HS » = sulfate ferreux) est
  corrigé en **« fer »** uniquement quand une dose est voisine — en prose
  (« va faire des courses ») le verbe reste ignoré. Même garde que les noms
  courts (`is_leaf`).
- **Liste de Validation : noms sans chiffre de dose** — fini « bisoprolol 2 —
  5 mg DIE » / « calcium 500 — mg PO » : `_lookup_exact` ne reconnaît plus un
  bigramme « nom + chiffre » comme un composé (le chiffre est la posologie,
  jamais le nom). La posologie conserve la décimale entière (« bisoprolol 2,5
  mg DIE »), les items sont propres dans Validation et à l'import.
- **Liste de médicaments isolée par des lignes vides dans le texte** : le
  transcript corrigé met une ligne vide avant et après le bloc de la liste
  (région `proactive` contenant un `medlist`, blocs denses séparés par ≤ 6
  jetons fusionnés) — on voit d'un coup d'œil où la normalisation a agi.
  Reste hors encadrement : la prose des antécédents (« anémie, FA sous AOD,
  HTA… ») et les consultations sans liste.

## 2026-08-30 — Correction des médicaments pendant la dictée (grounding, liste pointée)

*Le STT par tranches coupe parfois un mot à la jointure de deux segments, et
les noms de médicaments déformés arrivent telles quels. Avec le nouveau
réglage admin « Correction des médicaments » (groupe Dictée,
`DICTATION_GROUNDING`), l'application réécoute la frontière et normalise les
noms contre la base canadienne BDP livrée dans l'image (moteur déterministe,
sans appel réseau).*

- **Stabilisation audio par l'arrière** : chaque frontière non encore stable
  est ré-écoutée en continu (découpage aux silences), le texte des segments
  concernés est remplacé (SSE `transcript_correct`, « le texte se corrige par
  l'arrière » en ~3-6 s). Prévu pour un point de terminaison STT custom
  auto-hébergé (aucune limite de taux).
- **Liste pointée des médicaments** : noms normalisés + posologie (puces,
  jamais de pointillés) sous le transcrit et **en haut de l'onglet
  Validation** (SSE `med_grounding` puis `med_grounding_result`, restaurée au
  rechargement via `med_grounding_json`).
- **Fonctionne aussi sur l'audio importé et la retranscription** (liste
  recalculée sur le texte complet, réponse `med_items` + SSE).
- **Moteur** : `app/med_grounding.py` (port du matcher de `med_grounding/`),
  base `app/meds.sqlite` livrée dans l'image, dépendance `rapidfuzz`.
- **Base assainie** : bannissement de la base (`ban_terms.py`) du mot
  « gériatrique » et de **tous les écrans solaires** (SPF/FPS, ÉCRAN, principes
  UV : octisalate, avobenzone, octocrilene, dioxyde de titane, oxyde de zinc…) —
  ces feuilles de marques (MINUTES, BASE, RAPIDE, SUPPORT…) provoquaient des
  faux positifs en prose ; longs verbes corrects conservés (sunitinib,
  salbutamol, furosemide…).
- Bascule automatique vers l'onglet Validation sur grand écran après
  génération de la note (étendue aux médicaments).
- **Déploiement** : nouvelle dépendance (`rapidfuzz`) et nouvelle donnée de
  référence → **reconstruire l'image** (pas un simple redéploiement) :
  `docker compose build consultai-test` puis
  `up -d --force-recreate consultai-test`.

**Complément — base de médicaments resserrée sur le périmètre gériatrique (-31 %).**
La base BDP était pleine de catalogue non pertinent (cosmétiques, vaccins,
solutions IV, homéopathie…). Nouveau script `med_grounding/prune_scope.py` :
à partir des classes ATC et des annexes BDP, il retire ~7 243 marques
(23 034 → 15 791 lignes) — désinfectants mains, émollients/huiles, anti-acné,
antisudorifiques, shampoings, verrues, soins dentaires/fluor, pastilles et
rince-bouche, antiprurigineux et rubéfiants OTC, sirops toux/rhume OTC,
décongestionnants nasaux, multivitamines/suppléments, contraception,
obstétrique, fertilité, anthelminthiques, anesthésiques, gaz médicaux,
solutés IV/dialyse, diagnostics et produits de contraste, extraits
allergéniques, immunoglobulines, homéopathie, et marques cosmétiques/
pédiatriques ou annulées sans classe ATC. Une liste de sauvegarde préserve ce
qui se dicte réellement en gériatrie (vaccins gériatriques, diclofénac
topique, Xylocaïne/EMLA, Zincofax, Peridex/chlorhexidine, codéine,
Nix-Stromectol…), et **toutes les anciennes marques** (MAXERAN, ARICEPT,
LASIX, PANTOLOC, LOSEC, COUMADIN, ELTROXIN, SYNTHROID…) restent matchées. Les
marques retirées cessent seulement d'être normalisées — le générique reste
toujours catalogué (lignes distinctes). Effets : initialisation du moteur et
normalisation ~3× plus rapides (base chargée en mémoire à chaque démarrage),
735 alias de marques parasites en moins (SET, PEOPLE, MIN, MINUTES…), zéro
changement sur les 4 transcripts de référence. Corrections associées :
**`fix_inactive_otc.py`** répare le drapeau `is_otc` des marques annulées
(l'extrait BDP inactif écrit « NON-PRESCRIPTION DRUGS », `build_db.py` ne
testait que « OTC » → les OTC annulés sortaient leur nom de marque au lieu du
principe actif ; correction définitive dans `build_db.py`) ; base
`ZINCOFAX` réglée sur « oxyde de zinc » ; gardes de prose ajoutées au moteur
(`jasmin`, `lhopital`).

## 2026-08-30 — STT custom : accepte un transcript en texte brut (endpoint OpenAI-compatible)

*Certains serveurs STT auto-hébergés (ex. CohereLabs/cohere-transcribe-03-2026
sur le serveur de l'instance de test) répondent à
``POST /audio/transcriptions`` en ``text/plain`` avec le transcript nu, et non
en JSON ``{"text": …}`` comme Whisper. La lecture stricte du JSON faisait
échouer toute transcription (« Expecting value: line 1 column 1 »).*

- `_post_openai_compatible` tolère les deux formats : JSON si décodable, sinon
  le corps brut est pris comme transcript. Une réponse vide produit une erreur
  explicite (« Réponse vide ») plutôt qu'un échec de décodage opaque.
- Redéploiement : commit simple sur `selfhosted` + `--force-recreate
  consultai-test` (aucun tag, aucune image — source servie par le bind mount).

## 2026-08-30 — Instance de test `test.dictai.ca` (branche `selfhosted`)

*Branche `selfhosted` recréée sur `main` (l'ancienne est archivée sous
`selfhosted-archive-2026-08-30`), puis miroir de l'instance de production
déployé sur `test.dictai.ca` via un git worktree dédié
(`/home/opc/ConsultAI-selfhosted`). Configuration et déploiement :
`/opt/dictai/AGENTS.md`.*

- **Instance de test** : service `consultai-test` (même image épinglée, code
  du worktree `selfhosted` monté en lecture seule), données séparées
  `data/consultai-test` (copie de `consultai.db`, `audio/`, `dictations/`).
- **Accès** : `test.dictai.ca` → Caddy (mêmes garde-fous que l'app) →
  `turnstile-gate` → `consultai-test:8000`.
- **Connexion** : même fournisseur Pocket ID de production (`login.dictai.ca`),
  client OIDC « Dictai.ca test » dédié, redirect `test.dictai.ca/auth/callback`
  — mêmes comptes que l'app (mêmes usernames Pocket ID).
- Redéploiement : commit simple sur la branche + `--force-recreate
  consultai-test` (voir `/opt/dictai/AGENTS.md`).

## 2026-08-28 — Audit « Validation » : affichage garanti côté émetteur (relecture périodique)

*Sur une régénération réelle (consultation 1), la section « Validation - 2e
passe » n'apparaissait qu'après un rechargement de page : le serveur avait
publié et persisté l'audit, mais l'onglet émetteur ne reçoit normalement le
résultat que par un seul événement SSE ``verification_result`` — une chute de
la connexion SSE (pile proxy, file saturée) laissait la section vide jusqu'au
F5.*

- **Relecture périodique pour l'émetteur** : dès la fin de la génération
  (``showSecondPassPending``), l'onglet relit la consultation persistée toutes
  les ~5 s ; l'audit s'affiche dès qu'il y est écrit, sans saut d'onglet. Le
  chemin SSE gagnant coupe le sondage (``stopSecondPassPending``) : aucun doublon.
- **`verification_json` réinitialisée à chaque génération** : une régénération
  efface l'audit de la note précédente au moment où la nouvelle note est
  persistée — la base ne porte jamais un audit périmé pendant la fenêtre de
  vérification (relecture poll ou rechargement en cours de régénération).
- Redéploiement : commit simple (aucun tag, aucune image, source servie par le
  bind mount).

## 2026-08-28 — Examen en liste pointée : consigne générale explicite

*La rubrique « Examen » devait être une liste pointée (tous les gabarits le
prescrivent), mais la consigne générale laissait le choix à la prose : sa règle
montrait un exemple rédigé en phrase (« directement « Calme, collabore et
orientée » ») et la consigne générale est placée APRÈS celles du gabarit, donc
prioritaire. Avec un modèle rapide, la rubrique sortait en paragraphes (notes
réelles du 2026-08-28).*

- La règle exige désormais **une puce « - » par ligne** et interdit
  explicitement le paragraphe suivi, FR et EN (`app/default_prompts.py`, et
  valeur correspondante appliquée en base `general_prompt_fr` /
  `general_prompt_en` — la base fait foi à l'exécution).
- Renfort (même date) : **aucun score dicté n'est omis** — MMSE, MoCA, MIS et
  tout test/score dicté figurent dans la liste de l'Examen avec leur date, **y
  compris les scores ANCIENS dictés dans la même dictée** (pour comparer
  l'évolution). Un score douteux reste dans la liste ET est signalé « à
  confirmer » en Corrections. Appliqué à la consigne générale (FR/EN) **et** aux
  gabarits verrouillés 4, 8, 9, 10 (source `app/default_templates.py` + lignes
  en base). Motivation : note réelle du 2026-08-28 où le modèle pro (audio
  direct) a omis les MMSE/MoCA/MIS pourtant dictés, alors que l'audit
  « Validation » les signalait comme omissions.

## 2026-08-28 — Contournement du STT : la transcription conservée guide le modèle

*En contournement du STT (audio direct, Gemini/Qwen/…), la note se générait à
partir de l'audio seul — la transcription conservée pour l'affichage
(`<fournisseur>_bypass_stt_keep_transcript`) était délibérément exclue du
prompt. Sur un enregistrement long, même un modèle pro oubliait des éléments
dictés (constaté en réel : discussion génétique, TEP/p-tau217, délai de suivi,
prénom du patient omis, signalés par l'audit « Validation »), alors que la
transcription conservée les contenait.*

- Nouveau mode **guide** : quand une transcription a été conservée pendant
  l'enregistrement, elle accompagne désormais la note (`_AUDIO_GUIDED_NOTE`) —
  l'audio reste la source autoritaire (il fait foi en cas de divergence), le
  texte sert de filet anti-omission. Sans transcription conservée, le
  comportement historique (audio seul) est inchangé.
- `transcript_used` devient vrai dans ce mode (la transcription a pris part à
  la note) : `stt_used` s'affiche alors comme avant.
- **L'audio fait foi partout où audio et transcription sont envoyés ensemble** :
  le `_AUDIO_CROSSCHECK_NOTE` (« Joindre aussi l'audio », sans contournement)
  disait auparavant « ne t'en sers jamais pour ajouter un contenu absent de la
  transcription » — l'inverse de la conduite voulue. Unifié : l'audio corrige un
  terme mal transcrit ET récupère ce que la transcription aurait omis.
- **« Réellement entendu » s'entend de l'AUDIO** quand un extrait audio est
  joint (consigne générale § 1) : un élément présent dans la transcription mais
  que l'audio ne confirme pas reste douteux → lecture la plus probable dans le
  corps + « à confirmer » en Corrections (jamais rejeté sans trace, jamais pris
  pour acquis). Appliqué à la consigne générale FR/EN en base.
- Textes d'aide mis à jour : « Joindre aussi l'audio » (générique et
  personnalisé), « Conserver une transcription… » (générique et personnalisé),
  notice du pied de dictée.
- Appliqué aux deux chemins (`generate_note` et `generate_note_stream`) ; texte
  d'aide du réglage « Conserver une transcription… » mis à jour.

## 2026-08-28 — Extraction des métadonnées : retentative après réponse muette

*L'extraction des champs d'identification (date, raison, demandeur…) échouait
silencieusement quand le modèle rapide renvoyait une réponse vide ou illisible
— observation réelle avec `moonshotai/kimi-k3` et `z-ai/glm-4.7` sur un appel
isolé. Une retentative unique récupère le cas transitoire ; si les deux
tentatives échouent, les champs restent vides comme avant (jamais bloquant).*

## 2026-08-28 — Génération : garde-fou anti-blocage du flux (modèle qui se fige en pleine réflexion)

*Une génération avec un modèle à raisonnement (observé : `z-ai/glm-4.7-flash`
via OpenRouter) pouvait se figer sur « Raisonnement du modèle… » : le
fournisseur cessait d'envoyer et l'écran restait bloqué jusqu'au timeout global
(5 min). Deux garde-fous.*

- **Chien de garde de blocage** : sans aucun progrès (texte ou raisonnement)
  pendant 90 s, la génération s'interrompt avec un message explicite —
  « … n'a plus rien envoyé pendant la génération, réessayez ou réduisez
  l'effort de raisonnement ».
- **Timeout de lecture borné** pour les flux OpenAI-compatibles (OpenAI,
  OpenRouter, point de terminaison personnalisé, Qwen Omni) : 120 s entre deux
  morceaux au lieu du timeout global de 300 s — une coupure silencieuse se
  manifeste en 2 min au lieu de 5.

## 2026-08-28 — « Modèles disponibles » étendu à la reconnaissance vocale

*Le bouton « Modèles disponibles » (panneau d'administration) n'était proposé
que sur l'onglet du modèle de langage. Il l'est désormais aussi sur l'onglet
Dictée : il interroge le fournisseur de transcription consulté et propose ses
modèles dans le champ « Modèle ».*

- **Fournisseurs couverts** : Deepgram (liste `type=stt`), Cohere, Mistral
  (modèles `voxtral*`), OpenAI (Whisper / `*transcribe`), point de terminaison
  personnalisé (`GET {base_url}/models`, clé facultative — Parakeet local
  compris) et OpenRouter (modèles acceptant l'audio). Google, Soniox,
  AssemblyAI et Modulate n'exposent pas de liste : le panneau le signale et le
  nom se saisit à la main.
- **Diagnostic** : si le modèle configuré ne figure pas dans la liste, un
  avertissement indique que la transcription échouera — même mécanique que le
  contrôle du modèle de langage.
- Nouvelle route `/api/stt/models` (jumeau de `/api/models`).

## 2026-08-28 — Fournisseur OpenRouter : note (audio direct possible) et STT

*Ajout d'OpenRouter comme fournisseur de modèle de langage **et** de
reconnaissance vocale, pré-populé avec la clé du compte. Modèle par défaut :
`thinkingmachines/inkling-small` (Thinking Machines), multimodal, open-weight.*

- **Modèle de langage (onglet Note → OpenRouter)** : même panoplie que le point
  de terminaison personnalisé — clé dédiée (`openrouter_api_key`, une seule clé
  pour la note et le STT), modèle (`openrouter_model`,
  `thinkingmachines/inkling-small` par défaut), modèle rapide, température,
  budget de sortie (`openrouter_llm_max_tokens`, 32768 par défaut — inkling
  raisonne, une relance automatique double le budget si la pensée le sature),
  effort de raisonnement (`openrouter_llm_reasoning_effort`), **audio joint**
  (`openrouter_send_audio`, format OGG/MP3/WAV — OGG vérifié accepté) et
  **contournement du STT / note directe** (`openrouter_bypass_stt`) : l'audio
  part seul au modèle, comme avec Gemini.
- **Reconnaissance vocale (onglet Dictée → OpenRouter)** : la transcription
  passe par `/chat/completions` avec une part audio `input_audio` (OpenRouter
  refuse inkling-small derrière `/audio/transcriptions` — constaté 2026-08-27).
  Modèle `openrouter_stt_model`, langue `openrouter_stt_language`. Le lexique
  clinique prioritaire est passé en consigne (liste bornée, faute d'API
  d'adaptation).
- **Env** : `OPENROUTER_API_KEY` (ajoutée à `/etc/dictai/.env` pour ce
  déploiement). Tarifs par défaut ajoutés à `pricing.py` (texte, cache, audio).
- ⚠ **Confidentialité** : OpenRouter est un service cloud — l'audio (note
  directe ou STT) quitte alors la machine. **Aucun mode par défaut ne
  l'utilise** : l'activer dans le panneau est une décision de conformité
  (ÉFVP § 5, 1.7).
- *Validation réelle* : transcription STT (note test #5, 189 s) jugée
  **supérieure à Parakeet** sur plusieurs points (« 146 sur 91 », « logopénique »,
  « Reisberg 4 ») ; note directe structurée fidèle. Faiblesse connue : le modèle
  **invente un numéro de dossier** s'il est inaudible — point à surveiller.

## 2026-08-28 — Consigne générale : l'erreur de reconnaissance est phonétique, pas une faute de frappe

*La consigne générale (§ 2) gagne un § 2.0 qui explicite le mode d'erreur de la
reconnaissance vocale, pour que la correction ne soit plus un compromis entre
« corriger » et « ne rien inventer ».*

- **Erreurs phonétiques, pas fautes de frappe** : la transcription vient d'une
  reconnaissance vocale, pas d'un texte tapé — le modèle doit chercher des
  homophones (souvent des mots courants parfaitement orthographiés, ex. « un
  casseur de saint droit ») et non des fautes de frappe.
- **Corriger ≠ ajouter une information** : une correction rétablit le mot dicté
  (substitution des mots mal captés par le terme voulu) ; elle n'introduit aucun
  fait jamais dicté. Doute → règle des deux lectures (lecture la plus probable
  dans le corps, autre lecture en Corrections et éléments à valider).
- Migration en base pour la consigne générale fr/en (la consigne stockée reçoit
  le nouveau § 2.0) ; une consigne personnalisée dans le panneau n'est pas
  modifiée — la règle s'ajoute alors depuis le panneau.

## 2026-08-27 — Consigne générale : aucune omission dans l'Impression ni le Plan

*Correctif suite à l'audit « Validation » d'une note réelle (suivi gériatrie,
M. Framand) : deux omissions significatives y étaient signalées — l'impression
subjective du médecin (« j'ai l'impression qu'il se détériore au niveau
amnésique », malgré un MMSE stable voire amélioré) et le délai de suivi dicté
(« à revoir à six mois ») avaient été écartés de la note générée.*

- **Consigne générale (§ 3 Impression et Plan) enrichie** d'une règle
  explicite « aucune omission dans l'Impression ni le Plan » :
  - l'Impression conserve **toute** impression, hypothèse ou jugement clinique
    dicté, même subjectif, même contradictoire avec un résultat objectif — les
    deux faits sont conservés, le contraste n'est jamais résolu ni réduit au
    seul résultat (« MMSE stable voire amélioré, mais j'ai l'impression qu'il
    se détériore au niveau amnésique ») ;
  - le Plan conserve **toute** action ou recommandation dictée sur sa propre
    ligne numérotée — délai de suivi (« à revoir dans 6 mois »), examen
    demandé, référence, renouvellement, cessation, congé — même brève, même
    sans verbe. Un délai de suivi est une décision clinique, jamais écarté,
    fusionné ni résumé.
- **Applicable aux consignes déjà en service** par migration (ancienne puce
  intacte exigée — une consigne personnalisée n'est pas écrasée). À valider
  par régénération d'une note dictée avec impression subjective et délai de
  suivi.

## 2026-08-27 — Onglet du panneau de dictée choisi selon la note à chaque ouverture

*En ouvrant une consultation (clic « Suivre » d'une dictée commencée sur un
autre appareil, « Mes brouillons », relecture après génération), l'onglet du
panneau de transcription restait sur son état précédent : suivre une dictée en
cours pouvait ouvrir sur l'onglet « Validation », et rouvrir un brouillon noté
restait sur « Transcription brute ». Le choix est désormais dérivé de l'état
de la note.*

- **Pas de note générée → onglet « Transcription brute »** : en suivant une
  dictée en cours, on voit la transcription arriver en direct ;
- **Note déjà générée → onglet « Validation »** dès que la rubrique
  « Corrections et éléments à valider » ou l'audit a quelque chose à y
  montrer (sinon on reste sur « Transcription » plutôt que d'afficher un
  onglet vide) — même règle que la bascule du post-génération sur grand
  écran ;
- Règle uniforme appliquée à **toute** ouverture d'un brouillon via
  `loadDraft` : « Suivre », liste « Mes brouillons », fin de dictée récupérée,
  événement `generated`/`consultation_patched`, rechargement après conflit de
  synchronisation. L'onglet cliqué manuellement n'est jamais forcé.

## 2026-08-27 — « Texte simple » : colonnes des médicaments en écoulement continu

*Quand un médicament se repliait sur deux lignes, la colonne opposée laissait
une « cellule » vide (visible même dans Notepad, ex. sous Lipitor). Les deux
colonnes s'écoulent désormais indépendamment : une entrée repliée ne crée plus
aucun vide, le contenu de la colonne suivante remonte dans le trou.*

- **`renderMedsColumns`** : les entrées s'empilent verticalement dans chaque
  colonne (coupée en deux moitiés, ordre du modèle préservé) puis les deux
  colonnes sont intercalées ligne par ligne — plus aucune rangée ne reste à
  moitié vide.
- **`wrapText`** : les lignes de continuation (retrait suspendu) sont repliées
  à `largeur − retrait` : aucune ligne ne dépasse la colonne, l'alignement de
  la colonne de droite reste exactement à 46 caractères même pour un repli
  « plein ». Insécables, lecture verticale et deux colonnes inchangés ; aucun
  coût en jetons.

## 2026-08-27 — Mode dictaphone repensé : fermeture étiquetée, push-to-talk, carnet

*Le calque dictaphone (téléphone retourné) gardait une colonne « gros bouton
seul » : fermeture ✕ minuscule et grise, aucun retour de transcription pendant
la dictée, un seul mode d'enregistrement (tap-tap). Il est repensé en quatre
zones, avec deux modes de conversation au choix.*

- **Fermeture étiquetée et grande** : pilule « Quitter » (fond contrasté,
  bordure, ombre) en tête de calque — impossible à rater ;
- **Push-to-talk** : contrôle segmenté « Toucher / Maintenir ». En mode
  Maintenir, presser le bouton central enregistre (ou reprend) et relâcher
  (ou glisser hors du bouton) met en pause. Relâcher ne conclut jamais — le
  ■ Terminer reste l'unique moyen de clore. Préférence persistée
  (`consultai.dictaphoneMode`), défaut Toucher ;
- **Carnet de transcription** : les 3 dernières lignes (texte committé +
  provisoire en cours de reconnaissance) s'affichent en direct sous le bouton,
  avec un placeholder quand la dictée n'a rien produit ;
- **Présentation** : fond en dégradé, bouton central harmonisé, minuteur en
  tête de calque ; nouvelles clés i18n (`dictaphone.close_label`,
  `mode_tap/mode_ptt`, `tap_hint/hold_hint`, `transcript_placeholder`,
  `mode_group_aria`), retrait de `dictaphone.hint_manual` ;
- **Fond du calque opaque** : le dégradé seul pouvait laisser le calque
  transparent (variable CSS de gradient non résolue selon le navigateur) —
  une base `bg-slate-900` solide est posée sous le dégradé, et les panneaux
  internes passent en fonds pleins ;
- **Bouton central agrandi en « squircle »** (192 → 256 px, coins arrondis
  `26 %` à la iOS) avec icônes harmonisées ; calque plus aéré (padding
  `p-5 sm:p-8`) pour éloigner les éléments des bords ;
- **Marges haut et bas du calque augmentées** : + 1,5 rem par-dessus la
  zone sécurisée (`calc(env(safe-area-inset-*) + 1.5rem)`) — l'en-tête et
  l'aide ne collent plus au bord de l'écran ;
- **Bouton central remonté** (≈ 40 px) : le corps du calque centre le bouton
  avec un fond élargi (`pb-20`), pour le rapprocher de l'en-tête ;
- **Waveform centrée entre le bouton et le carnet** : écart fixe entre le
  bouton et la courbe (au lieu d'un collage sous le bouton), le tout centré
  dans le corps du calque ;
- **Minuteur déplacé sous le gros bouton** (regroupé avec lui) ;
- **Bouton « Quitter » déplacé en bas à gauche** du calque, à côté du
  ■ Terminer (le minuteur a quitté l'en-tête, qui disparaît) ;
- **Waveform : cadence d'échantillonnage passée à 75 ms** (`WAVE_SAMPLE_MS`,
  au lieu de 55) — défilement plus posé.

## 2026-08-27 — Mode dictaphone manuel sur tous les mobiles

*Le mode dictaphone (téléphone retourné) existait en deux variantes : manuelle
sur iOS (bouton « Mode retourné » + ✕) et automatique sur Android (détection
du retournement par capteurs, boutons masqués). La détection automatique
exigeait une permission capteur sur Android, variait d'une plateforme à
l'autre et ne laissait aucun contrôle — elle est retirée. Un seul mode,
manuel, sur tous les mobiles.*

- **Bouton « Mode retourné »** affiché sur tout écran tactile : il ouvre le
  calque plein écran (gros bouton Enregistrer/Pause), tourné de 180° en CSS
  pour se lire à l'endroit une fois le téléphone retourné ;
- **Bouton ✕** toujours visible pour quitter — c'est désormais le seul moyen
  de sortir, plus de retournement auto ;
- **Fin de l'auto-détection** : écouteurs `deviceorientation` /
  `screen.orientation` / `orientationchange` et demande de permission capteur
  supprimés (app.js) ; l'aide du calque devient « Bouton ✕ pour quitter ce
  mode » ; la clé i18n `dictaphone.hint` (repli « retournez le téléphone »)
  est retirée.

## 2026-08-27 — « Texte simple » : rendu soigné (casse d'origine, glyphes Unicode)

*Le rendu texte restait « dactylo » : titres en majuscules, filets `=`/`-`,
puces `-`. Le DME accepte pourtant l'Unicode (accents, « µ ») : le rendu passe
en casse d'origine et se pare de glyphes soignés, sans rien changer à
l'alignement (toujours en espaces insécables).*

- **Titres en casse d'origine** (tels qu'écrits dans le gabarit) avec filets
  `═` (titre) et `─` (rubriques) au lieu de `=`/`-` ;
- **Puces `•`** dans les listes et dans les deux colonnes des médicaments ;
- **Filet horizontal `─`** ; tableaux et deux colonnes inchangés (NBSP).
  Conversion locale au navigateur, aucun coût en jetons.

## 2026-08-27 — « Texte simple » : alignement par espaces insécables (DME riche)

*Au collage dans le champ du DME, les suites d'espaces du rendu deux colonnes
étaient aplaties en une seule espace — le champ est un éditeur riche (HTML),
qui applique la règle CSS d'aplatissement des blancs ; un champ texte brut ne
le fait pas. Les colonnes des médicaments s'effondraient donc au collage.
L'alignement se fait désormais avec des espaces insécables (U+00A0), que le
rendu HTML préserve et qui gardent la même largeur qu'une espace en monospace.*

- **Rembourrage, écart entre colonnes et retrait suspendu en insécables** dans
  `renderMedsColumns` (médicaments) et `renderPlainTable` (tableaux de
  résultats) : les colonnes survivent au collage dans le DME. Les espaces
  ordinaires restent en place dans le texte (noms, posologies, cellules) —
  repli à 44 et recherche inchangés. Aucun coût en jetons ; s'applique au
  bouton « Texte simple » et au repli texte du copier « Mise en forme ».

## 2026-08-27 — « Texte simple » : médicaments sur deux colonnes

*Quand la note est copiée en texte simple pour le DME de l'hôpital (champ en
monospace), la rubrique Médicaments prenait beaucoup de place. Elle est
désormais rendue sur DEUX colonnes — lecture verticale : on descend la
colonne de gauche, puis celle de droite. L'ordre des médicaments, déterminé
par le modèle, est ainsi préservé à la lecture.*

- **Rendu sur deux colonnes** dans `markdownToPlainText` (conversion locale au
  navigateur, aucun coût en jetons) : la liste est coupée en deux moitiés
  (colonne de gauche = première moitié), chaque cellule est repliée à
  44 caractères en coupant de préférence sur les espaces. S'applique au bouton
  « Texte simple » et au repli texte du copier « Mise en forme ». Aucune autre
  rubrique (antécédents, examen, plan…) n'est touchée.

## 2026-08-27 — L'audit « Validation » réutilise enfin le cache de préfixe

*En pratique, l'audit « Validation » ne profitait presque jamais du cache de
préfixe implicite de Gemini : sur gemini-2.5-pro (Vertex), il se heurtait à
trois obstacles qui empêchaient la resservie du préfixe [consigne système +
audio] partagé avec la mise en forme — vérifiés un à un par des appels réels
(le compteur `cached_content_token_count` passait de 0 à ~2 000+ jetons après
chaque correctif).*

- **Le mode JSON cassait la resservie.** `response_mime_type="application/json"`
  et `response_schema` plaçaient l'audit dans une partition du cache distincte
  de celle de la mise en forme (hors mode JSON) : aucun préfixe partagé n'était
  resservi. Le JSON est désormais demandé par instruction dans
  `_AUDITOR_PROMPTS` (fr/en), et l'extraction est rendue tolérante
  (`_extraire_json` : clôtures de code markdown retirées, repli sur la tranche
  du premier « { » au dernier « } ») — le garde-fou déterministe est inchangé.
- **La température doit coïncider avec la mise en forme.** L'audit fixait 0,2 ;
  la mise en forme suit `active_temperature()` (0,0) : à 0,2 fixe, le préfixe
  n'était pas resservi. L'audit suit désormais `active_temperature()` lui aussi.
- **Le message doit avoir la même structure.** L'audit enveloppait le texte dans
  un `Content` explicite, produisant deux messages [audio] / [texte] ; il passe
  désormais la chaîne brute comme la mise en forme (`[Part(audio), texte]`), qui
  s'aplanti en un seul message [audio, texte] identique.
- Mesuré en réel : l'audit lancé juste après une mise en forme voit son préfixe
  [consigne + audio] resservi du cache (~2 000 jetons) au lieu de rien, et une
  seconde passe répétée resservie en quasi-totalité. Le coût d'entrée de la
  vérification redevient celui prévu par le tarif `token_input_cached_1m`.
- Aucun changement de fournisseur, de prix, de politique de données ni de
  stockage : ni EFVP ni README impactés.

## 2026-08-27 — La génération de la note se suit en direct sur tous les appareils

*Lancée depuis le téléphone, la génération n'était visible que sur l'appareil
émetteur : les `generation_chunk` / `generation_thought` exigeaient le jeton de
corrélation local, et le second appareil n'apercevait la note qu'au tout dernier
moment, sans aucune indication de progression.*

- **Tout onglet du même usager qui a la consultation ouverte suit désormais le
  flux en direct** : la note défile dans l'aperçu (raisonnement du modèle puis
  texte, révélés par le même mécanisme que l'émetteur), le toast de progression
  s'ouvre et traverse les mêmes phases — « Traitement en cours… »,
  « La note se génère… », puis « Validation en cours… » quand l'audit coule, et
  s'éteint au résultat final.
- L'émetteur garde exactement son comportement (jeton local) ; un onglet qui
  génère lui-même ignore les flux étrangers et referme d'abord le suivi en
  cours. Un « suiveur » qui change de consultation ou repart à zéro referme
  aussi la machinerie (spinner arrêté).
- Aucun changement de fournisseur, de prix, de politique de données ni de
  stockage : ni EFVP ni README impactés.

## 2026-08-27 — L'audit « Validation » suit la consultation sur tous les appareils

*Lancée depuis le téléphone et suivie sur un autre appareil, la vérification
ne rejoignait jamais l'onglet « suiveur » : son résultat n'était diffusé qu'à
l'onglet qui avait généré la note (le jeton de corrélation y était exigé), et
le second appareil ne voyait que la note et les corrections — l'audit
n'apparaissait qu'après un rafraîchissement.*

- **L'audit est désormais appliqué par tous les onglets du même usager** qui
  ont la consultation ouverte : le flux `verification_chunk` s'y affiche en
  direct et le `verification_result` final bascule le panneau sur l'onglet
  « Validation » comme sur l'émetteur. Un onglet qui a sa PROPRE vérification
  en attente continue d'ignorer les jetons étrangers (il attend la sienne).
- Un « skipped » n'est répercuté que sur l'émetteur (arrêt de sa roue) : un
  suiveur garde ce que la relecture du brouillon a déjà affiché.
- Aucun changement de fournisseur, de prix, de politique de données ni de
  stockage : ni EFVP ni README impactés.

## 2026-08-27 — Récupération d'un audit « Validation » manqué par le flux en direct

*Si la connexion SSE était interrompue au moment précis de la publication du
résultat (redémarrage du conteneur, coupure réseau), l'audit « Validation »
n'atteignait jamais l'onglet : la roue retombait au filet et la section restait
vide alors que le serveur avait pourtant persisté le JSON.*

- **Relance à chaque (ré)ouverture du flux en direct** : si une vérification
  est toujours en attente (`verificationPendingToken` posé) et que le serveur
  a déjà écrit l'audit, la consultation est relue et le résultat affiché sans
  saut d'onglet. Une vérification encore en vol (JSON pas encore persisté)
  n'est pas interrompue : le flux et le filet restent maîtres.
- Aucun changement de fournisseur, de prix, de politique de données ni de
  stockage : ni EFVP ni README impactés.

## 2026-08-27 — Nouvelle consultation : retour systématique à « Transcription brute »

*Après une mise en forme, le panneau de dictée restait sur l'onglet
« Validation » (bascule automatique au grand écran) même quand une nouvelle
consultation était ouverte : l'espace de travail était réinitialisé mais pas
l'onglet actif.*

- **Restauration de l'onglet « Transcription brute »** à chaque remise à zéro
  de l'espace de travail (`resetWorkspace`) : bouton « Nouvelle », consultation
  supprimée, et suppression reçue en direct depuis un autre onglet. Aucun
  changement de comportement pendant une consultation en cours — seule la
  bascule automatique du grand écran à l'arrivée de l'audit est conservée.

## 2026-08-27 — Correctif : la consommation de l'audit « Validation » était perdue

*Le commit du cache de préfixe avait remplacé `owner_key` par un identifiant
inexistant (`owner`) dans la journalisation de l'audit : chaque passage en
« Validation » levait une `NameError` avalée par le filet d'exception, et la
consommation Gemini de la seconde passe (jetons + coût) n'était jamais
persistée dans `usage_events` / le panneau admin.*

- **Restauration du comportement antérieur** : `log_llm_usage` reçoit à nouveau
  `owner_key` (le même identifiant que la mise en forme et les autres appels).
  L'audit était déjà publié et persisté normalement (aucun impact sur les
  notes) — seule la statistique de consommation manquait.
- Aucun changement de fournisseur, de prix, de politique de données ni de
  stockage : ni EFVP ni README impactés.

## 2026-08-27 — L'audio n'est envoyé qu'une fois au modèle : cache de préfixe

*L'audio — la plus grosse part du prompt — était envoyé deux fois par
consultation (mise en forme, puis « Validation »). Il est désormais relu depuis
le cache de préfixe implicite de Gemini au second passage.*

- **Préfixe [consigne système + audio] partagé entre les deux passes.** La
  mise en forme place l'audio en tête du message utilisateur, et l'audit
  « Validation » tourne sous la MÊME consigne système (assemblée une fois par
  `api_generate`, injectée aux deux passes via `system_override` /
  `system_instruction`) — les consignes d'audit ouvrent alors le message
  utilisateur, juste après l'audio. Les deux requêtes partagent donc le même
  préfixe, servi depuis le cache implicite de Gemini (~4× moins cher que
  l'entrée fraîche) : l'audio n'est re-facturé que sur la fin du message. Sans
  `system_instruction` (appelant hors pipeline), l'audit retombe sur l'auditeur
  en consigne système — comportement antérieur.
- **Mesuré avant livraison** (gemini-2.5-pro, Vertex, Montréal) : le flux de
  mise en forme remplit et lit le cache ; l'audit, lancé ~20-45 s plus tard,
  en tire la quasi-totalité de son prompt — 10 017/10 382 jetons pour une
  dictée de ~4 min, 28 425/29 427 pour ~14 min. L'économie suit la durée de
  la dictée.
- **Qualité de l'audit inchangée.** Comparaison contrôlée (prompt d'audit
  courant vs déplacé dans le message, mêmes entrées, même session) sur trois
  consultations : aucune régression systématique — l'audit garde la même
  variabilité d'un appel à l'autre qu'avant.
- **La remise « cache » devient observable.** Les jetons servis depuis le
  cache sont journalisés sur la ligne de l'audit (comme ils l'étaient déjà
  sur la mise en forme), persistés dans `usage_events.cached_tokens`
  (colonne ajoutée par migration, idem `usage_daily`), agrégés dans les
  statistiques admin et appliqués au coût : le tarif `token_input_cached_1m`
  (gemini 0,125 $/1M — ~90 % de remise) réduit la facturation d'entrée quand
  texte et audio frais paient le même tarif (gemini-2.5-pro). Le coût
  journalisé reflète désormais la remise réelle, pas le pire cas.

## 2026-08-27 — v2.0.0-rc.2

*Deuxième candidate de la version 2 : inclut tout depuis la rc.1 — les
entrées du jour ci-dessous.*

- **Le panneau « Détails » ne s'ouvre plus tout seul après la mise en
  forme.** Les métadonnées (date, raison, requérant, accompagnement)
  continuent d'être renseignées depuis la dictée et affichées, mais la
  section reste repliée — le médecin l'ouvre lui-même quand il veut les
  vérifier. L'ouverture automatique n'avait plus de sens depuis que l'onglet
  « Validation » capte l'attention au même moment.

## 2026-08-27 — « Validation » en markdown, en direct, au bon moment

*Le panneau « Validation » et le déroulement de « Mettre en forme » repensés
autour de ce que le médecin voit pendant l'attente.*

- **Indicateur de « Mettre en forme » en cinq phases.** Le toast de
  progression déroule désormais « Préparation… » → « Envoi au modèle… » →
  « Traitement en cours… » → « La note se génère… », puis « Validation en
  cours… » à la fin de la génération quand la bascule « Validation » est
  active (le toast reste alors affiché jusqu'à l'arrivée de l'audit).
- **La roue de l'onglet « Validation » ne tourne plus pendant la génération.**
  Elle ne démarre qu'à la fin de la note — au moment où la rubrique
  « Corrections et éléments à valider » est extraite — qui est aussi, sur
  grand écran, celui où l'onglet bascule sur « Validation ». Sur mobile, on
  reste sur la note générée. Un « Validation » sans audio (transcription
  seule) n'arme toujours rien.
- **Panneau « Validation » en simple markdown.** La boîte jaune disparaît :
  la rubrique « Corrections et éléments à valider » s'affiche en markdown
  (intitulé compris), comme le reste de l'application. L'audit factuel suit
  sous une section titrée **« Validation - 2e passe »**, elle aussi en
  markdown.
- **Audit diffusé en direct.** Le second appel Gemini est désormais un flux
  (`verification_chunk`, JSON brut accumulé) : la section « Validation - 2e
  passe » se remplit au fil de l'eau (préfixe JSON exploitable re-rendu à
  chaque morceau), sans rafraîchissement — même mécanique de reprise que la
  génération (429, refus `thinking_config`), même parse et même garde-fou
  déterministe à l'arrivée du résultat final. `verification_json` reste
  structuré, aucune migration.
- **Correctif — 500 sur « Mettre en forme » quand un artefact audio manque.**
  La voie rapide du cache audio (`_prepare_audio_for_generation`) appelait
  `audio_cache.ensure_ready(clef, fmt)` avec les mauvais arguments (la clé
  comme identifiant d'enregistrement, `fmt` comme chemin source) : dès qu'un
  artefact du cache manquait, la génération échouait en 500 au lieu de
  retomber sur la voie historique. Appel corrigé — `ensure_ready(identifiant,
  chemin, fmt)` — et repli restauré.

## 2026-08-26 — Les hospitalisations dictées dans les antécédents y restent

*Correctif suite à l'observation sur une note réelle : une hospitalisation
antérieure dictée pendant l'énumération des antécédents (lieu, année, motif,
avec sa synthèse) était déplacée par le modèle vers l'HMA.*

- **Consigne générale (§ 1) : placement des hospitalisations.** Une
  hospitalisation ou un séjour antérieur dicté pendant l'énumération des
  antécédents figure dans la rubrique des antécédents du gabarit, contexte et
  synthèse dictés compris — jamais déplacé vers l'HMA, dont le récit ne couvre
  que le motif actuel de la consultation.
- **Gabarits de consultation (règle Antécédents / Past medical history)** :
  les trois gabarits livrés (Consultation Médicale Générale fr/en,
  Consultation - Gériatrie) nomment explicitement les hospitalisations et
  séjours antérieurs dictés parmi les antécédents. Applicable aux gabarits et
  consignes déjà en service par migration (phrase d'origine intacte exigée —
  une consigne ou copie personnalisée n'est pas écrasée).
- Le gabarit « Suivi - Gériatrie » est inchangé : les hospitalisations
  antérieures y relèvent déjà du Résumé.

## 2026-08-26 — « Corrections et éléments à valider » déplacée dans l'onglet Validation

*La rubrique finale de la note quittait le document clinique et restait dans
la note elle-même, à relire au milieu du corps. Elle vit désormais dans
l'onglet « Validation », séparée de la note à la génération.*

- **Rubrique retirée du corps de la note à la génération** (serveur). La note
  persistée, ses métadonnées et l'audit « Validation » n'incluent plus la
  rubrique « Corrections et éléments à valider » ; elle est stockée à part
  (`consultations.corrections_markdown`, migration ajoutée au démarrage) et
  renvoyée dans la réponse de `/api/generate`. Détection de l'intitulé
  (`## Corrections et éléments à valider` fr / `## Corrections and items to
  verify` en), repli sur le corps entier si absent.
- **Onglet « Validation » alimenté dès la génération.** Pendant le streaming,
  la rubrique y défile (jamais dans la fenêtre de note) ; sur grand écran le
  panneau bascule automatiquement sur l'onglet à la fin de la génération pour
  la montrer ; la roue du titre continue de tourner jusqu'à l'arrivée de
  l'audit, dont les résultats s'affichent sous la rubrique. Sur mobile, on
  reste sur la note générée (aucune bascule forcée, ni à la génération ni à
  l'arrivée de l'audit).
- **Brouillons antérieurs** : la rubrique encore présente dans leur note est
  réextraite à l'ouverture (`corrections_markdown` ou découpe locale) et
  montrée dans l'onglet sans être écrite dans le document.
- **README / ÉFVP** mis à jour (champ `corrections_markdown` ajouté aux
  renseignements de santé, même rétention que la note).

## 2026-08-26 — Le Plan conserve le « je » dicté à la première personne

*Correctif suite à l'observation sur une note réelle : un plan dicté à la
première personne (« Je renouvelle son Exelon pour un an. Je cesse le Maxeran…
je la revois dans un an ») était généré sans pronom, les actions étant réduites
à l'infinitif ou au passif (« Renouveler son Exelon pour un an », « Cesser le
Maxeran »).*

- **Consigne générale (§ 3 Impression et Plan) resserrée** : le « je » dicté
  est **toujours** conservé dans le Plan, jamais effacé, jamais réduit à
  l'infinitif, au substantif ou à la voix passive. Contre-exemples explicites
  ajoutés (« Je renouvelle son Exelon pour un an » reste tel quel — jamais
  « Renouveler son Exelon… » ; « Je cesse le Maxeran » reste tel quel — jamais
  « Cesser le Maxeran »). Une action dictée sans pronom se transcrit sans
  pronom : la personne grammaticale dictée est respectée strictement, sans
  normaliser.
- **Applicable aux consignes déjà en service** par migration (ancienne puce
  intacte exigée — une consigne personnalisée n'est pas écrasée). À valider
  par régénération d'une note dictée à la première personne.

## 2026-08-26 — Raisonnement (thinking) de retour dans la note, sans réapparition

*Le défilement du raisonnement du modèle dans la fenêtre de note avait été
retiré (beta.84) parce que, une fois la pensée terminée, elle « flashait » :
elle réapparaissait pendant le streaming de la note. Le défilement est rétabli,
et la réapparition supprimée à sa source.*

- **Défilement du raisonnement rétabli** dans la fenêtre de note pendant la
  génération (toujours régi par `show_thinking_admin` / `show_thinking_users`,
  désactivés par défaut), puis effacé dès le premier morceau de texte de la
  note — jamais persisté.
- **Cause de la réapparition supprimée.** Le serveur re-publiait un snapshot
  de la pensée toutes les secondes pendant TOUTE la génération, même une fois la
  note commencée ; le client le rejouait en remplaçant le texte de la note. Le
  serveur n'émet plus de snapshot de raisonnement dès qu'un premier jeton de
  texte est sorti (`generation_thought` ne circule plus que pendant la phase de
  pensée), et le client verrouille la bascule : toute pensée en retard après le
  début du texte est ignorée. La pensée défile donc une fois, puis la note
  prend le relais sans retour.

## 2026-08-26 — Validation fiabilisée + fidélité des visites antérieures

*Correctifs suite à l'observation sur une note réelle : des médicaments
réellement dictés étaient déclarés « inventions », des phrases déjà présentes
dans la note « omissions », et une modification de traitement faite à une
visite antérieure était passée sous silence.*

- **Le budget de raisonnement du « Validation » suit désormais le panneau**
  (`gemini_thinking_budget`, ex. 2048) au lieu du plancher 128. Avec 128 le
  modèle hallucine des écarts (il ne croise pas réellement l'audio et la
  note) ; avec le budget du panneau les faux positifs disparaissent et les
  vraies omissions (faits dictés absents de la note) sont retrouvées.
- **Garde-fou déterministe anti-faux-positifs.** Après l'appel, chaque
  élément signalé est recoupé : une « omission » dont tous les mots
  distinctifs figurent déjà dans la note est écartée (l'info y est), une
  « invention » dont la moitié des mots distinctifs figure dans la
  transcription est écartée (le fait a été dicté). Le seuil est conservateur
  par construction : un vrai écart a toujours un terme absent, donc rien de
  réel n'est perdu.
- **Consignes de l'auditeur resserrées** : méthode obligatoire (écouter
  l'audio en entier, relire la note en entier, puis comparer), rappel que la
  liste de médicaments est énoncée dans l'audio (les écarts de prononciation
  « Lipitar ≈ Lipitor » ne sont pas des inventions), tolérance explicite aux
  reformulations. Vérifié par re-validation de la note concernée : plus
  aucun faux positif, la vraie omission (renouvellement Exelon + diminution
  métoclopramide à la visite précédente) est signalée.
- **Fidélité des modifications de traitement des visites antérieures.** Une
  dictée « lors de la visite précédente, j'avais renouvelé l'Exelon et
  diminué le métoclopramide » était passée sous silence par la génération.
  La règle du **Résumé** des gabarits « Suivi » exige désormais explicitement
  toute modification du plan de traitement d'une visite antérieure
  (médicament débuté, cessé, renouvelé, dose modifiée), distincte du plan
  actuel ; la consigne générale (§ 1) porte la même règle. Applicable aux
  gabarits existants par migration (fragment intact exigé). Vérifié : la
  régénération de la note concernée contient bien « le traitement par Exelon
  avait été renouvelé et la dose de métoclopramide avait été diminuée ».
- **« Validation » demandée sans audio (transcription seule) : arrêt immédiat
  de la roue.** La bascule active mais aucun enregistrement joint à la
  consultation (note produite à partir de la seule transcription) publie
  aussitôt un évènement SSE « skipped » : l'onglet affiche « rien à
  signaler » sans attendre le filet de 180 s. L'audit étant audio↔note, il
  ne peut de toute façon pas partir sans audio.

## 2026-08-26 — v2.0.0-rc.1

*Première candidate de la version 2 : inclut tout depuis la bêta.84 — les
entrées du jour et du 25 août ci-dessous.*

- **« Validation » : audit factuel de chaque note contre l'audio.** Nouvelle
  bascule à côté de « Mettre en forme » (préférence par usager, désactivée
  par défaut) : après la note, un second appel compare celle-ci à l'AUDIO de
  la dictée — jamais à la transcription Parakeet, trop imprécise pour servir
  de référence — et signale en deux listes plates ce qui fut dicté mais
  manque à la note, et ce que la note affirme sans avoir été dicté.
  Volontairement permissif (seuls les écarts certains, reformulations
  acceptées). Résultat diffusé en direct dans un second onglet du panneau de
  transcription (roue sur le titre pendant la vérification, bascule
  automatique à l'arrivée), conservé avec le brouillon et réaffiché au
  chargement. Coût ~60 % d'une génération en plus ; jamais bloquant.
- **Requêtes ordonnées pour le cache de préfixe de Gemini.** Le message
  utilisateur place désormais la mise en page (stable par gabarit) avant le
  contexte variable : le préfixe partagé entre consultations couvre consigne
  système + consignes du gabarit + structure exigée, au-delà de la seule
  consigne système — le cache implicite (défaut Vertex, ~90 % de remise sur
  les jetons servis) a ainsi plus de matière à réutiliser, sans rien changer
  à la priorité des consignes (qui reste tranchée côté système).

- **La note démarre plus tôt : l'audio du modèle se prépare pendant la
  dictée.** Le plafonnement des silences + l'encodage de l'audio joint à la
  mise en forme (~0,9× le temps réel : 4 s pour 5 min, 32 s pour 35 min)
  étaient payés au clic « Mettre en forme ». Désormais, pendant la dictée, un
  point de contrôle de l'audio préparé est construit régulièrement en tâche
  de fond ; « Terminer » n'a plus qu'à préparer la queue et concaténer sans
  réencoder (~1 s), et le résultat rejoint un cache par enregistrement. Au
  clic « Mettre en forme », l'artefact prêt est envoyé immédiatement — les
  replis (préparation complète en fond dès la conclusion, puis voie
  historique au clic) garantissent le même audio qu'avant, jamais moins.
  Cache dérivé régénérable (`/data/audio-cache`, `AUDIO_CACHE_DIR`) : hors
  sauvegarde, purgé avec l'enregistrement, ignoré si les réglages du
  plafonnement changent. Les jetons servis par le cache de préfixe implicite
  de Gemini sont désormais journalisés (observation des économies).

## 2026-08-25

- **Gabarits gériatriques verrouillés : les versions « FD Markdown » deviennent
  les défauts livrés.** « Consultation - Gériatrie » et « Suivi - Gériatrie »
  sont remplacés par le contenu des gabarits affinés à l'usage — mêmes règles
  du Résumé enrichies le jour même (hospitalisations antérieures). Côté
  consultation : règle de classement de l'autonomie fonctionnelle (test
  AVQ / AVD / Mobilité avec exemples tranchés), ordre des médicaments étendu
  (cognition, impact SNC, diabète, cardiovasculaire, autres, puis laxatifs,
  vitamines, pompes et gouttes), ordre de l'examen, investigations en deux
  listes (Laboratoires / Imagerie), phrase-résumé d'Impression uniquement si
  dictée ; la mise en page place « Autonomie fonctionnelle » sous l'histoire
  sociale. Côté suivi : mise en page resserrée avec lignes d'en-tête (lieu,
  date, médecin de famille) et rubrique Médicaments, titres en casse de phrase
  au lieu des MAJUSCULES. Les copies modifiables « (FD Markdown) », désormais
  redondantes, sont retirées — les gabarits verrouillés restent rafraîchis à
  chaque démarrage depuis `app/default_templates.py`.

- **Aucune omission dans les notes.** La consigne générale interdisait
  l'invention sans interdire symétriquement l'omission : un fait dicté pouvait
  être condensé jusqu'à disparaître — constaté sur une note de suivi où
  l'hospitalisation de l'an passé (lieu, année, motif), pourtant dictée, ne
  figurait nulle part. § 1 porte désormais la règle miroir (condenser
  raccourcit la formulation d'un fait, jamais sa suppression ni sa fusion avec
  un autre) et une règle dédiée aux hospitalisations et séjours : chaque
  hospitalisation, visite ou séjour institutionnel mentionné (lieu, année,
  motif) figure dans la note, les séjours antérieurs n'étant jamais fusionnés
  avec le séjour ou la visite actuelle. La vérification finale (§ 6) gagne la
  couverture inverse : chaque fait clinique dicté est recherché dans le rapport,
  un fait manquant est rétabli dans sa rubrique. Le gabarit « Suivi -
  Gériatrie » nomme explicitement les hospitalisations antérieures dans sa
  règle du Résumé. Migrations livrées pour porter les deux changements en base
  (consigne générale et copies modifiables du gabarit) sans toucher aux textes
  déjà personnalisés ; version anglaise alignée.

- **Page de connexion pilotable au clavier.** Sur l'écran de choix de la durée
  de session, les flèches **←/→** basculent entre « usage ponctuel » et
  « rester connecté », et **Entrée** valide l'option sélectionnée puis
  enchaîne vers le fournisseur d'identité — sans toucher à la souris. Les
  comportements existants sont inchangés (clic sur les cartes, bouton
  Continuer, enchaînement automatique PWA).

## 2026-08-24

- **Panneau d'administration réorganisé par flux de travail ; recherche de
  réglage.** Cinq onglets : **Dictée** (service de transcription sous son
  sous-onglet, puis retrait des pauses et temps réel), **Note** (modèle de
  langage sous son sous-onglet, consigne générale, affichage du raisonnement),
  **Comptes et accès** (inscription automatique, attributs du nom et de
  l'avatar, comptes), **Données et sauvegarde** (purge des dossiers, rotation
  des sauvegardes, restauration) et **Statistiques**. Une **recherche** au-dessus
  des onglets filtre tous les réglages et mène directement au champ (onglet,
  sous-onglet, défilement). Les champs sans objet courant sont masqués au lieu
  d'attendre une lecture attentive : le VAD ne se règle qu'en mode « énoncé »,
  le streaming Mistral qu'en mode « streaming », la durée maximale d'audio
  joint seulement si l'audio est joint, la transcription conservée seulement si
  l'on ignore le service vocal, le budget de raisonnement seulement si le
  raisonnement est activé — les réglages fins (seuils VAD en ms, repli et
  découpage du point de terminaison personnalisé) se replient sous « Avancé ».
  Les clés partagées entre deux services (Cohere, Mistral, OpenAI) restent un
  seul réglage, répété sous les deux onglets concernés. Libellés clarifiés :
  « attribut » plutôt que « revendication », seuils de repli et tranches
  d'audio nommés pour ce qu'ils font. Aucune valeur en base n'est touchée par
  la migration : mêmes clés, mêmes défauts.
- **Consigne générale réécrite ; traduction anglaise alignée.** La consigne
  générale française est restructurée en sept sections (0 proportionnalité,
  1 aucune invention, 2 correction de la transcription — tableau
  d'homophonies québécois étoffé —, 3 style de rédaction : style déclaratif,
  ellipse du sujet, listes d'examen sans libellé interne, 4 médicaments avec
  regroupement par indication partagée, 5 format de sortie, 6 vérification
  finale et « Corrections et éléments à valider » : deux mentions seulement,
  « correction apportée » ou « à confirmer », statut unique « Aucun élément à
  signaler. », intitulé exact du gabarit). La version anglaise en est la
  traduction section par section, adaptée là où une traduction littérale ne
  veut rien dire : homophonies propres à la reconnaissance anglaise, décimales
  à point, PO/daily/BID/TID/QID, équivalents des acronymes cliniques
  (ADL, IADL, COPD, HTN, CBC, PET, MRI, DTRs) — les acronymes du réseau
  québécois restés tels quels. Les défauts livrés (`app/default_prompts.py`)
  suivent ; une consigne personnalisée en base n'est pas touchée par le
  module.
- **Ordre des gabarits verrouillés : 101 à 104.** Consultation Médicale
  Générale (fr) = 101, General Medical Consultation (en) = 102,
  Consultation - Gériatrie = 103, Suivi - Gériatrie = 104 : les deux
  consultations générales s'affichent avant la gériatrie. Rafraîchi au
  démarrage comme le reste du gabarit verrouillé.

- **Gabarits généraux réécrits sur le modèle « FD ».** Les gabarits verrouillés
  « Consultation Médicale Générale » (fr) et « General Medical Consultation »
  (en) adoptent la mise en forme des gabarits personnels : capitales de phrase
  (« ## Raison de consultation », « ## Antécédents », « ## Médicaments »,
  « ## Examen », « ## Investigation »…), rubriques courtes, champs de repère
  `{{...}}` (paragraphes, items de liste, problèmes et plans numérotés), et la
  rubrique finale sous l'intitulé du gabarit (« Corrections et éléments à
  valider » / « Corrections and items to verify »). Instructions réduites à une
  règle par rubrique — les règles transversales reviennent à la consigne
  générale réécrite. Rafraîchis au démarrage comme tout gabarit verrouillé ;
  les copies personnelles ne sont pas touchées.

## 2026-08-21

- **Pages « test » réservées : index + dictées, sous OIDC.** `/test` est un
  index des dictées (hyperliens) et `/test/{id}` affiche la note **Gemini et
  la note Qwen Omni côte à côte** (rendues via marked + DOMPurify, assainies
  côté client), avec les **stats de génération en haut** (durée, tokens de
  sortie, tokens audio pour chaque modèle) et un bouton **← Index**. Les deux
  colonnes restent visibles en **orientation paysage** (mobile landscape).
  **Analyse des différences** en haut de chaque page : métriques (caractères,
  mots, coût estimé), rubriques présentes dans une seule note, contenu
  différent (lignes) et un **résumé comparatif généré par un modèle tiers**
  (DeepSeek) avec verdict sur la viabilité de Qwen Omni vs Gemini 2.5 Pro.
  Données lues depuis `/data/test_index.json`. Sans session, redirection vers
  `/auth/login?next=…`.

## 2026-08-21

- **Retrait des silences : bascule globale pour toutes les pipelines.**
  Le plafonnement des pauses (`stt_trim_silence`, « Retirer les longues
  pauses ») s'applique désormais à **toutes** les pistes et **tous** les
  fournisseurs — y compris l'endpoint personnalisé (Parakeet) et l'audio
  joint au modèle de langage (Gemini/Qwen), quel que soit le format d'envoi
  (ogg/mp3/wav). L'exception « provider custom » est supprimée. Éteindre la
  bascule restaure l'envoi de l'audio tel quel partout. Attention : le
  plafonnement avait été suspendu pour Parakeet/ONNX en beta.45 (attaques de
  mots coupées, mélange des langues) — à surveiller sur le transcript si la
  bascule est active.

## 2026-08-21

- **Affichage du raisonnement du modèle (thinking) pendant la génération.**
  Pendant la mise en forme, le raisonnement du modèle défile désormais dans la
  fenêtre de note — même dévoilement progressif que le texte, avec un badge
  « Raisonnement du modèle… » — puis est **effacé de l'écran** dès que le texte
  de la note commence. Il n'est **jamais persisté** (rien du flux en cours
  n'est auto-sauvegardé pendant une génération). Deux réglages du panneau
  (Modèle de langage), **désactivés par défaut** : `show_thinking_admin`
  (administrateurs) et `show_thinking_users` (autres utilisateurs). Supporté
  pour Gemini (parties `thought`), les endpoints OpenAI-compatibles à
  raisonnement (`reasoning_content`/`reasoning` — DeepSeek, Qwen…) et
  Anthropic (blocs `thinking`). Sans effet si le modèle ne produit pas de
  raisonnement.

## 2026-08-21

- **Règle de regroupement des médicaments renforcée dans les gabarits.**
  Le modèle ajoutait bien l'indication entre parenthèses mais laissait chaque
  médicament sur sa propre ligne. La consigne « Médication actuelle » des
  gabarits « Consultation - Gériatrie » et « Consultation Médicale Générale »
  (FR, verrouillés) ainsi que des copies (FD) précise désormais que
  « écrire l'indication sur une ligne ne dispense pas du regroupement » : dès
  que deux médicaments partagent la même indication (dictée ou cliniquement
  évidente), ils doivent figurer sur la **même ligne**. Exemples étendus :
  deux ou trois antalgiques, deux laxatifs, deux hypoglycémiants, couple
  calcium + vitamine D. La consigne générale n'est pas modifiée.

## 2026-08-21

- **Règle de regroupement des médicaments rendue actionnable dans les
  gabarits.** La consigne « Regroupe un même traitement en une ligne lorsqu'il
  sert la même indication » n'était jamais exécutée : le modèle refusait
  d'inférer une indication commune, la consigne générale prioritaire
  interdisant toute invention. Reformulation dans les gabarits verrouillés
  (Consultation Médicale Générale FR/EN, Consultation - Gériatrie) et leurs
  copies existantes (migration au démarrage) : regroupement sur une même ligne
  lorsque l'indication est **dictée ou cliniquement évidente** (deux laxatifs,
  deux opioïdes, deux hypoglycémiants…), indication entre parenthèses en fin de
  ligne, et une ligne par médicament en cas de doute. La consigne générale
  n'est pas modifiée.

## 2026-08-21

- **Correctif — le panneau « Nouveautés » de la connexion rend le Markdown du
  changelog.** Le gras (`**…**`) et le code inline (`` `…` ``) s'affichaient en
  texte brut. Nouveau filtre Jinja `md_inline` (échappement puis conversion
  `**`/backticks, aucun contenu injectable). Le parseur perdait aussi des
  entrées : un en-tête daté sans intitulé de version (`## AAAA-MM-JJ` seul,
  par ex. l'entrée Modulate) n'était pas reconnu, et les lignes de continuation
  des puces étaient jetées — items tronqués en plein milieu. Les en-têtes sans
  titre sont désormais lus et les items joints sur toutes leurs lignes. La page
  de connexion est la seule surface publique — le rendu y respecte l'apparence
  des autres documents.

## 2026-08-21

- **Nouveau service vocal : Modulate (Velma STT)**. Neuvième fournisseur de
  reconnaissance vocale, multilingue avec détection de langue par énoncé et
  vocabulaire personnalisé (`custom_terms`, jusqu'à 100 termes envoyés depuis
  le lexique intégré et le gabarit). Modèle par défaut `velma-2-stt-batch` ;
  sélectionnable dans le panneau (y compris `…-multilingual-vfast`, plus
  rapide mais sans vocabulaire, et `…-english-vfast`, anglais seul). Clé dans
  le panneau d'administration (ou `MODULATE_API_KEY`). Diarisation désactivée
  (dictée mono-locuteur, moins de latence).

## 2026-08-20

- **Temps réel de la dictée** (mode « énoncé » et « streaming »). Par-dessus
  le batch fiable inchangé (audio téléversé par fragments, copie locale,
  fichier brut complet), un détecteur de parole (VAD) tournant dans le
  navigateur signale la fin de chaque énoncé : le serveur transcrit
  immédiatement, en coupant au silence (ffmpeg fait toujours autorité sur la
  frontière). Le texte apparaît quelques secondes après chaque pause au lieu
  de ~10-15 s. Deux modes réglables (`STT_REALTIME_MODE`) : **« vad »**,
  compatible avec tous les fournisseurs y compris le Parakeet local (l'audio
  ne quitte pas la machine) ; **« sse »**, qui ajoute un affichage provisoire
  en deltas pendant la parole via Mistral Voxtral realtime (l'audio part
  alors chez Mistral — désactivé par défaut, décision de conformité EFVP).
- **Filet de fin : re-transcription des trous** (`STT_VAD_FINISH_SWEEP`). Au
  « Terminer », le serveur re-parcourt l'audio brut (détection de parole par
  ffmpeg) et re-transcrit tout passage manqué — un énoncé que le VAD n'avait
  pas vu, une tranche qui avait échoué. Rien n'est perdu ; le bénéfice profite
  aussi au batch classique.
- **Réglages du détecteur** : sensibilité (`STT_VAD_SENSITIVITY`), délais
  d'entrée/sortie de parole (`STT_VAD_SPEECH_MS`, `STT_VAD_SILENCE_MS`) et
  modèle Mistral du mode streaming (`MISTRAL_REALTIME_MODEL`).
- **Correctif** : l'identifiant du modèle Mistral realtime par défaut était
  invalide — Mistral n'accepte que le daté `voxtral-mini-transcribe-realtime-2602`
  (`-latest` n'existe pas pour ce modèle, erreur 400 `invalid_model`). Défaut
  corrigé (code + `.env.example`) et valeur effective rafraîchie.
- **Correctif** : la route `POST /api/dictation/{id}/utterance_ended` était
  synchrone — exécutée par FastAPI dans le threadpool, la planification de la
  transcription y échouait en « no running event loop » (500), le flush n'était
  jamais consommé et la dictée ne transcrivait qu'au « Terminer ». Passée en
  `async def`, la fin d'énoncé relance la transcription immédiatement.
- **Texte progressif dans le panneau STT**. La transcription apparaît en
  continu, « token par token », avec la même mécanique que la note structurée
  (rattrapage proportionnel, finition lissée) : segments committés et ligne
  provisoire du mode streaming se dévoilent au fil de l'eau.
- **Contexte conservé en mode « sse »**. Le mode streaming garde une seule
  session WebSocket Mistral par dictée : chaque énoncé y est ajouté et le
  modèle conserve le contexte des énoncés précédents (noms, posologies,
  cohérence de l'anamnèse). Nouveau réglage `MISTRAL_REALTIME_DELAY_MS`
  (attente de contexte avant transcription, 1000 ms par défaut). Repli batch
  conservé si la session meurt.

## 2026-08-20 — v2.0.0-beta.83

- **Hauteur des toasts unifiée sur mobile** (beta.83). Les toasts « live »
  (noirs) faisaient 4 px de moins que les toasts de couleur d'accent (le
  bouton ✕ force une hauteur de 2,5 rem) : une hauteur minimale commune
  (`min-height: 2.5rem`) sur tous les toasts supprime l'écart. Les messages
  sur plusieurs lignes (bureau) grandissent comme avant.

## 2026-08-20 — v2.0.0-beta.82

- **Toasts harmonisés** (beta.82). Tous les toasts non « live » (information,
  succès, avertissement, brouillon abandonné, invitations) prennent la
  couleur d'accent du thème — seuls les erreurs restent rouges. Les toasts de
  génération et de transcription restent noirs (en direct). Tous les toasts
  se ferment à la croix **ou au glissé latéral**, sur mobile comme au
  bureau (le toast à bouton d'action y a droit aussi).

## 2026-08-20 — v2.0.0-beta.81

- **Correctif — le toast « brouillon abandonné » ne s'affichait pas** (beta.81).
  L'appel au chargement avait été inséré dans le gestionnaire
  `visibilitychange` au lieu de `init()` (la beta.80) : le toast ne se
  déclenchait jamais au chargement. L'appel est déplacé dans `init()` et le
  gestionnaire `visibilitychange` est rétabli dans sa forme d'origine.

## 2026-08-20 — v2.0.0-beta.80

- **Brouillon abandonné : un toast vous y renvoie** (beta.80). À chaque
  chargement, tant qu'un brouillon marqué « Abandonnée » existe, un toast
  dismissable (« Une dictée abandonnée a laissé un brouillon — voyez la liste
  des brouillons », bouton **Voir**) s'affiche et ouvre la liste. Les autres
  appareils ouverts sont prévenus en direct dès qu'une dictée interrompue est
  détectée (SSE). La détection se fait désormais aussi au chargement de la
  page, pas seulement à l'ouverture de la liste des brouillons : l'audio est
  archivé et le brouillon marqué même si on ne l'ouvre jamais.

## 2026-08-20 — v2.0.0-beta.79

- **Dictées abandonnées : l'audio est conservé** (beta.79). Une dictée
  interrompue par un onglet fermé (navigateur quitté, application tuée) n'est
  plus perdue : à l'ouverture de la liste des brouillons, le serveur rattache
  l'audio au brouillon comme un enregistrement — c'est lui qui sert à générer
  la note, notamment avec un fournisseur en **audio direct** — et marque le
  brouillon **« Abandonnée »** en rouge pâle. Le brouillon suit ensuite la
  rétention globale (`consultation_retention_hours`, 12 h par défaut), comme
  n'importe quel autre contenu. Les dictées quasi vides (moins de 10 s d'audio)
  sont supprimées, session et brouillon vide compris. La détection repose sur
  la **scrutation du navigateur** (une dictée en pause n'est jamais marquée) et
  se fait à l'accès à la liste — aucune boucle de fond côté serveur. Aucune
  transcription supplémentaire n'est déclenchée.

## 2026-08-20 — v2.0.0-beta.78

- **Le bandeau de récupération disparaît** (beta.78). Les dictées interrompues
  par un onglet fermé n'affichent plus le bandeau et ses boutons « Reprendre /
  Terminer et transcrire / Télécharger / Supprimer », source de confusion et de
  répétition quand plusieurs appareils étaient connectés. Une dictée abandonnée
  n'est plus traitée à part : sa session est simplement purgée à la rétention
  globale (`consultation_retention_hours`, défaut 12 h) et le brouillon garde
  les tranches déjà transcrites.

## 2026-08-19 — v2.0.0-beta.77

- **Consolidation des consignes retirée, définitivement** (beta.77) — la
  régression de style à la génération est **confirmée** : la consolidation
  (beta.74, réappliquée en beta.76) est retirée du code, et l'installation
  revient à l'état antérieur. Consigne générale (français/anglais) et les
  quatre gabarits livrés retrouvent leur texte d'origine, la section
  « Éléments à valider » du message utilisateur est rétablie. La valeur en
  base est remise sur l'ancien défaut livré par la migration d'annulation
  (une consigne personnalisée par le médecin n'est pas touchée).

## 2026-08-19 — v2.0.0-beta.75

- **Consolidation des consignes retirée** (beta.75) — la v2.0.0-beta.74 a
  produit une régression de style à la génération (voix dictée non
  respectée) et est **revertée intégralement** : la consigne générale
  (français/anglais) et les quatre gabarits livrés retrouvent leur texte
  d'origine, la section « Éléments à valider » du message utilisateur est
  rétablie. La valeur en base est remise sur l'ancien défaut livré par une
  migration d'annulation (une consigne personnalisée par le médecin n'est
  pas touchée).

## 2026-08-19 — v2.0.0-beta.73

- **Toast desktop relevé de 6 px de plus** (beta.73).

## 2026-08-19 — v2.0.0-beta.72

- **Cohere : budget de raisonnement réglable dans le panneau** (beta.72).
  Nouveau réglage **« Budget de raisonnement (jetons) »** (`cohere_llm_
  thinking_budget`, défaut **1024**), sous Modèle de langage → Cohere. Il est
  envoyé comme `thinking.token_budget` à la mise en forme de la note (validé à
  l'API : la famille command-a l'accepte, à condition de rester sous le budget
  de sortie — l'application y ramène la valeur). 0 = défaut du modèle. JAMAIS
  envoyé à la relecture des métadonnées (tâche mécanique, même règle que
  DeepSeek/Qwen). Un modèle ancien refusant le champ est rejoué sans lui, la
  note est produite quand même.

## 2026-08-19 — v2.0.0-beta.71

- **Cohere : note vide « MAX_TOKENS » corrigée** (beta.71). Les modèles de la
  famille command-a raisonnent et consommaient tout leur budget de sortie
  (plafonné à 8192 par l'ancienne limite codée en dur) avant de produire le
  moindre texte — la génération échouait avec « réponse vide (motif :
  MAX_TOKENS) », constaté en production sur `command-a-plus-05-2026`. Cohere
  bénéficie désormais du traitement réservé au point de terminaison
  personnalisé : budget de sortie propre de **32000 jetons**, relance
  automatique au budget doublé (plafond 64000, la limite réelle annoncée par
  l'API) si le raisonnement a tout consommé sans texte. La limite codée en dur
  est retirée : la vraie limite par modèle est apprise de l'API à l'exécution,
  comme pour `custom`.

## 2026-08-19 — v2.0.0-beta.70

- **Toast mobile collé au bord** (beta.70). La zone de toasts touche le bord
  inférieur de l'écran (plus de marge de 8 px) ; la safe-area de l'iPhone est
  toujours respectée (`env(safe-area-inset-bottom)`).

## 2026-08-19 — v2.0.0-beta.69

- **Tous les toasts tiennent sur une ligne sur mobile** (beta.69). Le message
  est tronqué avec des points de suspension plutôt que de passer sur deux
  lignes — y compris le toast « Note générée avec {model}. Relisez-la avant
  utilisation. », trop long pour une ligne pleine largeur. (Desktop inchangé :
  les messages longs continuent de s'afficher en entier.)

## 2026-08-19 — v2.0.0-beta.68

- **Toasts — position et compacité ajustées** (beta.68). Sur **mobile**, la
  zone de toasts redescend au plus près du bord : le toast recouvre au pire la
  barre de confidentialité, jamais les boutons « Retranscrire » / « Mettre en
  forme » qui lui sont au-dessus. Le **toast de progression devient une seule
  ligne compacte** : la piste fine est alignée à droite du texte au lieu
  d'être en dessous — hauteur réduite. Sur **desktop**, la zone reste relevée
  pour dégager le pied de la note structurée, la barre d'info et le pied de
  page. Le toast « Brouillon chargé » tient désormais sur une ligne (titre
  tronqué avec points de suspension, texte complet en infobulle).
- **`generation_started` plus tôt pour Gemini** (beta.68). L'événement est
  désormais publié **dès que la requête a été finie d'envoyer à l'API** — pour
  Gemini au lancement du flux (`generate_content_stream`), au lieu d'attendre
  le premier contenu reçu. Le toast de génération bascule donc en « La note
  se génère… » sans la latence du premier jeton. (OpenAI-compatible et
  Anthropic le publiaient déjà à la création du flux.)

## 2026-08-19 — v2.0.0-beta.67

- **Harmonisation de tous les états « en cours » en un toast unique**
  (beta.67). Génération (`genIndicator`/`genBar`), transcription et
  retranscription, fin de dictée, reprise et uploads partageaient des
  apparences divergentes (pastille-spinner, barre balayante mobile, voile
  plein écran `busyOverlay`, barre avec pourcentage pour la transcription).
  Tout est désormais un **toast de progression identique** : une ligne (spinner
  harmonisé 16 px + message + pourcentage à droite s'il est connu) et une
  **piste fine** — déterministe pour la transcription/upload (avancement réel
  du serveur), indéterminée sinon, sans jamais afficher de faux pourcentage.
  Le voile plein écran bloquant est supprimé. Sur desktop, la zone de toasts
  est légèrement relevée pour ne plus couvrir le pied de la note structurée ;
  sur mobile, la barre cinq fois aller-retour est remplacée par ce toast
  compact d'une ligne.
- **Événement SSE `generation_started`** : le serveur ne le publie QUE
  lorsqu'il sait que le fournisseur LLM a bien reçu la requête (jamais au
  lancement interne — ConsultAI n'exécute pas le modèle). Le toast de
  génération passe de « Connexion au modèle… » à « La note se génère… » à la
  réception de ce signal (ou dès le premier morceau `generation_chunk`, si
  l'événement s'est perdu). Point d'acquittement par fournisseur :
  OpenAI-compatible et Anthropic dès que `create(stream=True)` revient sans
  erreur, Gemini au premier contenu reçu.

## 2026-08-17 — v2.0.0-beta.66

- **Consigne générale : règles de structure rendues explicites** (beta.66).
  Constat en production sur `mistralai/voxtral-small-24b-2507` (OpenRouter,
  audio seul) : la note gérait mal la mise en forme malgré des règles déjà
  présentes — HMA et sections narratives en liste à puces au lieu d'un récit,
  rubriques entières vides (Allergies) ou lignes d'en-tête sans valeur
  (médecin de famille) survécues par le marqueur `[inaudible]`. Le § 3 exige
  désormais que les sections narratives (HMA, histoire sociale,
  investigations) soient rédigées en **paragraphes courts et suivis**, jamais
  en liste à puces — Impression et Plan restant en liste numérotée — et le § 1
  précise que `[inaudible]` ne couvre qu'un passage inintelligible À
  L'INTÉRIEUR d'une rubrique qui a du contenu : une rubrique ENTIÈRE sans
  contenu dicté, ou une ligne d'en-tête sans valeur, est supprimée, jamais
  remplie par `[inaudible]`. Une migration porte la règle en base si la
  consigne en place est encore le défaut livré (laissée intacte sinon, le
  médecin l'ajoute depuis le panneau).

## 2026-08-17 — v2.0.0-beta.65

- **Extraction des métadonnées : le raisonnement n'est plus envoyé en mode
  JSON** (beta.65). L'extraction (date, raison, demandeur, accompagné) est une
  tâche mécanique en `json_mode` ; sur le point de terminaison personnalisé,
  le réglage « Raisonnement » était pourtant transmis à cette étape et un
  modèle reflexif (DeepSeek v4 Flash) y renvoyait du texte hors JSON
  (vérifié en production : « Expecting property name… » sur 179 caractères),
  laissant l'interface en attente — la note, elle, était bien générée et
  conservée. Le raisonnement n'est désormais demandé que pour la **mise en
  forme de la note**, jamais pour l'extraction, comme Qwen le fait déjà avec
  `enable_thinking=False`. Le choix d'un modèle rapide **non raisonneur**
  (ministral) pour l'extraction complète le réglage.

## 2026-08-17 — v2.0.0-beta.64

- **Format audio configurable pour le point de terminaison personnalisé**
  (beta.64). « Joindre aussi l'audio » demande désormais le format de l'extrait
  joint (`custom_send_audio_format` : OGG/Opus par défaut, ou MP3/WAV). Le
  constat : un modèle comme **Mistral Voxtral** exposé via OpenRouter exige un
  fichier **MP3 ou WAV** et refuse l'OGG — l'audio était pourtant envoyé en
  OGG, voire en WebM brut mal étiqueté quand la langue STT était aussi
  « custom » et désactivait alors le rognage des silences. Le fournisseur
  « custom » transcodait désormais réellement l'audio dans le format demandé
  (`stt.transcode_to`, mono 48 kHz — MP3/WAV sans rognage de silence, l'audio
  du modèle conservant la dictée telle quelle) et le champ `format` censé par
  OpenRouter est normalisé (`audio/mpeg` → `mp3`). Gemini et Qwen restent sur
  OGG, leur format connu.

## 2026-08-17 — v2.0.0-beta.63

- **Section finale « Éléments à valider » rendue structurellement obligatoire**
  (beta.63). La section était exigée par la consigne générale (§ 4.1) mais
  contredite par la règle « n'ajoute aucune rubrique absente du gabarit » (§ 4) :
  des modèles qui reproduisent fidèlement la structure du gabarit (ex. Gemini)
  pouvaient alors l'omettre en fin de note. La contradiction est levée — la
  consigne générale déclare « Éléments à valider » comme l'unique rubrique
  supplémentaire autorisée, toujours en toute fin de note (même levée de
  contradiction côté anglais, « Items to verify ») — et le gabarit l'inscrit
  désormais dans sa structure (`## ÉLÉMENTS À VALIDER` en dernier bloc des
  gabarits français livrés et des copies en service). La consigne générale en
  base est migrée sans écraser une version personnalisée.

## 2026-08-16 — v2.0.0-beta.62

- **Fournisseur Augure retiré, retour à Vertex AI (Gemini 2.5 Pro)** (beta.57–62).
  Augure (fournisseur OpenAI-compatible `augure_*`, tarifs `ossington-5` en
  CAD, badge ToS « Propulsé par Augure » sur la connexion et dans le pied de
  page, hotfix streaming beta.58) est entièrement retiré de l'application et de
  la documentation : le constat a établi que le traitement annoncé « en sol
  canadien » passait en réalité par des fournisseurs européens. La mise en forme
  revient sur **Google Gemini via Vertex AI** (`northamerica-northeast1`,
  Montréal) avec **l'audio envoyé directement au modèle multimodal** ; la
  transcription locale Parakeet reste configurée en secours. Les entrées beta.57
  à beta.61 restent conservées comme trace.
- **Politique de confidentialité et ÉFVP (regroupées, Loi 25)** (beta.60–62).
  Énoncés factuels consolidés : reconnaissance vocale au Québec sur serveur
  local, **aucune voix de patient attendue** (dictée post-consultation), mise en
  forme via Vertex AI Montréal (remplace les mentions « partenaire canadien /
  fournisseurs européens »), absence d'entraînement des modèles, droits des
  personnes (accès, rectification, suppression, portabilité, explication —
  nouvelle question « Quels sont vos droits ? » de la politique de
  confidentialité), incidents de confidentialité. L'ÉFVP passe en v1.6.
- **Divers hérités du chantier Augure, conservés.** Libellés de modèles
  raccourcis (Gemini → « gemini-2.5-pro », Parakeet → « Parakeet v3 »), pieds de
  note/dictée au nom du modèle, onglets « Tarifs » par fournisseur dans
  Statistiques, table de libellés fournisseur avec repli générique
  (anti-`KeyError` → 502).

## 2026-08-15 — v2.0.0-beta.56

- **Modèle de langage — point de terminaison personnalisé : raisonnement
  contrôlable** (beta.53–56). Streaming réparé (lit `choice.delta`, `reasoning`
  transmis via `extra_body`), réglage « Raisonnement » corrigé (couples de
  choix, plus de 500) avec options « Aucun »/« Minimal » (« Aucun » force 0,
  vérifié sur DeepSeek v4), budget de sortie propre (`custom_llm_max_tokens`,
  32768 par défaut) et relance automatique à budget doublé (plafonné) sur
  réponse vide « length » ; `reasoning_tokens` capturés dans l'usage.
- **Modèle de langage — Gemini : raisonnement (thinking) et reprise**
  (beta.46–49). Budget de raisonnement réglable (`GEMINI_THINKING_BUDGET`, 128
  par défaut — minimum accepté par gemini-2.5-pro sur Vertex, relevé des
  valeurs 0–127 refusées), repli automatique sans `thinking_config` en cas de
  refus, bascule « Raisonnement » désactivée = vraie coupure (0 sur
  gemini-2.5-flash ; gemini-2.5-pro refuse 0 → message invitant à passer à
  128). Reprise sur quota (429) : jusqu'à 3 tentatives avec recul 30 s/60 s et
  respect de `Retry-After` (beta.43, livrée le 08-14).
- **Reconnaissance vocale — endpoint personnalisé** (beta.44–51). Modèle de
  repli sur erreur 5xx et routage par durée (Parakeet ↔ Whisper), retrait des
  silences suspendu pour cet endpoint (mélangeait les langues sur
  Parakeet/ONNX), découpage en **tranches de 60 s** (coupe dans les silences,
  repli tranche par tranche, texte partiel conservé), barre de progression de la
  retranscription et de l'import (le toast expirait après 60 s).
- **Brouillons et consignes.** Statut des brouillons affiché en français
  (« Générée », « Finalisée »…), fin de consigne « jamais **Confirmé** » (deux
  mentions : « → correction apportée » / « → à confirmer »), section
  « Éléments à valider » obligatoire et **aucun médicament ignoré** — migrations
  par empreinte pour les installations restées au défaut.
- **Audio et documentation.** WebM sans durée réparés (décodage complet en
  secours quand ffprobe renvoie `N/A`), cible de tranche de dictée documentée à
  10 s.

## 2026-08-14 — v2.0.0-beta.43

- **Génération en direct** (beta.39–42). La note se dévoile au fil du modèle :
  fragments diffusés dès réception, lissage « token par token », deltas +
  point de référence complet chaque seconde (auto-réparation), SSE sans tampon
  (flush ~100 ms). Vues « Aperçu » (desktop : pastille sur le panneau ; mobile :
  témoin horizontal), régénération qui efface la note affichée puis la restitue
  en cas d'échec, correction d'un crash à l'ouverture d'un brouillon
  (« Parameter 1 not node »).
- **Reprise sur quota Gemini dépassé** (beta.43). Les refus 429
  (RESOURCE_EXHAUSTED) sont transitoires : jusqu'à 3 essais avec 30 s puis 60 s,
  en respectant `Retry-After`. Sur le flux, la reprise ne s'applique que tant
  qu'aucun texte n'a été diffusé (éviter de dupliquer la note).
- **Politique de confidentialité.** Énoncé de portée — ConsultAI n'est **pas**
  un « scribe IA » du Collège des médecins du Québec, dictée post-consultation
  par le clinicien seul — repris en tête de l'ÉFVP ; politique reformulée en
  constats factuels.
- **Mode dictaphone (téléphone retourné)** (beta.27–37). Détection par vecteur
  de gravité (iPhone), une seule demande de permission capteurs (re-tentative) avec
  aide « Empêcher le suivi intersites », bouton « Mode retourné » en accès
  direct pour iOS, calque stabilisé (emplacement réservé des boutons, stop sans
  envoyer retiré), retour au comportement d'origine, manifest PWA en portrait,
  diagnostic `debug=sensors` retiré.
- **Confidentialité et rétention** (beta.25–26). Pied de page avec politique de
  confidentialité (FAQ modale), rétention en heures (défaut 12 h) harmonisée
  entre dossiers et dictées abandonnées, sauvegardes sanitisées (ni audio ni
  données patient), dénominalisation (nom et dossier effacés à la mise à jour),
  panneau latéral d'information avec version logicielle et nouveautés des 7
  derniers jours (déplacées sur la connexion, beta.38).

## 2026-08-13 — v2.0.0-beta.24

- Statistiques **durables à la purge** et heures en heure locale (ISO 8601, Z).
- **Gabarits personnels** ; gabarits livrés (général FR/EN restructuré,
  gériatrie verrouillée).
- La note **préserve le raisonnement clinique dicté**.
- Sauvegardes : **rotation par couverture temporelle** et dates courtes.

## 2026-08-12 — v2.0.0-beta.18

- **Second fournisseur OIDC** (app/login.loki.casa) — client dual host-aware.
- **Audio multimodal pour le point de terminaison personnalisé** (OpenRouter).
- Panneau admin élargi (onglet Statistiques repensé : journal des générations
  paginé en $, notes par usager, mobile).
- « Mettre en forme » **conclut la dictée** avant de générer.
- Nettoyage des marqueurs de prompt et raisonnement Qwen coupé.
- Gabarits verrouillés alignés sur la règle anti-remplissage ; consignes de
  fiabilité et style déclaratif.

## 2026-08-11 — v2.0.0-beta.8

- Le numéro de version affiché suit enfin l'étiquette publiée.

## 2026-08-10 — v2.0.0-beta.7

- Refonte de la page de connexion, typographie Gloock, marque dynamique.
