# ConsultAI — Guide de déploiement

Application web auto-hébergée de **dictée de consultations cliniques**. Le
médecin dicte, l'application transcrit, un modèle de langage met en forme selon
un gabarit, le médecin relit et exporte.

* Interface **française ou anglaise**, au choix de chaque usager.
* **Dix** services de reconnaissance vocale et **huit** fournisseurs de
  modèle de langage, commutables depuis le panneau d'administration sans
  reconstruire l'image. Plusieurs modèles (Gemini, Qwen Omni, point de
  terminaison personnalisé, OpenRouter) peuvent aussi recevoir **l'audio
  directement**, sans transcription séparée.
* Authentification **OpenID Connect**, assurée par l'application elle-même.
* Aucune spécialité imposée : ce qui est propre à une pratique vit dans les
  gabarits et dans la consigne générale.

L'image est publiée sur GitHub Container Registry : **deux fichiers suffisent
pour déployer**, `docker-compose.yml` et `.env` — pas besoin de cloner le
dépôt ni de construire quoi que ce soit soi-même.

Conçue à l'origine pour un NAS Synology, mais rien n'y est spécifique hormis
un point signalé comme tel.

> ### 🤖 Projet entièrement *vibe-codé* avec Claude Code
>
> L'intégralité de ce dépôt — application, Dockerfile, gabarits livrés et la
> présente documentation — a été écrite par [Claude Code](https://claude.com/claude-code)
> à partir d'échanges en langage naturel : aucune ligne n'a été tapée à la main.
>
> À prendre en compte dans votre analyse de risque : le code est ouvert et
> lisible, mais il n'a pas été relu ligne à ligne par un développeur tiers.
> Auditez-le avant tout usage clinique réel, et voir le § 11 pour ce que
> l'application fait des renseignements de santé.

---

## Sommaire

1. [Prérequis](#1-prérequis) · 2. [Installation](#2-installation) ·
3. [Configuration](#3-configuration) · 4. [Le proxy inverse](#4-le-proxy-inverse) ·
5. [Premier démarrage](#5-premier-démarrage) ·
6. [Vérification](#6-vérification-du-déploiement) · 7. [Exploitation](#7-exploitation) ·
8. [Mise à jour](#8-mise-à-jour) · 9. [Sauvegarde](#9-sauvegarde) ·
10. [Dépannage](#10-dépannage) · 11. [Confidentialité](#11-confidentialité) ·
12. [Redéployer ailleurs](#12-redéployer-ailleurs)

---

## 1. Prérequis

| Élément | Détail |
|---|---|
| Docker + Compose v2 | Fournis par DSM sur Synology ; sinon [docs.docker.com](https://docs.docker.com/engine/install/) |
| Un fournisseur OIDC | Pocket ID, Authentik, Keycloak, Entra ID… |
| Un proxy inverse en HTTPS | Obligatoire : le micro et l'installation PWA l'exigent |
| Une clé de modèle de langage | Gemini, Anthropic, OpenAI, Cohere, Mistral, Qwen Omni ou OpenRouter — au moins une (peut attendre le premier démarrage, voir §2) |
| Une clé de service vocal | Google, Deepgram, AssemblyAI, Soniox, Cohere, Mistral, OpenAI (Whisper) ou OpenRouter — au moins une (idem) |
| ~1 Go de RAM | Limite fixée dans `docker-compose.yml` |

L'image contient `ffmpeg` : rien à installer sur l'hôte.

---

## 2. Installation

Aucun `git clone` n'est nécessaire : téléchargez seulement ces deux fichiers
dans un dossier (ex. `consultai/`) et travaillez depuis là :

* [`docker-compose.yml`](docker-compose.yml)
* [`.env.example`](.env.example)

```bash
mkdir consultai && cd consultai
curl -LO https://raw.githubusercontent.com/varialflip/ConsultAI/main/docker-compose.yml
curl -LO https://raw.githubusercontent.com/varialflip/ConsultAI/main/.env.example
cp .env.example .env
```

Puis ouvrez `.env` dans un éditeur : il est rangé en 6 parties numérotées, la
première (« OBLIGATOIRE ») est la seule à remplir avant de démarrer. Chaque
variable y est commentée — pas besoin de revenir ici pour la plupart des
réglages.

### 2.1 ⚠️ Synology — l'UID du processus

**À régler avant tout démarrage, sur Synology seulement.** Les dossiers
partagés Synology portent des ACL qui refusent l'écriture aux UID inconnus
**même quand les permissions affichent 777**. Avec une mauvaise valeur,
l'application s'arrête au démarrage sur
`sqlite3.OperationalError: unable to open database file`.

```bash
id votre_utilisateur        # ex. uid=1026(fred) gid=100(users)
```

```ini
APP_UID=1026
APP_GID=100
```

Sur un hôte Docker générique, ignorez cette étape : les défauts conviennent.

### 2.2 Clé Google — seulement si vous utilisez Google

Nécessaire pour Google Speech-to-Text et pour Gemini en mode Vertex AI. Rôles du
compte de service : `Cloud Speech Client`, plus `Vertex AI User` en mode Vertex,
plus `Storage Object Admin` si vous configurez `STT_GCS_BUCKET`.

```bash
mkdir -p secrets data
cp /chemin/vers/cle.json secrets/gcp-sa.json
chmod 600 secrets/gcp-sa.json
```

Les autres fournisseurs n'utilisent qu'une clé d'API, saisie dans le panneau
d'administration ou dans `.env` — voir la note « FLEXIBILITÉ SUR LES CLÉS
D'API » en tête de la partie 1 de `.env.example`. Aucune clé n'est obligatoire
pour démarrer : sans elles, l'application démarre quand même et vous les
ajoutez plus tard depuis le panneau, une fois connecté.

### 2.3 Démarrage

```bash
docker compose up -d
docker compose logs -f consultai
```

`docker compose` télécharge l'image publiée (`ghcr.io/varialflip/consultai`),
il n'y a rien à construire. Le conteneur écoute sur `BIND_ADDRESS:BIND_PORT`
(défaut `127.0.0.1:8787`).

---

## 3. Configuration

Tout passe par `.env`, documenté variable par variable dans `.env.example`.
Cette section ne retient que ce qui bloque un déploiement.

### 3.1 Réseau

```ini
BIND_ADDRESS=192.168.20.50     # une adresse joignable par le proxy
BIND_PORT=8787
BASE_URL=https://consultai.exemple.com
```

`127.0.0.1` ne convient que si le proxy tourne sur le même hôte ; sinon il
renvoie « Bad Gateway ».

### 3.2 Authentification

```ini
OIDC_PROVIDER_URL=https://login.exemple.com
OIDC_CLIENT_ID=…
OIDC_CLIENT_SECRET=…
OIDC_REDIRECT_URI=https://consultai.exemple.com/auth/callback
OIDC_SCOPES=openid,profile,email,groups
SESSION_SECRET=…               # openssl rand -base64 48
SSO_DISPLAY_NAME=Mon SSO       # nom affiché sur les pages d'erreur
ALLOW_SIGNUP=false
```

Chez votre fournisseur, créez un client **confidentiel** et déclarez l'adresse
de retour à l'identique.

> **`SESSION_SECRET` n'est pas optionnelle.** Sans elle, une clé aléatoire est
> tirée à chaque démarrage : tout le monde est déconnecté à chaque
> `docker compose up`. L'application le signale au démarrage.

### 3.3 Langue

```ini
APP_LANGUAGE=fr                # défaut de l'installation
STT_LANGUAGE_CODE=             # LAISSER VIDE
```

`APP_LANGUAGE` ne sert qu'aux usagers qui n'ont pas encore choisi : chacun règle
sa langue depuis le menu de la pastille d'identité.

> **Laissez `STT_LANGUAGE_CODE` vide.** Une valeur y **force** la langue du
> service vocal et survit au changement de langue — souhaitable seulement pour
> épingler un dialecte précis.

### 3.4 Services

Renseignez au moins une clé de chaque famille. Le choix du service se fait
ensuite dans le panneau, sans redémarrage.

```ini
# Vocal — au moins un
GOOGLE_APPLICATION_CREDENTIALS=/secrets/gcp-sa.json
DEEPGRAM_API_KEY=
ASSEMBLYAI_API_KEY=
SONIOX_API_KEY=
COHERE_API_KEY=
MISTRAL_API_KEY=
MODULATE_API_KEY=
# OpenRouter : une seule clé pour la note ET la transcription STT (voir plus bas)

# Modèle de langage — au moins un
GEMINI_API_KEY=                # ou GOOGLE_CLOUD_PROJECT pour Vertex AI
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
QWEN_OMNI_API_KEY=
QWEN_OMNI_BASE_URL=            # documentation DashScope
OPENROUTER_API_KEY=            # openrouter.ai → Keys ; note + STT
# Cohere et Mistral : pas de variable propre, COHERE_API_KEY / MISTRAL_API_KEY
# ci-dessus servent aux deux usages
# Budget de raisonnement Cohere (thinking.token_budget) à la mise en forme —
# 0 = défaut du modèle
COHERE_LLM_THINKING_BUDGET=1024
```

> **Cohere, Mistral et OpenAI n'ont qu'une clé pour deux usages** :
> `COHERE_API_KEY`, `MISTRAL_API_KEY` et `OPENAI_API_KEY` alimentent chacun le
> service vocal *et* le modèle de langage (OpenAI Whisper d'un côté, les
> modèles gpt-4o de l'autre). Le réglage n'existe qu'une fois en base : le
> champ est répété sous les deux onglets concernés (Dictée et Note), et une
> saisie sous l'un se reflète aussitôt sous l'autre.
>
> **OpenRouter suit le même principe** (`OPENROUTER_API_KEY` — une seule clé) :
> le fournisseur « OpenRouter » propose à la fois un **modèle de langage**
> (ex. `thinkingmachines/inkling-small`, multimodal et open-weight) et une
> **reconnaissance vocale** fondée sur ce même modèle. Contrairement au point
> de terminaison personnalisé, OpenRouter ne sert pas inkling-small derrière
> `/audio/transcriptions` : la transcription passe par un appel « chat » avec
> une part audio. L'audio de la consultation part donc **vers le cloud
> OpenRouter** (voir § 11.2 pour la résidence des données) — c'est un choix de
> fournisseur, pas le trajet local.
>
> Un **point de terminaison personnalisé** (ex. Whisper auto-hébergé,
> compatible API OpenAI) se configure uniquement depuis le panneau, sans
> variable de clé propre : `custom_stt_base_url`, `custom_stt_model` et une clé
> éventuelle. L'audio y reste sur votre machine (§ 7.2, § 11.2). Il accepte
> aussi un **modèle de repli** (`custom_stt_fallback_model` et, au besoin,
> `custom_stt_fallback_base_url`) : en cas d'erreur HTTP 5xx de l'endpoint
> principal, la transcription est retentée une fois avec le modèle de repli.
> Un **découpage en tranches** (`custom_stt_chunk_seconds`, vide par défaut) —
> uniquement si une durée y est renseignée — découpe l'audio au-delà de cette
> durée et envoie chaque tranche au modèle principal, en coupant de préférence
> dans un silence : même un endpoint qui plafonne en longueur d'audio par
> passe (ex. un Parakeet/ONNX plafonnant autour de 6-7 min) garde le modèle
> principal sur toute la dictée. Sans découpage (défaut), le **seuil de
> durée** (`custom_stt_max_seconds`) reste disponible pour envoyer directement
> au modèle de repli les dictées trop longues. Le **retrait des silences** (plafonnement des
> pauses, bascule globale `stt_trim_silence`) s'applique désormais **à tous les
> fournisseurs, y compris cet endpoint** et l'audio joint au modèle de langage ;
> coupez la bascule s'il dégrade un modèle local multilingue.

Quand le fournisseur de **génération de note** ne reçoit pas l'audio, la
confiance mot-à-mot du STT (`words[].confidence`, si le service la fournit) est
transmise au modèle : seuls les mots entendus avec incertitude sont signalés,
et le modèle y concentre son effort de correction — en marquant « à confirmer »
les doutes persistants dans « Corrections et éléments à valider » — tout en
preservant fidèlement les mots sûrs (anti sur-correction). Le signalement
couvre tous les mots douteux, y compris les noms de médicaments déformés : le
modèle voit le doute et le lève avec la posologie et le contexte clinique. La
confiance est capturée aussi bien pour les **dictées en
direct** (tranche par tranche) que pour les **enregistrements importés**
(segment fusionné au brouillon) dès que le service STT fournit
`words[].confidence` — les deux voies nourrissent le même
`transcript_conf` et le même bloc <CONFIANCE_MOTS>. Les doutes voisins y sont regrouper par proximité en extraits du texte, les mots douteux marqués d'astérisques — le contexte qui les entoure localise chaque passage dans la dictée, et un garble multi-mots reste identifiable d'un bloc.

> **⚡ Préparation de l'audio pendant la dictée.** L'audio joint au modèle de
> langage (plafonnement des silences + encodage) coûte ~0,9× le temps réel —
> plusieurs secondes autrefois payées AU clic « Mettre en forme ». Désormais,
> pendant la dictée, le serveur construit régulièrement un **point de
> contrôle** (passe ffmpeg bornée sur l'audio déjà reçu) ; à « Terminer », il
> ne reste qu'à préparer la queue (seek jamais tardif, retranché à
> l'échantillon près) et concaténer sans réencoder (~1 s) — le résultat
> rejoint un **cache par enregistrement** (`AUDIO_CACHE_DIR`,
> `/data/audio-cache`). Au clic, l'artefact prêt est servi tel quel ; à
> défaut, une préparation complète part en tâche de fond dès la conclusion
> (la génération attend borné), puis retombe en dernier recours sur la voie
> historique au clic. Le cache ne contient que du dérivé régénérable : hors
> sauvegarde, purgé avec l'enregistrement, ignoré si les réglages du
> plafonnement changent. Les jetons servis depuis le **cache de préfixe**
> implicite de Gemini (`cachedContentTokenCount`) sont journalisés à chaque
> appel ; le message utilisateur place désormais la **mise en page** (stable
> par gabarit) AVANT le contexte variable de la consultation, pour que le
> préfixe partagé couvre consigne système + gabarit + structure exigée et
> non la seule consigne système. La **mise en forme place l'audio en tête**
> du message, et l'audit « Validation » tourne sous la MÊME consigne système
> (assemblée une fois, injectée à la mise en forme) : le préfixe
> [consigne système + audio] est donc lu depuis le cache implicite au second
> passage — l'audio, plus grosse part du prompt, n'est re-facturé que sur la
> fin du message. Les jetons servis depuis le cache sont journalisés et
> persistés (`usage_events.cached_tokens`), et le coût applique la remise
> (tarif `token_input_cached_1m`, ~90 %).

> **🔎 « Validation » — audit factuel de la note.** Interrupteur GLOBAL dans
> le panneau d'administration (onglet Note, « Validation (audit de la
> note) », `second_pass_enabled`, désactivé par défaut) : il vaut pour tous
> les usagers — il n'y a plus de bascule à côté du bouton « Mettre en forme ».
> Quand il est actif, chaque génération est suivie d'un second appel qui
> compare la note à l'AUDIO de la dictée (source de vérité — jamais la
> transcription Parakeet, trop imprécise) et renvoie deux listes : ce qui
> fut dicté mais manque à la note, ce que la note affirme sans avoir été
> dicté. Volontairement permissif : seuls les écarts certains sont signalés,
> les reformulations médicales sont acceptées. Le résultat est diffusé en
> direct (SSE `verification_chunk`, JSON brut re-rendu au fil de l'eau, puis
> `verification_result`) dans un second onglet du panneau de transcription —
> roue sur le titre à partir de la FIN de la génération (jamais avant),
> bascule automatique sur grand écran à ce même moment (sur mobile, on reste
> sur la note générée) ; il est conservé avec le brouillon
> (`consultations.verification_json`) et réaffiché au chargement. Par sécurité
> face à une chute du flux SSE, l'onglet qui a lancé la génération relit en
> parallèle la consultation persistée (~toutes les 5 s) : l'audit s'affiche
> dès qu'il y est écrit, sans dépendre du seul événement `verification_result`
> (une relecture coupée revient sur les ~5 s suivantes). À l'ouverture
> d'un brouillon, l'onglet du panneau est choisi selon l'état de la note :
> **« Transcription brute »** tant qu'aucune note n'existe (on suit la dictée
> en direct), **« Validation »** dès que la note est générée et que la
> rubrique « Corrections » ou l'audit a quelque chose à y montrer.
>
> Le même onglet « Validation » reçoit la rubrique **« Corrections et
> éléments à valider »**, retirée de la note à la génération : elle n'est
> jamais écrite dans le document clinique ni envoyée à l'audit, mais stockée
> à part (`consultations.corrections_markdown`) et affichée dans l'onglet dès
> la fin du streaming. Les deux contenus — corrections puis section
> **« Validation - 2e passe »** — se présentent en simple markdown, comme le
> reste de l'application. Les brouillons antérieurs qui portent encore la
> rubrique dans leur note la font réextraire à l'ouverture.
> Les suggestions phonétiques gériatriques (échelles MMSE, MoCA, ISO-SMAF —
> cf. § Termes gériatriques) apparaissent en haut de l'onglet, sous la rubrique
> **« Termes gériatriques à valider »**, à côté de la liste des médicaments
> normalisés ; les réécritures inline sûres (déjà appliquées au texte) n'y
> figurent pas.
> Une régénération réinitialise `verification_json` au moment où la nouvelle
> note est persistée : la base ne porte jamais un audit de l'ancienne note
> pendant le contrôle en cours.
> La référence de l'audit dépend du fournisseur actif : pour ceux qui
> reçoivent l'audio (Gemini, Qwen Omni, point de terminaison personnalisé,
> OpenRouter), l'audit croise la note avec l'AUDIO de la dictée (source de
> vérité, jamais la transcription approximative) ; pour ceux qui ne le
> reçoivent pas (Anthropic, OpenAI, Cohere, Mistral), il croise la note avec
> la TRANSCRIPTION, avec des consignes volontairement plus permissives (la
> transcription du moteur vocal peut se tromper). Sans audio ni transcription
> à croiser, la bascule active produit immédiatement un « rien à signaler » :
> pas de roue qui tourne dans le vide. Le **modèle de 2e passe** se choisit
> par fournisseur dans le panneau (champ « Modèle de 2e passe (Validation) ») ;
> laissé vide, c'est le même modèle que la mise en forme qui audite.
> Coût observé (audio) : ~60 % d'un appel de génération en plus (l'audio
> domine), atténué par le cache de préfixe implicite — l'audio et la consigne
> système étant relus depuis le cache au second passage (cf. ci-dessus).
> Fiabilité : l'audit audio réutilise le budget de raisonnement configuré
> dans le panneau (`gemini_thinking_budget`) — au plancher 128 il hallucine
> des écarts inexistants — et un garde-fou déterministe écarte après coup
> toute « omission » déjà présente dans la note et toute « invention » déjà
> portée par la transcription (le seuil est conservateur : un vrai écart a
> toujours un terme absent, il n'est donc jamais effacé).

> **🩺 Revue clinique — pistes à évaluer.** Interrupteur GLOBAL distinct
> (onglet Note, « Revue clinique (interactions et pistes) »,
> `clinical_review_enabled`, désactivé par défaut), **indépendant de la
> Validation**. Après chaque note, un **appel séparé** relit la note en
> clinicien et renvoie deux listes : **interactions médicamenteuses** (entre
> médicaments, ou entre un médicament et l'état décrit — chutes, troubles
> cognitifs, hypotension orthostatique, dénutrition) et **éléments à
> considérer** absents de la note (diagnostic différentiel non évoqué, bilan
> manquant, risque pour l'aidant, autonomie surestimée). Chaque élément est
> préfixé `[note]` ou `[document]` selon sa provenance et formulé comme une
> **piste à évaluer**, jamais comme une conclusion.
>
> Cet appel **ne renvoie PAS l'audio** : la note et les documents suffisent à
> un regard clinique, l'audio ne servant qu'à vérifier la fidélité (c'est le
> rôle de la Validation). Il coûte donc ~1 400 jetons de prompt et ~21-26 s,
> contre ~9 500 jetons s'il fallait renvoyer l'audio. Il reçoit en revanche le
> bloc **documents**, qui porte des informations ne figurant pas dans la note
> (liste de médicaments photographiée, par exemple).
>
> Deux approches ont été mesurées puis écartées : dans l'appel de
> **génération**, la revue hérite de la posture « n'invente rien » de la mise
> en forme et rend des listes vides (0 interaction sur une patiente sous
> donépézil + candésartan) ; dans l'appel d'**audit**, la qualité est bonne
> mais impose de renvoyer l'audio et lie la revue à `second_pass_enabled`.
> L'appel séparé donne la meilleure qualité des trois.
>
> Le résultat s'affiche sous l'audit, dans sa propre section (liseré ambre)
> avec un avertissement explicite — suggestions indicatives, ni diagnostic ni
> recommandation. Diffusion en direct (SSE `review_chunk` puis
> `review_result`), stockage propre (`consultations.review_json`), réaffichage
> silencieux au chargement et filet de relecture si le flux SSE se rompt.
>
> **Réglage du bruit.** La première version rendait 10 éléments et ~400 mots
> pour un seul patient, avec un même problème compté trois fois et des rappels
> de gériatrie de base — le lecteur étant un gériatre, c'est du bruit. Depuis :
> **plafond de 5 éléments au total** (3 interactions au plus, appliqué côté
> serveur et pas seulement dans la consigne), **trois conditions obligatoires**
> pour signaler (spécifique à ce patient ; non déjà tranché par le Plan ou
> l'Impression ; cela changerait la conduite aujourd'hui ou avant le congé),
> **une phrase de 25 mots maximum** sans question rhétorique ni explication de
> cours, et **mécanisme exigé** pour une interaction (une association seulement
> « plausible » n'est pas signalée). Sur la même note : 10 éléments / 397 mots
> → 5 éléments / 122 mots.
>
> **Cadrage « consultant ».** Le lecteur est un médecin **consultant** : il
> donne un avis, un autre médecin assure les soins courants et la gestion du
> séjour. Tout ce qui relève de l'équipe traitante — prescrire un bilan,
> décider une transfusion, planifier une chirurgie, organiser un congé,
> ajuster un antihypertenseur pour la cible tensionnelle — est **hors
> périmètre** et n'est plus signalé, même si c'est pertinent pour le patient.
> Le test imposé au modèle : *un gériatre consultant changerait-il son
> évaluation, sa recommandation, ou sa conversation avec la famille ?* Restent
> dans le périmètre le jugement gériatrique — pertinence et déprescription des
> médicaments, chute et delirium, cognition et capacité décisionnelle,
> fragilité, nutrition, objectifs de soins, soutien de l'aidant, et les risques
> gériatriques d'une transition de soins (non sa logistique).
>
> **Ton de pair.** La revue a d'abord écrit « L'affirmation « pas de notion de
> trouble cognitif » est insuffisante après un delirium ; une évaluation
> cognitive formelle est indiquée » — condescendant, et en contradiction avec
> une décision pourtant écrite au Plan. Depuis : une phrase à la **première
> personne** (« je n'ai pas de notion de… », « je n'ai pas d'investigation à
> faire ») est traitée comme une **décision réfléchie**, jamais comme un oubli
> — on ne la contredit pas, on ne la qualifie jamais d'insuffisante. Et le
> **registre est celui du pair** : aucune formule qui juge le travail du
> clinicien (« insuffisant », « incorrect », « il faut », « est indiqué »,
> « devrait ») ; on propose (« à considérer », « à discuter », « pourrait être
> envisagé »), et si l'élément revient sur un choix déjà écrit, on le reconnaît
> d'abord ou on s'abstient.

---

## 4. Le proxy inverse

Créez une ressource vers `http://<hôte>:8787`, en HTTPS côté public.

### ⚠️ Le proxy doit RELAYER, sans authentifier

**Désactivez toute authentification du proxy sur cette ressource.**

Ce n'est pas une préférence. Un proxy qui authentifie lui-même retire souvent
l'en-tête `Cookie` des requêtes qu'il relaie — Pangolin le fait. L'application
ne verrait jamais revenir son propre témoin de session, et la connexion
bouclerait indéfiniment : le flux aboutit chez le fournisseur, puis retombe sur
une session vide.

Symptôme : la page de connexion réapparaît sans message, ou `/auth/callback`
affiche « Connexion expirée ou témoin de session absent ».

### Ce que le proxy doit laisser passer

| Chemin | Raison |
|---|---|
| `/auth/login`, `/auth/callback`, `/auth/logout` | Le flux de connexion |
| `/static/manifest.webmanifest`, `/sw.js`, `/static/icons/` | Installation PWA : le navigateur les demande **sans** témoin |
| Corps de requête ≥ 200 Mo | Une dictée longue dépasse les limites par défaut |

### Flux en direct (`/api/events`)

Cette route reste ouverte en permanence : c'est elle qui synchronise deux
appareils sur la même consultation (dictée sur le téléphone visible aussitôt
sur l'écran de bureau). Un proxy aux réglages par défaut coupe souvent une
réponse HTTP inactive après 30 à 60 secondes — l'application envoie un signal
toutes les 10 s pour éviter ça, mais un proxy avec un délai d'inactivité plus
court que ce signal fermera quand même la connexion. Si la synchronisation
semble se couper puis reprendre sans cesse, augmentez ce délai côté proxy
(`proxy_read_timeout` sur nginx, par exemple) plutôt que du côté de
l'application.

Quand une dictée démarre sur un autre appareil et que le médecin clique
**Suivre** (de même qu'en rouvrant un brouillon depuis « Mes brouillons » ou
après une génération reçue en direct), le panneau de transcription s'ouvre sur
l'onglet **« Transcription brute »** s'il n'y a pas encore de note — pour voir
la dictée arriver —, sinon sur l'onglet **« Validation »** dès que la rubrique
« Corrections » ou l'audit a quelque chose à y montrer (jamais d'onglet vide).

### Pare-feu

Le port du conteneur n'a aucune raison d'être joignable au-delà du proxy :

> *DSM → Panneau de configuration → Sécurité → Pare-feu* → **Autoriser**
> TCP 8787 depuis l'IP du proxy, puis **Refuser** TCP 8787 depuis « Toutes »,
> règle placée **après**.

---

## 5. Premier démarrage

### La page de connexion

Avant de partir chez le fournisseur d'identité, `/auth/login` propose le choix
de la durée de session : usage ponctuel (quelques heures) ou « rester
connecté » 30 jours. Au clavier aussi : les flèches **←/→** changent d'option,
**Entrée** valide et enchaîne.

### Le premier usager devient administrateur

À la première connexion sur une installation vide, le compte est créé et reçoit
l'administration. C'est l'amorçage : sans cette exception, personne ne pourrait
ouvrir le panneau.

> Cela suppose que **l'inscription soit fermée chez votre fournisseur**.
> Ouverte, le premier venu prendrait l'installation.

Ensuite, `ALLOW_SIGNUP` décide :

| Situation | Résultat |
|---|---|
| Compte connu, actif | entre |
| Compte connu, désactivé | refusé |
| Inconnu, `ALLOW_SIGNUP=true` | créé dans `users` |
| Inconnu, `ALLOW_SIGNUP=false` | refusé |

### Groupes

| Groupe | Panneau | Gabarits | Ses consultations |
|---|---|---|---|
| `admins` | oui | oui | oui |
| `users` | non | non | oui |

Les groupes annoncés par le fournisseur sont rapprochés **par nom** et seulement
**en ajout** : un groupe absent de la réponse n'est jamais retiré. Beaucoup de
fournisseurs n'envoient la revendication que sous conditions, et la traiter
comme la vérité complète retirerait ses droits au dernier administrateur le jour
où elle manque. Les retraits se font depuis **Réglages → Comptes et groupes**.

### Porte de secours

Si plus personne ne peut entrer — client OIDC supprimé, fournisseur
injoignable, dernier compte désactivé :

```ini
AUTH_DISABLED=true
```

puis `docker compose up -d`. L'application s'ouvre sans authentification sous
`DEV_USER`, avec les droits d'administrateur, le temps de réparer.
**Remettez `false` immédiatement après.**

---

## 6. Vérification du déploiement

```bash
# 1. Le conteneur répond et signale ses défauts de configuration
curl -s http://127.0.0.1:8787/healthz | python3 -m json.tool

# 2. Aucun avertissement bloquant
docker compose logs consultai | grep CONFIGURATION

# 3. Une navigation non authentifiée redirige vers la connexion
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/ \
     -H 'Accept: text/html'                    # attendu : 302

# 4. Un appel d'API non authentifié renvoie du JSON, pas une redirection
curl -s http://127.0.0.1:8787/api/config       # attendu : 401 {"detail":…}
```

Puis, dans un navigateur, ouvrez `BASE_URL` : vous devez arriver chez votre
fournisseur, revenir connecté, et voir votre nom dans la pastille en haut à
droite.

Le journal de démarrage résume l'état effectif :

```
Authentification : OIDC chez https://… | retour https://…/auth/callback
                 | 1 compte(s) connu(s) | inscription automatique : non
Modèle : gemini / gemini-3.5-flash | Reconnaissance vocale : soniox (fr-CA) | Langue : fr
```

---

## 7. Exploitation

### 7.1 Panneau d'administration

**Réglages**, visible des seuls administrateurs, organisé par flux de travail —
cinq onglets :

| Onglet | Contenu |
|---|---|
| Dictée | Service de reconnaissance vocale (sous-onglet par service : clé, modèle, langue), retrait des longues pauses, temps réel de la dictée (mode, VAD) |
| Note | Modèle de langage (sous-onglet par fournisseur : clé, modèle, rapide, température, audio, raisonnement), consigne générale fr/en, consigne des documents fr/en, affichage du raisonnement |
| Comptes et accès | Inscription automatique, attributs du nom affiché et de l'avatar, comptes et groupes |
| Données et sauvegarde | Purge des dossiers après délai, rotation des sauvegardes, export/import et restauration (§ 9) |
| Statistiques | Usage et coûts par fournisseur |

Une **recherche** au-dessus des onglets filtre tous les réglages (libellé,
aide, nom technique) tous onglets confondus ; cliquer un résultat ouvre
l'onglet — et le sous-onglet de service — où se trouve le champ, puis y amène.

Les champs ne s'affichent que quand ils ont un objet : le VAD ne se règle
qu'en mode temps réel « énoncé », le modèle et le délai de streaming Mistral
qu'en mode « streaming », la durée maximale d'audio joint seulement si l'audio
est joint, la transcription conservée pendant l'enregistrement seulement si
l'on ignore le service vocal, le budget de raisonnement seulement si le
raisonnement est activé. Masquer un champ n'efface rien : la valeur reste en
base. Les réglages fins — seuils VAD en millisecondes, repli sur erreur et
découpage en tranches du point de terminaison personnalisé — se replient sous
un bloc **Avancé**.

Dans le panneau **Statistiques**, la liste des **Tarifs** est regroupée par
des onglets-fournisseur : un clic filtre le tableau. Les tarifs du fournisseur
actif y sont préremplis au premier démarrage (voir § 8 pour les décisions de
conformité à tout changement de fournisseur).

Ces valeurs sont stockées en base et **surchargent le `.env`** : effet immédiat,
sans reconstruction. Vider un champ le remet à la valeur du `.env`. Chaque champ
indique sa provenance (`panneau` ou `.env`).

Dans **Dictée** et **Note**, un **sous-menu** ouvre les réglages de chaque
service, actif ou non : on peut y coller une clé ou un modèle sans mettre le
service en production — il n'y a plus de case à cocher pour dévoiler les
fournisseurs non sélectionnés. Une clé partagée entre deux services (Cohere et
Mistral : transcription + note ; OpenAI : Whisper + note) n'existe qu'une fois
en base : le champ est répété sous chacun des deux onglets, et toute saisie
s'y reflète aussitôt.

Le bouton **Modèles disponibles**, en pied de panneau, interroge le fournisseur
**du sous-onglet consulté** avec sa clé et propose dans le champ « Modèle » ce
à quoi ce compte a réellement droit. Il couvre le modèle de langage (Note) **et**
la reconnaissance vocale (Dictée : Deepgram, Cohere, Mistral, OpenAI, point de
terminaison personnalisé, OpenRouter). Les fournisseurs sans liste de modèles
(Google, Soniox, AssemblyAI, Modulate) le signalent : le nom se saisit alors à
la main. Si le modèle configuré n'apparaît pas dans la liste, un avertissement
prévient que la transcription (ou la mise en forme) échouera.

> Le **point de terminaison personnalisé** (ex. oMLX auto-hébergé) expose un
> **Budget de sortie** (`custom_llm_max_tokens`, 32768 jetons par défaut) propre
> à ce fournisseur, distinct du plafond de Gemini, et **trois leviers de
> réflexion** à utiliser **un seul à la fois** :
> - **Réflexion (interrupteur)** (`custom_llm_enable_thinking`, auto/activé/
>   désactivé) — clé native `enable_thinking` envoyée **en racine du corps** ;
>   « désactivé » = pas de pensée, note immédiate (recommandé pour un modèle qui
>   boucle sans fin) ;
> - **Budget de réflexion** (`custom_llm_thinking_budget`) — clé native
>   `thinking_budget`, borne explicite des jetons de pensée (ex. 1500) ;
> - **Raisonnement** (`custom_llm_reasoning_effort`, auto/none/…/high) — clé
>   native `reasoning_effort`.
> Ces trois clés sont **natives oMLX** et passent par `extra_body` (le SDK
> OpenAI refuse les kwargs inconnus). ⚠ La forme OpenRouter `reasoning:{effort}`
> est **ignorée** par oMLX et les serveurs compatibles auto-hébergés : d'où,
> avant ce réglage, un modèle reflexif qui réfléchissait à fond, ne produisait
> jamais la note, et se faisait couper par le **chien de garde** (relevé à
> 60 000 caractères / 300 s — le levier réglé au panneau fait foi). En mode
> JSON / extraction (tâche mécanique) on **coupe** la réflexion (`enable_thinking:
> false`). Le raisonnement ne s'applique qu'à la **mise en forme de la note** : la
> détection de la région médicaments (qui rapporte aussi le titre du brouillon,
> cf. plus bas) est annulée lorsque le modèle actif réfléchit, et remplacée
> par un découpage local — aucun format JSON à protéger de la pensée.
>
> **OpenRouter** expose les **mêmes capacités** que le point de terminaison
> personnalisé (Budget de sortie `openrouter_llm_max_tokens`, Raisonnement
> `openrouter_llm_reasoning_effort`, format audio, audio direct), avec une clé
> dédiée (`OPENROUTER_API_KEY`). Le modèle par défaut,
> `thinkingmachines/inkling-small`, est multimodal et open-weight : il accepte
> l'audio joint et le **contournement de la reconnaissance vocale** (note
> directe), comme Gemini.

> **Afficher le raisonnement (thinking) pendant la génération.** Deux
> réglages sous Note — **Montrer le raisonnement — administrateurs**
> (`show_thinking_admin`) et **Montrer le raisonnement — utilisateurs**
> (`show_thinking_users`), **désactivés par défaut**. Lorsque
> l'un est actif pour la personne qui génère, le raisonnement du modèle défile
> dans la fenêtre de note (même dévoilement progressif que le texte, avec un
> badge « Raisonnement du modèle… »), puis est **effacé de l'écran** dès que le
> texte de la note commence : il n'est **jamais enregistré**. Supporté pour
> Gemini (parties `thought`), les endpoints OpenAI-compatibles à raisonnement
> (`reasoning_content`/`reasoning`, ex. DeepSeek, Qwen) et Anthropic (blocs
> `thinking`). Sans effet si le modèle ne produit pas de raisonnement.

Dans l'onglet Comptes, l'appartenance se règle en cliquant les pastilles de
groupe, et chaque changement s'applique immédiatement — il n'y a rien à
enregistrer.

> Ce qui gouverne l'accès reste hors d'atteinte du navigateur : `OIDC_*`,
> `SESSION_SECRET` et `AUTH_DISABLED` ne sont que dans le `.env`.

### 7.2 Choisir un service vocal

| Service | Adaptation au vocabulaire | À savoir |
|---|---|---|
| **Soniox** | 60 termes de contexte | Le moins cher (~0,10 $US/h), multilingue |
| **AssemblyAI** | 1000 termes | Module médical `medical-v1`, facturé en supplément |
| **Google** | ~300 expressions | Aucun modèle médical francophone |
| **Deepgram** | mots-clés, **nova-2 seulement** | `nova-3` ignore les mots-clés hors anglais |
| **Cohere** | **aucune** | ⚠️ voir ci-dessous |
| **Mistral Voxtral** | **aucune connue** | Clé partagée avec le modèle de langage Mistral |
| **OpenAI (Whisper)** | **aucune** | Clé partagée avec le modèle de langage OpenAI |
| **Modulate** | 100 termes (`custom_terms`) | Velma STT multilingue, détection de langue par énoncé |
| **Personnalisé** | **aucune** | Endpoint compatible API OpenAI (ex. Whisper auto-hébergé) ; l'audio reste sur votre machine |
| **OpenRouter** | liste passée en consigne (prompt) | Modèle multimodal (ex. `thinkingmachines/inkling-small`) interrogé en « chat » avec part audio — l'audio part au cloud (§ 11.2) |

> Un point de terminaison personnalisé est tout indiqué pour un **Whisper
> local** (ce déploiement s'appuie sur `speaches`/faster-whisper, interne au
> réseau Docker) : aucun envoi de l'audio hors de la machine (§ 11.2).

> ⚠️ **Cohere est déconseillé pour la dictée clinique.** Plafonné à 5
> requêtes/minute sur une clé d'essai — la dictée envoie une tranche toutes les
> 10 s **et par usager**, soit 6 requêtes/minute : **une seule dictée dépasse
> déjà le plafond**. Remontez `DICTATION_SEGMENT_SECONDS` à 30 pour rester sous
> la barre. Il n'offre aucune adaptation au vocabulaire et s'est montré
> nettement moins fiable sur les noms de médicaments à l'essai, jusqu'à en
> inventer. L'application étale les envois et réessaie sur 429, mais une tranche
> peut être retardée.

Le lexique clinique livré (~320 expressions : acronymes du réseau québécois,
échelles, molécules) est **francophone**. Il n'est pas envoyé pour un gabarit
anglais, où le champ **Vocabulaire additionnel** du gabarit devient la seule
source transmise au moteur.

### 7.3 Retrait des longues pauses

Les services facturent à la durée d'audio. Seule la **copie envoyée** est
raccourcie ; l'enregistrement conservé reste intact et la durée affichée reste
celle de la dictée réelle. Gain constaté : 30 à 40 %.

Ne descendez pas `STT_SILENCE_KEEP_SECONDS` à 0 : les moteurs se servent des
pauses pour placer la ponctuation.

> **Audio joint au modèle de langage** : quand « Joindre aussi l'audio » est
> actif (`send_audio`), l'extrait envoyé est **OGG/Opus** par défaut — petit et
> accepté par Gemini, Qwen Omni et OpenRouter (vérifié sur inkling-small). Le
> **point de terminaison personnalisé** comme **OpenRouter** exposent en plus un
> réglage **Format audio envoyé** (`custom_send_audio_format` /
> `openrouter_send_audio_format` : OGG/MP3/WAV) : un modèle comme **Mistral
> Voxtral** derrière un endpoint **exige MP3 ou WAV** et rejette l'OGG
> (`400 Failed to load audio file — valid mp3 or wav`). Choisissez alors `mp3` ;
> le fichier est transcodé en mono 48 kHz avant l'envoi. Gemini et Qwen
> ignorent ce réglage.

### 7.4 Gabarits

Quatre sont livrés, tous verrouillés :

| Gabarit | Langue | |
|---|---|---|
| Consultation Médicale Générale | fr | 🔒 protégé |
| General Medical Consultation | en | 🔒 protégé |
| Consultation - Gériatrie | fr | 🔒 protégé |
| Suivi - Gériatrie | fr | 🔒 protégé |

L'ordre ci-dessus est l'ordre d'affichage livré (`sort_order` 101 à 104 : les
deux consultations générales d'abord, la gériatrie ensuite).

Les quatre sont ni modifiables ni supprimables — le refus est appliqué côté
serveur. **Dupliquez-les** pour obtenir une copie indépendante et entièrement
modifiable ; c'est le chemin prévu, et un bouton du formulaire le propose.
Étant verrouillés, ils sont rafraîchis à chaque démarrage : une amélioration
livrée avec l'application profite aux installations existantes.

Chaque gabarit comporte : **Instructions cliniques** (ce sur quoi le modèle se
concentre), **Mise en page** (le squelette Markdown, qui fixe la structure
exacte), **Vocabulaire additionnel** et **Langue**.

**Rubrique finale obligatoire.** Quelle que soit la mise en page, la note se
termine toujours par la section des **éléments à valider**, sous l'intitulé
exact prévu par le gabarit (`## ÉLÉMENTS À VALIDER` dans les gabarits français
livrés). Liste télégraphique à deux mentions possibles seulement —
« correction apportée : … » ou « … → à confirmer » —, « Aucun élément à
signaler. » quand il n'y a rien à rapporter ; jamais « Confirmé ». Rendu en
**liste pointée** : un tiret (`- …`) par correction, chaque ligne est refendue
au point-virgule qui précède une nouvelle rubrique « […] » pour obtenir une
puce par élément. Chaque ligne
commence par la **rubrique** du gabarit où se trouve l'élément (titre exact,
entre crochets) suivie d'un **contexte** (extrait de 5-10 mots autour de
l'élément, entre points de suspension), pour le localiser aisément dans le
document — « [Médicaments] ...Xanax 0,5... → à confirmer ». Au-delà de 8
éléments, ils sont regroupés par catégorie. Un nettoyage purement typographique
de la liste de médicaments (virgule, point-virgule, point, normalisation
d'abréviation/unité **sans changement de sens clinique**) n'est **jamais**
signalé ; seuls comptent les éléments à sens clinique (nom, dose, voie,
fréquence à confirmer). La consigne générale l'exige (§ 6).

**Structure des rubriques.** La consigne générale impose deux règles de mise en
forme (§ 1 et § 3), renforcées en 2026-08-17 pour les modèles plus sensibles :
les sections **narratives** (HMA, histoire sociale, investigations) se rédigent
en **paragraphes courts et suivis** — jamais en liste à puces — tandis que
**Impression** et **Plan** restent en **liste numérotée**. Dans le **Plan**, une
action dictée à la première personne conserve son « je » tel quel (jamais
réduite à l'infinitif, au substantif ou au passif), et une action dictée sans
pronom se transcrit sans pronom — la personne grammaticale dictée est respectée
strictement (§ 3). Une rubrique ENTIÈRE
sans contenu dicté est **supprimée** (titre compris), de même qu'une ligne
d'en-tête sans valeur dictée (médecin de famille, lieu) ; le marqueur
`[inaudible]` ne sert qu'à un passage inintelligible situé À L'INTÉRIEUR d'une
rubrique qui produit par ailleurs du contenu — il ne remplace jamais une rubrique
ou une ligne vide.

**Registre québécois et abréviations.** La consigne générale (§ 2.5 et § 3,
2026-11-13) impose le registre d'une note du réseau, pas d'un texte littéraire :
**observation plutôt qu'interprétation** (« a les larmes aux yeux, soupire et
dit : “Je ne suis plus capable” » plutôt que « semble triste »), **constat
cognitif ancré** dans l'exemple dicté, **prose neutre** en cas de conflit ou de
refus (déclencheur, réaction, intervention, résultat), et **vocabulaire du
réseau** (TNC, SCPD, proche aidant, milieu de vie). Un jugement dicté par le
médecin est conservé tel quel : la règle vise la prose que le modèle ajoute,
jamais le contenu dicté. Les **abréviations** sont la langue de la note : tout
terme qui a une abréviation usuelle s'écrit abrégé (Pt, MID, FSC, Ca, Creat,
B12, TNC, SCPD, DB type 2…), sauf si elle rend la phrase ambiguë (« MI » seul)
ou s'il s'agit d'un diagnostic nommé, qui s'écrit au long. Le **nom du patient
ne figure jamais** dans la note — l'application ne collecte pas son identité.

**Correction de la transcription.** La consigne générale (§ 2.0, ajouté le
2026-08-28) rappelle que la transcription vient d'une reconnaissance vocale,
pas d'un texte tapé : ses erreurs sont **phonétiques** (homophones — souvent
des mots courants parfaitement orthographiés, ex. « un casseur de saint
droit »), pas des fautes de frappe, et une correction rétablit le mot dicté
sans ajouter d'information — elle n'introduit jamais un fait non dicté (doute →
règle des deux lectures, § 1).

**Homophonies.** La liste des confusions vocales connues (ex. « un casseur de
saint droit » → cancer du sein droit, « pantoloque » → Pantoloc) n'est plus
cuite dans la consigne générale, qui grandissait à chaque erreur captée : elle
vit en code (`app/geriatric_terms.py` + `geriatric_terms.json`) et seules les
lignes pertinentes pour la dictée en cours arrivent au modèle dans le bloc
`<<<HOMOPHONIES_CE_CALL>>>` (canal `prompt_hints`).

**Termes gériatriques québécois.** Le fichier `app/geriatric_terms.json`
(module à part de `med_grounding`) ne porte aucun nom de médicament ; un mot
déjà corrigé par la correction des médicaments n'est jamais retouché (le
médicament gagne sur la collision). Trois canaux, par NATURE du terme :

- `deterministic_replacements` — réécritures EXACTES et SÛRES, **injectées
  dans le texte** AVANT le modèle (`apply_inline_replacements`), zéro
  attention LLM. Réservé aux formes qu'un profil phonétique ne peut pas
  capturer : acronyme coupé par des espaces dont le canon collé bloque le
  profil (`mms` → `MMSE`, `mo ca` → `MoCA`, `iso smaf` → `ISO-SMAF`, tous
  `force: true`) ou locution trop longue pour les fenêtres (`clinique
  d'évaluation des capacités cognitives` → `CLSC`). Une réécriture n'est
  appliquée que si la reconnaissance vocale était incertaine (confiance
  < 0.98) ; les `force: true` passent toujours. Pendant la dictée, les
  termes corrigés apparaissent **surlignés en italique-souligné** dans la
  transcription, avec un rollover `[garble] → [correction]`.
- `prompt_hints` — homophonies ambiguës ou termes « durs » à lecture
  exacte, **suggérés au modèle** dans `<<<HOMOPHONIES_CE_CALL>>>`. Deux
  variantes : `phonetic: true` (piste phonétique avec confiance combinée
  `sqrt(min_stt × sim)`, la même convention que les médicaments) ou sans
  `phonetic` (équivalence pré-orthographiée servant de consigne
  contextuelle, aucune confiance envoyée).
- `phonetic_profiles` — matching **phonétique flou** (G2P) par profil,
  qui **suggère au modèle sans réécrire le texte** (les formes
  converties depuis `deterministic_replacements` deviennent des
  suggestions : le texte brut reste intact, l'onglet **« Termes
  gériatriques à valider »** de la validation les présente avec
  confiance `%`). Fenêtres texte de 1–3 jetons (cf. `_FENETRES`),
  comparées (G2P, `med_grounding.sim_phon_w`) aux `probes` de chaque
  profil avec `min_sim` par sonde. Chaque candidat passe un triple
  pré-filtre orthographique (écart de longueur ≤ 2, premier caractère
  identique, ≥ 1 bigramme commun) avant G2P, ramenant le scan à
  ~quelques centaines de ms sur ~2 000 mots. Trois drapeaux par
  profil :
  - `require_score: true` — un candidat n'est retenu que si un score
    (entier ≤ 30 dans les ~3 jetons suivants, tolérant « à/de/sur »)
    suit l'échelle (« mms 18 sur 30 ») ; protège les acronymes courts
    (mms/moca/mmse) contre Mme/mse/mais ;
  - `require_score: false` — simple seuil de similarité (termes à très
    peu d'homonymes, ex. ISO-SMAF, Maison Aloïs) ;
  - dédup **par canonique** : la fenêtre la plus proche phonétiquement
    (départage : la plus courte en sim égale) l'emporte ; un même
    canon ne fournit qu'UNE suggestion.

Les profils en place (canoniques) : **MMSE**, **MoCA**, **ISO-SMAF**,
**Maison Aloïs**, **corps de Lewy**, **TEP-Scan**, **quiescente**,
**quiescent**, **bradykinétique**, **hypokinétique**. Les noms
d'hôpitaux (Hôtel-Dieu de Québec, Hôpital régional de Saint-Jérôme)
ont été retirés — la prosodie STT les laissait dériver en faux
positifs hors fenêtre, et le LLM les corrige de lui-même à la
génération. Les locutions à 5 jetons (« aide au tovertan » → HTO, «
bras tikinétiques » → bras akinétiques) sont elles aussi retirées
pour les mêmes raisons (acronyme épelé ou homophone non
discriminant).

**Le LLM reste aveugle aux corrections inline.** Les formes déjà corrigées en
inline (médicaments et termes gériatriques) sont **retirées** du bloc
`<CONFIANCE_MOTS>` (`ignores=inline_fixed`) et des hints
(`MEDICAMENTS_*`) : le modèle ne re-­seconde-guess pas une correction déjà
faite et auditable. Le `<<<DICTEE` porte la version corrigée ; seules les
présomptions persistantes atteignent le modèle.

**Surlignage de la transcription (onglet Transcription).** Pendant et après la
dictée, la transcription affiche le texte **brut** (tel que reconnu) ; chaque
cible détectée — termes gériatriques **et** médicaments — est **soulignée et
en italique**, et un rollover (info-bulle) révèle la correction : `[garble] →
[lecture/forme canonique]` avec la confiance (score `%` + posologie pour les
médicaments, `(à confirmer)` pour les pistes phonétiques, valeur combinée pour
les hints gériatriques). Le texte brut reste la source : l'info-bulle montre ce
que la correction changera, sans réécrire ce que le médecin a dicté.

**Ajouter un terme — procédure rapide.** Toute entrée va dans
`app/geriatric_terms.json` (`langue: "fr"`), jamais dans la consigne générale.
Décider du canal selon la NATURE du terme, pas selon sa simple présence :

1. **Forme qu'un profil phonétique ne peut pas capturer** (canonique
   collé, locution > 3 jetons) → **`deterministic_replacements`**
   (`garble` + `correct` + éventuel `force: true`). Ce canal réécrit
   le texte AVANT le modèle (zéro attention LLM) et alimente le
   surlignage dictée. En pratique aujourd'hui : `mms` → `MMSE`,
   `mo ca` → `MoCA`, `iso smaf` → `ISO-SMAF` (tous `force: true`,
   parce que les profils MMSE/MoCA/ISO-SMAF ont leur canon collé
   dans `desigs_plain` et la fenêtre « iso smaf » ne pourrait pas
   être suggérée par le profil), et la locution « clinique
   d'évaluation des capacités cognitives » → `CLSC` (5 jetons,
   fenêtre _FENETRES = (1, 2, 3) ne l'atteint pas).
2. **Terme « dur » que le STT va déformer, ou homophonie à jugement
   clinique** (ex. « tep scan » → `TEP-Scan`, « chellesled » →
   `CHSLD`, « outéréf » → `UTRF`, « rezzber » → `Reisberg`) →
   **`prompt_hints`** avec `"phonetic": true`. Le fragment porte une
   **confiance combinée** envoyée au modèle
   (`<<<HOMOPHONIES_CE_CALL>>>`) et affichée en rollover.
3. **Équivalence pré-orthographiée** (ne change pas l'orthographe, sert
   de consigne contextuelle — ex. « leucoaraïose », « leucopatie ») →
   `prompt_hints` **sans** `phonetic` : aucune confiance, le modèle
   reçoit la lecture correcte.
4. **Terme clinique gériatrique à plusieurs variantes phonétiques non
   énumérables, en SUGGESTION (pas en réécriture)** (MMSE, MoCA,
   ISO-SMAF, Maison Aloïs, corps de Lewy, TEP-Scan, quiescent(e),
   brady/hypo kinétique) → **`phonetic_profiles`** : un `canonical` +
   des `probes` (`forme` + `min_sim`). Le balayage 1–3 jetons attrape
   les variantes ; la cote affichée (Validation tab) provient de
   `sqrt(min_stt × sim(fenêtre, canon))`. Prévoir
   `require_score: true` pour les échelles toujours dictées avec un
   score (MMSE/MoCA) ; `false` pour les termes à très peu d'homonymes
   (ISO-SMAF, Maison Aloïs, …). `min_sim` 0.75 par défaut pour les
   nouveaux profils — 0.62 reste admissible sur les sondes très
   distinctives (MMSE `mms` 0.70, `mini mental` 0.62) où
   `require_score` filtre déjà le bruit.

Pour un `garble` multi-mots, mettre la forme dictée DÉFORMÉE dans le champ
`garble`/**`fragment`** et l'orthographe CANONIQUE dans `correct`/`lecture`.
Rajouter le drapeau `phonetic: true` uniquement à l'étape 2. Ne jamais y mettre
un nom de médicament (géré par `med_grounding`). Après édition du JSON :
`python3 -c "import json;json.load(open('app/geriatric_terms.json'))"` pour
valider la syntaxe, puis `git commit`, `git push origin selfhosted` et
`cd /opt/dictai && sudo docker compose up -d --force-recreate consultai-test`
(le fichier est relu à chaque appel — aucun rebuild d'image requis).

**Fidélité au contenu dicté.** La consigne générale interdit autant l'omission
que l'invention (§ 1) : toute donnée clinique dictée figure dans la note —
condenser raccourcit la formulation d'un fait, jamais sa suppression ni sa
fusion avec un autre — et la vérification finale (§ 6) en vérifie la
réciproque. Chaque hospitalisation, visite ou séjour institutionnel mentionné
(lieu, année, motif) y figure, sans être fusionné avec le séjour ou la visite
actuelle ; le gabarit « Suivi - Gériatrie » nomme explicitement les
hospitalisations antérieures dans sa règle du Résumé. Une hospitalisation
antérieure dictée dans l'énumération des antécédents reste dans la rubrique
Antécédents (contexte et synthèse dictés compris), jamais déplacée vers
l'HMA — qui ne couvre que le motif actuel de la consultation (§ 1). Il en va de même pour les tests et scores dictés (MoCA, MMSE…) : **le placement suit la dictée** — un test énoncé pendant la portion examen physique figure dans l'Examen avec sa date, dicté dans les antécédents ou l'HMA il y reste, jamais déplacé ni dupliqué ; un score douteux reste dans sa rubrique ET est signalé « à confirmer » (§ 3, 2026-09-09). Les modifications de
traitement d'une visite antérieure (médicament débuté, cessé, renouvelé, dose
modifiée) sont portées dans la note, dans leur rubrique (Résumé ou HMA selon
le gabarit), distinctes du plan de traitement actuel. Dans **l'Impression**,
toute impression ou hypothèse clinique dictée est conservée, même subjective,
même contradictoire avec un résultat objectif (« MMSE stable voire amélioré,
mais j'ai l'impression qu'il se détériore au niveau amnésique » conserve les
deux faits) ; dans le **Plan**, chaque action ou recommandation figure sur sa
propre ligne numérotée, y compris un délai de suivi (« à revoir dans 6 mois »),
même bref et même sans verbe (§ 3, renforcé le 2026-08-27 suite à des omissions
constatées à la validation).

Champs de substitution disponibles dans la mise en page : `{{DATE}}`,
`{{DEMANDEUR}}`, `{{ACCOMPAGNATEUR}}`. (`{{PATIENT}}` et `{{DOSSIER}}` sont
conservés pour la compatibilité des gabarits existants, mais ne sont **plus
alimentés** : la ligne qui les porte est retirée de la note — l'identité du
patient n'est pas collectée, voir § 11.) Une ligne dont le champ reste inconnu
est retirée du document.

**Copier la note.** Quatre boutons groupés réexportent la note générée :

| Bouton | Contenu |
|---|---|
| **Mise en forme** | HTML + texte, pour Word ou un DME qui accepte le HTML |
| **Texte** | Texte seul, rendu linéaire simple (sections soulignées, tableaux en ASCII ; la rubrique Médicaments reste une liste de puces, jamais des colonnes) |
| **Aligné** | Texte seul avec listes alignées : puces et numérotées au retrait suspendu, numéros élargis à une colonne, indentation conservée en champ riche (espaces insécables) — idéal pour le dossier électronique. Les tableaux Markdown y sont rendus en liste pointée sur deux colonnes : un en-tête de rubrique (p. ex. « Médicaments ») est conservé en titre, et selon le tableau chaque cellule ou chaque rangée devient une puce |
| **Markdown** | Le Markdown brut, tel qu'il est dans l'éditeur |

**PDF** reste à part : impression navigateur, puis « Enregistrer au format PDF ».

### 7.5 La langue du gabarit pilote la chaîne

Le champ **Langue** d'un gabarit n'est pas une étiquette : il décide des
consignes envoyées au modèle, de la consigne générale employée, de la consigne
des documents employée, du code de
langue transmis au service vocal, de l'envoi ou non du lexique francophone, et
de la langue de rédaction de la note.

Il n'y a **aucune détection automatique** depuis l'audio ou le texte : elle se
tromperait sur une consultation bilingue.

La langue d'**interface** est distincte et propre à chaque usager : on peut lire
l'écran en français et produire une note anglaise.

#### Dicter avant d'avoir choisi son gabarit

C'est le cas courant : on démarre la dictée, on choisit le gabarit ensuite. Les
premières tranches partent alors dans la langue par défaut, et une consultation
anglaise revient transcrite en français — que la mise en forme ne peut pas
rattraper, puisque le modèle reçoit déjà des mots faux.

Choisir un gabarit d'une **autre langue que celle de la transcription** déclenche
donc une proposition :

| Moment | Ce qui se passe |
|---|---|
| **Pendant** la dictée | La session bascule sur le nouveau gabarit : les tranches à venir suivent la nouvelle langue. Celles déjà transcrites restent en l'état — l'application le dit. |
| **Après** la dictée | Une question propose de renvoyer l'enregistrement au service vocal. La transcription est alors **remplacée**, pas complétée : c'est le même audio, reconnu autrement. |

La retranscription ne touche pas la note déjà mise en forme, et n'a lieu que sur
réponse affirmative : c'est un appel facturé de plus, sur toute la durée de
l'enregistrement. Elle exige que l'audio ait été conservé — ce qui est le cas
par défaut (§ 11). L'appel reste bloquant — le texte complet revient en une
réponse — mais le **toast de progression** (événements SSE
`transcription_progress`, alimentée pendant le découpage du point de
terminaison personnalisé) montre l'avancement en temps réel ; l'import de
fichier (§ 7.4) en bénéficie aussi.

> Tous les états « en cours » de l'application — génération, transcription
> et retranscription, fin de dictée, reprise et uploads — partagent le **même
> toast de progression** (`showProgressToast`, app.js) : une ligne (spinner
> harmonisé + message + pourcentage à droite s'il est connu) et une piste fine
> — déterministe quand un avancement réel existe (`transcription_progress`),
> indéterminée sinon, sans jamais afficher de faux pourcentage. La génération
> déroule une séquence de PHASES sur ce toast : « Préparation… » (au clic),
> « Envoi au modèle… » (juste avant le POST), « Traitement en cours… » dès
> l'événement SSE `generation_started` (le serveur a fini d'envoyer la
> requête au fournisseur — ConsultAI n'exécute pas le modèle), « La note se
> génère… » dès le premier morceau `generation_chunk`, puis « Validation en
> cours… » à la fin de la génération quand l'audit « Validation » est
> activé (jusqu'à l'arrivée du `verification_result`). Plus aucun voile plein
> écran bloquant. Sur mobile, tous les toasts tiennent sur une seule ligne
> (message tronqué avec des points de suspension).

> Rien de tout cela n'est automatique. Retranscrire écrase du texte que le
> médecin a pu déjà corriger à la main.

> Un gabarit n'est jamais traduit. Un gabarit français avec l'interface en
> anglais produit une note aux **titres de rubriques français** et au corps
> anglais : les consignes exigent de reproduire exactement la structure fournie,
> et cette exigence l'emporte sur la langue de rédaction. Pour une note
> entièrement anglaise, dupliquez le gabarit et traduisez ses titres.

### 7.6 Installation sur mobile (PWA)

Ouvrez `BASE_URL` puis **Partager → Sur l'écran d'accueil** (iOS, Safari
exclusivement) ou **Installer** (Android/Chrome). Exige HTTPS.

La version du service worker **suit celle de l'application**, substituée
automatiquement au service (`/sw.js`) : la purge du cache des appareils
installés est déclenchée par chaque nouvelle version publiée, sans étape
manuelle.

Le service worker ne met en cache que des ressources statiques et anonymes. Ni la
page `/`, ni les appels `/api/` — ils contiennent des renseignements de santé.

### 7.7 Contrôles de dictée — un seul bouton

La barre d'outils n'expose plus qu'un contrôle d'enregistrement :
**Enregistrer / Pause / Reprendre**. Il n'y a ni bouton « Terminer » ni
« Arrêter sans envoyer ».

- Une **pause** arrête la capture immédiatement. Reprendre dans les **3 s**
  continue le même passage ; au-delà, le passage est **clos**, mis en file de
  transcription, et le bouton redevient « Enregistrer ».
- La transcription se poursuit **en arrière-plan**, un passage à la fois et
  dans l'ordre. Un passage qui démarre derrière un autre enregistre
  localement, puis rattrape en direct quand la file se vide.
- Chaque passage clos devient un **enregistrement distinct** dans la liste.
- **« Mettre en forme »** clôt le passage actif, attend la fin de la file,
  puis génère. Le bouton d'enregistrement est désactivé pendant l'opération ;
  un nouveau clic sur « Mettre en forme » relance la génération.
- Quitter pendant une dictée ou avec des passages en file les laisse devenir
  **abandonnés** : aucun geste d'abandon n'est demandé.
- En cas d'échec d'un passage, la file s'arrête et la ligne d'état propose
  **« Réessayer »** ; la dictée peut continuer pendant ce temps.

### 7.8 Temps réel de la dictée

Le batch fiable reste l'épine dorsale : l'audio est téléversé par fragments,
copié localement (IndexedDB) et conservé en entier sur le serveur — rien ne
change. Le temps réel est une **couche d'affichage par-dessus**, déclenchée par
un **détecteur de parole (VAD)** tournant dans le navigateur sur l'énergie du
micro déjà mesurée pour la waveform.

Trois modes, réglés par `STT_REALTIME_MODE` (défaut `off`) :

| Mode | Ce qui se passe | Fournisseurs |
|---|---|---|
| `off` | Comportement historique : tranche ~10 s, texte après ~10-15 s | tous |
| `vad` | À la fin de chaque énoncé, le navigateur signale au serveur de transcrire immédiatement ; coupe au silence (ffmpeg fait autorité sur la frontière) ; le texte apparaît quelques secondes après chaque pause | **tous** (dont Parakeet local) |
| `sse` | Idem `vad`, plus : le texte provisoire arrive en **deltas** (Mistral Voxtral realtime) pendant la parole, affiché en italique sous la transcription ; le commit durable suit le chemin habituel | Mistral seulement |

Le texte de la transcription s'affiche **progressivement** dans le panneau STT
(« token par token »), avec la même mécanique que la note structurée — que ce
soit les segments committés ou la ligne provisoire du mode `sse`.

**Fenêtre glissante (live)** — `STT_SLIDING_WINDOW`, défaut `off` : au lieu
de tranches de 10 s transcrites isolément, la dictée live transcrit des
**fenêtres de 90 s** (pas de 15 s, recouvrement de 75 s) et fusionne les
résultats par **alignement textuel du recouvrement** (les jetons normalisés
de la queue du provisoire et de la tête de la nouvelle fenêtre décrivent le
même audio ; la taille attendue du recouvrement est dérivée de la géométrie
audio, et l'alignement choisit le pic de similarité dans cette bande). Le
premier texte apparaît après ~15 s (la fenêtre **croît** de 15 à 90 s au
début de la dictée) ; le préfixe avant le recouvrement devient définitif et
le provisoire — les 90 dernières secondes — reste révisable à chaque passe.
Mesuré sur des dictées réelles : similarité live ↔ transcription complète
passe de **81 % (tranches) à ~92 % (fenêtres 60-90 s)** — un plateau : 60 s
et 90 s se valent (le résiduel est de la variance du modèle, qui va dans les
deux sens : la passe complète a aussi ses garbles) et **120 s dégrade**
(81 %, 8 rattrapages). Le coût vaut ~6× l'audio envoyé au STT (3× à 45 s
avec pas 30 s, même qualité mesurée). Sans timestamps, un alignement
incertain ne confirme rien : l'audio neuf rejoint le provisoire en
mini-tranche, soupape à ~280 jetons. Au **« Terminer »**, il n'y a pas de
retranscription complète —
 - la queue restante est transcrite en UNE passe à plein contexte (≤ 90 s) ;
 - **vérification résiduelle bornée** (`stt_verify_max_seconds`, 60 s
   d'audio) : re-écoute en une passe de contexte long des plages doutées —
   parts portant un garble de médicament, frontières d'alignement
   marginales, plages rattrapées — la plage est remplacée en place si la
   nouvelle lecture diffère, et rediffusée en SSE ;
 - le filet de fin (`stt_vad_finish_sweep`) couvre toujours les trous.
Le mode `sse` (Mistral) n'est pas couvert (son propre chemin). Simulation et
balayage de paramètres : `tests/simul_sliding_window.py` ; régressions :
`tests/test_sliding_window.py`.

**Contexte conservé en mode `sse`.** Contrairement à une session par énoncé, le
mode `sse` garde **une seule session WebSocket par dictée** : chaque énoncé y
est ajouté, et le modèle de streaming conserve le contexte des énoncés
précédents (noms de médicaments, acronymes, cohérence de l'anamnèse). Le
serveur facture par énoncé, pas par session. `MISTRAL_REALTIME_DELAY_MS`
(`target_streaming_delay_ms`) règle le compromis : attendre un peu avant de
transcrire pour rassembler du contexte (1000 ms par défaut). Si la session
meurt (réseau, pause très longue), le repli batch du même énoncé prend le
relais — rien n'est perdu, seul le contexte recommence.

**Contexte cross-tranche (tous modes, fournisseur custom).** Le découpage en
tranches ~10 s transcrit chaque segment isolément : sans rappel, le modèle ASR
réinvente la fin de la phrase coupée et la re-dit en tête de tranche suivante
(phrases répétées, note 40). Depuis 2026-09-04, chaque tranche envoie la **queue
du transcript déjà stable** au point de terminaison personnalisé sous la clé
`prompt` (contrat OpenAI) : l'ASR garde la continuité au lieu de réinventer. En
supplément, un **dédup des redites adjacentes** (`_dedupe_adjacent`) est appliqué
en fin de dictée : écho tronqué, phrase identique/reformulée, reprise de
frontière — tout en préservant les anaphores légitimes (« suivie pour une HTA »
/ « suivie pour un diabète »).

Précisions importantes :

- **Le VAD ne filtre jamais l'enregistrement.** Le fichier brut reste complet
  du premier au dernier fragment : c'est ce qui permet de corriger a posteriori.
- **Filet de fin** (`STT_VAD_FINISH_SWEEP`, défaut `on`) : au « Terminer », le
  serveur re-parcourt l'audio brut (détection de parole par ffmpeg, côté
  serveur) et **re-transcrit tout passage manqué** — un énoncé que le VAD
  n'avait pas vu, une tranche qui avait échoué. Rien n'est perdu.
- **État de session résilient.** Les fragments sont réessayés après une coupure
  réseau et l'état JSON de la dictée est écrit par remplacement atomique, avec
  une sauvegarde temporaire propre à chaque opération. Une scrutation, un upload
  et une transcription de fond simultanés ne peuvent donc plus produire un
  état partiellement écrit qui interromprait les fragments suivants.
- **Fenêtres silencieuses re-vérifiées.** Une fenêtre classée silencieuse
  pendant que le WebM grandit est recontrôlée à la passe suivante par
  `silencedetect`, sans appel STT si le silence est réel ; si de la parole est
  retrouvée, elle est retranscrite et réinsérée à sa position. Le filet de fin
  reste la sécurité ultime. Son budget admin `stt_sweep_max_seconds` vaut 300 s
  par défaut (`0` = illimité), afin de ne pas bloquer indéfiniment « Terminer »
  sur une dictée très pausée.
- **Une seule transcription par plage d'audio.** Le VAD accélère le
  déclenchement de la passe existante ; il n'ajoute pas de seconde passe.
- **`sse` envoie l'audio à l'API Mistral** (hors de la machine) : engagement
  de conformité modifié, voir § 11 et EFVP. `vad`, lui, **préserve**
  l'engagement « l'audio ne quitte jamais la machine » avec le Parakeet local.
- Contraintes appliquées automatiquement : `sse` n'est actif qu'avec Mistral ;
  `vad` est désactivé avec Cohere (5 requêtes/minute incompatibles avec la
  granularité des énoncés).
- Réglages fins : `STT_VAD_SENSITIVITY` (low/medium/high), `STT_VAD_SPEECH_MS`
  (parole reconnue après), `STT_VAD_SILENCE_MS` (fin d'énoncé après) et, pour
  le mode `sse`, `MISTRAL_REALTIME_MODEL`.

Les énoncés très courts (moins de ~0,7 s, ex. « oui », « d'accord ») sont plus
exposés qu'avant, noyés qu'ils étaient dans une tranche de 10 s : le seuil
`_MIN_SPEECH_SECONDS` de la reconnaissance les écarte. Le filet de fin les
retente au « Terminer » sans garantie — comportement assumé, à reconsidérer si
le gain de latence ne compense pas ces interjections.

### 7.9 Correction des médicaments (grounding, liste pointée)

Réglage admin `DICTATION_GROUNDING` (groupe **Dictée**, section « Correction
des médicaments », défaut `false`). Une fois activé :

- **Stabilisation audio par l'arrière.** La transcription par tranches coupe
  parfois un mot à la jointure de deux segments (aucun silence à portée de la
  fenêtre). Chaque frontière non encore stabilisée est **ré-écoutée en
  continu** (découpage aux silences réels) et le texte des segments concernés
  est remplacé en direct : le texte « se corrige par l'arrière » quelques
  secondes après la dictée (SSE `transcript_correct`). Conçu pour un **point
  de terminaison STT custom auto-hébergé** (aucune limite de taux) ; coûte des
  appels STT en arrière-plan.
- **Dictée corrigée en inline — harmonisée.** Le texte
  envoyé au modèle est la transcription **corrigée par l'inline sûr**
  (`normalize(inline_safe=True)`). Les réécritures sûres et déterministes
  (« ketapine » → quétiapine) sont donc écrites **dans le texte même de la
  DICTÉE**. Les items ainsi corrigés ne sont **plus re-suggérés au modèle**
  (redondants — leur correction est déjà littérale dans le texte), mais ils
  restent **affichés dans l'onglet Validation avec leur garble** (*ketapine_ →
  **quétiapine**). Les candidats phonétiques des garbles NON corrigés en inline
  continuent, eux, d'être proposés au modèle. Les deux strates restent la
  source unique (`extract_validation_items` → liste live / « Terminer » /
  retranscription), réutilisée à la génération plutôt que recalculée.
- **Liste pointée des médicaments.** Les noms déformés par la reconnaissance
  vocale sont normalisés contre la **base canadienne de produits
  pharmaceutiques (BDP)** livrée dans l'image (`app/meds.sqlite`, moteur
  déterministe `app/med_grounding.py`, dépendance `rapidfuzz` — aucun appel
  réseau). La liste (nom normalisé + posologie, en **puces**, jamais de
  pointillés) s'affiche sous le transcrit et **en haut de l'onglet
  « Validation »**, mise à jour en direct (`med_grounding`) puis définitive
  (`med_grounding_result`, persistée dans `med_grounding_json`). L'accumulation
  **en cours de dictée est elle aussi persistée** dans `med_grounding_json` au
  même rythme que le transcrit — un `Refresh` ne vide plus l'onglet. La
  **liste définitive du « Terminer » est un scan PLEIN TEXTE** (tâche de fond,
  ~10-17 s, la même source que les hints LLM) : l'accumulation par fenêtre de
  queue laissait échapper les garbles dictés en début de note (« sérocoïl » →
Seroquel, n° 42) ; le scan complet les retrouve tous et écrase le brouillon,
   avec une **marque de fraîcheur** (`grounding_finalized_at`) sur laquelle la
   génération s'appuie pour ne **jamais** proposer au modèle une liste partielle.
   **Course « Terminer » → « Générer »** : la génération **attend le scan de
   fond déjà en cours** (événement `_grounding_events`, borne ~30 s) — la
   ~10-17 s de phonétique n'est payée qu'UNE fois ; le recalcul synchrone ne
   sert plus que de filet (aucun scan armé). Le **texte normalisé lui-même** est
   lui aussi **pré-calculé au « Terminer »** (`normalized_transcript` +
   `inline_fixed_json`) : la génération réutilise la dictée déjà corrigée au
   lieu de re-résoudre ~5-14 s au clic, et re-persiste le cache à chaque
   génération (invalide sur édition/retranscription/import). Les hits
   **déterministes**
   s'affichent sous leur **nom canonique** (« la Six » → **Lasix**) ; les
   candidats phonétiques gardent le nom dicté + flèche vers la cible.
- **Statistiques de calcul dans les métadonnées** (`compute_stats_json`, toutes
   consultations) : durées déterministes de la génération (normalisation avec
   source `precomputed`/`compute`, gériatrique, mots douteux, préparation audio),
   du scan de fond du « Terminer » (`grounding_scan_ms`), et du modèle
   (`llm_ttft_ms` — latence au premier jeton —, `llm_total_ms`). Timings et
   compteurs uniquement, aucune donnée clinique. Visibles dans le panneau
   « Informations techniques » du brouillon et, par ligne, dans l'onglet admin
   « Statistiques » (journal de génération) — chaque génération garde SES
   durées figées sur son événement d'usage (`usage_events.compute_stats_json`).
- **Région médicaments ciblée par le modèle, et titre du brouillon**
  (2026-09-07) : au « Terminer », le modèle language actif délimite la **région
  médicaments** de la transcription (persistée dans `med_region_json`, carte
  violette de l'onglet « Validation ») ; le scan phonétique est ciblé dessus.
  Depuis le même appel, la même détection renvoie un **libellé de titre** court
  (≤ 8 mots) qui **remplace l'ancien appel séparé d'extraction des métadonnées**
  (« petit modèle ») : le titre du brouillon est désormais la raison tapée au
  clavier si présente, sinon ce libellé, sinon le nom du gabarit. Le prompt de
  région reste une consigne courte et formatée en une ligne `TITRE:` — aucun
  champ supplémentaire n'est relu, l'identité du patient est toujours exclue.
  L'appel de région **désactive lui-même le raisonnement** (`reasoning.effort=none`
  chez OpenRouter) : le réglage « Raisonnement » du panneau (minimal, low,
  medium…) n'empêche plus la détection, qui fonctionnait auparavant
  silencieusement en repli local sans carte ni titre. Tout échec de détection
  est journalisé (clé absente, réponse vide, région non retrouvée) pour rester
  diagnostiquable.
- **Réponse de génération fiable** : la note affichée en continu est confirmée
  par la réponse finale de `/api/generate`, sans dépendre de l'ancien retour de
  métadonnées supprimé.
- **Hints au modèle** : la liste sûre des candidats détectés accompagne la
  dictée dans le prompt (`MEDICAMENTS_SOUPCONNES`). S'y ajoutent les
  **candidats phonétiques** (bloc `MEDICAMENTS_PHONETIQUES`) : le G2P français
  du moteur (`phonetiques_texte`) remonte pour chaque jeton non résolu et
  « dosé » le meilleur voisin phonétique (dist ≤ 3, sim ≥ 0,72, non feuille,
  non cosmétique). « dilote » → Dilaudid, « kitsapine » → quetiapine,
  « Antoloque » → Pantoloc — et, depuis le fix « c » doux (2026-09-04),
  « cinémète » → **Sinemet** seul (l'ancienne règle « c »→/k/ le mettait à
  égalité avec KINERET). **La cible affichée est CE QUI A MATCHÉ** : marque
  quand une marque a matché (« cinémète » → **Sinemet**, « motylium » →
  **Motilium**), générique quand un générique a matché (« Visoprolol » →
  bisoprolol). **En cas d'incertitude sur un nom (terme déformé,
  douteux ou inconnu), la consigne générale demande d'écrire d'office le
  candidat suggéré — la lecture la plus probable** — et de ne l'écarter que sur
  contradiction manifeste (posologie, principe attendu, pathologie) : un modèle
  rapide SANS raisonnement n'a pas à retrancher lui-même la confiance d'une
  piste. **Un jeton
  entendu avec incertitude (confiance STT < 0,95) obtient sa piste même sans
  dose à portée** (seuil 0,80 — le doute est la preuve d'un nom possiblement
  déformé) : « ricepte » → Aricept, « ziprexa » → Zyprexa, « maxérant » →
  Maxeran dans une énumération de médicaments sans posologie. **Dans la
  prose** (gabarit de phrases courantes, hors région « liste de médicaments »
  confirmée et hors dose à portée), la piste d'un jeton douteux n'est admise
  que pour une similarité phonétique **très élevée** (≥ `CONF_PHON_PROSE_DOUTEUSE`
  = 0.85) — les vrais garbles dictés en prose passent (ziprexa→Zyprexa 1.0,
  benzetropine→benztropine 0.92, ricepte→Aricept 0.875) mais le bruit de prose
  douteux reste filtré (Lontin→Celontin 0.75, continent→Cortiment 0.78,
  visuelle→Vivelle 0.80). **Une
  déformation éclatée en DEUX mots courts est re-sondée en paire collée**
  (« très bas » → Tresiba, contexte de dose obligatoire — chaque token séparé
  < 5 lettres est filtré par la passe unigramme). **Une paire de mots plus
  longs, dont les DEUX membres sont douteux (< 0.95), est ré-admise même en
  prose sans dose** (≥ `CONF_PHON_PAIRE_PROSE_DOUTEUSE` = 0.78 depuis
  2026-09-04 — le doute sur
  les deux mots est un signal fort, corpus : « Donné Pézil » → donepezil seul
  couple du genre ; la variante « donné pésil » → donepezil, score 0.79,
  passait sous l'ancien seuil 0.80 et réclamait le bas à 0.78) : le nom scindé
  par le STT est reconnu.
  **La règle G2P « gu+voyelle »
  répare les noms éclatés à « gue »** : « admelogue » et « admelog » codent
  désormais le même phonème /admelɔg/ (le « u » de « gu » est muet devant
  e/i, /w/ devant a/o — « proguanil » = /pʁɔgwanil/) ; la piste Admelog remonte
  seule au modèle, au lieu de laisser « admelogue » en l'état. Les deux
  strates proviennent d'une **source unique** (`extract_validation_items`),
  la même que l'onglet Validation, la liste live de dictée, le « Terminer »
  et la retranscription.
- **Candidats phonétiques dans l'onglet « Validation »** : la liste pointée y
  rejoint les noms normalisés aux pistes du G2P — « Lirica » → LYRICA,
  « Norvasque » → NORVASC — rendues en italique avec la mention « à confirmer »
  (puce `_Lirica_ → **LYRICA**`), dédupliquées par substance avec les items
  résolus. Même source partagée entre la liste live de dictée, le « Terminer »,
  la génération et la retranscription (`extract_validation_items`) ;
     `med_grounding_json` porte l'étiquette `source: "phonetic"`.
- **Article soudé au nom** : `l'Aldactone`, `d'elestrox` (le STT colle
  l'article au nom sans espace) sont décodés en essayant d'abord la forme
  complète, puis — si elle ne résout dans aucune table — la forme décapitée
  de son article. On ne tronque jamais un vrai nom qui commence par une
  amorce d'article : `lasix` n'est pas découpé en `la`+`six`.
- **Bigramme garble seedé (`la Six` → Lasix)** : la voie multi-mots de
  `_lookup_exact` teste désormais `exact_garble` sur tout le bigramme (le STT
  scinde parfois un nom en deux mots français, « la Six », « hamelot d'épine »),
  là où elle ne craquait que les composés génériques de la BDP.
- **Formes galéniques = posologie crédible** : « 1 comprimé », « 2 gouttes »,
  « 1 timbre »… comptent comme une vraie dose (et non un simple chiffre ou une
  case de lab) — le supplément « Calcium vitamine D 1 comprimé par jour » est
  retenu, là où « Calcium 1,26 » du bilan reste une valeur de lab écartée.
- **Liste permissive « transfert de dossier »** : une liste confirmée (≥ 2
  noms résolus portant une dose) étend son repérage aux noms nus avoisinants
  qui résolvent en vrai médicament (`_extend_medlist_bare`) — « Serpaline 50 »,
  « Lipar 10 », « Doxazocin 4 » d'un transfert restent captés même sans forme
  galénique ou unité collée.
- **Anti-faux-positif de prose** : hors liste confirmée, un candidat
  phonétique exige une **posologie crédible** (unité, fréquence, ou forme
  galénique chiffrée) — un simple voisin numérique de lab/dossier (« glycée
  5,8 », « Lontin » + n° dossier) ou un « gouttes » isolé n'autorise pas une
  piste ; et un jeton douteux hors région n'est plus admis sur le seul doute.
- **Substitutions de lettres proches départagées** : les erreurs du STT sont
  surtout **auditives** (`/s/↔/z/`, `/f/↔/v/`…), plus plausibles qu'une
  insertion. À distance de Levenshtein **minimale égale**, les candidats sont
  départagés par une distance pondérée qui pénalise moins les lettres
  articulatoirement proches — « Esétrol » devient **Ezetrol** (ézétimibe) et
  non « estetrol » (l'hormone). `sim` reste le filtre principal (performance
  quasi neutre) ; la pondération ne s'applique qu'au départage. En phonétique,
  la pondération départage de même les candidats déjà retenus par le filtre
  `sim` (elle ne fait jamais franchir les seuils à de la **prose** :
  `droite`→thyroide etc. restent hors des suggestions).
- **Le générique écrase la marque homonyme** : quand une `BRAND_LEAF`
  manufacturelière partage le même `norm_phon` qu'un `BASE_GENERIC`
  (« trazodone » → PMS TRAZODONE HCL avant le générique), la déduplication
  retient le générique — la correction phonétique de « Trasodone » rend
  **trazodone** et non plus la marque morte NU-TRAZODONE. ~230 génériques
  autrefois shadowés (furosemide, morphine, diazépam, prednisone…) en
  bénéficient.
- **Fréquence dictée en chiffre** : « N fois par jour » (1–4) est normalisé
  comme la variante en lettres — « 2 fois par jour » → BID, « 3 fois par
  jour » → TID, « 4 fois par jour » → QID, « 1 fois par jour » → DIE. Le
  chiffre est absorbé dans le run de posologie (jamais un « Tylenol 3 DIE ») ;
  un chiffre nu ou ≥ 5 reste inchangé.
- **S'étend à l'audio importé et à la retranscription** : la liste est
  recalculée sur le texte complet, renvoyée dans la réponse (`med_items`) et
  diffusée par SSE — sans réécrire le transcrit (la génération reçoit le
  texte brut).
- **Confiance mot-à-mot (endpoint STT custom)** : quand le serveur renvoie
  `words[].confidence` (`response_format=json`), une substitution
  orthographique *floue* d'un mot dicté **très confiant** est refusée sauf si
  une dose, un verbe d'administration ou une région de liste médicament la
  porte. C'est la garantie anti-faux-positifs : `laisse → Latisse`,
  `diabète → Diabeta`, `d'autres → Dobutrex` (confiance ~1.00) ne sont plus
  réécrits dans la prose, alors que les vrais noms déformés portés par une
  dose (`l'aldol PRN → Haldol`, `aspirine 80`) restent corrigés. Seuil
  mesuré sur corpus réel : **0.92** (`CONF_HARD_FLOOR` dans
  `app/med_grounding.py`). Sans confiance disponible, le comportement
  historique est conservé.
- **Garbles à nom commençant par un nombre** : « 13 IBA » (homonyme
  phonétique de « Tresiba ») est consommé en **nom unique** — le « 13 » est
  l'amorce phonétique du nom, pas une dose. Le mot isolé (« IBA » en prose)
  reste inchangé.
- **Garble seedé à condition de dose** : un déformation comme « faire » (=
  « fer », sulfate ferreux) n'est corrigée que si une **dose est voisine**
  (« faire 300 mg » → « fer 300 ») ; en prose le verbe reste intact.
- **Posologie directionnelle** : la preuve de posologie n'est créditée à un
  nom qu'en bon escient — un marqueur de dose placé **après** le nom ne
  suffit que si le nom est quasi-certain ou sert dans une région de liste
  confirmée. La prose « de façon régulière HS » ne transforme donc plus
  « régulière » en médicament (`régulière → REGULEX`) et le « HS » reste au
  vrai médicament qui précède. La fenêtre de dose **avant** le nom s'arrête à
  la ponctuation de phrase (« … au coucher régulièrement. Prochain point. » :
  le « coucher » d'avant le point ne crédite pas « point. »). Le gate de
  confiance mot-à-mot n'est levé que par une preuve arrière, une ancre ou une
  région confirmée — jamais par une simple dose en avant.
- **Liste anti-fantôme** : la liste pointée de l'onglet « Validation » et
  l'import ne retiennent un nom de médicament que muni d'un signal de dosage —
  posologie captée, chiffre de dose adjacent (« aspirine 80 », « calcium 500 »,
  « rivastigmine timbre 10 »), région de liste confirmée ou nom composé
  (« Vitamine D »). Un nom nu halluciné par le STT et canonisé (« diclofenac
  diethylamine » entre deux actions) sort de la liste.
- **La posologie s'aligne sur le MOT et non sur une sous-chaîne** : la
  recherche du nom dans le texte utilisé par `_dose_posology` est bornée (le
  nom doit être un mot entier). Sans cette borne, `find('air')` matchait
  « aire » dans « métastatique ganglionnaire » et alignait la posologie d'un
  autre nom sur le mauvais (« air — 2026 » inventé à partir du bilan
  « calcium normal, TSH 3.2 »), alors que « Air » est ici le « Air Canada » de
  la prose — le nom commun court résidant en base n'est alors plus un item.
- **Prose sûre : pas de suggestion pour un mot déjà correct et bien entendu**.
  Un jeton que le STT a entendu avec une confiance ≥ 0.95
  (`CONF_PROSE_SURE`), résolu **exactement** par le moteur (déjà bien écrit,
  aucune corréction à proposer), **hors** région de liste confirmée et sans
  vrai signal de posologie (« Air Canada » → pas d'item « air », « en 2024,
  Air » → pas de dose parasite) n'est pas suggéré comme médicament — c'est de
  la prose sûre que le LLM voit tel quel dans le transcrit brut. La régie
  s'applique à l'identique à l'onglet Validation et aux hints du LLM : un
  vrai médicament en liste (calcium 500 DIE, Crestor 5 mg) reste retenu même
  confiant (ancrage de région), de même qu'un vrai nom déformé (ricepte,
  ziprexa — confiance < 0.95). ⚠ Le seuil **0.95 est un critère arbitraire**
  calibré sur ~4 consultations réelles (déformé max. 0.928 lanzapine, légitime
  min. 0.952 Hydrocortisone) : à re-calibrer quand le corpus grossit
  (`CONF_PROSE_SURE` dans `app/med_grounding.py`).
- **Liste des médicaments : noms sans dose collée**. Un bigramme « nom +
  chiffre » (ex. « bisoprolol 2,5 », « calcium 500 ») n'est jamais traité
  comme un nom composé : le chiffre reste dans la **posologie** (« bisoprolol
  2,5 mg DIE »), jamais dans le nom de l'item.
- Après génération de la note, l'onglet **Validation** s'ouvre sur grand
  écran (en plus de la rubrique « Corrections » et de l'audit existants).

Les noms de la liste curatée des **médicaments courants** (ordonnance
géronto/gériatrique & ambulatoire, fichier JSON `app/common_meds.json` —
source UNIQUE, génériques — formes simples et à sel — et marques) sont les
plus dictés, donc les plus déformés par la reconnaissance vocale, et les plus
coûteux à manquer. Ils bénéficient de deux traitement privilégiés (constantes
`COMMON_*` et `SUGGEST_*` dans `app/med_grounding.py`) :

- **Réécriture inline agressive.** Au-delà du mode `inline_safe` historique
  (garbles seedés seuls), un jeton COURANT jamais déclenché est **réécrit dans
  le corps du texte** même pour une correspondance imparfaite, quand il passe
  les garde-fous suivants : longueur phonétique ≥ `COMMON_INLINE_MINLEN`,
  similarité ≥ `COMMON_INLINE_SIM`, hors `_HINTS_PROSE` (mots de prose clinique
  qui colisent : nausée→dimenhydrinate, prescription→delavirdine…), et — selon
  la confiance STT — **soit** une confiance basse (< 0.95, un garble vraisemblable :
  le STT a déformé le nom), **soit une dose réelle à proximité** (la prose ne
  porte jamais de dose, donc le courrier passera même parfaitement entendu :
  myrtazapine→mirtazapine à confiance 0.96, Dapamide→indapamide à 0.97,
  méthormine→metformin à 0.99, tous portés par une posologie). C'est la preuve
  physique qui sépare un vrai garble d'un mot de prose parfaitement entendu.
  « quetzapine »→quetiapine, « myrtazapine »→mirtazapine, « méthormine »→
  metformin, « Dapamide »→indapamide, « Hydrochlorothiadide »→
  hydrochlorothiazide. Le garde de longueur exclut des faux positifs courts
  (« six »→Lasix dans des dates « vingt-six ») que seul le plafond de confiance
  ne suffisait pas à bloquer. Sans confiance STT disponible, la réécriture
  agressive est désactivée (retombe sur la règle historique).
- **Admission en liste Validation des courants avec dose ou garble.** Un nom de
  médicament COURANT (liste curatée) — ou une résolution EXACTE avec confiance
  STT faible — est admis dans la liste Validation même nu (sans posologie captée
  ni ancre), quand il est porté par une dose voisine OU une confiance STT < 0.95
  (le STT l'a déformé). C'est ce qui sauve les listes de médicaments dictées
  **sans doses individuelles** (« il prend du Lyrica, de la trazodone, du
  tilénol… »), où l'item « fantôme » du STT canonisé serait sinon rejeté
  (anti-fantôme). La preuve physique (dose) ou le doute STT écarte la prose ;
  `_HINTS_PROSE` reste le filet final.
- **Piste SUGGESTION avec étiquette de confiance.** Toute résolution vers un
  médicament (courant **ou non**) est proposée au modèle — jamais réécrite —
  quand elle est portée par une dose voisine OU très douteuse sans dose. Chaque
  piste porte une **confiance combinée** `√(confiance STT × similarité)`
  (moyenne géométrique) rendue dans le bloc `MEDICAMENTS_PHONETIQUES`
  (ex. « confiance 0.871 ») : plus elle est basse, plus le STT hésitait et plus
  la correspondance phonétique est proche — donc plus l'orthographe est
  probablement déformée. Le modèle pondère cette étiquette avec la posologie et
  le contexte clinique. Admission en deux canaux : le **canal dose** (une
  posologie ou une FORME pharmaceutique voisine — mg, BID, « timbre »… —
  prouve qu'il s'agit d'un médicament) sauve les vrais garbles NON courants que
  l'inline ne peut pas corriger (activant→ativan, Poumadin→warfarine,
  Piclone→zopiclone, d'hertapenem→ertapenem) ; le **canal doute** (sans dose,
  confiance combinée < `SUGGEST_CONF_MAX`) ne retient que les noms nus très mal
  entendus. Mesuré sur 12 dictées réelles : ce réglage réduit de ~60 % le bruit
  de prose (les mots ordinaires résolvent vers des noms obscurs de la BDP) sans
  perdre un seul garble réel. Le bonus ne s'applique jamais aux mots de prose
  (les garde-fous `FRENCH_STOP`/`_HINTS_PROSE` subsistent).
- **Fusion des pistes partageant une même posologie** (`Matcher._fusionner_
  candidats_posologie`, en fin de `suggestions_texte`) : quand le STT éclate un
  nom unique en plusieurs jetons (« apixaban » → « Applique, ça bande »), le
  canal orthographique suggère deux médicaments distincts portés par la MÊME
  dose adjacente — le LLM verrait « Eliquis 5 mg bid, Banzel 5 mg bid » (deux
  anticoagulants pour un seul garble). Deux candidats phonetic portant la même
  `posology` (strictement identique, non vide, positions `_i` à écart ≤ 2
  jetons) sont FUSIONNÉS : le MÉDICAMENT COURANT l'emporte (sinon le score le
  plus haut), et la `name` regroupe les fragments (« Applique bande » → Eliquis
  conf 0.595). **Garde « fragment fort »** (`_FUSION_FRAG_FORT = 0.80`) : la
  fusion ne s'applique QUE si aucun des deux fragments ne colle à ≥ 0.80 — un
  fragment fort est un nom de médicament AUTONOME que le STT a presque écrit
  (« télénol » → Tylenol), et deux voisins forts à même dose sont DEUX
  médicaments légitimes dictés à la suite (« télénol, l'irrita 100 mg tid » →
  Tylenol + Lyrica, jamais fusionnés) ; un nom scindé n'a que des fragments
  faibles (apixaban 0.71/0.67). Deux médicaments légitimes à même dose mais à
  positions éloignées restent distincts (gap > 2), et les items déterministes
  ne sont jamais fusionnés.

### Règles produit 2026-09-05 : zone englobante, nombres en lettres, privilège « common med »

- **Les doses dictées EN LETTRES comptent comme preuve de dose** (`_nb_lettres`
  et `_drapeaux_dose`, cap 999) : « Synthroid, vingt-cinq microgrammes. Risée de
  renate, trente-cinq par semaine » étend la région « liste de médicaments » au
  garble multi-mots (la dictée orthographie souvent la dose). Les dates
  (« deux mille vingt-six » = 2026) et les valeurs de bilan (« Sodium cent
  quarante et un ») restent exclues : hors région confirmée, un nombre en
  lettres après un électrolyte n'est jamais crédité comme dose.
- **Règle « à sim semblable, le common med l'emporte »** (`_classer_candidats`,
  `COMMON_PRIVILEGE_GAP = 0.10`) : à moins de 0.10 de similarité du meilleur
  candidat, un médicament COURANT passe en tête — sur TOUS les chemins (rewrite
  phrase, rewrite mono-token, hints phonétiques, suggestions). Un candidat
  courant n'est donc plus rejeté parce qu'une marque de la MÊME molécule
  (ex. Q-RISEDRONATE) tombe dans l'ancien « écart d'ambiguïté ».
- **Déduplication par molécule** (`_molecule_cle`) : générique + marques du même
  principe actif ne se concurrencent pas ; le LLM reçoit les 2 meilleures
  MOLÉCULES distinctes, courant d'abord (« Risée de renate » → risedronate,
  un seul candidat — Q-risedronate est la même molécule).
- **Planchers phonétiques des courants abaissés** (0.68 → 0.62) : les hints
  faux positifs sont préférés aux courants manqués (le modèle fait le tri
  sémantique avec le contexte clinique).
- **Passe phrase multi-mots dans le canal hints** (`_phrase_candidats_multi`) :
  dans une région confirmée, une jointure ortho ≤ 3 mots + articles remonte la
  piste « Risée de renate » → **risedronate** (`source: "phonetic"`, posologie
  « 35 par semaine ») — jamais de réécriture du transcrit.
- **`suggestions_texte` utilise enfin la région** : les vrais drapeaux de dose
  (chiffres ET nombres en lettres) lui sont passés, et un courant SITUÉ dans une
  liste confirmée est suggéré même sans dose ni doute STT (canal région).
- **Posologie captée avec les nombres en lettres** : « trente-cinq par
  semaine » → « 35 par semaine » ; « par » n'est retenu que suivi d'une
  fréquence (un « … gérée par autrui … » ne devient jamais une dose).

La base BDP peut être régénérée depuis les extraits bruts (dossier
`med_grounding/` du dépôt, scripts `build_db.py` /
`seed_aliases.py` / `prune_db.py` / `ban_terms.py` / `fix_inactive_otc.py` / `prune_scope.py` /
`prune_otc.py` / `prune_generic_mfg.py` / `prune_molecule.py`) ;
ce dossier ne fait pas partie du conteneur. La base est **assainie pour le
périmètre gériatrique** : hors catalogue — vaccins (sauf Shingrix, Pneumovax
23, Prevnar, Capvaxive, Vaxneuvance, Fluzone, Fluad, Arexvy, Abrysvo),
produits de contraste et diagnostics, gaz médicaux, solutés IV/dialyse,
hygiène/cosmétique (désinfectants mains, émollients, anti-acné,
antisudorifiques, shampoings, soins dentaires, antiprurigineux OTC,
rubéfiants), anesthésiques, sirops toux/rhume OTC, décongestionnants nasaux,
suppléments/multivitamines, contraception/obstétrique/fertilité,
helminthiases, **homéopathie** et produits de santé naturels. Une liste de
sauvegarde conserve les exceptions réellement dictées en gériatrie
(diclofénac topique, Xylocaïne/lidocaïne/EMLA, Zincofax/cremes barrière,
Peridex/chlorhexidine/benzydamine, codéine/acétylcystéine, Nix-Stromectol,
Dostinex…). Les anciennes marques disparues continuent de matcher (MAXERAN,
ARICEPT, LOPRESSOR…) tant qu'elles ne sont pas dans une classe retirée. Les
marques retirées ne font que cesser d'être normalisées : le générique
correspondant reste toujours catalogué. Les **marques OTC de comptoir**
(TUMS, BILEX, DIMETAPP NIGHTTIME, « 24 HOUR ALLERGY »…) sont purgées : seules
les substances cliniquement dictables (acétaminophène, docusate,
diphénhydramine, calcium…) et une **ligne représentative par famille** (une
seule variante TYLENOL, ADVIL, GRAVOL au lieu de leurs multiples forces/parfums)
sont conservées pour l'ancrage. Les **marques de fabricants génériques**
(APO-, TEVA-, PMS-, SANDOZ-, RIVA-, VAN-, ACCEL-, PHL-, NTP-, AVA-, ACH-,
PRIVA-, BIO-, NAT-, NU-, ALTI-… soit une trentaine de préfixes :
`accel`, `ach`, `alti`, `ava`, `bio`, `gd`, `gen`, `med`, `nat`, `ntp`, `nu`,
`odan`, `phl`, `priva`, `pro`, `reddy`, `rhoxal`, `riva`, `torrent`, `van` en
plus des précédents) sont dédupliquées à **une seule par molécule**
couverte par un générique (« furosemide », pas « TEVA-FUROSEMIDE »), sans
jamais toucher les génériques ni les produits uniques (combinaisons OXYCOCET,
TECNAL). À la résolution, un préfixe reconnu est élagué dès qu'il forme une
marque de fabricant suivie d'un générique authentique (borné par token pour
ne pas tronquer les vraies marques comme AVAPRO) : « van-quetiapine » s'affiche
« quétiapine », « riva-metformin » → « metformine ».

Depuis 2026-09-05, `prune_molecule.py` pousse la refonte à l'extrême avec le
mode **`--dictable`** : la base ne retient que ce qui se dicte. Un clinicien
prononce le nom nu (« perindopril ») ou la marque (« atacand ») — jamais le
sel (« perindopril erbumine »), le nom chimique complet ni la marque
fabricant (« TEVA-CANDESARTAN »). Dès lors : les **BASE_GENERIC sont
renommés au nu** (« candesartan cilexetil » → « candesartan » — c'est ce nom
que le LLM lit), les sels/doublons FR-EN fusionnent (« metformine » et
« metformin » → une seule ligne), les **FULL_GENERIC sortent**, les **marques
fabricant sortent toutes** (simples et combinaisons), et les **copies/décor
de sel** des marques auto-nommées sortent — les variantes de libération
dictables (« Seroquel XR ») et les marques propriétaires, OTC et legacy
restent. Aucun alias STT ne disparaît, les feuilles fabricant/décor
(« teva », « fumarate ») sont purgées, et tout alias d'une ligne retirée est
remappé vers le générique nu survivant (sinon supprimé — jamais dicté).
Résultat : **11 898 → 5 977 lignes** ; les transcripts de référence et le
corpus complet rescanés ne perdent AUCUNE molécule dictée (les garbles
redondants doublant un nom correct dicté sortent, le nom correct reste).

---

### 7.10 Documents photographiés (listes, bilans, rapports)

La revue du dossier précède la consultation : plutôt que de retaper une liste
de médicaments ou de dicter un bilan, on **photographie la page**. La caméra
est dans la barre d'outils, à gauche du micro.

**Le flux.** Photographier → « Envoyer » → le modèle lit → on relit à l'écran
(une case par **ligne réconciliée** pour les médicaments, texte éditable + case
par élément pour l'historique, le laboratoire et l'imagerie) → on dicte → on
génère la note.

**Ce que la note en fait.** Un document du dossier remplit sa rubrique —
médicaments, antécédents, résultats, imagerie — et **jamais l'Impression ni le
Plan** : il décrit ce qui précède la rencontre. Une consultation ou un résumé de
séjour photographié ne fournit donc que des **antécédents** : ses diagnostics
s'écrivent au présent, datés par l'année du document, et ne deviennent
« résolus » que si la page le dit. Une liste de médicaments imprimée se **lit** :
seule la colonne « Dernière délivrance » fait date, « En att » n'est ni un
traitement courant ni un arrêt, deux lignes du même médicament n'en font qu'une,
et une ligne qui n'est plus couverte s'écrit en une phrase « Non renouvelés :
… (date) » après la liste. L'en-tête du DSQ donne le **médecin de famille et son
numéro de pratique** ; une clinique GAP imprimée en plus reste une clinique et
n'évince jamais le médecin nommé — **aucun médecin nommé**, elle remplit le champ
faute de mieux, mention « (GAP) » comprise, et le bloc le dit pour que la note ne
la présente pas comme un médecin.

**Le bilan : une liste, un jugement, pas de synthèse.** Sous
**Investigation / Laboratoires**, la note écrit une ligne par analyte **et par
date** (deux colonnes datées = deux faits) pour les analyses que le médecin
retient toujours — la même liste que le réglage **Bilan : valeurs toujours
retenues** (`labs_always_include`) — et pour les autres valeurs seulement si
l'écart à la référence pèse cliniquement (une bilirubine à 90, oui ; un TIBC à la
limite, non). Le **drapeau** du laboratoire ne verse plus rien à lui seul : il
dit qu'une valeur sort des références, pas qu'elle mérite une ligne. Une valeur
non citée est **simplement absente** : jamais « reste du bilan sans
particularité », jamais « bilan normal » — une affirmation sur ce qu'on n'a pas
relevé est une donnée fabriquée. En mode revue, tout reste affiché et la case
décide ; `labs_always_exclude` garde le dernier mot sur un analyte que le modèle
aurait jugé citable.

**La consigne des pages se règle dans le panneau — pas le statut.** Le texte
envoyé avec les pages dit **ce qui se relève et dans quelle rubrique** (médecin
de famille, antécédents, histoire sociale, bilan, imagerie) : c'est une consigne
par langue, éditable sous **Documents du dossier** (`documents_prompt_fr` /
`documents_prompt_en`, défauts dans `app/default_prompts.py`). Vidée, elle
retombe sur le texte livré ; la langue du gabarit décide de la version employée.
Le **statut** d'un document — jamais l'Impression ni le Plan, un diagnostic lu
est un problème connu et daté, l'HMA reste la rencontre du jour — n'est pas
réglable : il vit dans le paragraphe de cadrage de `app/llm.py`, et il vaut dans
les **deux** modes. Le mode sans pages (« Envoyer les pages à la note »
désactivé) envoie un bloc de texte déjà relu et garde sa propre introduction,
plus courte : les deux modes ne transportent pas le même contenu.

**Plusieurs pages, sans rouvrir la caméra.** Le bouton caméra ouvre un
**aperçu intégré** (`getUserMedia`) : un seul flux, autant de prises qu'on veut,
chacune ajoutée à la file ; une croix retire une prise pour la reprendre. La
photo est **l'image du flux à l'instant de l'appui** (canvas), confirmée par un
voile blanc. Sur Android, `ImageCapture.takePhoto()` est écarté : Chrome
reconfigure la caméra et déclenche 300 à 800 ms après l'appui, quand le
téléphone bouge déjà vers la page suivante — le 2026-11-13, 5 pages sur 10 sont
revenues filées alors que l'aperçu était net. Ailleurs (Safari 18.4+,
ordinateur), `takePhoto()` reste employé, plus défini, avec le canvas en repli.
L'aperçu est demandé en **4:3** (4032×3024), l'aspect du capteur : une page y
tient en entier, sans bandes. Le champ de fichier reste le chemin de secours et
l'import de PDF — **sans `capture`** : cet attribut ouvrait l'application caméra
du système, qui ne rend qu'une photo et redemande, sur Android, quelle
application employer à chaque fois. L'écran est maintenu allumé pendant la
prise de vue (`wakeLock`), et le flux est coupé dès que l'application passe en
arrière-plan.
Les prises restent dans le navigateur (IndexedDB) jusqu'à « Envoyer » : rien
n'est téléversé avant ce geste, et un téléphone qui s'endort ne perd rien.

**L'objectif se choisit.** Chrome sur Android expose chaque lentille arrière
comme une caméra distincte et, quand on ne demande que `facingMode:
environment`, ouvre souvent l'**ultra grand-angle** (`camera2 2`) plutôt que le
grand-angle principal (`camera2 0`) — une page y perd de sa netteté. L'aperçu
liste donc les objectifs arrière, ouvre le principal par défaut et affiche
« Objectif 1/2 » dans son en-tête : un appui passe au suivant, et le choix est
mémorisé dans le navigateur. Le bouton n'apparaît que si l'appareil expose
plusieurs objectifs arrière ; la bascule automatique est réservée aux appareils
qui numérotent leurs lentilles (`camera2 N`), donc jamais sur iOS.

**Un document, pas une photo.** Les photos d'un même envoi sont assemblées en
un **PDF multipage** (Python pur, sans dépendance ; un PDF exporté du DME passe
tel quel). Le modèle reçoit un document cohérent — ordre des pages, en-tête,
tableau qui continue — et le facture **258 jetons par page**, quel que soit le
format d'origine. Une photo envoyée seule comme image coûterait ~3 000 jetons
pour le même contenu.

**Le poids du lot se voit et se règle avant l'envoi.** Chaque photo est ramenée
à 3072 px de côté long en JPEG (0,85) par le navigateur — la résolution que le
modèle affiche pour une page. La barre des prises affiche le nombre de pages
**et le poids du lot** ; si ce poids dépasse `MAX_DOCUMENT_MB` (25 par défaut,
`/api/config` le transmet), les pages sont **réencodées une à une** avant de
partir : d'abord la qualité (0,75 puis 0,66), ensuite la résolution (2560,
2304, plancher 2048 px) — jamais l'inverse, un petit caractère de posologie se
perd plus vite en résolution qu'en compression. Un lot ordinaire garde donc
ses 3072 px à 0,85 ; un dossier de vingt pages photographié avec un capteur
récent tient sous la limite au prix d'un réencodage. Si même le plancher ne
suffit pas, le lot est **refusé avant le téléversement**, avec le nombre de
pages et le poids à retirer : le serveur répondrait de toute façon 413 après
l'attente. Une photo que le navigateur ne sait pas décoder (HEIC hors Safari,
image trop grande pour `createImageBitmap`) est convertie par un repli
`<img>` — sans lui, l'original partait tel quel et deux clichés d'un téléphone
de 48 Mpx faisaient échouer tout le lot.

**Le modèle segmente, le code vérifie.** C'est le modèle qui décide combien de
documents distincts contiennent les pages, leur type (médicaments, antécédents,
laboratoire, imagerie, autre) et les pages de chacun. En revanche la
**couverture** est vérifiée en dur : chaque page envoyée doit être rendue, lue
ou déclarée illisible. Une page manquante fait échouer l'extraction avec un
message — une page oubliée en silence serait une ligne de moins dans une liste
de médicaments. Une page **déclarée illisible** n'échoue pas, mais elle est
nommée : « Pages illisibles : 5, 6, 8 — reprenez-les », et page par page
« Page 5 — illisible » avec la raison du modèle. Sans cela, une page floue
ressemblait à une page sans contenu. Une page **lue** qui ne produit aucun
élément (continuation, doublons, page de garde) est affichée avec son type et
« (0) » — le modèle doit en donner la note — et non comme une photo ratée ;
l'alerte ambre reste réservée aux pages illisibles ou non rendues.

**Documents seuls.** Les éléments cochés dans l'onglet Documents suffisent à
« Mettre en forme » : la note peut être générée avant la dictée, à partir des
documents seuls. Le modèle ne produit alors que les rubriques qu'ils
remplissent réellement et n'invente ni motif, ni histoire, ni examen, ni plan.

**Ce que le modèle n'a pas le droit de faire.** Il transcrit, il ne conclut
pas : « 0 renouvellement » n'est pas « cessé », une date de dernière
distribution n'est pas une date d'arrêt. Le statut n'est repris que s'il est
**imprimé** sur la page. Les en-têtes administratifs (nom, NAS, adresse,
numéro de dossier) ne sont pas extraits ; un bloc que le modèle n'a pas su
classer arrive **décoché**. Les **observations** (recoupements entre documents)
ne sont produites que si un recoupement change la lecture d'un fait — le plus
souvent, aucune.

**Le préfixe du distributeur.** `APO-RAMIPRIL`, `TEVA-METFORMINE`,
`SANDOZ-ATORVASTATINE` : la ligne réconciliée porte la **molécule**
(« Ramipril 5 mg PO DIE ») ; la ligne imprimée, préfixe compris, reste le
texte verbatim de l'item — seule provenance conservée depuis que les champs
structurés ont quitté les médicaments.

**Le prescripteur de l'en-tête.** La liste imprimée porte en tête le médecin
ou la clinique (« Groupe méd. : DAIGNEAULT, Gabrielle (04965, M.D.) »). C'est
la **seule exception** à la règle des en-têtes administratifs : le nom et le
numéro de permis entrent dans `prescriber` et sont transmis à la note pour le
champ « Médecin de famille » — le nom du patient, lui, reste interdit. Une
clinique s'écrit avec la mention « (GAP) ».

**Liste réconciliée, dans le même appel.** La lecture rend aussi `med_list` :
une ligne par médicament, conditionnements de la même molécule fondus, dose
administrée (fourchettes et maximums compris), ordre du gabarit, cours terminé
replacé en fin de liste. Chaque ligne cite les `id` des items dont elle est
issue : décocher ces items dans l'onglet la retire de la note. Le texte
verbatim reste la provenance ; **aucun champ structuré n'est demandé pour les
médicaments** (les mesurer coûtait ~5 500 caractères de sortie sans que rien ne
les lise). La note reçoit ces lignes **sans libellé de catégorie** — le
regroupement appartient au gabarit. Mesuré : ~10 s pour deux pages, ~14 s pour
quatre.

**Rien ne repart en image à la génération — par défaut.** Les éléments cochés
entrent dans la note en texte, avec une consigne qui les exempte de la règle
« aucune invention » (ils ne figurent pas dans la dictée) — et un garde-fou
quand aucune dictée n'accompagne les documents. L'audit « Validation » reçoit
le même bloc, sinon il signalerait la liste du médecin comme une invention.

**Réglage « Envoyer les pages à la note »** (Gemini seulement, panneau → Note).
Au lieu du bloc de texte, les documents du dossier sont joints tels quels : le
modèle voit la mise en page — deux ordonnances du même médicament, colonne
« Dernière délivrance » — et rien n'est coché. Dans ce mode, **un document joint
suffit à générer** : « Mettre en forme » s'active sur la seule présence du
dossier, et le garde-fou serveur (ni dictée, ni audio, ni document) ne
s'applique plus. L'arbitrage se fait à la relecture de la note, et chaque
régénération renvoie les pages (~250 jetons par page).

**Le plafond est une taille, pas un nombre de pages.** Mesuré sur l'instance
(2026-12-07) : 235 pages / 48,8 Mo passent, 24 pages / 51,2 Mo sont refusées
en `400 INVALID_ARGUMENT` — le plafond réel du fournisseur est 50 Mio pour la
**requête entière** (pages + audio + consigne). Le budget est donc de 48 Mo,
**diminué de l'audio** quand la dictée part avec la note (11 Mo au plus lourd
observé). Une page coûte 258 jetons quel que soit son poids : réduire les
images ne change rien à la facture, et descendre sous 3072 px ne retire que
du détail.

**Un dossier trop lourd est rétréci, pas remplacé par du texte.** Au-delà du
budget, les pages sont **ré-encodées plus petites** par ffmpeg (déjà présent
dans l'image, aucune dépendance Python ajoutée) : paliers d'échelle et de
qualité, du plus fidèle au plus petit, jusqu'à tenir — même document, même
ordre, même nombre de pages, seulement moins de pixels. Mesuré sur un dossier
de 15 pages / 19,4 Mo : 7,1 Mo en 3,2 s au premier palier (échelle 0,8), 3,2 Mo
au dernier, et le modèle lit toujours les 15 pages. Les fichiers d'origine ne
sont pas touchés : la réduction est calculée pour l'envoi. Un PDF sans JPEG
(texte vectoriel) n'a rien à ré-encoder ; si le total reste trop lourd, la
génération est **refusée** (413, avec le poids exact) — elle ne bascule jamais
en silence sur le bloc de texte, qui ne serait pas la même note (mise en page,
doublons d'ordonnances, colonne « Dernière délivrance »).

Le mode n'est effectif que si le fournisseur actif sait lire un PDF — avec un
autre fournisseur, les pages ne partent pas et le bloc de texte relu reste la
source.

**Une ligne non délivrée n'est pas un médicament courant.** Le DSQ imprime,
pour chaque ligne, la **dernière délivrance**, le **délai**, la **quantité** et
un **statut** ; sa propre note de bas de page dit que la colonne du délai sert
à repérer les médicaments « qui pourraient ne plus être pris par l'usager ». La
lecture recopie la date (`last_fill`), le statut (`status`), la quantité
(`qty`) et les unités prises par jour (`units_per_day`) ; **le code** calcule
la couverture (quantité ÷ unités par jour) et l'écart contre la date du
document. Une ligne dont la couverture ne peut pas atteindre l'écart — deux
fois la couverture, plus un mois de marge — sort de la liste courante : la note
l'écrit en une phrase juste après la liste, avec sa date — « Non renouvelés :
cyclobenzaprine (2025-10-02), dimenhydrinate (2025-12-17) ». C'est ce qui
attrape la sertraline (11 comprimés à 1 par jour, délivrée il y a 166 jours) et
laisse passer le furosémide (7 comprimés, 7 jours). Une ligne « En att » sans
délivrance récente part dans une phrase distincte, « En attente de
délivrance » ; un cours terminé garde sa mention et sa place en fin de liste.
La date est un fait, pas une conclusion : « cessé » ne s'écrit jamais à sa
place. Dans l'onglet, la ligne porte son délai en ambre.

**Une ordonnance remplacée ne s'additionne pas.** Deux lignes de la même
molécule sont tranchées par la date de dernière délivrance : la plus récente
remplace l'autre, jamais ne s'y ajoute. Le DSQ du 2026-11-09 portait un
furosémide 20 mg délivré le 09/11 et un « ½ comprimé en plus du 20 mg » délivré
le 2025-11-30 : la dose du jour est 20 mg, pas 30. Quand le modèle transforme
la vieille ligne en « terminé le » que le document n'imprime pas, le code la
retire — même molécule, ligne marquée terminée, délivrance plus ancienne.

**Deux listes : fusionnées à l'import.** Quand un second document porte une
liste de médicaments (le DSQ et la liste du séjour en cours), une passe de
fusion choisit la liste **la plus récente** — la date du document tranche, pas
son titre — et écrit les écarts en prose (ajouté, cessé, dose changée). Le
résultat est stocké sur la consultation (`med_merged_json`) et recalculé à
chaque lecture ou suppression de document ; la note ne reçoit qu'une liste,
suivie des divergences. Sous deux listes, rien n'est fusionné.

**Ce que le document EST.** Chaque document reçoit un `role` (DSQ, séjour en
cours, ordonnance active, profil pharmacologique, consultation, résumé de
sortie, bilan, imagerie) et sa `date`. Seuls les rôles qui font foi sur les
médicaments produisent une liste : une consultation ou un résumé de sortie
n'en donne aucune, et ses médicaments restent des items décochés — ce ne sont
pas des sources de vérité. Dans une consultation ou un résumé de sortie, les
diagnostics de l'impression deviennent des antécédents.

**Le médecin de famille, une seule fois.** La fusion résout un seul médecin de
famille pour la consultation : un médecin nommé l'emporte sur une clinique
« (GAP) », un champ « MDF : » explicite l'emporte sur l'en-tête du DSQ, et à
rang égal le document le plus récent tranche. Le DSQ reste la réponse usuelle,
mais un médecin privé nommé dans une vieille consultation n'est plus effacé
par un DSQ qui n'imprime qu'une clinique.

**… et lu sur la page, pas dans la lecture.** En mode « Envoyer les pages à la
note », le médecin de famille est lu sur l'**en-tête imprimé** de la page : la
consigne le demande, sans transporter aucune valeur. La note ne dépend donc pas
de la passe de lecture des documents — celle-ci peut n'avoir jamais tourné,
avoir échoué ou avoir laissé l'en-tête de côté, et le champ du gabarit restait
vide. La consigne ne nomme aucun libellé d'exemple (un exemple est une donnée
que le modèle peut recopier) : elle désigne le champ par sa fonction et laisse
le gabarit en porter le nom. Quand la dictée nomme explicitement un autre
médecin de famille, la dictée l'emporte — un seul nom. En mode texte (pages non
envoyées), le médecin connu de la lecture accompagne le bloc de documents :
là, ce bloc est la lecture elle-même.

**Le statut des documents se règle dans la consigne système, une fois.**
Lorsqu'elle est écrite pour une dictée seule, la règle de la dernière passe —
« un élément qui ne figure pas dans la dictée est retiré » — fait de chaque
fait venu des pages une invention à retirer, et le message utilisateur devait
le démentir à chaque bloc. Quand des pages accompagnent la requête, la
consigne système porte donc un dernier paragraphe qui délimite son champ : les
documents du dossier sont des sources, et la règle s'entend de la dictée **et**
des documents. C'est ce qui a permis de ramener le bloc des pages de 3 090 à
2 016 caractères (message utilisateur : 8 905 → 7 831). La règle de dose y est
énoncée une fois : la dose écrite est celle **prise** à chaque administration —
la fraction ou le nombre pris multiplie la force du comprimé, les unités prises
ensemble s'additionnent, et la posologie imprimée fait foi sur la dose comme sur
la voie.

**Rétention.** Les documents s'effacent avec le brouillon — suppression
manuelle et purge de rétention, fichiers compris ; un nettoyage des fichiers
sans ligne correspondante tourne à chaque purge. `DOCUMENTS_DIR` (défaut
`/data/documents`, à laisser sous `/data`) et `MAX_DOCUMENT_MB` (défaut 25).

**Lignes de médicaments : écrites par le modèle, non retouchées.** Un scan de
liste n'est pas recopié : le modèle rend la ligne finale, dans la convention de
la note — `PEG 3350 17g po die`, `Acétaminophène 650mg po q6h prn`,
`Trazodone 25-50mg po hs` — et elle s'affiche **telle quelle**, éditable. La
dose est celle ADMINISTRÉE par prise (« 2 comprimés de 325 mg » → 650mg,
« 1/2 à 1 comprimé de 50 mg » → 25-50mg), pas la force du comprimé. La ligne
imprimée reste accessible en infobulle (`fields.as_printed`).

L'application **ne vérifie ni ne réécrit** ces lignes : une couche de contrôle
(moule, table de fréquences, composition de repli, arithmétique) a existé puis
a été retirée — elle a remplacé une ligne juste par une ligne fausse en
refusant un intervalle (`25-50mg`). Le texte reste éditable et **le médecin est
le validateur**. Seule information conservée : les pages que le modèle n'a pas
rendues sont signalées dans l'en-tête du document.

**Tout n'entre pas.** Une note de consultation ne recopie pas un panneau de
trente analytes. Chaque valeur de bilan reçoit une `pertinence` du modèle
(`pertinent`, `anormal`, `routine`) et seule la partie pertinente est cochée
d'avance. Deux réglages du panneau disent vos habitudes de lecture, une fois
pour toutes : **« Bilan : valeurs toujours retenues »** (par défaut GB, Hb,
VGM, plaquettes, sodium, potassium, créatinine, calcium, albumine, TSH, B12,
syphilis, VIH) et **« valeurs à ne jamais retenir »**. Elles passent avant le
jugement du modèle ; un drapeau imprimé par le laboratoire (H, L, ↓…) force
l'inclusion dans tous les cas. Rien n'est perdu : ce qui est décoché reste
affiché et se coche d'un clic, avec « Tout cocher » par document et un
compteur « N/M dans la note ». Pour l'imagerie, la **conclusion** entre et le
corps du rapport accompagne décoché.

**Vitesse et justesse.** La lecture emploie le **modèle de lecture** du panneau
(« Modèle de lecture des documents », `gemini_model_fast`, vide =
`gemini-2.5-pro`) : ~16 s pour une liste d'une page, ~24 s pour un dossier de
trois à quatre pages. Le modèle principal rédige toujours la note. Lire n'est
pas transcrire : fondre les conditionnements, calculer la dose administrée et
comparer les dates de « Dernière délivrance » demandent du jugement. Mesuré sur
des DSQ réels, 2.5-pro applique le remplacement (un seul AAS, un seul
citalopram) et lit « ½ comprimé 2 fois par jour » comme 12,5 mg, là où
2.5-flash conserve les doublons et double la dose. Le document est enregistré
avant d'être lu : l'onglet s'ouvre tout de suite et le toast « Lecture des
documents en cours… » suit l'appel.

**Limites assumées.** Le fournisseur de modèle doit savoir lire un document :
Gemini (Vertex) oui ; les autres sont refusés avec un message explicite plutôt
que silencieusement ignorés. L'écriture manuscrite est hors périmètre — la
reconnaître serait une devinette déguisée en transcription, et le mode d'échec
est le mauvais médicament.

## 8. Mise à jour

Le code est **inclus dans l'image**, republiée à chaque changement. Seuls
`./data` et `./secrets` sont des volumes.

```bash
docker compose pull
docker compose up -d

# Modification du seul .env, sans nouvelle image :
docker compose up -d
```

> **Machine de référence (`/opt/dictai`)** : la pile y monte le code du dépôt
> en lecture seule (`/home/opc/ConsultAI/app` → `/app/app`, ainsi que
> `CHANGELOG.md` — voir `docker-compose.yml`). Le conteneur tourne donc
> directement la source, sans attendre l'image de la CI. Avant le
> redéploiement, régénérer la feuille de style Tailwind (artefact de build
> absent du dépôt) puis recréer le conteneur :
>
> ```bash
> cd /home/opc/ConsultAI
> [ -d node_modules ] || npm ci
> node_modules/.bin/tailwindcss -i app/static/tailwind-src.css -o app/static/tailwind.css --minify
> cd /opt/dictai
> sudo docker compose pull consultai
> sudo docker compose up -d --force-recreate consultai
> ```

Le schéma de la base est migré automatiquement au démarrage : colonnes ajoutées,
gabarits protégés rafraîchis, gabarits livrés obsolètes retirés. Les journaux
l'indiquent ligne par ligne.

---

## 9. Sauvegarde

Deux niveaux se complètent :

**1. Sauvegarde intégrée, depuis le panneau (onglet Sauvegarde).** Exports
à la demande, rotation automatique (`backup_retention_count`, défaut 7) et
restauration. Les archives sont **sanitisées** : ni audio, ni données cliniques
(config, comptes, gabarits et statistiques seulement). Conséquence assumée :
une restauration ne ramène pas les données patient — l'audio existant est
laissé intact (voir § 11.2).

**2. Sauvegarde à chaud de la base, côté serveur.** Tout tient dans `./data` :
base SQLite, audio conservé, dictées en cours.

```bash
# Sauvegarde à chaud, sûre pendant l'utilisation (mode WAL)
docker compose exec consultai python -c \
  "import sqlite3; s=sqlite3.connect('/data/consultai.db'); \
   d=sqlite3.connect('/data/sauvegarde.db'); s.backup(d); d.close(); s.close()"
```

Incluez `/volume1/docker/ConsultAI/data` dans Hyper Backup.

> **N'incluez jamais `./secrets` ni `.env` dans une sauvegarde non chiffrée** :
> ils contiennent les clés d'API et `SESSION_SECRET`.

---

## 10. Dépannage

### Connexion

| Symptôme | Cause et correctif |
|---|---|
| La page de connexion revient en boucle, ou « témoin de session absent » | Le proxy retire l'en-tête `Cookie`. **Désactivez son authentification** sur cette ressource (§ 4). |
| Tout le monde est déconnecté à chaque redémarrage | `SESSION_SECRET` est vide. Fixez-la. |
| « Adresse de retour refusée par le fournisseur » | `OIDC_REDIRECT_URI` ne correspond pas, au caractère près, à ce qui est déclaré chez le fournisseur. |
| « Le compte … n'est pas autorisé » | `ALLOW_SIGNUP=false` et le compte n'existe pas. Créez-le ou activez l'inscription. |
| La déconnexion ne revient pas à l'application | Le fournisseur exige `id_token_hint`, capté à la connexion. Reconnectez-vous une fois après une mise à jour. Certains fournisseurs demandent aussi que `BASE_URL` soit déclarée comme adresse de retour de déconnexion. |
| Après migration, les brouillons ont disparu | Le nom d'usager retenu diffère de l'ancien propriétaire. **Réglages → Comptes** affiche le nombre de consultations par compte ; la colonne `owner` de `consultations` est la clé. |
| Plus aucun administrateur | `AUTH_DISABLED=true`, réparer, remettre à `false` (§ 5). |

### Démarrage

| Symptôme | Cause et correctif |
|---|---|
| `unable to open database file` | `APP_UID`/`APP_GID` ne correspondent pas au propriétaire de `./data` (§ 2.1). |
| **Bad Gateway** au proxy | `BIND_ADDRESS` n'est pas joignable depuis le proxy. Testez `curl -m5 http://<hôte>:8787/healthz` depuis la machine du proxy. |
| `Le modèle « … » est introuvable` | Panneau → **Modèles disponibles**, puis reportez un identifiant de la liste. |

### Dictée

| Symptôme | Cause et correctif |
|---|---|
| Le bouton micro ne fait rien | `getUserMedia` exige HTTPS. Passez par l'adresse publique. |
| Micro refusé dans l'app installée sur iPhone | Bogue de certaines versions d'iOS en mode écran d'accueil. Dictez depuis Safari. |
| « Installer » n'apparaît pas | Exige HTTPS et, sur iOS, Safari. Vérifiez que `/static/manifest.webmanifest` et `/sw.js` répondent 200 sans authentification. |
| L'interface ne se met pas à jour sur mobile | Service worker en cache : la version suit celle de l'application (§ 7.6), elle se purge au redéploiement. |
| L'enregistrement s'arrête écran éteint | Verrou d'écran non supporté. Gardez l'application au premier plan. |
| Erreur 413 sur un long enregistrement | Augmentez la taille de corps autorisée au proxy. |
| « Enregistrement trop long pour un envoi direct » | Au-delà de ~55 min. Configurez `STT_GCS_BUCKET` ou dictez en plusieurs parties. |
| La note est coupée à la fin | Augmentez `GEMINI_MAX_OUTPUT_TOKENS` ; l'interface le signale. Malgré son nom, ce plafond vaut pour les sept fournisseurs, et chacun a sa propre limite — l'application ramène la valeur sous celle du fournisseur retenu. Cohere (famille command-a) et le point de terminaison personnalisé raisonnent : leur budget de sortie propre (32000 / 32768 jetons, relance automatique doublée) évite la note vide « raisonnement saturant ». |
| Acronymes mal transcrits | Ajoutez-les au **Vocabulaire additionnel** du gabarit. |
| Dictée transcrite dans la mauvaise langue | Choisissez le gabarit de la bonne langue : l'application propose de retranscrire l'enregistrement (§ 7.5). Sans enregistrement conservé, elle refuse — il n'y a plus de source. |
| **Panneaux Dictée et Note** ou ligne de « Mes brouillons » en **vert clair** | Note **réellement vide** : ni audio, ni document, ni texte. Les deux panneaux se teintent dès « + nouvelle » (sur mobile un seul est visible, et « Dictée » s'ouvre par défaut) ; un brouillon n'existe en base qu'au premier contenu, donc il n'apparaît pas encore dans la liste. Le vert s'efface au premier fragment. Dans la liste, « Abandonnée » reste en rouge pâle. |
| Tranches retardées avec Cohere | Limite de 5 req/min atteinte. Changez de service (§ 7.2). |
| Navigateur fermé en plein enregistrement | La dictée n'est pas perdue : l'audio est rattaché au brouillon (marqué **« Abandonnée »** en rouge pâle) et peut encore servir à générer la note — notamment avec un fournisseur en **audio direct**. Un toast vous y renvoie au chargement, tant que le brouillon existe. Le brouillon suit la rétention globale (§ 7.1). Les dictées de moins de 10 s sont supprimées. Une dictée simplement en pause n'est jamais marquée. |

### Diagnostic

```bash
docker compose logs -f consultai
curl -s http://127.0.0.1:8787/healthz
```

Dans la console du navigateur, `consultaiDiag()` explique pourquoi l'installation
PWA échoue.

---

## 11. Confidentialité

Cette application manipule des renseignements de santé. Les points suivants ne
sont pas des recommandations de style.

### 11.1 Chaque implantation exige une ÉFVP

L'application traite des renseignements personnels et de santé au sens de la
*Loi sur la protection des renseignements personnels dans le secteur privé*
(RLRQ, c. P-39.1), modifiée par la **Loi 25** : l'article 3.3 impose de réaliser
une **évaluation des facteurs relatifs à la vie privée (ÉFVP)** pour tout
système d'information qui traite de tels renseignements. L'ÉFVP est propre à
**chaque implantation** — responsable désigné, usagers, fournisseurs STT/LLM
retenus, régions de traitement, mesures de sécurité — et ne se recopie pas d'un
déploiement à l'autre. Elle doit être réévaluée à chaque changement de
fournisseur, de plateforme ou d'usagers. Un modèle complet figure dans
[`EFVP.md`](EFVP.md) ; servez-vous-en comme point de départ, puis adaptez-le à
votre contexte avant toute utilisation clinique réelle.

### 11.2 Données et fournisseurs

* ⚠️ **Les enregistrements audio sont conservés** avec leur brouillon, sous
  `AUDIO_DIR`. C'est la donnée la plus sensible produite : la voix du patient,
  non anonymisable. Elle disparaît quand le brouillon est supprimé — fichier
  compris — et automatiquement au-delà de la rétention configurée
  (`consultation_retention_hours`, défaut **12 h**, réglable au panneau).
* 🆔 **L'identité du patient n'est pas collectée** : le nom et le numéro de
  dossier ne sont ni saisis ni stockés (dénominalisation). Les notes générées
  sont dénominalisées ; l'identification se rattache au versement au dossier,
  hors de l'application.
* 🩺 **Ce n'est pas un « scribe IA »** : l'application n'est pas faite pour
  enregistrer une conversation entre un médecin et ses patients — c'est un outil
  de dictée post-consultation utilisé par le clinicien seul (voir la politique
  de confidentialité).
* 💾 **Les sauvegardes sont sanitisées** : les archives ZIP ne contiennent ni
  audio ni données cliniques (config, comptes, gabarits, statistiques
  seulement). Une restauration ne ramène donc pas les données patient.
* Pendant la dictée, deux copies temporaires existent, effacées à la conclusion :
  sur le serveur sous `DICTATION_DIR` (purgée selon la rétention commune
  `consultation_retention_hours` si la dictée n'est jamais conclue), et dans le
  navigateur (IndexedDB) pour rejouer un envoi raté.
* Transcriptions et notes sont stockées **en clair** dans SQLite. Placez `./data`
  sur un partage chiffré si votre analyse de risque l'exige.
* Le service vocal **et** le fournisseur de modèle traitent des renseignements de
  santé. Le panneau permet de changer l'un ou l'autre en deux clics : **chaque
  changement est une décision de conformité**, pas un réglage. Faites valider les
  fournisseurs, signez les ententes, et privilégiez Vertex AI en région
  `northamerica-northeast1` — le seul choix de la liste qui garde le traitement
  au Québec.
* La note générée doit **toujours** être relue par le clinicien avant d'être
  versée au dossier.

### Résidence des données — les deux trajets se décident séparément

Piège facile à manquer : **Vertex AI ne couvre que le trajet texte**. Conclure
« tout reste au Québec » parce que le modèle de langage est sur Vertex est faux
si le service vocal, lui, est resté ailleurs. Ce sont deux décisions distinctes :

| Trajet | Donnée | Destination | Résidence |
|---|---|---|---|
| Reconnaissance vocale | **audio du patient** | selon `stt_provider` | à vérifier |
| Modèle de langage | transcription | Vertex `northamerica-northeast1` | Québec |

L'audio brut est la plus identifiante des deux : la voix elle-même, les personnes
présentes dans la pièce, les propos incidents qui n'atteignent jamais la
transcription.

Un trajet supplémentaire évite la transcription séparée : les modèles
**multimodaux** (Gemini, Qwen Omni, point de terminaison personnalisé,
OpenRouter) peuvent recevoir **l'audio directement** (option propre à chaque
fournisseur dans le panneau). Dans ce cas le service vocal n'est pas appelé
(`stt_provider` inactif) et toute la résidence se décide du côté du fournisseur
de modèle — ce qui peut ramener le trajet audio au même endroit que le texte.
⚠️ **OpenRouter est un service cloud** (traite hors du Québec) : toute bascule
vers lui — note directe comme STT — est une décision de conformité à part,
comme n'importe quel fournisseur hébergé.

> **« Conserver une transcription pendant l'enregistrement »** (activable avec
> l'audio direct) : la reconnaissance vocale continue de tourner à l'écran **et**
> la transcription accompagnée la note en **guide** — l'audio reste la source
> autoritaire, le texte sert de filet anti-omission (éléments dictés oubliés
> d'un audio seul). Désactivé (défaut) : aucun appel vocal pendant
> l'enregistrement, la note vient de l'audio seul.
>
> **Partout où l'audio est envoyé avec la transcription** (« Joindre aussi
> l'audio », mode guide, contournement), **l'audio fait foi** : il corrige un
> terme mal transcrit et récupère ce que la transcription aurait omis ; un
> élément porté par la transcription seule mais que l'audio ne confirme pas est
> signalé « à confirmer » en Corrections et éléments à valider.

Vérification en une commande — ce qui est **réellement** en service, et non ce que
dit le `.env` (le panneau le surcharge) :

```bash
docker exec consultai python3 -c "from app import llm, runtime_config; from app.config import settings; \
print('vertex:', settings.gemini_use_vertex, '| llm:', llm.active_provider(), '| stt:', runtime_config.value('stt_provider'))"
```

> ⚠️ `gemini_use_vertex` n'est vrai que si `GEMINI_API_KEY` est **vide** *et*
> `GOOGLE_CLOUD_PROJECT` renseignée. Une clé oubliée fait retomber silencieusement
> sur l'API grand public, hors région — sans aucun message.

**Décision de ce déploiement (2026-08-14)** : modèle de langage sur Vertex AI à
Montréal (`gemini-3.5-flash`), et **audio envoyé directement à Gemini** (Vertex AI, `northamerica-northeast1`)
— le seul choix qui garde **les deux trajets** au Québec, couvert par l'addendum
de politique cloud de Google consenti pour les renseignements de santé. Le
service de transcription par défaut est un **Whisper local** (`speaches`,
faster-whisper, interne au réseau Docker) : l'audio n'y quitte jamais la
machine. Aucun envoi vers un service STT hébergé hors de la VM. À réévaluer à
chaque bascule de fournisseur (la précédente décision, du 2026-07-31, misait sur
AssemblyAI aux États-Unis et a été abandonnée au profit du trajet local +
Vertex).

### Fonctionnement sans CDN (facultatif)

L'interface charge Tailwind, `marked` et `DOMPurify` depuis un CDN public — aucune
donnée clinique n'y transite. Pour une autonomie complète :

```bash
mkdir -p app/static/vendor && cd app/static/vendor
curl -LO https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js
curl -LO https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js
curl -Lo tailwind.js "https://cdn.tailwindcss.com?plugins=forms,typography"
```

Remplacez les trois `<script src="https://…">` d'`app/templates/index.html` par
`/static/vendor/…`, reconstruisez. Le service worker purge alors son cache à la
prochaine version (la sienne suit celle de l'application, § 7.6).

---

## 12. Redéployer ailleurs

Aucun clonage nécessaire (§2) : redéployer, c'est reconstituer trois éléments
qui vivent délibérément hors de l'image, à côté de `docker-compose.yml`.

| Élément | À reconstituer |
|---|---|
| `.env` | Depuis `.env.example`. Toutes les clés y sont vides. |
| `secrets/gcp-sa.json` | Seulement si vous utilisez Google. |
| `./data` | Créé vide au premier démarrage ; le schéma se migre seul. |

Conservez `.env` et la clé de service dans un gestionnaire de mots de passe :
rien dans l'image ne peut les reconstituer.

Sur un hôte non Synology, deux réglages méritent un second regard :
`APP_UID`/`APP_GID` (le contournement d'ACL Synology n'a plus d'objet — les
défauts de l'image, 1000:1000, conviennent) et `BIND_ADDRESS` + la règle de
pare-feu du § 4.

Le code source complet (pour l'audit, la contribution, ou reconstruire
soi-même l'image) est sur
[github.com/varialflip/ConsultAI](https://github.com/varialflip/ConsultAI).

> **Branche `selfhosted` (instance de test)** : le dépôt porte aussi une
> branche `selfhosted` qui alimente l'instance de test `test.dictai.ca`
> (miroir de `app.dictai.ca`). Elle vit dans un git worktree dédié
> (`/home/opc/ConsultAI-selfhosted`) monté dans le conteneur `consultai-test`
> de la pile de production. Configuration, compte OIDC et redéploiement :
> `/opt/dictai/AGENTS.md`.

### Structure du dépôt

```
app/
├── main.py               API FastAPI et routes
├── auth.py               session, identité, permissions
├── oidc.py               flux OpenID Connect (mono ou double fournisseur)
├── users.py              comptes, groupes, règles d'entrée
├── preferences.py        préférences par usager (langue)
├── config.py             lecture et validation du .env
├── runtime_config.py     réglages du panneau (base de données)
├── database.py           schéma SQLite et migrations
├── default_templates.py  les quatre gabarits livrés (verrouillés)
├── default_prompts.py    consignes générales fr / en
├── dictation.py          dictée par tranches
├── audio_cache.py        cache de l'audio préparé pour la génération
├── live.py               synchronisation en direct (SSE) entre appareils
├── stt.py                transcodage, découpage, services vocaux
├── llm.py                consignes et appel du modèle (audio direct possible)
├── recordings.py         audio attaché aux brouillons
├── backup.py             sauvegardes sanitisées et rotation
├── pricing.py            tarifs des fournisseurs
├── usage.py              statistiques et coûts
├── scheduler.py          tâches quotidiennes (purge, sauvegarde, statistiques)
├── changelog.py          nouveautés des 7 derniers jours (page de connexion)
├── i18n.py               textes de l'interface (fr / en)
├── templates/index.html  interface et feuille de style d'impression
├── templates/login.html  page de connexion (version + nouveautés)
└── static/app.js         logique du navigateur
```
