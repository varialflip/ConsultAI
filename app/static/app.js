/* =============================================================================
 * ConsultAI — logique de l'interface
 * =============================================================================
 * Aucune dépendance de compilation : JavaScript natif, chargé directement par
 * le navigateur. Trois bibliothèques externes seulement (Tailwind, marked,
 * DOMPurify), toutes chargées dans index.html.
 *
 * Organisation du fichier :
 *   1. Utilitaires (DOM, réseau, notifications)
 *   2. État applicatif
 *   3. Gabarits (chargement + menu déroulant)
 *   4. Enregistrement audio (MediaRecorder, téléversement par fragments)
 *   5. Transcription et mise en forme
 *   6. Rendu Markdown, sauvegarde automatique
 *   7. Export (copier, PDF)
 *   8. Modales (gabarits, brouillons)
 *   9. Initialisation
 * ========================================================================== */

(function () {
  'use strict';

  /* =========================================================================
   * 0. TRADUCTION
   * ======================================================================
   * La langue et le catalogue complet sont inclus dans la page par le serveur
   * (voir window.CONSULTAI dans index.html). Rien n'est chargé par le réseau :
   * l'interface doit pouvoir écrire du texte à sa première ligne de code, et
   * un aller-retour de plus l'afficherait un instant en clés brutes.
   *
   * Le code et ses commentaires restent en français — ils s'adressent à qui
   * maintient l'application. Seul ce que l'usager lit est traduit.
   * ====================================================================== */

  const LANG = (window.CONSULTAI && window.CONSULTAI.lang) || 'fr';
  const CATALOG = (window.CONSULTAI && window.CONSULTAI.i18n) || {};

  /** Étiquette de région pour toLocaleString : dates et heures suivent la langue. */
  const LOCALE = LANG === 'en' ? 'en-CA' : 'fr-CA';

  /**
   * Texte traduit, champs entre accolades remplis.
   *
   * Une clé absente est renvoyée telle quelle plutôt que de lever : un libellé
   * qui s'affiche en clair est un défaut visible et réparable ; une exception
   * au milieu d'un rendu laisse un écran à moitié construit.
   */
  function T(key, fields) {
    const texte = CATALOG[key];
    if (texte === undefined) return key;
    if (!fields) return texte;
    return texte.replace(/\{(\w+)\}/g, (motif, nom) =>
      Object.prototype.hasOwnProperty.call(fields, nom) ? String(fields[nom]) : motif);
  }

  /* =========================================================================
   * 1. UTILITAIRES
   * ====================================================================== */

  const $ = (id) => document.getElementById(id);

  /**
   * Renvoie la valeur résolue d'une variable CSS personnalisée, utile pour
   * les couleurs qui dépendent du thème (toile, …). La fonction lit le
   * ``<html>`` (où les variables sont définies via ``data-theme``) et non un
   * élément arbitraire, pour que le résultat soit le même partout.
   */
  const accentColor = (prop) =>
    getComputedStyle(document.documentElement).getPropertyValue(prop).trim();

  /** Échappe le HTML avant insertion dans le DOM (contenu saisi par l'usager). */
  function esc(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  }

  /**
   * Titres et abréviations françaises courantes en consultation, à ne pas
   * confondre avec une fin de phrase — « Dr. » suivi d'un nom propre est le
   * cas le plus fréquent, de loin, dans une dictée médicale. Liste courte et
   * volontairement incomplète : le but est de couvrir le cas courant, pas de
   * remplacer un véritable découpeur de phrases.
   */
  const SENTENCE_ABBREVIATIONS = '(?:Dr|Dre|Drs|M|Mr|Mme|Mlle|Me|Pr|St|Ste)';
  const SENTENCE_SPLIT_RE = new RegExp(
    `(?<!\\b${SENTENCE_ABBREVIATIONS}\\.)(?<=[.!?])\\s+`,
  );

  /**
   * Une phrase par ligne : plus facile à relire pendant une dictée longue
   * qu'un seul bloc continu. Découpe après un signe de fin de phrase suivi
   * d'une espace, sauf immédiatement après un titre courant (voir
   * SENTENCE_ABBREVIATIONS) — imparfait sur les abréviations qui n'y figurent
   * pas, mais une dictée médicale ponctue rarement au milieu d'une autre
   * abréviation de façon à tromper cette heuristique.
   *
   * Reformate le texte ENTIER à chaque appel plutôt que la seule tranche
   * fraîche : les fragments transcrits n'ont aucune raison de tomber sur une
   * frontière de phrase (une phrase peut s'étaler sur deux tranches), seul
   * le texte au complet permet de retrouver les vraies frontières.
   * Idempotent : reformater un texte déjà mis en forme ne change rien
   * d'autre que la normalisation des espaces entre phrases.
   */
  function formatSentences(text) {
    return (text || '')
      .split(SENTENCE_SPLIT_RE)
      .map((phrase) => phrase.trim())
      .filter(Boolean)
      .join('\n');
  }

  /**
   * Glissé latéral pour fermer un toast (mobile surtout — la souris fonctionne
   * aussi via les événements pointeur). La croix gère son propre clic : le
   * glissé ne la concerne pas. ``pan-y`` laisse le défilement vertical au
   * navigateur, seul l'axe horizontal nous revient.
   *
   * ``suspend``/``resume`` suspendent le compte à rebours pendant le glissé —
   * disparaître sous le doigt serait pire qu'une notification qui s'attarde —
   * et le relancent après un relâché sans dépassement.
   */
  function attachSwipeDismiss(el, dismiss, suspend, resume) {
    let swipeX = null;
    el.style.touchAction = 'pan-y';
    el.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button')) return;
      swipeX = ev.clientX;
      suspend();
      el.setPointerCapture(ev.pointerId);
    });
    el.addEventListener('pointermove', (ev) => {
      if (swipeX === null) return;
      const dx = ev.clientX - swipeX;
      el.style.transition = 'none';
      el.style.transform = `translateX(${dx}px)`;
      el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 160));
    });
    el.addEventListener('pointerup', (ev) => {
      if (swipeX === null) return;
      const dx = ev.clientX - swipeX;
      swipeX = null;
      if (Math.abs(dx) > 64) {
        dismiss(Math.sign(dx) * el.offsetWidth * 1.2);
      } else {
        // Retour élastique, puis un sursis avant l'auto-fermeture.
        el.style.transition = 'transform 150ms ease-out, opacity 150ms ease-out';
        el.style.transform = '';
        el.style.opacity = '';
        resume();
      }
    });
    el.addEventListener('pointercancel', () => {
      if (swipeX === null) return;
      swipeX = null;
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
      resume();
    });
  }

  /** Notification éphémère en bas à droite. */
  /**
   * Retourne un ``{ dismiss }`` : nécessaire pour un toast « en cours »
   * (durée volontairement longue, en attendant qu'une opération se termine),
   * qu'il faut pouvoir retirer DÈS que le résultat arrive plutôt que le
   * laisser courir jusqu'à sa propre échéance — voir runRetranscription.
   *
   * Le toast se ferme aussi à la main : croix en regard, ou glissé latéral
   * (le glissé suit le doigt, relâché au-delà de 64 px il emporte le toast).
   * Le compte à rebours est suspendu pendant le glissé — disparaître sous le
   * doigt serait pire qu'une notification qui s'attarde.
   */
  function toast(message, type = 'info', durationMs = 4500, singleLine = false) {
    const palette = {
      info: 'toast-accent',
      success: 'toast-accent',
      warning: 'toast-accent',
      error: 'bg-red-700',
    };
    const el = document.createElement('div');
    el.className = `${palette[type] || palette.info} text-white text-sm pl-4 pr-2 py-2 rounded-lg
                    shadow-lg max-w-md transition-opacity duration-300 flex items-center gap-2`;
    const text = document.createElement('span');
    // ``singleLine`` : le message tient sur une ligne, tronqué par des points
    // de suspension (ex. « Brouillon chargé », dont le titre peut être long).
    // Sur mobile, ``toast-msg`` force de toute façon une ligne unique (CSS de
    // #toastZone) — voir index.html.
    text.className = `toast-msg flex-1 min-w-0${singleLine ? ' truncate' : ''}`;
    text.textContent = message;
    text.title = singleLine ? message : '';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'shrink-0 -mr-1 p-1 rounded text-white/70 hover:text-white';
    close.setAttribute('aria-label', T('toast.dismiss'));
    close.innerHTML = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
      + ' stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    el.append(text, close);
    $('toastZone').appendChild(el);

    let dismissed = false;
    let timer;
    const dismiss = (slideX) => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timer);
      if (slideX) {
        el.style.transition = 'transform 200ms ease-in, opacity 200ms ease-in';
        el.style.transform = `translateX(${slideX}px)`;
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 220);
      } else {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 320);
      }
    };
    // ``durationMs <= 0`` rend le toast persistant : il ne part que par la
    // croix, le glissé ou un dismiss() explicite (voir showProgressToast).
    timer = durationMs > 0 ? setTimeout(dismiss, durationMs) : null;
    close.addEventListener('click', () => dismiss());
    // Glissé pour fermer. Le compte à rebours est suspendu pendant le glissé
    // et relancé après un relâché sans dépassement (voir attachSwipeDismiss).
    attachSwipeDismiss(
      el, dismiss,
      () => clearTimeout(timer),
      () => { timer = setTimeout(() => dismiss(), 3000); },
    );
    return { dismiss: () => dismiss() };
  }

  /**
   * Variante de toast() porteuse d'un bouton d'action, pour une notification
   * qui propose de FAIRE quelque chose plutôt que de seulement informer (par
   * exemple : suivre une dictée commencée sur un autre appareil). Même
   * fermeture que toast() — croix ou glissé latéral.
   *
   * ``durationMs = 0`` rend le toast persistant : il ne part que par la croix,
   * le glissé ou le bouton d'action. Une invitation manquée parce qu'on
   * regardait ailleurs pendant 12 s ne doit pas exiger un rechargement de
   * page pour réapparaître.
   */
  function toastWithAction(message, actionLabel, onAction, durationMs = 12000) {
    const el = document.createElement('div');
    el.className = 'toast-accent text-white text-sm pl-4 pr-2 py-2 rounded-lg shadow-lg max-w-md '
      + 'transition-opacity duration-300 flex items-center gap-2';
    const text = document.createElement('span');
    text.className = 'toast-msg flex-1 min-w-0';
    text.textContent = message;
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'shrink-0 px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-medium';
    action.textContent = actionLabel;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'shrink-0 -mr-1 p-1 rounded text-white/70 hover:text-white';
    close.setAttribute('aria-label', T('toast.dismiss'));
    close.innerHTML = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
      + ' stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    el.append(text, action, close);
    $('toastZone').appendChild(el);

    let dismissed = false;
    let timer;
    const dismiss = (slideX) => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timer);
      if (slideX) {
        el.style.transition = 'transform 200ms ease-in, opacity 200ms ease-in';
        el.style.transform = `translateX(${slideX}px)`;
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 220);
      } else {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 320);
      }
    };
    timer = durationMs > 0 ? setTimeout(dismiss, durationMs) : null;
    close.addEventListener('click', () => dismiss());
    action.addEventListener('click', () => { dismiss(); onAction(); });
    // Même fermeture que les autres toasts : croix, ou glissé latéral.
    attachSwipeDismiss(
      el, dismiss,
      () => clearTimeout(timer),
      () => { timer = setTimeout(() => dismiss(), 3000); },
    );
  }

  /**
   * État « génération en cours » — la note arrive en direct dans l'aperçu,
   * donc pas de voile plein écran : on fond le texte en gris pâle
   * (`.gen-pane`) et on affiche le toast de progression unifié. Le libellé
   * défile à travers les PHASES successives : « Préparation… » (clic →
   * requête prête, ``generateNote`` passe à « Envoi au modèle… » juste avant
   * le POST), « Traitement en cours… » dès que le serveur a fini d'envoyer la
   * requête au fournisseur (évènement ``generation_started``, sinon au
   * premier ``generation_thought``), « La note se génère… » dès le premier
   * morceau ``generation_chunk``, puis « Validation en cours… » à la fin de
   * la génération quand le contrôle « Validation » est actif.
   *
   * Le toast n'est retiré par ``setGenerating(false)`` que si aucune
   * vérification n'est encore en cours : pendant la phase « Validation », il
   * reste affiché et partira quand le ``verification_result`` arrivera (ou au
   * filet de 180 s).
   */
  function setGenerating(active) {
    $('previewPane').classList.toggle('gen-pane', active);
    $('markdownEditor').classList.toggle('gen-pane', active);
    if (active) {
      state.genStarted = false;
      showProgressToast(T('generate.preparing'));
    } else if (progressToast && !secondPassRunning) {
      progressToast.dismiss();
      progressToast = null;
    }
  }

  /**
   * Appel API centralisé.
   * Traduit les erreurs HTTP en exceptions porteuses du message renvoyé par
   * FastAPI (champ « detail »), déjà rédigé en français.
   */
  async function api(path, options = {}) {
    const config = Object.assign({ headers: {} }, options);
    if (config.body && !(config.body instanceof FormData)) {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(config.body);
    }
    // Permet au flux SSE (voir connectLiveEvents) de reconnaître les
    // écritures faites par CET onglet et de ne pas se les appliquer à
    // lui-même une seconde fois.
    config.headers['X-ConsultAI-Tab'] = state.tabId;

    let response;
    try {
      response = await fetch(path, config);
    } catch (err) {
      // Une annulation volontaire (AbortController.abort()) n'est pas une
      // panne réseau : on laisse l'appelant la distinguer par son nom plutôt
      // que de la maquiller en « injoignable », ce qui afficherait un toast
      // d'erreur pour une requête supplantée intentionnellement.
      if (err.name === 'AbortError') throw err;
      throw new Error(T('net.unreachable'));
    }

    if (response.status === 204) return null;

    const isJson = (response.headers.get('content-type') || '').includes('application/json');
    const payload = isJson ? await response.json().catch(() => null) : null;

    if (!response.ok) {
      const detail = (payload && payload.detail) || T('net.http_error', { status: response.status });
      const erreur = new Error(detail);
      // Le statut et le numéro attendu doivent survivre jusqu'à l'appelant :
      // c'est ce qui permet à la file de dictée de se RECALER sur un 409 au
      // lieu de réessayer le même fragment indéfiniment (voir pumpQueue).
      erreur.status = response.status;
      // Number(null) vaut 0 : sans ce garde, toute erreur sans en-tête
      // annoncerait « le serveur attend le fragment 0 ».
      const entete = response.headers.get('X-Expected-Seq');
      if (entete !== null && entete.trim() !== '' && Number.isFinite(Number(entete))) {
        erreur.expectedSeq = Number(entete);
      }
      throw erreur;
    }
    return payload;
  }

  /** Retarde l'exécution : évite d'envoyer une requête à chaque frappe. */
  function debounce(fn, delay) {
    let handle = null;
    return function (...args) {
      clearTimeout(handle);
      handle = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const m = String(Math.floor(seconds / 60)).padStart(2, '0');
    const s = String(Math.floor(seconds % 60)).padStart(2, '0');
    return `${m}:${s}`;
  }

  /**
   * Nom du mois en toutes lettres (« août » → « Août »), dans la langue de
   * l'interface : le navigateur connaît les noms, inutile de les traduire
   * dans i18n.py. Sert à « Mon usage » et au récapitulatif des statistiques.
   */
  function monthName(year, month) {
    const nom = new Date(year, month - 1).toLocaleString(LOCALE, { month: 'long' });
    return nom.charAt(0).toUpperCase() + nom.slice(1);
  }


  function formatDateTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString(LOCALE, {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit',
      });
    } catch (_) {
      return iso;
    }
  }

  function formatTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  /** Abréviations de mois courtes, alignées sur l'usage français (« 8 aoû. »,
   * « 11 déc. 2025 ») et anglais (« 8 Aug. », « 11 Dec. 2025 »). */
  const MONTH_SHORT = LANG === 'en'
    ? ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.']
    : ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'aoû.', 'sept.', 'oct.', 'nov.', 'déc.'];

  /** Date courte de la liste des sauvegardes : heure seule si aujourd'hui,
   * « 8 aoû. » sinon, et « 11 déc. 2025 » si l'année n'est pas celle en cours. */
  function formatBackupDate(iso) {
    if (!iso) return '';
    try {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      if (localDayKey(iso) === localDayKey(new Date().toISOString())) {
        return formatTime(iso);
      }
      let out = `${date.getDate()} ${MONTH_SHORT[date.getMonth()]}`;
      if (date.getFullYear() !== new Date().getFullYear()) {
        out += ` ${date.getFullYear()}`;
      }
      return out;
    } catch (_) {
      return iso;
    }
  }

  /** Clé de regroupement AAAA-MM-JJ dans le fuseau local, et non en UTC. */
  function localDayKey(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  /** « Aujourd'hui », « Hier », sinon « mercredi 29 juillet 2026 ». */
  function formatDayHeading(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return T('drafts.unknown_date');

    const today = localDayKey(new Date().toISOString());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    const key = localDayKey(iso);
    if (key === today) return T('drafts.today');
    if (key === localDayKey(yesterday.toISOString())) return T('drafts.yesterday');

    const label = date.toLocaleDateString(LOCALE, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  /* =========================================================================
   * 2. ÉTAT APPLICATIF
   * ====================================================================== */

  // Requêtes en cours, une par type d'appel : permettent à un nouveau clic
  // d'annuler le précédent plutôt que de laisser les deux courir en
  // parallèle contre un point de terminaison lent, où celui qui finit en
  // dernier écraserait silencieusement l'autre en base (voir les gardes
  // ``_generation_guard``/``_retranscribe_guard``/``_transcribe_guard`` côté
  // serveur, qui appliquent la même règle si l'annulation côté navigateur
  // n'empêche pas le thread abandonné de répondre quand même). Hors de
  // ``state`` volontairement : ce n'est pas une donnée du brouillon,
  // seulement la mécanique d'annulation d'une requête réseau.
  let pendingGenerate = null;
  let pendingRetranscribe = null;
  let pendingTranscribe = null;

  // Toast de progression d'une opération en cours (génération, transcription,
  // retranscription, fin de dictée, reprise, upload) : un seul à la fois.
  // ``null`` hors de toute opération longue. Génération et transcription
  // changent de message/état au fil des événements SSE (« generation_chunk »,
  // « generation_started », « transcription_progress »).
  let progressToast = null;

  // État du rendu en continu de la génération (hors ``state`` : ce n'est pas
  // une donnée du brouillon, seulement l'accumulation des morceaux du flux
  // pour l'affichage). ``genText`` est le texte brut reçu (cible), ``genShown``
  // le texte actuellement affiché, qui LE SUIT avec un léger retard : une
  // boucle requestAnimationFrame le dévoile par petits incréments, ce qui
  // reproduit visuellement un flux « token par token » quelle que soit la
  // taille des morceaux émis par le modèle (voir genRevealFrame/applyGenShown).
  // ``genSeq`` numérote les morceaux (détection des trous).
  let genText = '';
  let genSeq = 0;
  let genShown = '';
  let genRaf = null;
  let lastGenRender = 0;
  // Phase « raisonnement du modèle » : le thinking défile dans la même
  // fenêtre que la note, puis est effacé dès le premier morceau de texte.
  // ``genTextStarted`` verrouille la bascule : dès que le texte de la note a
  // commencé, toute pensée en retard est ignorée (elle ne réapparaît plus).
  let genThoughtPhase = false;
  let genTextStarted = false;

  // Jeton d'une génération lancée sur un AUTRE appareil et suivie ici
  // (« suiveur ») : tant qu'il est posé, les ``generation_chunk`` /
  // ``generation_thought`` portant ce jeton sont appliqués à la note affichée,
  // comme le ferait l'onglet émetteur. ``null`` hors de tout suivi. L'émetteur
  // n'utilise jamais ce jeton (il passe par ``pendingGenerate`` /
  // ``state.generationToken``) ; un clic « Mettre en forme » local le retire
  // avant de lancer sa propre génération.
  let followerGenToken = null;
  // Consultation sur laquelle porte le suivi (égale à ``state.consultationId``
  // à l'armement) : si l'usager change de consultation pendant le suivi, on
  // referme la machinerie plutôt que de laisser un toast/spinner sans fin.
  let followerGenConsultationId = null;
  // Filet du suivi : arrête le toast/spinner si la génération étrangère ne
  // se conclut jamais (flux SSE coupé). Remis à zéro à chaque événement et à
  // la fin (``generated`` / audit).
  let followerGenTimer = null;

  // Révélation progressive de la TRANSCRIPTION — même mécanique que la note
  // (voir createTextReveal). ``committedText`` est la base AUTORITAIRE du
  // texte committé, jamais la valeur live de la boîte : pendant une
  // révélation en cours celle-ci ne contient qu'un préfixe, et en repartir
  // perdrait la queue non dévoilée. Le serveur écrit de toute façon la
  // version durable (scheduleSave ignore raw_transcript pendant la dictée).
  let committedText = '';
  //: Texte présent avant la première dictée (brouillon rouvert, import…).
  //: La transcription affichée est reconstruite dans l'ordre :
  //: ``transcriptBase`` puis les passages, chacun avec ses parts.
  let transcriptBase = '';
  //: Passages de dictée, dans l'ordre de création. Chaque passage porte ses
  //: ``parts`` ; les passages clos restent ici pour que l'ordre du transcript
  //: ne dépende pas de l'ordre d'arrivée des réponses du serveur.
  let transcriptPassages = [];
  //: Registre des corrections termiques (gériatriques) pour le
  //: surlignage du transcrit : liste {garble, correct, confidence}.
  //: Alimenté par les événements ``med_grounding`` / ``med_grounding_result``
  //: (champ ``geriatric``) et ``transcript_correct``.
  let transcriptCorrections = [];
  const transcriptReveal = createTextReveal((shown) => {
    const box = $('transcript');
    if (!box) return;
    box.value = shown;
    renderTranscriptHtml(shown);
    scrollTranscriptToBottom();
    // La boîte ne contient qu'un préfixe pendant le dévoilement : il faut
    // garder hasUnsavedChanges() cohérent, sans quoi la modale de conflit
    // bloquerait la mise à jour en direct suivante (la transcription est
    // écrite par le serveur, jamais par ce préfixe).
    state.lastSavedSnapshot = workspaceSnapshot();
  });

  /**
   * Réinitialise la révélation quand la transcription est réécrite en bloc
   * (retranscription, ouverture d'un brouillon, reprise, brouillon neuf) :
   * la boîte devient la nouvelle base ``committedText``, sans dévoilement.
   */
  function resetTranscriptReveal() {
    transcriptReveal.reset();
    committedText = $('transcript').value;
    renderTranscriptHtml(committedText);
    // Le texte est remplacé en bloc (retranscription, ouverture, reprise) :
    // la base repart de ce contenu et aucun passage n'est encore rattaché.
    transcriptBase = committedText;
    transcriptPassages = [];
  }

  /**
   * Reconstruit ``committedText`` depuis la base et les passages, puis
   * réaffiche. Le petit flash signale le « le texte se corrige par l'arrière ».
   */
  function rebuildCommittedText({ pulse = false } = {}) {
    const pieces = [];
    if (transcriptBase) pieces.push(transcriptBase);
    // Fenêtre glissante : le provisoire du passage ACTIF s'affiche À LA SUITE
    // de ses parts — mais seulement quand ce passage est en tête de file.
    // Derrière un passage encore en cours de transcription, son texte live
    // arriverait avant celui du passage précédent : on le masque, le statut
    // dit qu'il attend.
    const head = !pipeline.queue.length && !pipeline.failed;
    for (const passage of transcriptPassages) {
      if (passage.parts && passage.parts.length) pieces.push(...passage.parts);
      if (passage === dictation && dictation.active && head && dictation.windowText) {
        pieces.push(dictation.windowText);
      }
    }
    committedText = formatSentences(pieces.join(' ').replace(/\s+/g, ' '));
    transcriptReveal.set(committedText);
    if (pulse) flashElement('transcript');
  }

  /**
   * Applique une correction par l'arrière du transcript (SSE ``transcript_correct``).
   * Le serveur envoie la liste complète et AUTORITATIVE des parts du passage
   * concerné : on remplace ses parts, puis on reconstruit le transcript dans
   * l'ordre des passages.
   */
  function applyTranscriptCorrection(payload) {
    if (!payload || !Array.isArray(payload.parts)) return;
    const passage = transcriptPassages.find(
      (p) => p.sessionId && p.sessionId === payload.session_id,
    );
    if (passage) {
      passage.parts = payload.parts.slice();
      if (Array.isArray(payload.corrections)) {
        transcriptCorrections = payload.corrections.slice();
      }
      rebuildCommittedText({ pulse: true });
      updateActionButtons();
      return;
    }
    // Session inconnue (autre onglet, passage déjà détaché) : si aucun
    // passage n'est suivi ici, on peut repartir de la liste autoritative.
    // Sinon on l'ignore pour ne pas effacer les passages de cet onglet.
    if (!transcriptPassages.length) {
      transcriptBase = payload.parts.join(' ');
      if (Array.isArray(payload.corrections)) {
        transcriptCorrections = payload.corrections.slice();
      }
      rebuildCommittedText({ pulse: true });
      updateActionButtons();
    }
  }

  /* --- Miroir HTML du transcrit : corrections surlignées + rollover -----*
   * Le transcrit est un <textarea readonly> (jamais édité) ; il ne peut pas
   * rendre de styles. ``#transcriptHtml`` le surimprime : mêmes métriques,
   * text-transparent, les termes corrigés en <span> italique-souligné avec
   * une info-bulle « [garble] → [correction] (confiance) » au survol.
   * ---------------------------------------------------------------------- */

  function renderTranscriptHtml(text) {
    const el = $('transcriptHtml');
    if (!el) return;
    el.textContent = text || '';               // pas d'HTML injecté : purge
    if (!(text || '').trim() || !transcriptCorrections.length) return;
    // Phase 1 — repérer toutes les cibles (casse insensible) sur le texte BRUT,
    // du plus long au plus court, en évitant les chevauchements : une cible
    // n'est jamais enchâssée dans une autre déjà marquée.
    const marquees = [];
    const occupe = (s, e) => marquees.some(([ms, me]) => s < me && ms < e);
    // Frappe-moi seulement un MOT : ni lettre/chiffre ni apostrophe/tiret collé
    // ne peuvent border la cible (« SMAF » dans « ISO-SMAF » n'est pas une
    // cible, « xmmsy » non plus).
    const estLettre = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch);
    const bordeMot = (pos) => {
      const c = text[pos];
      if (!c) return false;
      if (estLettre(c)) return true;
      if ((c === '-' || c === "'") && pos + 1 < text.length) {
        return estLettre(text[pos + 1]);
      }
      return false;
    };
    const ordonnees = [...transcriptCorrections]
      .filter((c) => c && c.correct)
      .sort((a, b) => (b.garble || b.correct).length - (a.garble || a.correct).length);
    for (const c of ordonnees) {
      const tok = c.garble || c.correct;
      if (!tok) continue;
      const re = new RegExp(escapeRegExp(tok), 'giu');
      for (const m of text.matchAll(re)) {
        const s = m.index, e = m.index + m[0].length;
        if (bordeMot(s - 1) || bordeMot(e)) continue;
        if (!occupe(s, e)) {
          marquees.push([s, e, c]);
        }
      }
    }
    // Phase 2 — émission : echappe chaque tranche de texte et enveloppe les
    // cibles dans un span portant l'info-bulle.
    marquees.sort((a, b) => a[0] - b[0]);
    let html = '';
    let pos = 0;
    for (const [s, e, c] of marquees) {
      html += esc(text.slice(pos, s));
      const matched = esc(text.slice(s, e));
      const garble = esc(c.garble || '');
      const correct = esc(c.correct);
      const conf = c.confidence !== undefined && c.confidence !== null ? esc(c.confidence) : '';
      const poso = c.posology ? esc(c.posology) : '';
      const src = c.source ? escAttr(c.source) : '';
      html += `<span class="term-corr" ` +
        `data-garble="${escAttr(garble)}" ` +
        `data-correct="${escAttr(correct)}" ` +
        `data-conf="${escAttr(conf)}" ` +
        `data-poso="${escAttr(poso)}" ` +
        `data-source="${src}">${matched}</span>`;
      pos = e;
    }
    html += esc(text.slice(pos));
    el.innerHTML = html;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function syncTranscriptScroll() {
    const box = $('transcript');
    const el = $('transcriptHtml');
    if (!box || !el) return;
    // Deux surfaces superposées : le textarea (scrollbar native, transparent)
    // et le miroir HTML (surface visible). On aligne leurs scrollTop en
    // évitant les boucles (garde par dernier scroll).
    if (Math.abs(el.scrollTop - box.scrollTop) > 1) {
      el.scrollTop = box.scrollTop;
    }
  }

  function showTranscriptTooltip(el) {
    const tip = $('transcriptTooltip');
    if (!tip) return;
    const garble = el.dataset.garble || '';
    const correct = el.dataset.correct || '';
    const conf = el.dataset.conf || '';
    const poso = el.dataset.poso || '';
    const source = el.dataset.source || '';
    // Médicament correctement transcrit (garble == correct) : inutile de
    // répéter « quétiapine → quétiapine » ; on montre le nom + infos.
    const memGarble = garble.toLowerCase() === correct.toLowerCase() ? '' : garble;
    let s = memGarble ? `<i>${memGarble}</i> → <b>${correct}</b>` : `<b>${correct}</b>`;
    // Médicament : posologie et « à confirmer » pour les pistes phonétiques.
    if (source === 'phonetic') {
      s += ` <span class="text-slate-500">${poso}</span>`;
      s += ` <span class="text-slate-400">(à confirmer)</span>`;
    } else if (poso) {
      s += ` <span class="text-slate-500">${poso}</span>`;
    }
    // Confiance : score (%) pour les médicaments, valeur combinée pour les
    // hints gériatriques.
    if (conf) {
      const suffixe = source === 'geriatric' ? '' : ' %';
      s += ` <span class="text-slate-400">(${conf}${suffixe})</span>`;
    }
    tip.innerHTML = s;
    tip.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    tip.style.left = Math.min(r.left, window.innerWidth - 280) + 'px';
    tip.style.top = (r.top - tip.offsetHeight - 6) + 'px';
  }

  function hideTranscriptTooltip() {
    const tip = $('transcriptTooltip');
    if (tip) tip.classList.add('hidden');
  }

  /**
   * Registre unifié des cibles à surligner dans le transcrit : termes
   * gériatriques (``geriatric``) + MÉDICAMENTS (``items``, tous, que leur nom
   * soit déjà bien transcrit ou non). Chaque entrée porte ``garble`` (ce qui
   * figure réellement dans le texte), ``correct`` (forme canonique) et la
   * confiance/posologie pour l'info-bulle.
   */
  function buildTranscriptCorrections(geriatric, items) {
    const out = [];
    if (Array.isArray(geriatric)) {
      for (const g of geriatric) {
        if (g && g.correct) {
          out.push({
            garble: g.garble || g.correct,
            correct: g.correct,
            confidence: g.confidence,
            source: 'geriatric',
          });
        }
      }
    }
    if (Array.isArray(items)) {
      for (const it of items) {
        if (!it) continue;
        const name = it.name || it.base || '';
        if (!name) continue;
        // Forme dictée d'origine : le garble (ou le nom, s'il n'y en a pas).
        const garble = it.garble || it.name || name;
        // Forme CANONIQUE — MÊME logique que l'onglet Validation
        // (renderMedItems) : une piste phonétique est montrée sous sa MARQUE
        // (« cinémette » → SINEMET via le brand), un item déterministe sous
        // son nom.
        const correct = medCible(it) || name;
        const score = typeof it.score === 'number' ? `${it.score}` : '';
        const base = { correct, confidence: score,
          posology: it.posology || '', source: it.source || '' };
        // Le médicament a été DÉFORMÉ : on marque la forme fautive (garble) ET
        // la forme canonique si le texte la contient (ex. « rispiridone » ET
        // « risperidone »). Sinon un seul marquage de la forme canonique.
        if (garble && garble.toLowerCase() !== correct.toLowerCase()) {
          out.push({ ...base, garble });
          if (correct.toLowerCase() !== name.toLowerCase()) {
            out.push({ ...base, garble: correct });
          }
        } else {
          out.push({ ...base, garble: correct });
        }
      }
    }
    return out;
  }

  /**
   * Nom canonique affichable d'un item médicament — MÊME règle que
   * ``renderMedItems`` (Validation) : piste phonétique → marque
   * (``titleBrand``) ; sinon le nom (ou la base).
   */
  function medCible(it) {
    if (!it) return '';
    if (!it.source) return it.name || it.base || '';
    return it.brand ? titleBrand(it.brand)
      : (it.base || it.name || '').toLowerCase();
  }

  /**
   * Capitalise chaque mot d'un nom de MARQUE sorti tout-en-majuscules de la
   * base (``TRESIBA`` → ``Tresiba``) ; un mot déjà « consumer-styled »
   * (``Eliquis``) est laissé tel quel. Équivalent JS de ``title_brand`` du
   * moteur de grounding.
   */
  function titleBrand(s) {
    return String(s).split(' ').map((w) =>
      w && w === w.toUpperCase()
        ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
        : w
    ).join(' ');
  }

  /**
   * Liste pointée des médicaments normalisés : alimente l'onglet
   * « Validation » (``#secondPassMeds``). La correction elle-même est
   * appliquée INLINE dans le texte de la dictée (le serveur normalise les
   * parts) — aucune liste séparée n'est affichée sous le transcrit.
   * ``items`` = [{name, posology, ...}], ``geriatric`` = candidats du module
   * à part (voir ``geriatric_terms``) : suggestions phonétiques {garble,
   * correct, confidence} à valider, réunies dans leur propre rubrique.
   */
   function renderMedItems(items, geriatric) {
     const liste = items && Array.isArray(items) ? items : [];
     state.medItems = liste;
     const geriatriques = Array.isArray(geriatric) ? geriatric : [];
     state.geriatricItems = geriatriques;

     // --- Onglet Validation (liste pointée, en markdown, PUCE DE LISTE) ---
     const vueValidation = $('secondPassMeds');
     if (vueValidation) {
       const lignes = [];
       if (liste.length) {
         // Tri par confiance décroissante (score = similarité 0-100).
         const sorted = [...liste].sort((a, b) => (b.score || 0) - (a.score || 0));
         lignes.push(`## ${T('medgrounding.title')}`);
         for (const item of sorted) {
           // Nom corrigé : marque en capitale initiale, générique en minuscules.
           // Les items déterministes (``source`` absent) portent déjà leur nom
           // canonique tel quel.
           const cible = !item.source ? item.name
             : item.brand ? titleBrand(item.brand)
               : (item.base || item.name).toLowerCase();
           // Forme dicTÉE d'origine : quand la correction inline a été appliquée
           // (« ketapine » → quétiapine), on montre le garble en italique plutôt
           // que deux fois le nom corrigé.
           const dicté = item.garble || item.name;
           const dose = item.posology ? ` ${item.posology}` : '';
           const tag = item.source === 'phonetic'
               ? ` ${T('medgrounding.confirm')}` : '';
           lignes.push(`- _${dicté}_ → **${cible}**${dose} _(${item.score}%${tag})_`);
         }
       }
       // Suggestions phonétiques gériatriques (MMSE, MoCA, ISO-SMAF…) : seuls
       // les candidats FLous (avec ``confidence``) sont à valider ici — les
       // réécritures inline sûres sont déjà dans le texte du transcrit.
       const aValider = geriatriques.filter((g) => g && g.garble && g.correct
         && typeof g.confidence === 'number');
       if (aValider.length) {
         lignes.push(`## ${T('geriatric.title')}`);
         const flushSorted = [...aValider]
           .sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
         for (const g of flushSorted) {
           // Confiance combinée 0-1 → % (plus élevée = correction plus sûre).
           const pct = Math.round((g.confidence || 0) * 100);
           const tag = ` ${T('medgrounding.confirm')}`;
           lignes.push(`- _${g.garble}_ → **${g.correct}** _(${pct}%${tag})_`);
         }
       }
       if (lignes.length) {
         vueValidation.innerHTML = markdownToHtml(lignes.join('\n'));
         vueValidation.classList.remove('hidden');
        } else {
          vueValidation.classList.add('hidden');
        }
      }
    }

   /** Affiche ou efface la carte « Zone médicaments (LLM) » dans l'onglet
    *  Validation. ``region`` = null/undefined pour effacer. */
   function renderMedRegion(region) {
     state.medRegion = region || null;
     const container = $('secondPassMedRegion');
     if (!container) return;
     container.innerHTML = '';
     if (!region || !region.region_text) {
       container.classList.add('hidden');
       return;
     }
     const card = document.createElement('div');
     card.className = 'rounded-lg border border-violet-200 bg-violet-50 p-3 mb-3';
     const title = document.createElement('div');
     title.className = 'text-xs font-semibold text-violet-600 uppercase tracking-wide mb-1';
     title.textContent = T('validation.med_region') || 'Zone médicaments (LLM)';
     const text = document.createElement('div');
     text.className = 'text-sm text-violet-900 leading-relaxed';
     text.textContent = region.region_text;
     const meta = document.createElement('div');
     meta.className = 'text-xs text-violet-400 mt-1';
     const parts = [];
     if (region.model) parts.push(region.model.split('/').pop());
     if (region.time_s) parts.push(region.time_s.toFixed(2) + 's');
     if (region.token_start != null) parts.push('tokens ' + region.token_start + '–' + region.token_end);
     meta.textContent = parts.join(' · ');
     card.appendChild(title);
     card.appendChild(text);
     card.appendChild(meta);
     container.appendChild(card);
     container.classList.remove('hidden');
   }

   const state = {
    templates: [],
    isTemplateAdmin: true,
    //: Nom d'utilisateur courant, lu dans /api/config — sert à reconnaître
    //: ses gabarits personnels (``owner``) parmi la liste des gabarits.
    username: '',
    // Identifiant propre à CET onglet, régénéré à chaque chargement — sert
    // uniquement à reconnaître ses propres écritures dans le flux SSE
    // (voir connectLiveEvents) pour ne pas se les appliquer à soi-même.
    tabId: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()),
    consultationId: null,   // brouillon courant en base
    //: Documents du brouillon, tels que renvoyés par l'API (extraction
    //: comprise). La note de génération ne lit que les éléments cochés.
    documents: [],
    documentsBusy: false,
    //: Limite d'un envoi de documents, lue dans /api/config (Mo). Le lot est
    //: resserré sous cette limite avant de partir — voir sendPendingDocuments.
    documentsLimitMb: 25,
    extractingId: null,
    recording: false,
    paused: false,
    //: Pause en cours de clôture (arrêt local du MediaRecorder) : le bouton
    //: principal reste désactivé le temps de récupérer le dernier fragment.
    stopping: false,
    //: Démarrage en cours (autorisation micro, ouverture de session).
    starting: false,
    //: Génération « Mettre en forme » en cours — le bouton principal est
    //: désactivé, seul « Mettre en forme » reste actionnable (régénérer).
    generating: false,
    //: Import d'un fichier audio ou retranscription en cours — une opération
    //: qui écrit la transcription et bloque l'enregistrement.
    importing: false,
    //: Horodatage de la pause, pour clore le passage même si le minuteur a
    //: été étranglé par un onglet en arrière-plan.
    pausedAt: 0,
    recordedSeconds: 0,
    //: Somme des durées des enregistrements déjà rattachés au brouillon.
    recordingsSeconds: 0,
    lastSavedSnapshot: '',
    // Nombre d'enregistrements conservés pour ce brouillon — décide si
    // « Retranscrire » a quelque chose à renvoyer au service vocal (voir
    // updateActionButtons()). Mis à jour uniquement par renderRecordings().
    recordingsCount: 0,
    // Dernière note réellement générée (pas éditée) pour ce brouillon : sert
    // à savoir, avant une régénération, s'il y a une modification à perdre.
    lastGeneratedMarkdown: '',
    // Texte de l'éditeur au moment où la génération a démarré : si elle échoue
    // en cours de route (le flux a déjà rempli l'éditeur de texte partiel), on
    // restaure ce contenu — on ne laisse jamais un brouillon écrasé par un
    // texte inachevé.
    preGenerateMarkdown: '',
    preGenerateCorrections: '',
    // Jeton de corrélation de LA génération en cours dans CET onglet : les
    // évènements ``generation_chunk`` qui ne le portent pas (flux supplanté,
    // autre onglet) sont ignorés. Voir _generate_and_publish côté serveur.
    generationToken: null,
    // Langue dans laquelle l'audio a réellement été reconnu — pas celle du
    // gabarit courant. C'est l'écart entre les deux qui déclenche la
    // proposition de retranscription (voir maybeOfferRetranscription).
    transcriptLanguage: '',
    editingMarkdown: false,
    mobilePane: 'dictee',   // panneau visible sur petit écran
    // Le fournisseur actif contourne-t-il le STT (audio envoyé seul) ? Lu
    // depuis /api/config (voir refreshClientConfig) — decide si « Générer »
    // peut s'activer sans transcription, voir updateActionButtons().
    llmBypassStt: false,
    llmBypassSttKeepTranscript: false,
    // « Envoyer les pages à la note » : un document joint suffit à générer,
    // rien n'est coché — voir documentsReady(). Effectif seulement quand le
    // fournisseur sait lire les pages (le serveur le décide).
    llmNotePages: false,
    // « Validation » : préférence usager (serveur), capacité du fournisseur.
    secondPass: false,
    verificationCapable: true,
    // « Correction des médicaments » : réglage admin global + liste pointée.
    medGroundingOn: false,
    medItems: [],
    // Suggestions phonétiques gériatriques (MMSE, MoCA, ISO-SMAF…) à valider,
    // montrées dans l'onglet Validation à côté des médicaments.
    geriatricItems: [],
    // Indisponibilité du service STT (service vocal non joignable) : la dictée
    // enregistre toujours, mais on prévient l'utilisateur immédiatement.
    sttClosed: false,
    // Toast « brouillon abandonné » montré pendant CETTE page : remontré à
    // chaque chargement tant qu'un brouillon « abandonnée » existe (voir
    // refreshAbandonedState). Les annonces en direct (SSE) se dédupliquent
    // séparément, par consultation — voir onSyncConsultationAbandoned.
    abandonedToastShown: false,
    abandonedToasts: new Set(),
  };

  // Objets liés à l'enregistrement, regroupés pour un nettoyage simple.
  const recorder = {
    mediaRecorder: null,
    stream: null,
    timerHandle: null,
    audioContext: null,
    analyser: null,
    animationHandle: null,
    mimeType: '',
    wakeLock: null,
    //: Vrai quand la piste micro a été reprise par le système (iOS en pause +
    //: changement d'application). L'interface le dit, l'audio déjà reçu n'est
    //: pas perdu.
    microPerche: false,
  };

  /**
   * Un passage de dictée, côté transport.
   *
   * Chaque passage possède sa propre session serveur et sa propre file de
   * fragments. Un passage clos est finalisé en arrière-plan, dans l'ordre,
   * pendant que le suivant peut déjà être enregistré.
   */
  function newPassage() {
    return {
      localId: null,        // clé de la copie locale (IndexedDB)
      sessionId: null,      // session côté serveur, null tant qu'il est local
      consultationId: null,
      seq: 0,               // numéro du prochain fragment à produire
      queue: [],            // fragments en attente d'accusé de réception
      sending: false,
      failures: 0,
      retryHandle: null,
      pollHandle: null,
      active: false,
      parts: [],            // tranches confirmées de CE passage
      windowText: '',       // fenêtre glissante : texte provisoire (révisable)
      status: 'idle',       // idle | recording | closing | queued | uploading | failed | done
      error: '',
      mimeType: '',
      startedAt: 0,
      closedAt: 0,
      livePromise: null,    // création de session live en cours
    };
  }

  /** Passage en cours d'enregistrement (ou en pause dans sa fenêtre de grâce). */
  let dictation = newPassage();

  /**
   * File des passages clos à transcrire, dans l'ordre. Un seul worker à la
   * fois : le serveur ajoute le texte au brouillon dans l'ordre où les
   * sessions sont traitées, donc on ne lance jamais deux passages ensemble.
   */
  const pipeline = {
    queue: [],
    failed: null,
    promise: null,
    running: false,
  };

  /** Durée de la fenêtre de grâce après une pause avant de clore le passage. */
  const PASSAGE_GRACE_MS = 3000;
  let pauseTimer = null;
  let closePromise = null;
  let generationRun = 0;

  /** Cadences réglées par le serveur (/api/config), avec des valeurs de repli. */
  const dictationConfig = { chunkSeconds: 5, segmentSeconds: 10 };

  /**
   * Temps réel de la dictée (réglages serveur, repli sûr = off).
   * ``realtimeMode`` : 'off' | 'vad' | 'sse' (mode EFFECTIF, validé serveur).
   * Les seuils VAD ne pilotent jamais l'enregistrement (l'audio reste
   * complet) : ils décident seulement quand signaler une fin d'énoncé.
   */
  const VAD_THRESHOLDS = { low: 0.04, medium: 0.08, high: 0.14 };

  /** Le point de rupture « lg » de Tailwind, seuil du double panneau. */
  const isMobileLayout = () => window.matchMedia('(max-width: 1023px)').matches;

  /** L'application tourne-t-elle installée sur l'écran d'accueil ? */
  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  /* =========================================================================
   * 3. GABARITS — chargement et menu déroulant
   * ====================================================================== */

  async function loadTemplates(preselectId) {
    const data = await api('/api/templates');
    state.templates = data.templates || [];

    const select = $('templateSelect');
    const previous = preselectId || select.value || localStorage.getItem('consultai.lastTemplate');

    select.innerHTML = '';
    if (!state.templates.length) {
      select.innerHTML = `<option value="">${esc(T('tpl.none_option'))}</option>`;
      updateTemplateDescription();
      return;
    }

    state.templates.forEach((tpl) => {
      const option = document.createElement('option');
      option.value = tpl.id;
      option.textContent = tpl.name;
      select.appendChild(option);
    });

    // Restaure le dernier gabarit utilisé s'il existe toujours.
    if (previous && state.templates.some((t) => String(t.id) === String(previous))) {
      select.value = String(previous);
    }
    updateTemplateDescription();
  }

  function currentTemplate() {
    const id = $('templateSelect').value;
    return state.templates.find((t) => String(t.id) === String(id)) || null;
  }

  function updateTemplateDescription() {
    const tpl = currentTemplate();
    const desc = $('templateDescription');
    desc.textContent = tpl ? (tpl.description || '') : '';
    desc.classList.toggle('hidden', !desc.textContent);
    if (tpl) localStorage.setItem('consultai.lastTemplate', String(tpl.id));
  }

  /**
   * Nom lisible d'une langue, lu dans le sélecteur des gabarits — lui-même
   * rempli par le serveur depuis i18n.LANGUAGES. Évite de tenir une seconde
   * liste ici, qui divergerait le jour où une langue s'ajoute.
   */
  function languageName(code) {
    const option = document.querySelector(`#tplLanguage option[value="${code}"]`);
    return option ? option.textContent.trim() : (code || '?');
  }

  /**
   * Propose de retranscrire quand le gabarit choisi n'est pas dans la langue
   * où l'audio a été reconnu.
   *
   * La dictée démarre presque toujours avant que le gabarit soit choisi : le
   * texte part alors dans la langue par défaut, et une consultation anglaise
   * revient transcrite en français — illisible, et que la mise en forme ne
   * peut pas rattraper puisque le modèle reçoit déjà des mots faux.
   *
   * Jamais automatique : retranscrire coûte un appel facturé et écrase le
   * texte en place. C'est donc une question, pas une correction.
   */
  async function maybeOfferRetranscription() {
    const tpl = currentTemplate();
    const ancienne = state.transcriptLanguage;
    // Rien de transcrit, gabarit sans langue, ou déjà la bonne : rien à dire.
    if (!tpl || !tpl.language || !ancienne || ancienne === tpl.language) return;

    const nouvelle = languageName(tpl.language);
    const avant = languageName(ancienne);

    // Dictée en cours (ou transcription en arrière-plan) : l'audio vit
    // encore dans les sessions, pas dans le brouillon — il n'y a rien à
    // retranscrire depuis les enregistrements. On rattache les sessions au
    // nouveau gabarit pour que la SUITE parte dans la bonne langue, et on
    // annonce l'écart qui subsiste.
    if (recordingBusy()) {
      const ids = new Set(
        transcriptPassages.map((p) => p.sessionId).filter(Boolean),
      );
      if (dictation.sessionId) ids.add(dictation.sessionId);
      for (const id of ids) {
        try {
          await api(`/api/dictation/${id}`, {
            method: 'PATCH', body: { template_id: tpl.id },
          });
        } catch (err) {
          console.warn('Gabarit de la dictée non mis à jour', err);
        }
      }
      state.transcriptLanguage = tpl.language;
      toast(T('retranscribe.during_dictation', { nouvelle, ancienne: avant }), 'info', 9000);
      return;
    }

    if (!state.consultationId || !$('transcript').value.trim()) return;
    await runRetranscription(tpl, T('retranscribe.confirm', { nouvelle, ancienne: avant }));
  }

  /**
   * Toast de progression d'une opération en cours — le même, identique, pour
   * la génération, la transcription, la retranscription, la fin de dictée, la
   * reprise et les uploads (harmonisation voulue de tous les états « en
   * cours » de l'application).
   *
   * Une ligne : spinner harmonisé (16 px), message, et le pourcentage à droite
   * quand il est connu. Une piste fine dessous — déterministe (remplissage
   * émeraude) quand le serveur publie un avancement réel (transcription,
   * endpoints découpés), indéterminée (pulsation) sinon, sans jamais afficher
   * de faux pourcentage.
   *
   * Persistant : aucun toast à durée fixe ne doit expirer avant le résultat —
   * on le retire par le ``{ dismiss }`` renvoyé (ou la croix), dès que
   * l'opération se termine. ``setPercent(null)`` met la piste en indéterminée,
   * ``setMessage`` change le libellé en vol (phases de la génération).
   */
  function showProgressToast(message) {
    if (progressToast) progressToast.dismiss();

    // Structure commune desktop/mobile (le CSS `#toastZone .progress-*` de
    // index.html pilote la mise en page) :
    //  - desktop : deux rangées — la ligne (spinner + message + %) puis la
    //    piste pleine largeur dessous ;
    //  - mobile : UNE SEULE ligne compacte — la piste fine est ensuite
    //    alignée à droite après le texte, pour garder un toast bas.
    const el = document.createElement('div');
    el.className = 'progress-toast bg-slate-800 text-white text-sm pl-3 pr-3 py-2 rounded-lg '
      + 'shadow-lg max-w-md transition-opacity duration-300';
    const ligne = document.createElement('div');
    ligne.className = 'progress-line flex items-center gap-2 min-w-0';
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');
    const texte = document.createElement('span');
    texte.className = 'toast-msg flex-1 min-w-0 truncate';
    texte.textContent = message;
    const pct = document.createElement('span');
    pct.className = 'shrink-0 text-xs text-white/80 tabular-nums';
    pct.textContent = '';
    ligne.append(spinner, texte, pct);

    const piste = document.createElement('div');
    piste.className = 'progress-piste h-1.5 rounded-full bg-white/20 overflow-hidden';
    const remplissage = document.createElement('div');
    remplissage.className = 'h-full rounded-full bg-emerald-400 transition-[width] duration-500 ease-out';
    // Indéterminé par défaut (pulsation) : la plupart des opérations n'ont
    // pas d'avancement connu. Un appareil « déterministe » l'écrase ensuite
    // via ``setPercent(valeur)`` (transcription, upload).
    remplissage.style.width = '100%';
    remplissage.style.animation = 'pulse-rec 1.5s ease-in-out infinite';
    piste.appendChild(remplissage);
    el.append(ligne, piste);
    $('toastZone').appendChild(el);

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 320);
    };
    const setPercent = (value) => {
      if (value == null) {
        // Durée inconnue (aucun événement encore, ou fournisseur sans
        // découpage) : piste indéterminée, pas de faux pourcentage.
        pct.textContent = '…';
        remplissage.style.width = '100%';
        remplissage.style.animation = 'pulse-rec 1.5s ease-in-out infinite';
        return;
      }
      remplissage.style.animation = '';
      const borne = Math.max(0, Math.min(100, value));
      remplissage.style.width = `${borne}%`;
      pct.textContent = `${Math.round(borne)} %`;
    };
    const setMessage = (m) => { texte.textContent = m; };
    progressToast = { dismiss, setPercent, setMessage };
    return progressToast;
  }

  /**
   * Avancement reçu du serveur pendant un import ou une retranscription.
   * Ne touche que la barre active (celle de l'onglet qui a lancé l'opération,
   * sur la consultation affichée) ; les autres onglets reçoivent le texte
   * final par « consultation_patched ».
   */
  function onTranscriptionProgress(evt) {
    if (!progressToast) return;
    const payload = JSON.parse(evt.data);
    if (payload.consultation_id != null
        && String(payload.consultation_id) !== String(state.consultationId)) return;
    progressToast.setPercent(payload.percent);
  }

  /**
   * Renvoie l'audio conservé au service vocal et remplace la transcription.
   *
   * Partagée par les deux déclencheurs : la proposition automatique sur
   * changement de langue, et le bouton « Retranscrire », toujours offert — on
   * change aussi de service vocal en cours de route, et c'est alors le seul
   * moyen de rejuger un enregistrement déjà transcrit.
   *
   * Le message de confirmation vient de l'appelant : ce qu'on perd est le même
   * dans les deux cas, mais ce qui le motive ne l'est pas.
   */
  async function runRetranscription(tpl, message) {
    if (!state.consultationId) return;
    if (recordingBusy() || state.generating || state.importing) {
      toast(T('dictation.busy_retranscribe'), 'warning');
      return;
    }
    if (!window.confirm(message)) return;

    const langue = languageName(
      (tpl && tpl.language) ? tpl.language : state.transcriptLanguage,
    );
    // Un nouveau clic annule le précédent au lieu de les laisser courir en
    // parallèle — même logique que generateNote(). Placé APRÈS le confirm()
    // ci-dessus : refuser la boîte de dialogue ne doit pas annuler une
    // retranscription légitimement en cours.
    if (pendingRetranscribe) pendingRetranscribe.abort();
    const controller = new AbortController();
    pendingRetranscribe = controller;
    state.importing = true;
    updateRecordingUI();
    updateActionButtons();

    // Barre persistante : la retranscription d'un long enregistrement peut
    // prendre plusieurs minutes, aucun toast à durée fixe ne doit expirer
    // avant le résultat (le serveur publie l'avancement par SSE).
    const bar = showProgressToast(T('retranscribe.running', { langue }));
    try {
      const data = await api(`/api/consultations/${state.consultationId}/retranscribe`, {
        method: 'POST', signal: controller.signal,
        body: { template_id: tpl ? tpl.id : null },
      });
      bar.dismiss();
      // Supplantée par une tentative plus récente (voir le garde côté
      // serveur) : ce texte n'a jamais été écrit en base, on ne l'affiche
      // donc pas non plus — silencieusement, ce n'est pas un échec.
      if (data.superseded) return;
      $('transcript').value = formatSentences(data.transcript);
      resetTranscriptReveal();
      resetPipeline();
      if (data.geriatric || data.med_items) {
        transcriptCorrections = buildTranscriptCorrections(data.geriatric, data.med_items);
        renderTranscriptHtml($('transcript').value);
      }
      if (data.med_items) {
        state.medGroundingOn = true;
        renderMedItems(data.med_items, data.geriatric);
      }
      if (data.med_region) {
        renderMedRegion(data.med_region);
      }
      state.transcriptLanguage = data.stt_language || (tpl ? tpl.language : '');
      // Le serveur a déjà écrit ce texte en base. On force malgré tout une
      // sauvegarde : elle emporte aussi le gabarit qui vient de changer, et
      // écrase une éventuelle sauvegarde différée partie avec l'ancien texte.
      state.lastSavedSnapshot = '';
      scheduleSave();
      updateActionButtons();
      showTranscriptEngine(data.stt_used);
      flashElement('transcriptFooter');
      const total = data.recordings_total || 0;
      const utilises = data.recordings || 0;
      const partiel = total > utilises;
      toast(
        partiel
          ? T('retranscribe.done_partial', {
              langue, count: (data.transcript || '').length, used: utilises, total,
            })
          : T('retranscribe.done', { langue, count: (data.transcript || '').length }),
        partiel ? 'warning' : 'success',
        partiel ? 10000 : undefined,
      );
    } catch (err) {
      bar.dismiss();
      if (err.name !== 'AbortError') {
        toast(T('retranscribe.failed', { error: err.message || err }), 'error', 8000);
      }
    } finally {
      if (pendingRetranscribe === controller) {
        pendingRetranscribe = null;
        progressToast = null;
        state.importing = false;
        updateRecordingUI();
        updateActionButtons();
      }
    }
  }

  /* =========================================================================
   * 4. ENREGISTREMENT AUDIO
   * ====================================================================== */

  /**
   * Choisit le meilleur conteneur supporté par le navigateur.
   * Chrome/Edge/Firefox → webm/opus ; Safari iOS et macOS → mp4/aac.
   * Le serveur transcode ensuite systématiquement via ffmpeg, donc tous ces
   * formats sont acceptables.
   */
  function pickMimeType() {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
      'audio/aac',
    ];
    if (typeof MediaRecorder === 'undefined') return '';
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) return type;
    }
    return ''; // laisse le navigateur décider
  }

  /* -------------------------------------------------------------------------
   * Copie locale de l'audio (IndexedDB)
   * ----------------------------------------------------------------------
   * Le serveur reçoit la dictée au fil de l'eau, mais il ne la reçoit pas
   * instantanément : entre le micro et le disque du NAS il y a un réseau, et
   * ce réseau tombe. Chaque fragment est donc d'abord écrit ici, et n'en est
   * effacé qu'une fois la dictée conclue avec succès.
   *
   * Toute opération est « au mieux » : un navigateur en navigation privée
   * peut refuser IndexedDB, et une dictée doit pouvoir se faire quand même.
   * Une erreur de stockage ne fait donc jamais échouer l'enregistrement, elle
   * ne fait que retirer le filet.
   * ---------------------------------------------------------------------- */

  const AUDIO_DB_NAME = 'consultai-audio';
  let audioDbPromise = null;

  function openAudioDb() {
    if (audioDbPromise) return audioDbPromise;
    audioDbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB indisponible'));
        return;
      }
      const request = indexedDB.open(AUDIO_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'localId' });
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const store = db.createObjectStore('chunks', { keyPath: ['localId', 'seq'] });
          store.createIndex('localId', 'localId');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return audioDbPromise;
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  const audioStore = {
    async createSession(meta) {
      const db = await openAudioDb();
      const record = Object.assign({ createdAt: Date.now(), chunkCount: 0 }, meta);
      await requestResult(db.transaction('sessions', 'readwrite').objectStore('sessions').put(record));
      return record;
    },

    async patchSession(localId, patch) {
      const db = await openAudioDb();
      const store = db.transaction('sessions', 'readwrite').objectStore('sessions');
      const existing = await requestResult(store.get(localId));
      if (!existing) return null;
      const merged = Object.assign(existing, patch);
      await requestResult(store.put(merged));
      return merged;
    },

    async putChunk(localId, seq, blob) {
      const db = await openAudioDb();
      await requestResult(
        db.transaction('chunks', 'readwrite').objectStore('chunks').put({ localId, seq, blob }),
      );
    },

    async listSessions() {
      const db = await openAudioDb();
      const rows = await requestResult(db.transaction('sessions').objectStore('sessions').getAll());
      return (rows || []).sort((a, b) => b.createdAt - a.createdAt);
    },

    async chunks(localId) {
      const db = await openAudioDb();
      const index = db.transaction('chunks').objectStore('chunks').index('localId');
      const rows = await requestResult(index.getAll(IDBKeyRange.only(localId)));
      return (rows || []).sort((a, b) => a.seq - b.seq);
    },

    async remove(localId) {
      const db = await openAudioDb();
      const transaction = db.transaction(['sessions', 'chunks'], 'readwrite');
      transaction.objectStore('sessions').delete(localId);
      const index = transaction.objectStore('chunks').index('localId');
      const cursorRequest = index.openKeyCursor(IDBKeyRange.only(localId));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        transaction.objectStore('chunks').delete(cursor.primaryKey);
        cursor.continue();
      };
      await new Promise((resolve) => {
        transaction.oncomplete = resolve;
        transaction.onerror = resolve;
        transaction.onabort = resolve;
      });
    },
  };

  /** Exécute une opération de stockage sans jamais propager son échec. */
  async function bestEffort(operation, context) {
    try {
      return await operation();
    } catch (err) {
      console.warn(`Copie locale de l'audio — ${context} :`, err);
      return null;
    }
  }

  /* -------------------------------------------------------------------------
   * Téléversement des fragments
   * ---------------------------------------------------------------------- */

  function updateDictationStatus() {
    const line = $('dictationStatus');
    const text = $('dictationStatusText');
    const retry = $('btnRetryPassage');
    if (!line || !text) return;

    const BASE = 'text-xs px-1 flex flex-wrap items-center gap-2';
    const queueCount = pipeline.queue.length;
    const pending = dictation.queue.length;
    let message = '';
    let tone = 'text-slate-500';
    let showRetry = false;

    if (state.generating) {
      message = T('rec.formatting');
    } else if (state.importing) {
      message = T('rec.transcribing');
    } else if (state.starting) {
      message = T('rec.starting');
    } else if (state.stopping) {
      message = T('rec.stopping');
    } else if (pipeline.failed) {
      message = T('dictation.failed');
      tone = 'text-amber-700 font-medium';
      showRetry = true;
    } else if (state.recording) {
      if (state.paused) {
        message = T('rec.paused');
      } else if (queueCount) {
        message = T('dictation.recording_waiting', { count: queueCount });
      } else if (pending) {
        const seconds = Math.round(pending * dictationConfig.chunkSeconds);
        if (dictation.failures > 0) {
          message = T('dictation.retrying', { count: pending, seconds });
          tone = 'text-amber-700 font-medium';
        } else {
          message = T('dictation.sending', { count: pending });
        }
      } else if (!dictation.sessionId) {
        message = T('dictation.local_only');
      } else {
        message = T('dictation.streaming');
      }
    } else if (queueCount) {
      message = T('dictation.queue', { count: queueCount });
    }

    line.className = message ? `${BASE} ${tone}` : `${BASE} hidden`;
    text.textContent = message;
    if (retry) retry.classList.toggle('hidden', !showRetry);
  }

  /**
   * Amène la transcription à son tout dernier caractère. Recalé dans la trame
   * de rendu suivante : la valeur vient d'être réécrite, et attendre le replan
   * de mise en page garantit que scrollHeight reflète le NOUVEAU contenu —
   * sinon certains navigateurs déroulent trop tôt, à l'ancien fond, et la
   * nouvelle ligne reste masquée sous le pied. La première tentative synchrone
   * couvre le cas général ; la seconde, différée, rattrape le replan différé.
   */
  function scrollTranscriptToBottom() {
    const box = $('transcript');
    box.scrollTop = box.scrollHeight;
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    syncTranscriptScroll();
  }

  /**
   * Recopie dans la transcription les tranches que le serveur vient de rendre
   * pour un passage. Le passage porte ses propres parts ; le transcript est
   * reconstruit dans l'ordre des passages, jamais dans l'ordre d'arrivée.
   */
  function applyDictationParts(session, passage = dictation) {
    if (!session || !Array.isArray(session.parts) || !passage) return;
    passage.parts = session.parts.slice();
    if (passage === dictation && typeof session.window_text === 'string') {
      passage.windowText = session.window_text;
    }
    rebuildCommittedText();
    updateTranscriptMeta({ duration_seconds: session.transcribed_seconds });
    updateActionButtons();
  }

  async function postChunk(sessionId, seq, blob, durationMs) {
    const form = new FormData();
    form.append('seq', String(seq));
    form.append('duration_ms', String(Math.round(durationMs || 0)));
    form.append('file', blob, 'fragment');
    return api(`/api/dictation/${sessionId}/chunk`, { method: 'POST', body: form });
  }

  /**
   * Vide la file d'un passage, un fragment à la fois et dans l'ordre.
   *
   * L'ordre est impératif : le serveur concatène les fragments tels quels,
   * un fragment sauté laisserait un blanc au milieu de la consultation. En
   * cas d'échec on garde donc le fragment en tête de file et on réessaie,
   * avec un délai qui double à chaque tentative.
   */
  /**
   * Recale la file sur le numéro attendu par le serveur (409).
   *
   * Le serveur n'accepte qu'une suite continue de numéros : il rend le sien
   * dans ``X-Expected-Seq``. Les fragments qu'il a déjà sortent de la file et
   * le reste est RENUMÉROTÉ à partir de ce numéro — l'audio ne change pas,
   * seule sa place dans la suite. Sans cela le client réessayait le même
   * numéro indéfiniment : une dictée entière restait bloquée sur un fragment
   * manquant, jusqu'à ce que la session soit ramassée comme abandonnée.
   */
  function recalerFile(passage, attendu) {
    while (passage.queue.length && passage.queue[0].seq < attendu) passage.queue.shift();
    let numero = attendu;
    passage.queue.forEach((item) => { item.seq = numero; numero += 1; });
    passage.seq = numero;
    passage.failures = 0;
    console.warn(`Dictée : séquence recalée sur ${attendu} — ${passage.queue.length} fragment(s) à renvoyer`);
  }

  /**
   * Session serveur disparue (404) : on en ouvre une neuve et on renvoie la
   * file depuis zéro. L'audio, lui, est toujours dans la file du navigateur.
   */
  function rouvrirSession(passage) {
    passage.sessionId = null;
    let numero = 0;
    passage.queue.forEach((item) => { item.seq = numero; numero += 1; });
    passage.seq = numero;
    passage.failures = 0;
    console.warn(`Dictée : session serveur disparue — réouverture, ${passage.queue.length} fragment(s) à renvoyer`);
    startLivePassage(passage).catch((err) => {
      console.warn('Réouverture de la dictée impossible :', err);
      toast(T('dictation.reopen_failed'), 'error', 9000);
    });
  }

  /**
   * Récupère les dictées restées dans le navigateur.
   *
   * Chaque fragment est écrit dans IndexedDB au moment où il est produit —
   * mais rien ne le relisait : un onglet rechargé perdait sa file, et une
   * session serveur disparue (nettoyage, 404) laissait l'audio local orphelin.
   * Au démarrage, si la session serveur n'existe plus — ou n'a jamais existé —
   * on en ouvre une neuve, on renvoie les fragments et on conclut : l'audio
   * redevient un enregistrement de la consultation. Une session encore vivante
   * n'est jamais renvoyée, pour ne pas doubler la dictée.
   */
  async function recoverLocalSessions() {
    let lignes = [];
    try {
      lignes = await audioStore.listSessions();
    } catch (_) {
      return; // IndexedDB indisponible : rien à récupérer
    }
    for (const ligne of lignes) {
      if (!ligne || !ligne.localId || !ligne.consultationId) continue;
      let fragments = [];
      try {
        fragments = await audioStore.chunks(ligne.localId);
      } catch (_) {
        continue;
      }
      if (!fragments.length) {
        await bestEffort(() => audioStore.remove(ligne.localId), 'nettoyage');
        continue;
      }
      if (ligne.serverSessionId) {
        let vivante = true;
        try {
          await api(`/api/dictation/${ligne.serverSessionId}`);
        } catch (err) {
          vivante = !(err && err.status === 404);
        }
        if (vivante) continue;
      }
      await rejouerFragmentsLocaux(ligne, fragments);
    }
  }

  /** Renvoie les fragments d'une session morte, sous une session neuve. */
  async function rejouerFragmentsLocaux(ligne, fragments) {
    const secondes = fragments.length * dictationConfig.chunkSeconds;
    try {
      const session = await api('/api/dictation', {
        method: 'POST',
        body: {
          consultation_id: ligne.consultationId,
          template_id: null,
          mime_type: ligne.mimeType || 'audio/webm',
        },
      });
      // On note la session neuve dans la copie locale AVANT d'envoyer : un
      // second onglet qui rechargerait entre-temps verrait une session vivante
      // et ne rejouerait pas les mêmes fragments une deuxième fois.
      await bestEffort(() => audioStore.patchSession(ligne.localId, {
        serverSessionId: session.session_id,
      }), 'session récupérée');
      for (let index = 0; index < fragments.length; index += 1) {
        const form = new FormData();
        form.append('seq', String(index));
        form.append('duration_ms', String(dictationConfig.chunkSeconds * 1000));
        form.append('file', fragments[index].blob, 'fragment');
        await api(`/api/dictation/${session.session_id}/chunk`, { method: 'POST', body: form });
      }
      await api(`/api/dictation/${session.session_id}/finish`, { method: 'POST' });
      await bestEffort(() => audioStore.remove(ligne.localId), 'nettoyage');
      console.info(`Dictée récupérée : ${Math.round(secondes)} s, consultation ${ligne.consultationId}`);
      toast(T('dictation.recovered', { seconds: Math.round(secondes) }), 'success', 9000);
    } catch (err) {
      console.warn('Récupération de la dictée impossible :', err);
    }
  }

  function pumpQueue(passage = dictation) {
    if (!passage || passage.sending || !passage.sessionId || !passage.queue.length) {
      updateDictationStatus();
      return;
    }
    passage.sending = true;
    const item = passage.queue[0];

    postChunk(passage.sessionId, item.seq, item.blob, item.durationMs)
      .then((session) => {
        passage.queue.shift();
        passage.failures = 0;
        applyDictationParts(session, passage);
      })
      .catch((err) => {
        // 409 : le serveur attend un autre numéro — on recale au lieu de
        // réessayer le même fragment jusqu'à l'abandon de la session.
        if (err && err.status === 409 && Number.isFinite(err.expectedSeq)) {
          recalerFile(passage, err.expectedSeq);
          return;
        }
        if (err && err.status === 404) {
          rouvrirSession(passage);
          return;
        }
        passage.failures += 1;
        console.warn(`Fragment ${item.seq} non transmis :`, err);
        clearTimeout(passage.retryHandle);
        passage.retryHandle = setTimeout(
          () => pumpQueue(passage),
          Math.min(30000, 1000 * Math.pow(2, passage.failures)),
        );
      })
      .finally(() => {
        passage.sending = false;
        updateDictationStatus();
        if (passage.queue.length && passage.failures === 0) pumpQueue(passage);
      });
  }

  /** Attend que tout soit accusé de réception ; lève si l'envoi ne passe pas. */
  async function drainQueue(passage = dictation, maxWaitMs = 60000) {
    const deadline = Date.now() + maxWaitMs;
    clearTimeout(passage.retryHandle);
    passage.failures = 0;
    pumpQueue(passage);

    while (passage.queue.length) {
      if (Date.now() > deadline) {
        throw new Error(T('dictation.drain_failed', { count: passage.queue.length }));
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (!passage.sending) pumpQueue(passage);
    }
  }

  function startDictationPolling(passage = dictation) {
    stopDictationPolling(passage);
    // Filet pour les moments sans téléversement — pause, ou fin de dictée
    // pendant que le serveur découpe encore : la réponse d'un fragment suffit
    // le reste du temps à rapatrier les nouvelles tranches.
    passage.pollHandle = setInterval(async () => {
      if (!passage.sessionId || passage.sending) return;
      try {
        const session = await api(`/api/dictation/${passage.sessionId}`);
        applyDictationParts(session, passage);
        // Le service vocal est redevenu joignable : on retire l'avis. On ne
        // RECRÉE jamais l'avis ici — seule l'alarme initiale (ou le SSE
        // stt_unavailable d'un échec réel) le déclenche ; une scrutation qui
        // constaterait un faux négatif transitoire ne doit pas faire flapper
        // l'écran.
        if (session && session.stt_available !== false && state.sttClosed) {
          updateSttAvailabilityNotice(null);
        }
      } catch (_) {
        /* le prochain tour réessaiera */
      }
    }, 7000);
  }

  function stopDictationPolling(passage = dictation) {
    if (passage && passage.pollHandle) clearInterval(passage.pollHandle);
    if (passage) passage.pollHandle = null;
  }

  /**
   * Ouvre la session serveur d'un passage qui devient la tête de file et
   * pousse les fragments déjà bufferisés. Appelé au démarrage quand la file
   * est vide, ou quand le passage actif devient la tête après la clôture des
   * précédents.
   */
  async function startLivePassage(passage) {
    if (!passage || passage.sessionId) return passage && passage.livePromise;
    if (passage.livePromise) return passage.livePromise;
    passage.livePromise = (async () => {
      const consultationId = passage.consultationId || await ensureConsultation();
      passage.consultationId = consultationId;
      const tpl = currentTemplate();
      const session = await api('/api/dictation', {
        method: 'POST',
        body: {
          consultation_id: consultationId,
          template_id: tpl ? tpl.id : null,
          mime_type: passage.mimeType || 'audio/webm',
        },
      });
      passage.sessionId = session.session_id;
      if (session && session.stt_available === false) {
        updateSttAvailabilityNotice(T('dictation.stt_unavailable'));
      }
      await bestEffort(() => audioStore.patchSession(passage.localId, {
        serverSessionId: passage.sessionId,
        consultationId,
      }), 'session serveur');
      pumpQueue(passage);
      startDictationPolling(passage);
      updateDictationStatus();
    })().finally(() => { passage.livePromise = null; });
    return passage.livePromise;
  }

  /** Clôt un passage : drain de sa file, /finish, application du texte. */
  async function finalizePassage(passage) {
    stopDictationPolling(passage);
    if (!passage.sessionId) {
      const consultationId = passage.consultationId || await ensureConsultation();
      passage.consultationId = consultationId;
      const tpl = currentTemplate();
      const session = await api('/api/dictation', {
        method: 'POST',
        body: {
          consultation_id: consultationId,
          template_id: tpl ? tpl.id : null,
          mime_type: passage.mimeType || 'audio/webm',
        },
      });
      passage.sessionId = session.session_id;
      if (session && session.stt_available === false) {
        updateSttAvailabilityNotice(T('dictation.stt_unavailable'));
      }
    }
    await drainQueue(passage);
    const result = await api(`/api/dictation/${passage.sessionId}/finish`, { method: 'POST' });
    applyDictationParts(result, passage);
    passage.windowText = '';
    if (result.stt_language) state.transcriptLanguage = result.stt_language;
    showTranscriptEngine(result.stt_used);
    await bestEffort(() => audioStore.remove(passage.localId), 'nettoyage');
    await loadRecordings();
    return result;
  }

  /**
   * Worker unique de la file des passages clos. Un passage à la fois, dans
   * l'ordre : le serveur ajoute le texte au brouillon dans l'ordre où les
   * sessions sont traitées.
   */
  function pumpPipeline() {
    if (pipeline.promise) return pipeline.promise;
    const run = (async () => {
      pipeline.running = true;
      try {
        while (pipeline.queue.length) {
          const passage = pipeline.queue[0];
          if (passage.status === 'failed') {
            pipeline.failed = passage;
            break;
          }
          passage.status = 'uploading';
          updateDictationStatus();
          try {
            await finalizePassage(passage);
            passage.status = 'done';
            pipeline.queue.shift();
            pipeline.failed = null;
          } catch (err) {
            passage.status = 'failed';
            passage.error = (err && err.message) ? err.message : String(err);
            pipeline.failed = passage;
            console.warn('Passage non transcrit :', err);
            break;
          }
          updateDictationStatus();
          updateActionButtons();
        }
      } finally {
        pipeline.running = false;
        updateRecordingUI();
        updateActionButtons();
        updateBeforeUnload();
        // La file est vide : le passage actif peut enfin devenir la tête et
        // rattraper son retard en direct, sans interrompre la dictée.
        if (!pipeline.queue.length && dictation.active && !dictation.sessionId) {
          startLivePassage(dictation).catch((err) => {
            console.warn('Passage actif non basculé en direct :', err);
          });
        }
      }
    })();
    pipeline.promise = run.finally(() => {
      pipeline.promise = null;
      updateRecordingUI();
      updateActionButtons();
      updateBeforeUnload();
      // Un passage a pu être mis en file pendant que ce worker se terminait :
      // on relance un tour plutôt que de le laisser attendre un autre événement.
      if (pipeline.queue.length && !pipeline.failed) pumpPipeline().catch(() => {});
    });
    return pipeline.promise;
  }

  /** Attend que la file soit vidée ; false si un passage a échoué. */
  async function drainPipeline() {
    for (;;) {
      try {
        await pumpPipeline();
      } catch (err) {
        console.warn('File de transcription interrompue :', err);
        return false;
      }
      if (pipeline.failed) return false;
      if (!pipeline.queue.length) return true;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** Relance le passage en tête après un échec (bouton « Réessayer »). */
  function retryFailedPassage() {
    const failed = pipeline.failed;
    if (!failed) return;
    failed.status = 'queued';
    failed.error = '';
    pipeline.failed = null;
    updateRecordingUI();
    updateActionButtons();
    const start = () => pumpPipeline().catch(() => {});
    // Le worker vient peut-être de se terminer : on attend sa promesse avant
    // d'en relancer un, sinon le nouveau démarrage serait avalé par l'ancien.
    if (pipeline.promise) pipeline.promise.then(start, start).catch(() => {});
    else start();
  }

  /** Remise à zéro complète de la file (changement de brouillon, nouveau). */
  function resetPipeline() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    state.pausedAt = 0;
    pipeline.queue = [];
    pipeline.failed = null;
    pipeline.promise = null;
    pipeline.running = false;
    dictation = newPassage();
    updateRecordingUI();
    updateBeforeUnload();
  }

  /** Vrai dès qu'une dictée, une clôture ou une transcription est en cours. */
  function recordingBusy() {
    return Boolean(
      state.starting || state.stopping || state.recording || dictation.active
      || pipeline.queue.length || pipeline.promise,
    );
  }

  /** Le quittage de page n'est armé que s'il reste de l'audio à traiter. */
  function updateBeforeUnload() {
    const needed = Boolean(
      state.recording || state.stopping || pipeline.queue.length || pipeline.promise,
    );
    if (needed) window.addEventListener('beforeunload', warnBeforeUnload);
    else window.removeEventListener('beforeunload', warnBeforeUnload);
  }

  /* -------------------------------------------------------------------------
   * Waveform du micro
   * ----------------------------------------------------------------------
   * Un simple témoin d'activité ne dit pas grand-chose : il s'allume aussi
   * bien pour une voix que pour du souffle. On garde donc l'historique des
   * derniers niveaux et on le fait défiler, ce qui rend lisible le rythme de
   * la parole — et rend une panne de micro évidente, la trace restant plate
   * pendant qu'on parle.
   * ---------------------------------------------------------------------- */

  /** Largeur d'une barre et de son espacement, en pixels CSS. */
  const WAVE_BAR = 3;
  const WAVE_GAP = 1;
  /** Cadence d'échantillonnage : le défilement doit être indépendant du FPS. */
  const WAVE_SAMPLE_MS = 75;

  const wave = {
    canvases: [],     // { canvas, ctx, capacity, resizeObserver } — barre d'outils
    levels: [],       // historique, du plus ancien au plus récent
    peak: 0,          // crête accumulée depuis le dernier échantillon retenu
    lastSample: 0,
  };

  /** Nombre de barres à conserver : la plus large des zones d'affichage. */
  function waveCapacity() {
    return Math.max(1, ...wave.canvases.map((c) => c.capacity || 0));
  }

  /** Adapte la résolution du canvas à sa taille CSS et à la densité d'écran. */
  function resizeWaveCanvas(entry) {
    const rect = entry.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = window.devicePixelRatio || 1;
    entry.canvas.width = Math.round(rect.width * dpr);
    entry.canvas.height = Math.round(rect.height * dpr);
    // Tout le tracé se fait ensuite en pixels CSS.
    entry.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    entry.capacity = Math.max(1, Math.floor(rect.width / (WAVE_BAR + WAVE_GAP)));
    if (wave.levels.length > waveCapacity()) {
      wave.levels = wave.levels.slice(-waveCapacity());
    }
    drawWave();
  }

  function drawWave() {
    wave.canvases.forEach((entry) => {
      const rect = entry.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;   // canvas masqué
      const { ctx } = entry;
      const width = rect.width;
      const height = rect.height;

      const middle = height / 2;
      ctx.clearRect(0, 0, width, height);

      // Ligne de repos : sans elle, un canvas vide ressemble à un bogue
      // d'affichage plutôt qu'à un micro au silence.
      ctx.fillStyle = '#cbd5e1';                       // slate-300
      ctx.fillRect(0, middle - 0.5, width, 1);

      // Teal à l'enregistrement, ambre en pause : la même convention que la
      // pastille d'état et le bouton, pour qu'un coup d'œil suffise.
      ctx.fillStyle = state.paused ? '#f59e0b' : (state.accentWaveColor || '#14b8a6');

      const step = WAVE_BAR + WAVE_GAP;
      // Les barres sont ancrées à droite : la plus récente reste au bord, et
      // l'historique s'échappe vers la gauche.
      const visible = wave.levels.slice(-entry.capacity);
      const offset = width - visible.length * step;

      for (let i = 0; i < visible.length; i += 1) {
        // 2 px minimum : un passage silencieux doit rester visible comme une
        // portion de trace, pas comme un trou dans le tracé.
        const barHeight = Math.max(2, visible[i] * (height - 4));
        ctx.fillRect(offset + i * step, middle - barHeight / 2, WAVE_BAR, barHeight);
      }
    });
  }

  /* -------------------------------------------------------------------------
   * Détecteur de parole (VAD)
   * ----------------------------------------------------------------------
   * Machine à états SILENCE ↔ PAROLE sur l'énergie déjà mesurée pour la
   * waveform. Son SEUL rôle est de signaler au serveur la fin de chaque
   * énoncé (POST /utterance_ended) : il ne filtre jamais l'enregistrement,
   * qui reste complet jusqu'au bout — le serveur re-parcourt l'audio brut au
   * « Terminer » pour re-transcrire ce que ce seuil aurait manqué.
   *
   * Anti-faux-positifs : il faut `vadSpeechMs` de signal au-dessus du seuil
   * pour entrer en « parole » (un clavier ne déclenche rien), et `vadSilenceMs`
   * de pause pour en sortir (une hésitation ne coupe pas l'énoncé). À la
   * sortie, on ne renvoie un signal que si la dictée est réellement active.
   * ---------------------------------------------------------------------- */

  const vad = {
    talking: false,       // en cours de parole ?
    noiseSince: 0,        // début du signal au-dessus du seuil (ms horloge murale)
    quietSince: 0,        // début de la pause sous le seuil (ms horloge murale)
  };

  function vadThreshold() {
    return VAD_THRESHOLDS[dictationConfig.vadSensitivity] || VAD_THRESHOLDS.medium;
  }

  /** Nourrit la machine à états à chaque échantillon de la waveform. */
  function feedVad(level) {
    const mode = dictationConfig.realtimeMode;
    if (mode !== 'vad' && mode !== 'sse') return;
    if (!state.recording || state.paused) return;
    const threshold = vadThreshold();
    const now = performance.now();
    const speechMs = dictationConfig.vadSpeechMs || 150;
    const silenceMs = dictationConfig.vadSilenceMs || 450;

    if (level >= threshold) {
      vad.quietSince = 0;
      if (!vad.talking) {
        vad.noiseSince = vad.noiseSince || now;
        if (now - vad.noiseSince >= speechMs) vad.talking = true;
      }
      return;
    }
    vad.noiseSince = 0;
    if (!vad.talking) return;
    vad.quietSince = vad.quietSince || now;
    if (now - vad.quietSince < silenceMs) return;
    // Fin d'énoncé : la parole a réellement cessé assez longtemps.
    vad.talking = false;
    vad.quietSince = 0;
    signalUtteranceEnded();
  }

  function resetVad() {
    vad.talking = false;
    vad.noiseSince = 0;
    vad.quietSince = 0;
  }

  /**
   * Signale au serveur qu'un énoncé vient de se terminer.
   *
   * Le serveur découpe alors immédiatement au silence et transcrit — le texte
   * apparaît quelques secondes après la pause. C'est un déclencheur, jamais un
   * repère de coupe : ffmpeg reste l'autorité sur la frontière. Un bref délai
   * puis un rapatriement des tranches font apparaître l'énoncé committé sans
   * attendre le prochain fragment.
   */
  function signalUtteranceEnded() {
    const passage = dictation;
    if (!passage.sessionId || !passage.active) return;
    api(`/api/dictation/${passage.sessionId}/utterance_ended`, {
      method: 'POST',
    }).catch((err) => {
      console.warn('Fin d\'énoncé non transmise :', err);
    });
    // Le traitement est asynchrone côté serveur : on revient chercher le
    // texte committé un peu plus tard, plutôt que d'attendre le prochain
    // fragment ou la scrutation.
    setTimeout(async () => {
      if (!passage.sessionId) return;
      try {
        applyDictationParts(await api(`/api/dictation/${passage.sessionId}`), passage);
      } catch (_) {
        /* le prochain fragment ou la scrutation reprendra le relais */
      }
    }, 1200);
  }

  /** Waveform du micro — confirme visuellement que le micro capte bien. */
  function startWaveform(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      recorder.audioContext = new AudioCtx();
      const source = recorder.audioContext.createMediaStreamSource(stream);
      recorder.analyser = recorder.audioContext.createAnalyser();
      recorder.analyser.fftSize = 512;
      source.connect(recorder.analyser);

      const buffer = new Uint8Array(recorder.analyser.frequencyBinCount);
      wave.levels = [];
      wave.peak = 0;
      wave.lastSample = 0;
      wave.canvases.forEach(resizeWaveCanvas);

      const tick = (now) => {
        recorder.analyser.getByteTimeDomainData(buffer);
        // Écart quadratique moyen par rapport au silence (128).
        let sum = 0;
        for (let i = 0; i < buffer.length; i += 1) {
          const deviation = (buffer[i] - 128) / 128;
          sum += deviation * deviation;
        }
        const level = Math.min(1, Math.sqrt(sum / buffer.length) * 2.8);

        // En pause, le tracé se fige : continuer à empiler des zéros
        // effacerait en quelques secondes ce qui vient d'être dicté.
        if (!state.paused) {
          // On retient la crête entre deux échantillons plutôt que la dernière
          // valeur lue : une consonne brève ne doit pas passer entre les
          // mailles du filet et laisser croire à un micro sourd.
          wave.peak = Math.max(wave.peak, level);

          if (!wave.lastSample) wave.lastSample = now;
          if (now - wave.lastSample >= WAVE_SAMPLE_MS) {
            wave.lastSample = now;
            wave.levels.push(wave.peak);
            wave.peak = 0;
            if (wave.levels.length > waveCapacity()) wave.levels.shift();
          }

          // Détecteur de parole : ne touche JAMAIS à l'enregistrement (l'audio
          // reste complet), il ne fait que signaler la fin de chaque énoncé.
          feedVad(level);
        } else {
          // À la reprise, l'horloge repart de zéro plutôt que de rattraper
          // d'un coup toute la durée de la pause.
          wave.lastSample = now;
        }

        drawWave();
        recorder.animationHandle = requestAnimationFrame(tick);
      };
      recorder.animationHandle = requestAnimationFrame(tick);
    } catch (err) {
      // Le waveform est un simple confort : on n'interrompt jamais
      // l'enregistrement s'il échoue.
      console.warn('Analyseur audio indisponible :', err);
    }
  }

  function stopWaveform() {
    if (recorder.animationHandle) cancelAnimationFrame(recorder.animationHandle);
    recorder.animationHandle = null;
    if (recorder.audioContext) {
      recorder.audioContext.close().catch(() => {});
      recorder.audioContext = null;
    }
    wave.levels = [];
    wave.peak = 0;
    wave.lastSample = 0;
    drawWave();
  }

  /** Prépare un canvas waveform : il doit exister même à l'arrêt. */
  function registerWaveCanvas(id) {
    const canvas = $(id);
    if (!canvas || !canvas.getContext) return;
    const entry = { canvas, ctx: canvas.getContext('2d'), capacity: 0, resizeObserver: null };

    if (typeof ResizeObserver !== 'undefined') {
      entry.resizeObserver = new ResizeObserver(() => resizeWaveCanvas(entry));
      entry.resizeObserver.observe(canvas);
    } else {
      // Safari ancien : la rotation de l'iPad reste le cas à couvrir.
      window.addEventListener('resize', () => resizeWaveCanvas(entry));
    }
    wave.canvases.push(entry);
    resizeWaveCanvas(entry);
  }

  function setupWaveform() {
    registerWaveCanvas('levelWave');
  }

  function startTimer() {
    stopTimer();
    recorder.timerHandle = setInterval(() => {
      if (!state.paused) {
        state.recordedSeconds += 1;
        $('timer').textContent = formatDuration(state.recordedSeconds);
      }
    }, 1000);
  }

  function stopTimer() {
    if (recorder.timerHandle) clearInterval(recorder.timerHandle);
    recorder.timerHandle = null;
  }

  // Classe de base du bouton principal : un seul contrôle d'enregistrement,
  // dont le libellé dit toujours l'action (Enregistrer / Pause / Reprendre).
  const REC_BASE = 'flex-1 lg:flex-none lg:w-40 inline-flex items-center justify-center gap-2 '
    + 'px-4 py-3 lg:py-1.5 rounded-lg text-white font-semibold text-[15px] lg:text-sm '
    + 'transition shadow-sm disabled:opacity-40';
  const REC_RED = 'bg-red-600 hover:bg-red-700 active:bg-red-800';
  const REC_AMBER = 'bg-amber-500 hover:bg-amber-600 active:bg-amber-700';
  const REC_BUSY = 'bg-slate-400';

  function updateRecordingUI() {
    const dot = $('recDot');
    const label = $('btnRecordLabel');
    const button = $('btnRecord');
    if (!button || !label || !dot) return;

    const busy = state.starting || state.stopping || state.generating || state.importing;
    button.disabled = busy;

    let background = REC_RED;
    if (state.starting) {
      label.textContent = T('rec.starting');
      background = REC_BUSY;
      dot.className = 'w-3 h-3 rounded-full bg-slate-300 shrink-0';
    } else if (state.stopping) {
      label.textContent = T('rec.stopping');
      background = REC_BUSY;
      dot.className = 'w-3 h-3 rounded-full bg-slate-300 shrink-0';
    } else if (state.generating) {
      label.textContent = T('rec.formatting');
      background = REC_BUSY;
      dot.className = 'w-3 h-3 rounded-full bg-slate-300 shrink-0';
    } else if (state.importing) {
      label.textContent = T('rec.transcribing');
      background = REC_BUSY;
      dot.className = 'w-3 h-3 rounded-full bg-slate-300 shrink-0';
    } else if (state.recording && !state.paused) {
      label.textContent = T('rec.pause');
      dot.className = 'w-3 h-3 rounded-full bg-red-600 rec-dot shrink-0';
    } else if (state.recording && state.paused) {
      label.textContent = T('rec.resume');
      background = REC_AMBER;
      dot.className = 'w-3 h-3 rounded-full bg-amber-500 shrink-0';
    } else {
      label.textContent = T('rec.record');
      dot.className = 'w-3 h-3 rounded-full bg-slate-300 shrink-0';
    }
    button.className = `${REC_BASE} ${background}`;

    // L'import n'a de sens qu'à l'arrêt, et jamais pendant une opération ou
    // tant qu'un passage attend sa transcription.
    const importLabel = $('importAudioLabel');
    const importInput = $('audioFileInput');
    const importBusy = busy || pipeline.queue.length > 0
      || Boolean(pipeline.failed) || Boolean(pipeline.promise);
    if (importLabel) {
      const hideImport = state.recording || importBusy;
      importLabel.classList.toggle('hidden', hideImport);
      importLabel.classList.toggle('pointer-events-none', importBusy);
      importLabel.classList.toggle('opacity-40', importBusy);
    }
    if (importInput) importInput.disabled = importBusy;

    // Le texte d'aide cède la place à l'état de la dictée : tant que la
    // première tranche n'est pas revenue, la zone vide doit dire ce qui se
    // passe plutôt que répéter comment démarrer — on l'a déjà fait.
    $('transcript').placeholder = state.recording
      ? T('transcript.placeholder_recording')
      : T('transcript.placeholder');

    updateDictationStatus();
  }

  /* -------------------------------------------------------------------------
   * Verrou d'écran
   * ----------------------------------------------------------------------
   * Sans lui, le téléphone met l'écran en veille pendant une longue dictée,
   * ce qui suspend l'onglet et interrompt l'enregistrement. L'API n'est pas
   * disponible partout (iOS l'a ajoutée tardivement) : toute erreur est donc
   * silencieuse, l'enregistrement doit continuer quoi qu'il arrive.
   * ---------------------------------------------------------------------- */
  async function acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      recorder.wakeLock = await navigator.wakeLock.request('screen');
      recorder.wakeLock.addEventListener('release', () => { recorder.wakeLock = null; });
    } catch (err) {
      console.warn('Verrou d\'écran indisponible :', err);
    }
  }

  function releaseWakeLock() {
    if (recorder.wakeLock) {
      recorder.wakeLock.release().catch(() => {});
      recorder.wakeLock = null;
    }
  }

  // Le verrou saute quand l'onglet passe en arrière-plan : on le reprend au
  // retour si l'enregistrement est toujours en cours.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.recording && !recorder.wakeLock) {
      acquireWakeLock();
    }
    // Retour d'arrière-plan : iOS a presque toujours libéré le micro pendant
    // l'absence. On le voit ICI, pas au clic sur lecture — le médecin doit
    // retrouver son micro prêt, et savoir que la dictée n'a pas été perdue.
    // Une dictée en pause n'est pas réarmée : la fenêtre de grâce fait son
    // travail, et reprendre appartient à l'usager.
    if (document.visibilityState === 'visible' && state.recording && !state.paused
        && (!recorderVivant() || !microVivant())) {
      console.warn('Dictée : micro perdu pendant l\'absence, réarmement');
      rearmCapture().then((ok) => { if (ok) updateRecordingUI(); });
    }
    // Minuteur étranglé par un onglet en arrière-plan : au retour, la pause a
    // largement dépassé sa fenêtre de grâce, on clôt le passage tout de suite.
    if (document.visibilityState === 'visible' && state.recording && state.paused
        && state.pausedAt && Date.now() - state.pausedAt >= PASSAGE_GRACE_MS) {
      closePassage('grace');
    }
    // Filet de sécurité : EventSource se reconnecte tout seul, mais une mise
    // en veille prolongée (Safari iOS notamment) peut la tuer sans jamais
    // relancer ce mécanisme intégré.
    if (document.visibilityState === 'visible' && liveSource
        && liveSource.readyState === EventSource.CLOSED) {
      connectLiveEvents();
    }
  });

  /**
   * Branche les évènements d'un MediaRecorder sur SON passage.
   *
   * Le passage est capturé dans la fermeture : quand un passage est clos et
   * qu'un nouveau démarre aussitôt, le dernier fragment du précédent doit
   * encore atterrir dans sa file, jamais dans celle du nouveau.
   *
   * À la réarmement, iOS a pu tuer la piste micro : on surveille ``ended`` /
   * ``mute`` pour ne PAS se retrouver avec une dictée « en cours » dont le
   * micro est mort (l'état figé qui obligeait à tout recommencer).
   */
  function installerEvenementsRecorder(passage) {
    recorder.mediaRecorder.ondataavailable = (event) => {
      if (!event.data || event.data.size === 0) return;
      const seq = passage.seq;
      passage.seq += 1;
      const durationMs = dictationConfig.chunkSeconds * 1000;

      passage.queue.push({ seq, blob: event.data, durationMs });
      bestEffort(() => audioStore.putChunk(passage.localId, seq, event.data),
                 `écriture du fragment ${seq}`);
      if (passage.sessionId) pumpQueue(passage);
      updateDictationStatus();
    };
    recorder.mediaRecorder.onerror = (event) => {
      toast(T('mic.recorder_error', { error: event.error && event.error.name }), 'error');
    };

    if (recorder.stream) {
      recorder.stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          // iOS a repris le micro (app en arrière-plan, autre appel audio…).
          console.warn('Dictée : piste micro terminée pendant la dictée');
          recorder.microPerche = true;
          if (state.recording && !state.paused && dictation === passage) rearmCapture();
        };
        track.onmute = () => {
          console.warn('Dictée : micro coupé (mute)');
          recorder.microPerche = true;
        };
      });
    }
  }

  async function armerRecorder(passage) {
    try {
      recorder.mediaRecorder = recorder.mimeType
        ? new MediaRecorder(recorder.stream, { mimeType: recorder.mimeType, audioBitsPerSecond: 64000 })
        : new MediaRecorder(recorder.stream);
    } catch (err) {
      toast(T('mic.recorder_failed', { error: err.message }), 'error');
      recorder.stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    installerEvenementsRecorder(passage);
    return true;
  }

  async function startRecording() {
    if (state.starting || state.recording || dictation.active
        || state.generating || state.importing) return;
    clearTimeout(pauseTimer);
    pauseTimer = null;
    state.pausedAt = 0;
    // getUserMedia exige un contexte sécurisé : HTTPS ou localhost.
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast(T('mic.insecure'), 'error', 9000);
      return;
    }

    state.starting = true;
    updateRecordingUI();
    try {
      try {
        recorder.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        let message;
        if (err && err.name === 'NotAllowedError') {
          message = T('mic.denied');
        } else {
          message = T('mic.unavailable', { error: err && err.message ? err.message : err });
        }
        // Certaines versions d'iOS refusent le micro à une application lancée
        // depuis l'écran d'accueil : l'indiquer évite un long dépannage.
        if (isStandalone() && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
          message += T('mic.ios_standalone');
        }
        toast(message, 'error', 11000);
        return;
      }

      recorder.mimeType = pickMimeType();

      // Nouveau passage : il garde sa propre session et sa propre file.
      const passage = newPassage();
      passage.localId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      passage.mimeType = recorder.mimeType || 'audio/webm';
      passage.active = true;
      passage.status = 'recording';
      passage.startedAt = Date.now();
      dictation = passage;
      transcriptPassages.push(passage);
      resetVad();

      if (!(await armerRecorder(passage))) {
        const idx = transcriptPassages.indexOf(passage);
        if (idx >= 0) transcriptPassages.splice(idx, 1);
        dictation = newPassage();
        return;
      }

      // --- Ouverture de la session côté serveur ----------------------------
      // Seul le passage en TÊTE de file parle au serveur en direct. Derrière
      // un passage en cours de transcription, on enregistre localement : le
      // worker ouvrira la session quand la file sera vidée, et rattrapera
      // les fragments déjà bufferisés sans interrompre la dictée.
      try {
        passage.consultationId = await ensureConsultation();
        if (!pipeline.queue.length) {
          await startLivePassage(passage);
        }
      } catch (err) {
        // Serveur injoignable : on enregistre quand même. Les fragments
        // s'accumulent localement et le worker les enverra plus tard.
        toast(T('dictation.server_unreachable', { error: err.message }), 'warning', 9000);
      }

      await bestEffort(() => audioStore.createSession({
        localId: passage.localId,
        serverSessionId: passage.sessionId,
        consultationId: passage.consultationId,
        mimeType: passage.mimeType,
        label: buildTitle(),
      }), 'création de la session');

      // Un fragment toutes les quelques secondes : c'est l'unité de
      // téléversement, donc aussi le pire cas de perte sur une panne franche.
      recorder.mediaRecorder.start(dictationConfig.chunkSeconds * 1000);

      state.recording = true;
      state.paused = false;
      state.pausedAt = 0;
      state.recordedSeconds = 0;
      $('timer').textContent = '00:00';

      startTimer();
      startWaveform(recorder.stream);
      acquireWakeLock();          // empêche la mise en veille pendant la dictée
      updateBeforeUnload();
    } catch (err) {
      console.warn('Démarrage de la dictée impossible :', err);
      toast(T('mic.recorder_failed', { error: err.message }), 'error');
      if (recorder.stream) {
        recorder.stream.getTracks().forEach((track) => track.stop());
        recorder.stream = null;
      }
      recorder.mediaRecorder = null;
      const failedPassage = dictation;
      if (failedPassage.sessionId) {
        api(`/api/dictation/${failedPassage.sessionId}/cancel`, { method: 'POST' })
          .catch(() => {});
      }
      await bestEffort(() => audioStore.remove(failedPassage.localId), 'nettoyage');
      const idx = transcriptPassages.indexOf(failedPassage);
      if (idx >= 0) transcriptPassages.splice(idx, 1);
      dictation = newPassage();
    } finally {
      state.starting = false;
      updateRecordingUI();
      updateActionButtons();
    }
  }

  /** Le micro est-il encore utilisable ? (piste vivante et audible) */
  function microVivant() {
    if (!recorder.stream) return false;
    const pistes = recorder.stream.getAudioTracks();
    return pistes.length > 0 && pistes.some((t) => t.readyState === 'live' && !t.muted);
  }

  /** Vrai si le MediaRecorder peut encore enregistrer (ni inactive ni clos). */
  function recorderVivant() {
    return Boolean(recorder.mediaRecorder)
      && recorder.mediaRecorder.state !== 'inactive';
  }

  let rearmementEnCours = false;

  /**
   * Reprend la capture sur la MÊME dictée après qu'iOS a repris le micro.
   *
   * iOS suspend une PWA en arrière-plan et libère le périphérique : au retour,
   * la piste est ``ended`` et le MediaRecorder ``inactive``. Jusqu'ici, le
   * bouton lecture levait alors ``InvalidStateError`` sans que rien ne le
   * rattrape — l'écran restait « en pause » et le bouton d'enregistrement
   * restait désactivé, d'où « il faut terminer puis recommencer ».
   *
   * On rouvre le micro et on recrée un MediaRecorder, mais on NE touche PAS à
   * ``dictation`` : même session serveur, même compteur ``seq``. Le serveur
   * n'exige qu'une suite continue de numéros, et les fragments WebM se
   * concatènent (voir app/dictation.py).
   */
  async function rearmCapture() {
    if (!state.recording || rearmementEnCours) return false;
    if (recorderVivant() && microVivant()) return true;
    rearmementEnCours = true;
    try {
      recorder.microPerche = false;
      if (recorder.stream) {
        recorder.stream.getTracks().forEach((track) => { track.onended = null; track.stop(); });
        recorder.stream = null;
      }
      recorder.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!(await armerRecorder(dictation))) {
        await abandonApresEchecMicro();
        return false;
      }
      // Le MediaRecorder neuf redémarre en pause si la dictée l'était : on
      // réarme en enregistrement, l'état de pause sera remis par l'appelant.
      recorder.mediaRecorder.start(dictationConfig.chunkSeconds * 1000);
      state.paused = false;
      state.pausedAt = 0;
      startWaveform(recorder.stream);
      acquireWakeLock();
      updateRecordingUI();
      toast(T('dictation.mic_resumed'), 'info', 4000);
      return true;
    } catch (err) {
      console.warn('Réarmement du micro impossible :', err);
      await abandonApresEchecMicro(err);
      return false;
    } finally {
      rearmementEnCours = false;
    }
  }

  /**
   * Le micro n'est pas revenu : on le DIT et on ne laisse jamais un bouton
   * mort. La dictée n'est pas perdue — l'audio déjà reçu reste sur le serveur
   * ou dans le navigateur, et la transcription reprendra avec ce qui a été
   * reçu.
   */
  async function abandonApresEchecMicro(err) {
    recorder.microPerche = true;
    updateRecordingUI();
    const message = (err && err.name === 'NotAllowedError')
      ? T('mic.denied')
      : T('dictation.mic_lost_after_resume');
    toast(message, 'warning', 12000);
  }

  /** Le seul contrôle d'enregistrement : Enregistrer / Pause / Reprendre. */
  function toggleRecording() {
    if (state.starting || state.stopping || state.generating || state.importing) return;
    if (!state.recording) {
      // État résiduel (clôture interrompue) : on termine le passage avant
      // d'en démarrer un autre, plutôt que de l'orpheliner.
      if (dictation.active) {
        closePassage('recover');
        return;
      }
      startRecording();
      return;
    }
    if (state.paused) {
      reprendreEnregistrement();
      return;
    }
    mettreEnPauseEnregistrement();
  }

  /**
   * Reprendre : un simple resume() suffit si le recorder a survécu ; sinon
   * (iOS a repris le micro pendant l'absence) on réarme la capture sur la
   * même dictée. Aucune de ces deux voies ne laisse l'exception s'échapper :
   * une exception ici gelait l'interface sans le moindre message.
   */
  async function reprendreEnregistrement() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    state.pausedAt = 0;
    if (!recorderVivant() || !microVivant()) {
      if (!(await rearmCapture())) return;
      resetVad();
      updateRecordingUI();
      updateDictationStatus();
      return;
    }
    try {
      if (recorder.mediaRecorder.state === 'paused') recorder.mediaRecorder.resume();
      state.paused = false;
      resetVad();  // la pause a interrompu le signal : on repart de zéro
    } catch (err) {
      console.warn('resume() refusé, réarmement :', err);
      if (!(await rearmCapture())) return;
      resetVad();
    }
    updateRecordingUI();
    updateDictationStatus();
  }

  /**
   * Mettre en pause, sans jamais lever : un pause() refusé n'est pas une
   * panne. La pause ouvre la fenêtre de grâce : reprendre avant son terme
   * continue le même passage, la laisser expirer le clôt et le met en file.
   */
  function mettreEnPauseEnregistrement() {
    try {
      if (recorder.mediaRecorder && recorder.mediaRecorder.state === 'recording') {
        recorder.mediaRecorder.pause();
      }
      state.paused = true;
      state.pausedAt = Date.now();
      resetVad();
    } catch (err) {
      console.warn('pause() refusé :', err);
      state.paused = true;
      state.pausedAt = Date.now();
    }
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(() => {
      if (state.recording && state.paused) closePassage('grace');
    }, PASSAGE_GRACE_MS);
    updateRecordingUI();
    updateDictationStatus();
  }

  /**
   * Arrête le micro et attend le tout dernier fragment du passage.
   *
   * MediaRecorder émet un « ondataavailable » final après stop() : sans cette
   * attente, les dernières secondes de la dictée seraient perdues — exactement
   * le passage où le médecin conclut.
   */
  function stopMicrophone(passage) {
    return new Promise((resolve) => {
      const stopTracks = () => {
        if (recorder.stream) {
          recorder.stream.getTracks().forEach((track) => track.stop());
          recorder.stream = null;
        }
      };
      const cleanup = () => {
        state.recording = false;
        state.paused = false;
        state.pausedAt = 0;
        stopTimer();
        stopWaveform();
        releaseWakeLock();
        recorder.mediaRecorder = null;
        stopTracks();
        updateRecordingUI();
        resolve();
      };

      if (!recorder.mediaRecorder || recorder.mediaRecorder.state === 'inactive') {
        cleanup();
        return;
      }
      recorder.mediaRecorder.onstop = cleanup;
      recorder.mediaRecorder.stop();
    });
  }

  /**
   * Clôt le passage actif : arrêt local, mise en file, retour immédiat au
   * bouton « Enregistrer ». La transcription se poursuit en arrière-plan.
   *
   * Un passage sans aucun fragment (démarrage avorté, micro muet) est
   * simplement abandonné : rien à transcrire, rien à rattacher.
   */
  function closePassage(reason = 'pause') {
    if (closePromise) return closePromise;
    if (!dictation.active) return Promise.resolve(true);
    closePromise = (async () => {
      const passage = dictation;
      state.stopping = true;
      clearTimeout(pauseTimer);
      pauseTimer = null;
      state.pausedAt = 0;
      updateRecordingUI();
      try {
        await stopMicrophone(passage);
        passage.active = false;
        passage.closedAt = Date.now();
        state.recording = false;
        state.paused = false;
        if (passage.livePromise) await passage.livePromise.catch(() => {});
        if (!passage.seq) {
          if (passage.sessionId) {
            try {
              await api(`/api/dictation/${passage.sessionId}/cancel`, { method: 'POST' });
            } catch (_) { /* session vide : le nettoyage serveur s'en charge */ }
          }
          await bestEffort(() => audioStore.remove(passage.localId), 'nettoyage');
          const idx = transcriptPassages.indexOf(passage);
          if (idx >= 0) transcriptPassages.splice(idx, 1);
          dictation = newPassage();
          return true;
        }
        passage.status = 'queued';
        pipeline.queue.push(passage);
        dictation = newPassage();
        pumpPipeline();
        return true;
      } catch (err) {
        console.warn(`Clôture du passage (${reason}) impossible :`, err);
        toast(T('dictation.close_failed'), 'warning', 9000);
        return false;
      } finally {
        state.stopping = false;
        updateRecordingUI();
        updateDictationStatus();
        updateActionButtons();
        updateBeforeUnload();
        closePromise = null;
      }
    })();
    return closePromise;
  }

  function warnBeforeUnload(event) {
    event.preventDefault();
    event.returnValue = '';
    return '';
  }

  /* =========================================================================
   * 5. MÉTADONNÉES, TRANSCRIPTION ET MISE EN FORME
   * ====================================================================== */

  /* -------------------------------------------------------------------------
   * Métadonnées de la consultation
   * ----------------------------------------------------------------------
   * Le médecin dicte déjà la raison de consultation au début de sa dictée :
   * ces champs sont donc relus dans la transcription par le serveur après la
   * mise en forme, et non saisis au clavier. Ils ne servent qu'à reconnaître
   * la consultation dans la liste des brouillons. L'identité du patient (nom,
   * numéro de dossier) n'est volontairement ni saisie ni collectée.
   *
   * Les clés sont celles de l'API.
   * ---------------------------------------------------------------------- */
  const META_ELEMENTS = {
    consultation_date: 'metaDate',
    reason: 'metaReason',
    requester: 'metaRequester',
    accompanied_by: 'metaAccompanied',
  };

  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  /** Métadonnées saisies, dans la forme attendue par /api/generate. */
  function readMetadata() {
    return {
      consultation_date: $('metaDate').value.trim(),
      reason: $('metaReason').value.trim(),
      requester: $('metaRequester').value.trim(),
      accompanied_by: $('metaAccompanied').value.trim(),
    };
  }

  /**
   * Reporte dans les champs les métadonnées renvoyées par le serveur.
   * Le serveur a déjà arbitré : ce qu'il renvoie tient compte de ce qui avait
   * été saisi manuellement, on peut donc écrire sans condition.
   */
  function applyMetadata(metadata) {
    if (!metadata) return false;
    let filled = false;

    Object.keys(META_ELEMENTS).forEach((key) => {
      const field = $(META_ELEMENTS[key]);
      const value = (metadata[key] || '').trim();
      if (!field || !value) return;
      // Un <input type="date"> rejette silencieusement toute valeur qui n'est
      // pas au format ISO : mieux vaut garder l'ancienne que la vider.
      if (field.type === 'date' && !ISO_DATE.test(value)) return;
      if (field.value !== value) filled = true;
      field.value = value;
    });

    return filled;
  }

  /** Vide tous les champs de métadonnées. */
  function clearMetadata() {
    Object.values(META_ELEMENTS).forEach((id) => { $(id).value = ''; });
    $('metaDate').value = new Date().toISOString().slice(0, 10);
  }

  /** Crée le brouillon en base au premier besoin, puis retourne son identifiant. */
  async function ensureConsultation() {
    if (state.consultationId) return state.consultationId;
    const tpl = currentTemplate();
    const created = await api('/api/consultations', {
      method: 'POST',
      body: {
        title: buildTitle(),
        reason: $('metaReason').value.trim(),
        template_id: tpl ? tpl.id : null,
        raw_transcript: $('transcript').value,
      },
    });
    state.consultationId = created.id;
    return state.consultationId;
  }

  function buildTitle() {
    const tpl = currentTemplate();
    const label = $('metaReason').value.trim() || (tpl ? tpl.name : '');
    return [label || T('drafts.default_title')]
      .join(' — ').slice(0, 300);
  }

  async function sendForTranscription(blob, filename) {
    if (recordingBusy() || state.importing) {
      toast(T('dictation.busy_import'), 'warning');
      return;
    }
    state.importing = true;
    updateRecordingUI();
    updateActionButtons();
    const megabytes = (blob.size / 1048576).toFixed(1);

    // Même logique que generateNote()/runRetranscription() : un nouvel
    // import annule le précédent plutôt que de laisser les deux écrire dans
    // le même brouillon dans le désordre.
    if (pendingTranscribe) pendingTranscribe.abort();
    const controller = new AbortController();
    pendingTranscribe = controller;

    // Barre de progression persistante (alimentée par SSE pendant l'appel
    // bloquant) au lieu du voile plein écran : l'import d'un long fichier
    // peut durer plusieurs minutes.
    const bar = showProgressToast(T('transcribe.busy', { size: megabytes }));

    try {
      // Le brouillon existe avant l'envoi : si le navigateur se ferme pendant
      // la transcription, le serveur y écrit quand même le texte.
      const consultationId = await ensureConsultation();

      const form = new FormData();
      form.append('file', blob, filename);
      const tpl = currentTemplate();
      if (tpl) form.append('template_id', String(tpl.id));
      form.append('consultation_id', String(consultationId));

      const result = await api('/api/transcribe', {
        method: 'POST', signal: controller.signal, body: form,
      });
      bar.dismiss();

      // Supplantée par un import plus récent (voir le garde côté serveur) :
      // ce texte n'a jamais été écrit en base, on ne l'affiche donc pas non
      // plus — silencieusement, ce n'est pas un échec. L'audio, lui, a bien
      // été conservé (voir main.py) : loadRecordings() le montrera quand même.
      if (result.superseded) {
        loadRecordings();
        return;
      }

      const existing = $('transcript').value.trim();
      $('transcript').value = formatSentences(
        existing ? `${existing}\n\n${result.transcript}` : result.transcript,
      );
      resetTranscriptReveal();
      resetPipeline();

      if (result.geriatric || result.med_items) {
        transcriptCorrections = buildTranscriptCorrections(result.geriatric, result.med_items);
        renderTranscriptHtml($('transcript').value);
      }

      if (result.med_items) {
        state.medGroundingOn = true;
        renderMedItems(result.med_items, result.geriatric);
      }

      if (result.med_region) {
        renderMedRegion(result.med_region);
      }

      if (result.stt_language) state.transcriptLanguage = result.stt_language;
      updateTranscriptMeta(result);
      loadRecordings();
      showTranscriptEngine(result.stt_used);
      flashElement('transcriptFooter');
      updateActionButtons();
      toast(
        T('transcribe.done', {
          count: result.transcript.length,
          confidence: (result.confidence * 100).toFixed(0),
        }),
        'success',
      );
    } catch (err) {
      bar.dismiss();
      if (err.name !== 'AbortError') toast(err.message, 'error', 10000);
    } finally {
      if (pendingTranscribe === controller) {
        pendingTranscribe = null;
        // bar.dismiss() a déjà retiré le toast (succès ou échec) ; on libère
        // juste la référence pour que la prochaine opération reparte de zéro.
        progressToast = null;
        state.importing = false;
        updateRecordingUI();
        updateActionButtons();
      }
    }
  }

  function updateTranscriptMeta(result) {
    const characters = $('transcript').value.length;
    const parts = [T('transcript.characters', { count: characters })];
    // Durée totale : celle des enregistrements déjà rattachés, plus le
    // passage en cours. Le serveur ne renvoie que la durée du passage ; on ne
    // s'en sert qu'en dernier recours (draft sans liste d'enregistrements).
    const total = (state.recordingsSeconds || 0)
      + (state.recording ? state.recordedSeconds : 0);
    const duration = total || (result && result.duration_seconds) || 0;
    if (duration) {
      parts.push(T('transcript.audio', { duration: formatDuration(duration) }));
    }
    $('transcriptMeta').textContent = parts.join(' · ');
  }

  /* =========================================================================
   * VALIDATION — onglet « Validation » du panneau de transcription
   * ======================================================================
   * Deux contenus, tous deux en simple markdown comme le reste de
   * l'application : la rubrique « Corrections et éléments à valider »
   * (retirée de la note à la génération, ``renderCorrections``) puis l'audit
   * factuel audio↔note, section « Validation - 2e passe » (``renderSecondPassAudit``).
   * Bascule à côté de « Mettre en forme » (préférence par usager, défaut
   * OFF). Quand elle est active, chaque génération est suivie d'un contrôle :
   * l'AUDIO fait foi (la transcription Parakeet est trop imprécise pour servir
   * de référence) ; les écarts certains arrivent en SSE ``verification_chunk``
   * (JSON brut accumulé, re-rendu au fil de l'eau) et ``verification_result``.
   *
   * Pendant la vérification : roue sur le TITRE de l'onglet. La roue ne se
   * met à tourner qu'à la FIN de la génération (``showSecondPassPending``),
   * au moment où la rubrique « Corrections » vient d'être extraite — c'est
   * aussi là que l'onglet bascule sur grand écran. Sur mobile, on reste sur
   * la note générée. L'arrivée de l'audit ne force plus aucune bascule.
   * ====================================================================== */
  let secondPassTimeout = null;
  // Relecture périodique de l'audit pour l'émetteur (voir armerPollVerification) :
  // filet du filet — la secousse du flux SSE ne doit jamais priver l'onglet de
  // son résultat « Validation - 2e passe » sans un rechargement manuel.
  let pollVerificationTimeout = null;
  // Vrai seulement quand la vérification tourne VRAIMENT (après la fin de la
  // génération) : c'est la garde du toast de progression, qui doit survivre
  // au ``finally`` de generateNote tant que « Validation en cours… » s'affiche.
  let secondPassRunning = false;
  // Jeton attendu pour le PROCHAIN ``verification_chunk`` / ``verification_result``.
  // Distinct de ``state.generationToken`` : celui-ci est remis à null dès que
  // la réponse de /api/generate revient (le ``finally`` de generateNote), or
  // l'audit part en tâche de fond et publie PLUS TARD — sans ce jeton séparé,
  // tout résultat était rejeté en silence et la roue tournait indéfiniment.
  // Capturé AVANT le POST (``captureSecondPassToken``) : le « skipped » sans
  // audio est publié par le serveur avant même le début de la génération.
  let verificationPendingToken = null;
  // Un « skipped » est-il déjà arrivé pour CE jeton ? Stické pour toute la
  // tentative : il arrive souvent AVANT la réponse de /api/generate et doit
  // empêcher d'armer la roue pour rien à la fin de la génération.
  let verificationSkipped = false;

  function armerFiletSecondPass() {
    clearTimeout(secondPassTimeout);
    secondPassTimeout = setTimeout(() => {
      clearTimeout(pollVerificationTimeout);
      pollVerificationTimeout = null;
      verificationPendingToken = null;
      verificationSkipped = false;
      secondPassRunning = false;
      setSecondPassSpinner(false);
      $('secondPassPending').classList.add('hidden');
      $('secondPassAudit').classList.add('hidden');
      if (progressToast) {
        progressToast.dismiss();
        progressToast = null;
      }
    }, 180000);
  }

  /**
   * Relecture périodique de l'audit pour l'émetteur. Le résultat « Validation »
   * part normalement en SSE ``verification_result`` ; si le flux s'est cassé
   * (proxy, file saturée — un onglet qui vient de lancer une génération n'a
   * pas toujours de connexion SSE fiable), l'onglet relit ici la consultation
   * persistée toutes les ~5 s et affiche l'audit dès qu'il y est écrit — sans
   * saut d'onglet (``basculer=false``). Le SSE gagnant reste prioritaire :
   * ``renderSecondPass`` passe par ``stopSecondPassPending``, qui coupe le
   * sondage. Ne s'arme que pour l'émetteur (couplé à ``showSecondPassPending``) ;
   * un « suiveur » garde le flux SSE et ``recoverMissedVerification``.
   */
  function armerPollVerification() {
    clearTimeout(pollVerificationTimeout);
    if (!state.consultationId || !verificationPendingToken) return;
    pollVerificationTimeout = setTimeout(async () => {
      if (!verificationPendingToken || !secondPassRunning) return;
      try {
        const draft = await api(`/api/consultations/${state.consultationId}`);
        if (draft && draft.verification_json) {
          renderSecondPass(JSON.parse(draft.verification_json), false);
          return;
        }
      } catch (_) { /* relecture au mieux : jamais bloquante */ }
      armerPollVerification();
    }, 5000);
  }

  function selectDicteeTab(tab) {
    const vues = {
      transcript: $('transcriptView'),
      secondpass: $('secondPassView'),
      documents: $('documentsView'),
    };
    if (!vues.transcript || !vues.secondpass) return;
    if (tab !== 'documents') tab = tab === 'secondpass' ? 'secondpass' : 'transcript';

    // Seule la classe « hidden » change : chaque vue garde SA disposition
    // (flex) intacte, la bascule est donc structurellement garantie.
    Object.entries(vues).forEach(([cle, vue]) => {
      if (vue) vue.classList.toggle('hidden', cle !== tab);
    });

    const onglets = {
      transcript: $('tabTranscript'),
      secondpass: $('tabSecondPass'),
      documents: $('tabDocuments'),
    };
    Object.entries(onglets).forEach(([cle, onglet]) => {
      if (!onglet) return;
      const actif = cle === tab;
      onglet.classList.toggle('accent-tab', actif);
      onglet.classList.toggle('text-slate-700', actif);
      onglet.classList.toggle('text-slate-500', !actif);
      onglet.setAttribute('aria-selected', actif ? 'true' : 'false');
    });

    // À l'ouverture de l'onglet, on relit l'état réel : un autre appareil a
    // pu envoyer ou relire un document entre-temps.
    if (tab === 'documents') loadDocuments();
  }

  function setSecondPassSpinner(actif) {
    const roue = $('secondPassSpinner');
    if (roue) roue.classList.toggle('hidden', !actif);
  }

  /**
   * Sépare la note de sa rubrique finale « Corrections et éléments à valider »
   * (fr « … à valider », en « … items to verify »). Coupe au DERNIER titre
   * correspondant — la rubrique est toujours en fin de note. Sans rubrique :
   * corrections vide. Le corps seul est le document clinique ; la rubrique
   * part dans l'onglet « Validation ».
   */
  function splitCorrections(md) {
    const lignes = (md || '').split(/\r?\n/);
    let coupe = -1;
    for (let i = lignes.length - 1; i >= 0; i--) {
      if (/^#{1,6}\s+[^\n]*(?:valid|vérif|verify|corrections)[^\n]*$/i.test(lignes[i])) {
        coupe = i;
        break;
      }
    }
    if (coupe === -1) return { note: md || '', corrections: '' };
    const note = lignes.slice(0, coupe).join('\n').replace(/\s+$/, '') + '\n';
    const corrections = lignes.slice(coupe).join('\n').trim();
    return { note, corrections };
  }

  // Dernière rubrique « Corrections » rendue dans l'onglet Validation : on
  // évite de re-rendre le markdown à chaque frame de dévoilement tant que le
  // texte n'a pas bougé (la rubrique ne fait que croître pendant le stream).
  let correctionsRendu = null;

  /**
   * Affiche la rubrique « Corrections et éléments à valider » dans l'onglet
   * Validation, en simple markdown (intitulé de la rubrique compris). Ne
   * touche JAMAIS à la roue ni à l'état « en cours » : la roue ne démarre
   * qu'à la fin de la génération (``showSecondPassPending``).
   */
  function renderCorrections(md) {
    const bloc = $('secondPassCorrections');
    if (!bloc) return;
    const texte = (md || '').trim();
    if (!texte) {
      bloc.classList.add('hidden');
      bloc.innerHTML = '';
      correctionsRendu = null;
      return;
    }
    if (texte === correctionsRendu) return;
    bloc.innerHTML = markdownToHtml(texte);
    correctionsRendu = texte;
    bloc.classList.remove('hidden');
  }

  /**
   * Retient le jeton de CETTE génération avant le POST : les évènements
   * ``verification_chunk`` / ``verification_result`` le porteront. Ne démarre
   * ni la roue ni le filet — la vérification n'a pas encore commencé.
   */
  function captureSecondPassToken() {
    clearTimeout(secondPassTimeout);
    secondPassTimeout = null;
    verificationPendingToken = state.generationToken;
    verificationSkipped = false;
    secondPassRunning = false;
  }

  /**
   * Retient le jeton de la revue clinique pour CE lancement.
   *
   * La revue est un appel séparé, sans audio : elle peut revenir avant l'audit,
   * voire avant la fin de la réponse de /api/generate sur une note courte. Le
   * jeton est donc capturé avant le POST, et le filet ne s'arme qu'à l'arrivée
   * du premier morceau (voir ``onReviewChunk``).
   */
  function captureReviewToken() {
    clearTimeout(reviewTimeout);
    reviewTimeout = null;
    reviewPendingToken = state.generationToken;
    reviewRunning = false;
    renderClinicalReview(null);
  }

  /** Remise à zéro de la vue « Validation » au début d'une nouvelle tentative. */
  function clearSecondPassView() {
    clearTimeout(secondPassTimeout);
    secondPassTimeout = null;
    clearTimeout(pollVerificationTimeout);
    pollVerificationTimeout = null;
    verificationPendingToken = null;
    verificationSkipped = false;
    secondPassRunning = false;
    setSecondPassSpinner(false);
    $('secondPassPending').classList.add('hidden');
    const audit = $('secondPassAudit');
    if (audit) {
      audit.classList.add('hidden');
      audit.innerHTML = '';
    }
    // Revue clinique : même remise à zéro, elle est indépendante de l'audit.
    clearTimeout(reviewTimeout);
    reviewTimeout = null;
    reviewPendingToken = null;
    reviewRunning = false;
    renderClinicalReview(null);
    renderMedRegion(null);
  }

  /** Fin de génération + « Validation » : la vérification COMMENCE — roue et filet. */
  function showSecondPassPending() {
    secondPassRunning = true;
    setSecondPassSpinner(true);
    $('secondPassPending').classList.remove('hidden');
    const audit = $('secondPassAudit');
    if (audit) {
      audit.classList.add('hidden');
      audit.innerHTML = '';
    }
    armerFiletSecondPass();
    armerPollVerification();
  }

  function stopSecondPassPending() {
    clearTimeout(secondPassTimeout);
    secondPassTimeout = null;
    clearTimeout(pollVerificationTimeout);
    pollVerificationTimeout = null;
    verificationPendingToken = null;
    secondPassRunning = false;
    setSecondPassSpinner(false);
    $('secondPassPending').classList.add('hidden');
  }

  /**
   * Rend la section « Validation - 2e passe » en markdown, au fil de l'eau
   * (``verification_chunk``) comme à l'arrivée du résultat final. Un
   * ``resultat`` nul (audit jamais exécuté ou sauté) masque la section.
   */
  function renderSecondPassAudit(resultat) {
    const audit = $('secondPassAudit');
    if (!audit) return;
    const omissions = (resultat && resultat.omissions) || [];
    const inventions = (resultat && resultat.inventions) || [];
    const confiance = (resultat && resultat.confiance) || '';

    if (!resultat) {
      audit.classList.add('hidden');
      audit.innerHTML = '';
      return;
    }

    const lignes = [`## ${T('secondpass.audit_title')}`];
    if (!omissions.length && !inventions.length) {
      lignes.push('', `*${T('secondpass.empty')}*`);
    } else {
      if (omissions.length) {
        lignes.push('', `**${T('secondpass.omissions')}**`);
        for (const item of omissions) lignes.push(`- ${item}`);
      }
      if (inventions.length) {
        lignes.push('', `**${T('secondpass.inventions')}**`);
        for (const item of inventions) lignes.push(`- ${item}`);
      }
    }
    if (confiance) {
      lignes.push('', `*${T('secondpass.confidence')} : ${confiance}*`);
    }
    audit.innerHTML = markdownToHtml(lignes.join('\n'));
    audit.classList.remove('hidden');
  }

  /**
   * Rend les listes plates en markdown. ``basculer`` : true à l'ARRIVÉE du
   * résultat en direct (l'onglet s'ouvre alors), false pour un réaffichage
   * silencieux (rechargement de page — jamais de saut d'onglet au chargement).
   */
  function renderSecondPass(resultat, basculer) {
    stopSecondPassPending();
    renderSecondPassAudit(resultat);
    if (basculer) {
      // Sur mobile, on ne quitte JAMAIS la note générée à l'arrivée de
      // l'audit : l'usager bascule lui-même vers l'onglet quand il veut.
      selectDicteeTab('secondpass');
    }
  }

  /**
   * Parse progressif d'un JSON tronqué en cours de diffusion.
   *
   * Cas complet : parse strict. Sinon, le schéma de l'audit est FIXE
   * (``{"omissions":[...],"inventions":[...],"confiance":"..."}``) : on
   * récupère ce qui est déjà complet — chaque item fermé de liste, la
   * confiance une fois son guillemet fermé — et on ignore le reste encore
   * en écriture. Les listes se complètent ainsi item par item au fil des
   * morceaux, sans jamais afficher une ligne à moitié écrite.
   */
  function parseProgressiveJson(texte) {
    try {
      return JSON.parse(texte);
    } catch (_) { /* tronqué : récupération ci-dessous */ }

    const donnees = { omissions: [], inventions: [], confiance: '' };

    // Lit une chaîne JSON complète débutant au guillemet ``debut`` (gère les
    // échappements). Retourne ``{ valeur, fin }`` ou ``null`` si non fermée.
    const lireChaine = (debut) => {
      let i = debut + 1;
      while (i < texte.length) {
        const c = texte[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '"') {
          try { return { valeur: JSON.parse(texte.slice(debut, i + 1)), fin: i + 1 }; }
          catch (_) { return null; }
        }
        i++;
      }
      return null;
    };

    const extraireListe = (cle) => {
      const posCle = texte.indexOf(`"${cle}"`);
      if (posCle < 0) return;
      const posDeuxPoints = texte.indexOf(':', posCle + cle.length + 2);
      if (posDeuxPoints < 0) return;
      const posCrochet = texte.indexOf('[', posDeuxPoints);
      if (posCrochet < 0) return;
      let i = posCrochet + 1;
      while (i < texte.length) {
        const c = texte[i];
        if (c === ']') return;   // liste fermée : on n'absorbe jamais la suite
        if (c === ',') { i++; continue; }
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
        if (c === '"') {
          const item = lireChaine(i);
          if (item === null) return;   // item en cours d'écriture : on s'arrête
          donnees[cle].push(item.valeur);
          i = item.fin;
        } else {
          return;   // format inattendu : on s'arrête
        }
      }
    };

    const extraireConfiance = () => {
      const posCle = texte.indexOf('"confiance"');
      if (posCle < 0) return;
      const posDeuxPoints = texte.indexOf(':', posCle + '"confiance"'.length);
      if (posDeuxPoints < 0) return;
      let i = posDeuxPoints + 1;
      while (i < texte.length && (texte[i] === ' ' || texte[i] === '\t')) i++;
      if (texte[i] !== '"') return;
      i++;
      const debut = i;
      while (i < texte.length && texte[i] !== '"') i++;
      if (i >= texte.length) return;   // valeur non fermée
      donnees.confiance = texte.slice(debut, i);
    };

    extraireListe('omissions');
    extraireListe('inventions');
    extraireConfiance();
    if (donnees.omissions.length || donnees.inventions.length || donnees.confiance) {
      return donnees;
    }
    return null;
  }

  /**
   * L'audit « Validation » est diffusé à TOUS les onglets du même usager.
   * Seul l'onglet qui a ARMÉ la vérification porte le jeton attendu
   * (``verificationPendingToken``) ; les autres — « suiveurs », un autre
   * appareil suivant la même consultation — n'ont pas ce jeton mais
   * n'en appliquent pas moins les évènements : sans quoi un onglet qui suit
   * la dictée lancée sur un autre appareil ne verrait jamais la vérification
   * arriver sans rafraîchir. Un onglet qui a SA PROPRE vérification en
   * attente, en revanche, n'applique que la sienne (il ignore les jetons
   * étrangers tant que la sienne n'est pas résolue).
   */
  function estEmetteurVerification(donnees) {
    return Boolean(donnees.generation_token)
      && donnees.generation_token === verificationPendingToken;
  }

  function onVerificationChunk(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    const emetteur = estEmetteurVerification(payload);
    if (verificationPendingToken && !emetteur) return;
    if (verificationSkipped && !emetteur) return;
    const texte = payload.text || '';
    if (!texte.trim()) return;
    const donnees = parseProgressiveJson(texte);
    if (!donnees) return;
    // Suiveur : l'audit coule pour la note qu'on regarde — le toast de
    // génération passe en phase « Validation » (il partira au résultat final).
    if (!emetteur && progressToast && progressToast.setMessage) {
      clearTimeout(followerGenTimer);
      followerGenTimer = null;
      progressToast.setMessage(T('generate.validating'));
    }
    // Rendu en direct, sans toucher à la roue : la vérification continue.
    renderSecondPassAudit({
      omissions: Array.isArray(donnees.omissions) ? donnees.omissions : [],
      inventions: Array.isArray(donnees.inventions) ? donnees.inventions : [],
      confiance: donnees.confiance || '',
    });
  }

  function onVerificationResult(evt) {
    let donnees;
    try {
      donnees = JSON.parse(evt.data || '{}');
    } catch {
      return;
    }
    if (String(donnees.consultation_id) !== String(state.consultationId)) return;
    const emetteur = estEmetteurVerification(donnees);
    if (verificationPendingToken && !emetteur) return;
    // Suiveur : la vérification est terminée pour la note qu'on regarde — le
    // toast de génération (passé en « Validation » par les morceaux) s'éteint.
    if (!emetteur) {
      clearTimeout(followerGenTimer);
      followerGenTimer = null;
      if (progressToast) { progressToast.dismiss(); progressToast = null; }
    }
    verificationPendingToken = null;
    if (donnees.skipped) {
      // Audit impossible côté serveur (pas d'audio, échec) : arrêt immédiat
      // de la roue et du toast, sans bascule d'onglet ni message trompeur.
      // Souvent publié AVANT la réponse de /api/generate : ``verificationSkipped``
      // empêche alors d'armer la roue pour rien à la fin de la génération.
      // Seul l'onglet émetteur réagit : un suiveur garde ce que ``loadDraft``
      // a déjà affiché depuis l'état persisté — rien de nouveau à montrer.
      if (!emetteur) return;
      verificationSkipped = true;
      const verifEnCours = secondPassRunning;
      renderSecondPass(null, false);
      if (verifEnCours) {
        if (progressToast) {
          progressToast.dismiss();
          progressToast = null;
        }
      }
      return;
    }
    renderSecondPass({
      omissions: Array.isArray(donnees.omissions) ? donnees.omissions : [],
      inventions: Array.isArray(donnees.inventions) ? donnees.inventions : [],
      confiance: donnees.confiance || '',
    }, true);
    if (progressToast) {
      progressToast.dismiss();
      progressToast = null;
    }
  }

  /* =========================================================================
   * 9 ter. REVUE CLINIQUE (appel séparé, sans audio)
   * ========================================================================
   * Distincte de « Validation » : elle relit la NOTE en clinicien et rend des
   * pistes (interactions, éléments à considérer). Elle ne renvoie pas l'audio,
   * donc elle arrive souvent APRÈS l'audit sans le retarder. Même jeton de
   * génération, mêmes garde-fous : seul l'onglet émetteur applique le résultat.
   * ====================================================================== */
  let reviewPendingToken = null;
  let reviewRunning = false;
  let reviewTimeout = null;

  function armerFiletReview() {
    clearTimeout(reviewTimeout);
    // 180 s comme l'audit : la revue est plus courte (~33 s mesurées), mais le
    // filet doit couvrir un modèle lent ou une file saturée.
    reviewTimeout = setTimeout(() => {
      reviewPendingToken = null;
      reviewRunning = false;
      renderClinicalReview(null);
    }, 180000);
  }

  function onReviewChunk(evt) {
    let donnees;
    try {
      donnees = JSON.parse(evt.data || '{}');
    } catch {
      return;
    }
    if (String(donnees.consultation_id) !== String(state.consultationId)) return;
    if (reviewPendingToken && donnees.generation_token !== reviewPendingToken) return;
    // Premier morceau : la revue tourne vraiment — on arme le filet une fois.
    if (!reviewRunning) {
      reviewRunning = true;
      armerFiletReview();
    }
    const partiel = parseProgressiveReview(donnees.text || '');
    if (partiel) renderClinicalReview(partiel);
  }

  function onReviewResult(evt) {
    let donnees;
    try {
      donnees = JSON.parse(evt.data || '{}');
    } catch {
      return;
    }
    if (String(donnees.consultation_id) !== String(state.consultationId)) return;
    if (reviewPendingToken && donnees.generation_token !== reviewPendingToken) return;
    reviewPendingToken = null;
    reviewRunning = false;
    clearTimeout(reviewTimeout);
    if (donnees.skipped) {
      renderClinicalReview(null);
      return;
    }
    renderClinicalReview({
      interactions: Array.isArray(donnees.interactions) ? donnees.interactions : [],
      considerations: Array.isArray(donnees.considerations) ? donnees.considerations : [],
    });
  }

  /**
   * Parse progressif de la revue (schéma plat, plus simple que l'audit).
   * Réutilise ``parseProgressiveJson`` en l'enveloppant dans la forme
   * ``{review: ...}`` qu'il sait déjà reconstruire.
   */
  function parseProgressiveReview(texte) {
    const enveloppe = parseProgressiveJson(`{"audit":{},"review":${texte}}`);
    if (enveloppe && enveloppe.review) return enveloppe.review;
    return null;
  }

  /**
   * Rend la revue clinique sous l'audit. ``null`` efface la section.
   * Section distincte et visuellement séparée : l'audit dit « ceci est faux »,
   * la revue dit « voici une piste » — les mêler laisserait croire que les
   * suggestions sont des constats.
   */
  function renderClinicalReview(resultat) {
    const bloc = $('clinicalReview');
    if (!bloc) return;
    if (!resultat) {
      bloc.classList.add('hidden');
      bloc.innerHTML = '';
      return;
    }
    const interactions = resultat.interactions || [];
    const considerations = resultat.considerations || [];
    const lignes = [`## ${T('secondpass.review_title')}`];
    lignes.push('', `*${T('secondpass.review_disclaimer')}*`);
    if (!interactions.length && !considerations.length) {
      lignes.push('', `*${T('secondpass.review_empty')}*`);
    } else {
      if (interactions.length) {
        lignes.push('', `**${T('secondpass.interactions')}**`);
        for (const item of interactions) lignes.push(`- ${item}`);
      }
      if (considerations.length) {
        lignes.push('', `**${T('secondpass.considerations')}**`);
        for (const item of considerations) lignes.push(`- ${item}`);
      }
    }
    bloc.innerHTML = markdownToHtml(lignes.join('\n'));
    bloc.classList.remove('hidden');
  }

  /**
   * « Mettre en forme » : bloque la dictée, clôt le passage actif, attend la
   * file de transcription, puis génère. Un second clic pendant l'opération
   * annule la génération en cours et repart — c'est la seule action offerte.
   */
  async function generateNote() {
    if (state.starting || state.stopping) return;
    if (state.importing) {
      toast(T('rec.transcribing'), 'info', 4000);
      return;
    }
    const run = ++generationRun;
    if (pendingGenerate) pendingGenerate.abort();
    state.generating = true;
    updateRecordingUI();
    updateActionButtons();
    try {
      if (state.recording || dictation.active) {
        const closed = await closePassage('generate');
        if (closed === false) return;
      }
      if (run !== generationRun) return;
      const ok = await drainPipeline();
      if (run !== generationRun) return;
      if (!ok) {
        toast(T('dictation.failed'), 'warning', 9000);
        return;
      }
      await generateNoteInner(run);
    } finally {
      if (run === generationRun) {
        state.generating = false;
        updateRecordingUI();
        updateActionButtons();
      }
    }
  }

  async function generateNoteInner(run) {
    const transcript = $('transcript').value.trim();
    const tpl = currentTemplate();

    if (!transcript && !audioOnlyReady() && !documentsReady()) {
      toast(T('generate.empty'), 'warning');
      return;
    }
    if (!tpl) {
      toast(T('generate.no_template'), 'warning');
      return;
    }

    // Régénérer remplace toujours la note affichée par la nouvelle — on ne
    // prévient que s'il y a réellement une modification à perdre, pour ne
    // pas interrompre le cas courant (première génération, ou régénération
    // sans qu'on ait touché au texte depuis).
    if (
      state.lastGeneratedMarkdown
      && $('markdownEditor').value.trim() !== state.lastGeneratedMarkdown.trim()
      && !window.confirm(T('generate.confirm_overwrite'))
    ) {
      return;
    }

    // Un clic pendant qu'une génération tourne déjà annule la précédente :
    // sur un point de terminaison lent (auto-hébergé), les deux finiraient
    // sinon par se terminer l'une après l'autre, la seconde écrasant
    // silencieusement le résultat de la première sans qu'on sache laquelle
    // est réellement affichée (voir le garde-fou serveur, qui rejette de
    // toute façon toute réponse devenue périmée entre-temps).
    if (pendingGenerate) pendingGenerate.abort();
    const controller = new AbortController();
    pendingGenerate = controller;

    // Une régénération peut écraser une note déjà en place : on conserve
    // l'ancien texte pour pouvoir le restituer si la nouvelle échoue en
    // plein flux, et on ouvre un jeton que le serveur répétera dans chaque
    // morceau diffusé en direct — seuls les morceaux portant CE jeton seront
    // appliqués (voir onGenerationChunk).
    state.preGenerateMarkdown = $('markdownEditor').value;
    // La rubrique « Corrections » affichée accompagne la note : restituée
    // aussi si la nouvelle génération échoue.
    state.preGenerateCorrections = correctionsRendu || '';
    state.generationToken = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random());

    // Une génération étrangère éventuellement suivie cède la place à la
    // nôtre : on referme la machinerie de suivi (jeton, filet, toast) avant
    // de réarmer le rendu pour CE flux.
    terminateFollowerGen();
    // Le voile plein écran laisserait le texte généré invisible : à la place
    // on force la vue « Aperçu » (où le texte défilera en direct) et on pose
    // le toast de progression unifié (connexion → génération). Une note déjà
    // présente est effacée pour laisser place à la nouvelle, qui arrivera en
    // streaming (et l'ancienne est restituée si la génération échoue). Un
    // clic de régénération repart aussi d'un flux de rendu vierge.
    if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
    genText = '';
    genSeq = 0;
    genShown = '';
    lastGenRender = 0;
    genThoughtPhase = false;
    genTextStarted = false;
    hideThinkingIndicator();
    setGenerating(true);
    $('markdownEditor').value = '';
    renderCorrections('');
    clearSecondPassView();
    showPreview();
    setMobilePane('note');

    try {
      const consultationId = await ensureConsultation();
      // Phase « envoi » : la requête part réellement vers le serveur.
      if (progressToast && progressToast.setMessage) progressToast.setMessage(T('generate.sending'));
      // La vérification ne commence qu'à la FIN de la génération (la roue de
      // l'onglet aussi) ; on ne fait ici que retenir le jeton — le
      // « skipped » sans audio est publié par le serveur dès le début.
      if (state.secondPass) captureSecondPassToken();
      // Revue clinique : appel séparé, armé indépendamment de « Validation ».
      // On retient le jeton AVANT le POST pour ne pas rater un résultat publié
      // très tôt (note courte → revue rapide).
      captureReviewToken();
      const result = await api('/api/generate', {
        method: 'POST',
        signal: controller.signal,
        body: Object.assign({
          template_id: tpl.id,
          transcript,
          consultation_id: consultationId,
          extra_instructions: $('ctxExtra').value.trim(),
          generation_token: state.generationToken,
          second_pass: state.secondPass,
        }, readMetadata()),
      });

      // Supplantée par un AUTRE onglet (un onglet ne se supplante jamais
      // lui-même : son clic annule sa propre requête, AbortError). Le serveur
      // n'a rien persisté : on ne touche à rien — l'écran garde le texte déjà
      // affiché, et l'évènement ``generated`` de l'onglet gagnant
      // resynchronisera ce brouillon dans un instant.
      if (result.superseded) {
        // Aucune vérification ne suivra : le jeton retenu avant le POST ne
        // servira plus.
        stopSecondPassPending();
        return;
      }
      state.consultationId = result.consultation_id;
      // La réponse finale est LA source de vérité. Le serveur y renvoie le
      // corps sans la rubrique « Corrections » (``markdown``) et la rubrique
      // elle-même (``corrections``) ; repli sur une découpe locale si un
      // brouillon plus ancien la portait encore dans le corps.
      const decoupe = splitCorrections(result.markdown || '');
      state.lastGeneratedMarkdown = decoupe.note;
      $('markdownEditor').value = decoupe.note;
      renderCorrections(result.corrections || decoupe.corrections);
      // Fin de la génération = extraction de la rubrique « Corrections » :
      // c'est LE moment où la vérification commence — roue du titre de
      // l'onglet, état « en cours » et phase « Validation » du toast. Un
      // « skipped » déjà reçu (pas d'audio) n'arme rien.
      if (state.secondPass) {
        if (verificationSkipped) {
          stopSecondPassPending();
        } else {
          showSecondPassPending();
          if (progressToast && progressToast.setMessage) {
            progressToast.setMessage(T('generate.validating'));
          }
        }
      } else {
        stopSecondPassPending();
      }
      renderMarkdown();
      showPreview();
      // Sur mobile, on amène l'usager directement au résultat.
      setMobilePane('note');

      // Sur grand écran, on bascule le panneau de dictée sur « Validation »
      // dès la note générée : la rubrique « Corrections » y est déjà visible,
      // la roue continue de tourner si l'audit est en cours, et la liste
      // pointée des médicaments (grounding) y est présentée en haut. Sur
      // mobile on reste sur la note générée (l'usager bascule lui-même).
      const correctionsOuAudit = Boolean(
        result.corrections || state.secondPass || state.medItems.length
          || state.geriatricItems.some((g) => g && g.garble && g.correct
            && typeof g.confidence === 'number'),
      );
      if (!isMobileLayout() && correctionsOuAudit) {
        selectDicteeTab('secondpass');
      }

      // Les métadonnées viennent d'être relues dans la dictée : on les
      // affiche, sans déplier la section — le médecin l'ouvre lui-même quand
      // il veut les vérifier.
      showNoteEngines(result.stt_used, result.llm_used, result.audio_used);
      showDebugInfo({
        llm: result.llm_used,
        stt: result.stt_used,
        audioUsed: result.audio_used,
        promptTokens: result.usage && result.usage.prompt_tokens,
        outputTokens: result.usage && result.usage.output_tokens,
        elapsedSeconds: result.elapsed_seconds,
        computeStats: result.compute_stats || null,
        truncated: result.truncated,
      });
      flashElement('noteFooter');
      updateActionButtons();
      applyMetadata(result.metadata);

      if (result.truncated) {
        toast(T('generate.truncated'), 'warning', 10000);
      } else {
        toast(T('generate.done', { model: result.model }), 'success');
      }
      scheduleSave();
    } catch (err) {
      // Une annulation volontaire (supplantée par un clic plus récent) ne
      // doit produire ni toast d'erreur ni changement d'état : c'est
      // exactement le comportement voulu, pas une panne. Sur toute AUTRE
      // erreur, le flux a peut-être déjà rempli l'éditeur de texte partiel :
      // on restitue la note qui s'y trouvait avant cette tentative.
      if (err.name !== 'AbortError' && run === generationRun) {
        const { note } = splitCorrections(state.preGenerateMarkdown);
        $('markdownEditor').value = note;
        renderCorrections(state.preGenerateCorrections);
        renderMarkdown();
        showPreview();
        toast(err.message, 'error', 10000);
      }
    } finally {
      // Les deux lignes ci-dessous ne s'exécutent que si RIEN de plus récent
      // n'a pris la relève — sinon le ``finally`` de CET appel annulé,
      // exécuté après coup, effacerait la référence du nouvel appel en cours
      // ET masquerait son témoin alors qu'il tourne toujours.
      if (pendingGenerate === controller) {
        pendingGenerate = null;
        state.generationToken = null;
        // La génération est finie (succès, échec ou annulation) : plus aucun
        // rendu en continu à appliquer ni animation en attente.
        if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
        genShown = '';
        genThoughtPhase = false;
        genTextStarted = false;
        hideThinkingIndicator();
        // Un clic plus récent a repris la main : c'est SON témoin qui doit
        // rester affiché, pas celui de cette tentative annulée.
        if (run === generationRun) setGenerating(false);
      }
    }
  }

  /* =========================================================================
   * 6. RENDU MARKDOWN ET SAUVEGARDE AUTOMATIQUE
   * ====================================================================== */

  if (window.marked) {
    marked.setOptions({ breaks: true, gfm: true });
  }

  /** Convertit le Markdown en HTML assaini (protection contre le XSS). */
  function markdownToHtml(markdown) {
    const rawHtml = window.marked ? marked.parse(markdown || '') : esc(markdown);
    return window.DOMPurify ? DOMPurify.sanitize(rawHtml) : rawHtml;
  }

  /* -------------------------------------------------------------------------
   * Champs Markdown (consigne générale, gabarits)
   * ----------------------------------------------------------------------
   * Ces champs contiennent du Markdown que le modèle reproduira à la lettre :
   * une altération silencieuse du texte s'y paie en note mal structurée.
   *
   * Le vrai danger n'est pas l'absence d'aperçu, c'est la correction
   * automatique. Sur l'iPad, iOS réécrit la ponctuation d'un champ de texte :
   * les guillemets droits deviennent typographiques, « -- » devient un tiret
   * cadratin, et la lettre qui suit un « # » est mise en majuscule. Chacune de
   * ces « corrections » casse la syntaxe — et rien à l'écran ne le signale.
   * ---------------------------------------------------------------------- */

  /** Neutralise tout ce qui réécrit le texte à l'insu de l'usager. */
  function disableTextRewriting(field) {
    if (!field) return;
    field.setAttribute('spellcheck', 'false');
    field.setAttribute('autocorrect', 'off');
    field.setAttribute('autocapitalize', 'off');
    field.setAttribute('autocomplete', 'off');
    field.setAttribute('data-gramm', 'false');        // Grammarly
    field.setAttribute('data-enable-grammarly', 'false');
  }

  const MARKDOWN_PREVIEW_CLASS =
    'hidden mt-1 rounded-lg border border-slate-200 bg-slate-50 p-3 max-h-96 overflow-auto '
    + 'thin-scroll prose prose-slate prose-sm max-w-none prose-headings:font-semibold '
    + 'prose-h1:text-base prose-h2:text-sm prose-h2:uppercase prose-h2:tracking-wide '
    + 'prose-h2:border-b prose-h2:border-slate-200 prose-h2:pb-1 prose-h3:text-xs '
    + 'prose-table:text-xs';

  /** Ajoute au champ la protection ci-dessus et un aperçu commutable. */
  function enableMarkdownEditing(textarea) {
    if (!textarea || textarea.dataset.markdownReady) return;
    textarea.dataset.markdownReady = '1';
    disableTextRewriting(textarea);
    textarea.style.tabSize = '2';

    const bar = document.createElement('div');
    bar.className = 'flex items-center gap-2 mt-1';

    const toggle = document.createElement('button');
    toggle.type = 'button';   // sans quoi il soumettrait le formulaire du gabarit
    toggle.className = 'px-2 py-0.5 rounded border border-slate-300 text-[11px] '
                     + 'text-slate-600 hover:bg-slate-50 transition';
    toggle.textContent = T('note.preview');

    const hint = document.createElement('span');
    hint.className = 'text-[11px] text-slate-400';
    hint.textContent = T('markdown.hint');

    bar.append(toggle, hint);
    const preview = document.createElement('div');
    preview.className = MARKDOWN_PREVIEW_CLASS;
    textarea.insertAdjacentElement('afterend', preview);
    textarea.insertAdjacentElement('afterend', bar);

    toggle.addEventListener('click', () => {
      const versApercu = preview.classList.contains('hidden');
      // Un champ obligatoire masqué et vide fait échouer la validation du
      // navigateur sur un élément qu'il ne peut pas mettre en évidence :
      // on refuse simplement de basculer.
      if (versApercu && !textarea.value.trim()) {
        hint.textContent = T('markdown.nothing_to_preview');
        setTimeout(() => {
          hint.textContent = T('markdown.hint');
        }, 2500);
        return;
      }
      if (versApercu) {
        preview.innerHTML = markdownToHtml(textarea.value);
        // L'aperçu reprend la hauteur du champ : sans cela la page sautait
        // sous le curseur à chaque bascule.
        preview.style.minHeight = `${textarea.offsetHeight}px`;
      }
      preview.classList.toggle('hidden', !versApercu);
      textarea.classList.toggle('hidden', versApercu);
      toggle.textContent = versApercu ? T('note.write') : T('note.preview');
    });
  }

  /**
   * Ramène un champ en mode écriture.
   *
   * Nécessaire avant de recharger un gabarit : sans cela, l'aperçu resterait
   * affiché avec le contenu de l'ancien gabarit tandis que l'éditeur, masqué,
   * porterait déjà le nouveau.
   */
  function exitMarkdownPreview(textarea) {
    if (!textarea || !textarea.dataset.markdownReady) return;
    const bar = textarea.nextElementSibling;
    const preview = bar && bar.nextElementSibling;
    if (!preview || preview.classList.contains('hidden')) return;
    preview.classList.add('hidden');
    textarea.classList.remove('hidden');
    const bouton = bar.querySelector('button');
    if (bouton) bouton.textContent = T('note.preview');
  }

  /**
   * Affiche les moteurs qui ont produit le document affiché.
   *
   * Volontairement distinct de l'indicateur de l'en-tête d'application, qui
   * montre la configuration courante : les deux diffèrent dès qu'un réglage
   * a changé depuis la génération, et c'est précisément l'écart qu'on veut
   * pouvoir constater.
   */
  /**
   * Nom court à afficher pour un « fournisseur / modèle » (ex. « custom /
   * gemma4-26b-a4b-grounded »). Le nom du FOURNISSEUR d'ordinaire — il
   * suffit à identifier le service (« gemini », « assemblyai »). Exception
   * pour « custom » : ce nom-là ne distingue rien, tous les points de
   * terminaison personnalisés le partagent, donc c'est le modèle qui
   * identifie réellement ce qui a tourné.
   */
  /**
   * Nom lisible d'un modèle : la dernière partie du chemin (retire le
   * repo/fournisseur tel « istupakov/… » ou « deepseek/… »), et raccourcit
   * le modèle Parakeet ONNX dont l'identifiant est illisible.
   */
  function shortModelName(raw) {
    const s = String(raw || '');
    const trimmed = s.trim();
    if (!trimmed) return trimmed;
    if (/parakeet/i.test(trimmed)) return 'Parakeet v3';
    return trimmed.split('/').pop();
  }

  function shortEngineName(providerModel) {
    const parts = (providerModel || '').split(' / ');
    const model = parts.slice(1).map(shortModelName).join(' / ');
    // Feeds d'information : le nom du modèle, jamais le chemin du fournisseur.
    return model || (parts[0] || '');
  }

  function showNoteEngines(stt, llm, audioUsed) {
    const el = $('noteEngines');
    if (!el) return;
    const parts = [];
    if (stt) parts.push(T('note.engine_dictation', { engine: shortEngineName(stt) }));
    if (llm) {
      let note = T('note.engine_note', { engine: shortEngineName(llm) });
      if (audioUsed) note += ` ${T('note.engine_audio')}`;
      parts.push(note);
    }
    el.textContent = parts.join(' · ');
    el.title = [
      stt ? T('note.engine_stt_title', { engine: stt }) : '',
      llm ? T('note.engine_llm_title', { engine: llm }) : '',
      audioUsed ? T('note.engine_audio_title') : '',
    ].filter(Boolean).join('\n');
    el.classList.toggle('hidden', !parts.length);
    refreshNoteFooter();
  }

  /**
   * STT contourné (audio envoyé seul au modèle, Gemini ou Qwen Omni) : dans
   * ce mode l'audio conservé suffit à lui seul à activer « Générer », qu'une
   * transcription soit affichée ou non — la conserver (voir
   * llmBypassSttKeepTranscript) sert à l'affichage pendant la dictée et
   * devient un GUIDE pour la génération (l'audio reste la source autoritaire,
   * le texte aide à ne rien omettre — voir llm.generate_note, transcript_guide)
   * — voir refreshClientConfig(), qui alimente les deux réglages, et les
   * trois appelants ci-dessous (bouton, garde-fou de generateNote(), fin de
   * dictée automatique).
   */
  function audioOnlyReady() {
    const hasAudio = Boolean(state.consultationId) && state.recordingsCount > 0;
    return state.llmBypassStt && hasAudio;
  }

  /**
   * Y a-t-il des éléments de documents cochés à envoyer au modèle ? Les
   * documents seuls suffisent à générer une note (revue du dossier avant la
   * dictée) : on regarde ce qui entrera réellement dans la note, pas la simple
   * présence d'un fichier.
   *
   * Exception : « Envoyer les pages à la note » (Gemini). Là, le PDF part tel
   * quel et rien n'est coché — un document joint est donc une source à lui
   * seul, comme le dit le serveur (voir _note_pages_on dans main.py).
   */
  function documentsReady() {
    if (state.llmNotePages && (state.documents || []).length) return true;
    return (state.documents || []).some((doc) => {
      const extraction = doc.extraction || {};
      const items = extraction.items || [];
      const parId = {};
      items.forEach((item) => { if (item && item.id) parId[item.id] = item; });
      const medList = extraction.med_list || [];
      const medsIncluded = medList.length
        ? medList.some((line) => {
            if (!line) return false;
            if ('included' in line) return line.included !== false;
            const sources = (line.sources || []).map((id) => parId[id]).filter(Boolean);
            return !sources.length || sources.some((item) => item.included !== false);
          })
        : items.some((item) => item && item.kind === 'medications' && item.included !== false);
      const otherIncluded = items.some(
        (item) => item && item.kind !== 'medications' && item.included !== false,
      );
      const observationsIncluded = (extraction.observations || []).some(
        (obs) => obs && obs.included,
      );
      return medsIncluded || otherIncluded || observationsIncluded;
    });
  }

  /**
   * Grise (plutôt que masque) « Retranscrire » et « Mettre en forme » quand
   * l'action n'a rien à faire — pas de transcription, pas de gabarit choisi,
   * pas d'audio conservé. Appelée à chaque événement qui peut changer l'une
   * de ces trois conditions : chargement d'un brouillon, nouvelle
   * consultation, réception de texte (dictée, import, retranscription),
   * chargement des enregistrements, changement de gabarit.
   */
  function updateActionButtons() {
    const hasTranscript = Boolean($('transcript').value.trim());
    const hasTemplate = Boolean(currentTemplate());
    const hasAudio = Boolean(state.consultationId) && state.recordingsCount > 0;
    const hasDocuments = documentsReady();
    const busy = recordingBusy() || state.generating || state.importing;

    // « Mettre en forme » reste actionnable pendant une génération : un
    // second clic annule et régénère. Il est en revanche inutile pendant un
    // import ou tant qu'un passage est en échec (le statut propose Réessayer).
    // Les documents seuls suffisent : la revue du dossier peut précéder la
    // dictée, et exiger un enregistrement pour activer le bouton obligerait à
    // dicter pour rien.
    [$('btnGenerate'), $('btnGenerateMobile')].forEach((el) => {
      if (el) {
        el.disabled = !((hasTranscript || audioOnlyReady() || hasDocuments) && hasTemplate)
          || state.importing || Boolean(pipeline.failed);
      }
    });
    [$('btnRetranscribe'), $('btnRetranscribeMobile')].forEach((el) => {
      if (el) el.disabled = !hasAudio || busy || Boolean(pipeline.failed);
    });
    [$('btnClearTranscript'), $('btnClearTranscriptMobile')].forEach((el) => {
      if (el) el.disabled = busy || Boolean(pipeline.failed);
    });

    refreshEmptyNoteCue();
  }

  /**
   * Repère « note vide » : le panneau Note prend un fond vert clair tant que
   * rien n'y a été déposé — ni audio, ni document, ni texte.
   *
   * C'est le garde-fou contre la dictée dans le brouillon de la veille : la
   * couleur dit « ici, tu pars de zéro », et s'efface dès le premier fragment,
   * le premier document ou le premier caractère. Même règle que ``is_empty``
   * côté serveur (app/main.py), mais évaluée sur l'état de travail — qui
   * existe AVANT le brouillon, celui-ci n'étant créé qu'au premier contenu,
   * donc absent de la liste des brouillons tant qu'on n'a rien déposé.
   */
  function refreshEmptyNoteCue() {
    const pendingDocuments = $('documentsPending')
      && !$('documentsPending').classList.contains('hidden');
    const vide = !$('transcript').value.trim()
      && !(Boolean(state.consultationId) && state.recordingsCount > 0)
      && !(state.documents || []).length
      && !$('markdownEditor').value.trim()
      && !pendingDocuments
      && !recordingBusy()
      && !state.importing;
    // Les DEUX panneaux : sur mobile un seul est visible à la fois, et c'est
    // « Dictée » qui s'ouvre par défaut — teinter la seule note ne montrait
    // rien à l'écran au moment de lancer l'enregistrement. Le repère suit donc
    // l'état de la note, pas le panneau qu'on regarde.
    ['paneNote', 'paneDictee'].forEach((id) => {
      const panneau = $(id);
      if (!panneau) return;
      panneau.classList.toggle('bg-emerald-50', vide);
      panneau.classList.toggle('bg-white', !vide);
    });
  }

  /**
   * Statistiques de calcul d'un brouillon (``compute_stats_json``, JSON) :
   * timings et compteurs non cliniques. Parse de façon défensive (invalide →
   * null, la ligne de détail est simplement omise).
   */
  function parseComputeStats(raw) {
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : null;
    } catch (err) {
      return null;
    }
  }

  /**
   * Informations RÉELLES sur la dernière génération — jamais celles que le
   * modèle prétendrait fournir dans le corps de la note (voir la consigne
   * générale : un modèle n'a aucun accès à son propre décompte de jetons, et
   * ce qu'il en dirait serait inventé). Jetons et durée sont conservés en
   * base (``usage_prompt_tokens``/``usage_output_tokens``/
   * ``generation_seconds``) depuis la version 1.3.1 : un brouillon généré
   * avant ce champ les montre comme indisponibles plutôt que d'afficher un 0
   * qui laisserait croire à une vraie mesure.
   */
  function showDebugInfo(info) {
    const wrap = $('debugInfo');
    const list = $('debugInfoList');
    if (!wrap || !list) return;
    info = info || {};
    const lines = [];
    if (info.llm) lines.push(T('debug.llm', { value: info.llm }));
    if (info.stt) lines.push(T('debug.stt', { value: info.stt }));
    if (info.audioUsed) lines.push(T('debug.audio'));
    if (info.promptTokens != null || info.outputTokens != null) {
      lines.push(T('debug.tokens', {
        in_tokens: info.promptTokens != null ? info.promptTokens : '?',
        out_tokens: info.outputTokens != null ? info.outputTokens : '?',
      }));
    } else if (info.llm) {
      lines.push(T('debug.tokens_unavailable'));
    }
    if (info.elapsedSeconds != null) {
      lines.push(T('debug.duration', { seconds: info.elapsedSeconds.toFixed(1) }));
    }
    if (info.computeStats && info.computeStats.llm_total_ms != null) {
      const deterministic = (info.computeStats.total_deterministic_ms || 0) / 1000;
      const ttft = (info.computeStats.llm_ttft_ms != null)
        ? (info.computeStats.llm_ttft_ms / 1000)
        : null;
      lines.push(T('debug.compute', {
        deterministic: deterministic.toFixed(1),
        ttft: ttft != null ? ttft.toFixed(1) : '?',
        total: (info.computeStats.llm_total_ms / 1000).toFixed(1),
      }));
    }
    if (info.truncated) lines.push(T('debug.truncated'));
    list.innerHTML = lines.map((line) => `<li>${esc(line)}</li>`).join('');
    wrap.classList.toggle('hidden', !lines.length);
  }

  /**
   * Le pied de la note n'existe que s'il a quelque chose à dire : sans cela son
   * filet supérieur laisserait une bande vide sous le texte. Ses deux occupants
   * apparaissent et disparaissent indépendamment — les moteurs à la génération
   * ou à l'ouverture d'un brouillon, l'état de sauvegarde au fil de la frappe —
   * d'où ce point unique consulté par les deux.
   */
  function refreshNoteFooter() {
    const pied = $('noteFooter');
    if (!pied) return;
    const moteurs = $('noteEngines');
    const etat = $('saveStatus');
    const visible = (moteurs && !moteurs.classList.contains('hidden') && moteurs.textContent.trim())
                 || (etat && etat.textContent.trim());
    pied.classList.toggle('hidden', !visible);
  }

  /**
   * Même rôle que showNoteEngines(), côté dictée : quel service a RÉELLEMENT
   * produit la transcription affichée. Un seul moteur ici (pas de LLM), d'où
   * une fonction plus courte plutôt qu'un paramètre optionnel sur l'originale.
   */
  function showTranscriptEngine(sttUsed) {
    const el = $('transcriptEngine');
    if (!el) return;
    if (sttUsed) {
      el.textContent = T('note.engine_dictation', { engine: shortEngineName(sttUsed) });
      el.title = T('note.engine_stt_title', { engine: sttUsed });
    } else {
      el.textContent = '';
      el.title = '';
    }
    el.classList.toggle('hidden', !sttUsed);
    refreshTranscriptFooter();
  }

  /** Pendant de refreshNoteFooter() pour le pied du panneau de dictée. */
  function refreshTranscriptFooter() {
    const pied = $('transcriptFooter');
    if (!pied) return;
    const moteur = $('transcriptEngine');
    const etat = $('saveStatusDictee');
    const avis = $('transcriptBypassNotice');
    const sttAvis = $('sttUnavailableNotice');
    const visible = (moteur && !moteur.classList.contains('hidden') && moteur.textContent.trim())
                 || (etat && etat.textContent.trim())
                 || (avis && !avis.classList.contains('hidden'))
                 || (sttAvis && !sttAvis.classList.contains('hidden'));
    pied.classList.toggle('hidden', !visible);
  }

  /**
   * Rappelle, dans le pied de la dictée, que le texte affiché ne sert PAS à
   * la génération quand le STT tourne pour l'affichage seul (contournement
   * actif ET transcription conservée — voir refreshClientConfig()). Sans ce
   * rappel, rien ne distingue ce texte-ci d'une transcription qui, elle,
   * alimente réellement la note — visible dès le début de la dictée, pas
   * seulement une fois celle-ci terminée.
   */
  function updateBypassSttNotice() {
    const el = $('transcriptBypassNotice');
    if (!el) return;
    const show = state.llmBypassStt && state.llmBypassSttKeepTranscript;
    el.textContent = show ? T('transcript.bypass_notice') : '';
    el.title = show ? T('transcript.bypass_notice_title') : '';
    el.classList.toggle('hidden', !show);
    refreshTranscriptFooter();
  }

  /** Avis persistant « service vocal indisponible » (STT injoignable). */
  function updateSttAvailabilityNotice(message) {
    const el = $('sttUnavailableNotice');
    if (!el) return;
    const nouveau = Boolean(message);
    const etait = state.sttClosed;
    state.sttClosed = nouveau;
    el.textContent = message || '';
    el.title = message || '';
    el.classList.toggle('hidden', !nouveau);
    refreshTranscriptFooter();
    // Toast seulement à la TRANSITION (fermé) : pas de spam à chaque scrutation.
    if (nouveau && !etait) {
      toast(message, 'error', 0);   // persistant tant que le STT reste fermé
    }
  }

  /**
   * Confirmation visuelle qu'un résultat VIENT d'arriver (note générée,
   * transcription reçue), sans dépendre d'une relecture du texte : un vert
   * désaturé plein, qui s'efface tout seul en 10 s. Même mécanique que
   * ``toast()`` (style en ligne + minuterie) plutôt qu'une classe Tailwind —
   * la durée voulue (10 000 ms) n'a pas d'utilitaire tout fait.
   */
  function flashElement(id) {
    const el = $(id);
    if (!el) return;
    el.style.transition = 'none';
    el.style.backgroundColor = accentColor('--color-accent-bg-subtle') || '#f0fdfa';
    void el.offsetWidth; // force le navigateur à appliquer la couleur ci-dessus avant la transition
    el.style.transition = 'background-color 10000ms ease-out';
    el.style.backgroundColor = '';
    setTimeout(() => { el.style.transition = ''; }, 10000);
  }

  /**
   * Seule écriture de l'état de sauvegarde : passer par ici garantit que le
   * pied s'ouvre et se referme avec lui.
   */
  function setSaveStatus(texte) {
    const el = $('saveStatus');
    if (el) el.textContent = texte || '';
    refreshNoteFooter();
    const elDictee = $('saveStatusDictee');
    if (elDictee) elDictee.textContent = texte || '';
    refreshTranscriptFooter();
  }

  function renderMarkdown() {
    const markdown = $('markdownEditor').value;
    const pane = $('previewPane');
    if (!markdown.trim()) {
      pane.innerHTML = `<p class="text-slate-400 italic">${esc(T('note.empty'))}</p>`;
    } else {
      pane.innerHTML = markdownToHtml(markdown);
    }
  }

  /**
   * Bascule entre « Dictée » et « Note structurée » sur petit écran.
   * Sur grand écran, la classe max-lg:hidden n'a aucun effet : les deux
   * panneaux restent côte à côte quel que soit l'onglet sélectionné.
   */
  function setMobilePane(name) {
    state.mobilePane = name;

    $('paneDictee').classList.toggle('max-lg:hidden', name !== 'dictee');
    $('paneNote').classList.toggle('max-lg:hidden', name !== 'note');
    // Retranscrire n'a de sens que devant la transcription — masqué sur
    // l'onglet Note plutôt que gardé grisé, ce serait un bouton de plus sans
    // rien à y faire. Mettre en forme, lui, reste joignable des deux côtés.
    $('btnRetranscribeMobile').classList.toggle('hidden', name !== 'dictee');

    const activeClasses = 'py-2 rounded-md text-sm font-medium bg-white shadow-sm text-slate-800';
    const idleClasses = 'py-2 rounded-md text-sm font-medium text-slate-500';
    $('paneTabDictee').className = name === 'dictee' ? activeClasses : idleClasses;
    $('paneTabNote').className = name === 'note' ? activeClasses : idleClasses;
  }

  function showPreview() {
    state.editingMarkdown = false;
    $('previewPane').classList.remove('hidden');
    $('markdownEditor').classList.add('hidden');
    $('tabPreview').className = 'px-3 py-1.5 accent-tab font-medium';
    $('tabEdit').className = 'px-3 py-1.5 hover:bg-slate-50 text-slate-600';
    renderMarkdown();
  }

  function showEditor() {
    state.editingMarkdown = true;
    $('previewPane').classList.add('hidden');
    $('markdownEditor').classList.remove('hidden');
    $('tabEdit').className = 'px-3 py-1.5 accent-tab font-medium';
    $('tabPreview').className = 'px-3 py-1.5 hover:bg-slate-50 text-slate-600';
    $('markdownEditor').focus();
  }

  /**
   * Sauvegarde automatique.
   * Déclenchée 1,5 s après la dernière frappe. Aucun envoi si rien n'a changé
   * depuis la dernière sauvegarde réussie.
   */
  /** Empreinte de ce qui doit déclencher une sauvegarde. */
  function workspaceSnapshot() {
    return JSON.stringify({
      transcript: $('transcript').value,
      markdown: $('markdownEditor').value,
      metadata: readMetadata(),
    });
  }

  const scheduleSave = debounce(async function saveDraft() {
    // Pendant une génération, l'éditeur ne contient que du flux transitoire
    // (raisonnement du modèle puis note en streaming) : on n'en persiste
    // jamais d'état intermédiaire. La note finale est écrite par le serveur
    // (POST /api/generate) ; un sauvegarde reprendra normalement ensuite.
    // Idem pendant le SUIVI d'une génération lancée sur un autre appareil.
    if (pendingGenerate || followerGenToken) return;
    const snapshot = workspaceSnapshot();
    if (snapshot === state.lastSavedSnapshot) return;

    // Rien à sauvegarder tant qu'aucun contenu n'existe.
    if (!$('transcript').value.trim() && !$('markdownEditor').value.trim()) return;

    setSaveStatus(T('save.saving'));
    try {
      const consultationId = await ensureConsultation();
      const tpl = currentTemplate();
      const body = Object.assign({
        title: buildTitle(),
        template_id: tpl ? tpl.id : null,
        raw_transcript: $('transcript').value,
        edited_markdown: $('markdownEditor').value,
      }, readMetadata());

      // Pendant une dictée ou une transcription en arrière-plan, c'est le
      // serveur qui écrit la transcription et la durée audio, tranche par
      // tranche. La renvoyer depuis l'écran ferait perdre celles arrivées
      // entre le dernier rafraîchissement et cette sauvegarde.
      if (dictation.active || pipeline.queue.length || pipeline.promise) {
        delete body.raw_transcript;
      }

      await api(`/api/consultations/${consultationId}`, { method: 'PATCH', body });
      state.lastSavedSnapshot = snapshot;
      setSaveStatus(T('save.saved_at', {
        time: new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }),
      }));
    } catch (err) {
      setSaveStatus(T('save.failed'));
      console.error(err);
    }
  }, 1500);

  /* =========================================================================
   * 7. EXPORT
   * ====================================================================== */

  /**
   * Copie avec mise en forme : dépose simultanément une version HTML et une
   * version texte dans le presse-papiers. Coller dans Word ou dans un DME
   * conserve les titres et les listes ; coller dans un champ texte brut
   * donne le Markdown.
   */
  async function copyRichText() {
    const markdown = $('markdownEditor').value;
    if (!markdown.trim()) {
      toast(T('copy.nothing'), 'warning');
      return;
    }

    const html = `<div style="font-family:Georgia,'Times New Roman',serif;font-size:11pt;line-height:1.5">
                    ${markdownToHtml(markdown)}
                  </div>`;

    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            // Version texte : la structure par la seule disposition, jamais
            // du Markdown brut — c'est ce que reçoit un champ qui refuse
            // le HTML, et « ## » en clair n'y aide personne. Version alignée
            // (NBSP) : survit au champ riche comme les tableaux.
            'text/plain': new Blob([markdownToAligned(markdown)], { type: 'text/plain' }),
          }),
        ]);
      } else {
        // Repli (Firefox ancien, Safari ancien) : sélection d'un élément
        // temporaire puis execCommand.
        const holder = document.createElement('div');
        holder.innerHTML = html;
        holder.setAttribute('contenteditable', 'true');
        holder.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(holder);
        const range = document.createRange();
        range.selectNodeContents(holder);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand('copy');
        selection.removeAllRanges();
        holder.remove();
      }
      toast(T('copy.rich_done'), 'success');
    } catch (err) {
      toast(T('copy.failed', { error: err.message }), 'error');
    }
  }

  /* -------------------------------------------------------------------------
   * Markdown → texte simple
   * ----------------------------------------------------------------------
   * Le DME de l'hôpital n'interprète pas le Markdown : y coller la note telle
   * quelle y laisse des « ## » et des « ** » en clair. On produit donc une
   * version dont la structure tient à la seule disposition du texte.
   *
   * La conversion est faite ici, dans le navigateur, à partir du Markdown déjà
   * généré : elle ne coûte aucun appel au modèle et donc aucun jeton.
   *
   * Le rendu fut longtemps ASCII pur — un champ de DME hérité pouvait rejeter
   * les caractères de filet Unicode, et un « ═ » devenu « ? » était pire que le
   * tiret remplacé. Le DME actuel accepte l'Unicode (les accents et le « µ » y
   * passent) : les rubriques se parent donc de glyphes soignés (« ═ », « ─ »,
   * « • »). L'ALIGNEMENT, lui, tient sur des espaces insécables (NBSP), un
   * champ riche aplatissant les espaces ordinaires — jamais de tabulation.
   * ---------------------------------------------------------------------- */

  /** Retire les marqueurs de style d'une ligne, en gardant le texte. */
  function stripInlineMarkdown(text) {
    return text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')      // images
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)') // liens : garder l'URL
      .replace(/(\*\*|__)(.*?)\1/g, '$2')             // gras
      .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,;:!?)]|$)/g, '$1$2')  // italique
      .replace(/~~(.*?)~~/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .trimEnd();
  }

  /** Une ligne de tableau Markdown découpée en cellules. */
  function splitTableRow(line) {
    return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '')
      .split('|').map((c) => stripInlineMarkdown(c.trim()));
  }

  const TABLE_SEPARATOR = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;

  //: Alignement par espaces INSÉCABLES (U+00A0) : un champ de DME riche aplatit
  //: les suites d'espaces ordinaires (et de tabulations) en une seule au rendu ;
  //: l'insécable y survit, tout en gardant la même largeur qu'une espace dans un
  //: champ monospace. Le nom du médicament, lui, garde ses espaces ordinaires.
  const NBSP = '\u00A0';

  /** Rend un tableau en colonnes alignées par des espaces. */
  function renderPlainTable(rows) {
    if (!rows.length) return [];
    const columns = Math.max(...rows.map((r) => r.length));
    const widths = [];
    for (let c = 0; c < columns; c += 1) {
      widths.push(Math.max(...rows.map((r) => (r[c] || '').length)));
    }
    const ligne = (cells) => cells
      .map((cell, c) => (cell || '').padEnd(c === columns - 1 ? 0 : widths[c], NBSP))
      .join(`${NBSP}${NBSP}`).trimEnd();

    const out = [ligne(rows[0]), widths.map((w) => '-'.repeat(w)).join(`${NBSP}${NBSP}`).trimEnd()];
    rows.slice(1).forEach((r) => out.push(ligne(r)));
    return out;
  }

  // -------------------------------------------------------------------------
  // Listes sur deux colonnes (lecture verticale)
  // -------------------------------------------------------------------------
  // Le DME de l'hôpital affiche en monospace : une liste peut donc être rendue
  // sur DEUX colonnes pour économiser de la place — la rubrique Médicaments, et
  // les tableaux Markdown (chaque rangée devient une puce « • cellule : … »).
  // L'alignement tient sur des espaces insécables (voir NBSP) : un champ riche
  // du DME les préserve alors qu'il aplatit les espaces ordinaires.
  //
  // L'ordre de la liste vient du modèle dans un ordre clinique précis. La
  // coupe en DEUX MOITIÉS (colonne de gauche = première moitié) préserve cet
  // ordre à la lecture : on descend la colonne de gauche, puis celle de
  // droite — jamais de gauche à droite rangée par rangée. Les colonnes
  // s'écoulent indépendamment (voir renderMedsColumns) : le repli d'une
  // entrée n'y laisse aucune « cellule » vide.
  //: 43 = (LINE_WIDTH − 2) / 2 arrondi vers le bas : deux colonnes égales et
  //: l'écart de 2 tiennent sous la marge du DME (43 + 2 + 43 = 88 ≤ 89).
  const MEDS_COLUMN_WIDTH = 43;
  const MEDS_COLUMN_GAP = 2;
  //: Titre de rubrique (niveau 2) qui déclenche les deux colonnes.
  const MEDS_HEADING_RE = /m[ée]dicaments?|medications?|meds|rx|prescriptions?/i;

  /** Coupe un texte à la largeur donnée, de préférence sur les espaces. */
  function wrapText(text, width, creux = '') {
    const retrait = creux.length;
    //: La première ligne tient dans `width` ; les lignes de continuation
    //: portent le retrait suspendu et sont repliées à `width - retrait`, pour
    //: que retrait inclus aucune ligne ne dépasse la colonne : l'alignement de
    //: la colonne de droite reste ainsi exact (padEnd de l'appelant).
    const largeurLigne = (i) => (i === 0 ? width : width - retrait);
    const lignes = [];
    let nLignes = 0;
    const pousse = (l) => { lignes.push(l); nLignes += 1; };

    let courante = '';
    for (const mot of text.split(/\s+/)) {
      const maxL = largeurLigne(nLignes);
      if (courante.length + (courante ? 1 : 0) + mot.length <= maxL) {
        courante += (courante ? ' ' : '') + mot;
      } else {
        if (courante) pousse(courante);
        //: Largeur de la ligne suivante, celle où le mot va se placer.
        const maxN = largeurLigne(nLignes);
        if (mot.length > maxN) {
          //: Un mot plus large que la ligne est cassé en plein mot.
          let reste = mot;
          while (reste.length > maxN) {
            pousse(reste.slice(0, maxN));
            reste = reste.slice(maxN);
          }
          courante = reste;
        } else {
          courante = mot;
        }
      }
    }
    if (courante) pousse(courante);
    if (creux) return lignes.map((l, i) => (i === 0 ? l : `${creux}${l}`));
    return lignes;
  }

  /** Rend une liste sur deux colonnes, lecture verticale. */
  function renderMedsColumns(items) {
    if (!items.length) return [];
    const cellules = items.map((item) => `• ${item}`);
    const moitie = Math.ceil(cellules.length / 2);
    //: Chaque colonne s'écoule VERTICALEMENT et de façon INDÉPENDANTE : les
    //: entrées s'y empilent à la suite, chacune repliée à la largeur de la
    //: colonne. Le repli d'une entrée ne laisse donc jamais de « cellule » vide
    //: dans la colonne opposée : son contenu remonte dans le vide (ex. plus de
    //: trou sous Lipitor), et la lecture verticale reste dans l'ordre du modèle.
    const blocs = [
      cellules.slice(0, moitie),
      cellules.slice(moitie),
    ].map((col) => col.flatMap((c) => wrapText(c, MEDS_COLUMN_WIDTH, `${NBSP}${NBSP}`)));

    const lignes = [];
    const rangees = Math.max(...blocs.map((col) => col.length));
    for (let j = 0; j < rangees; j += 1) {
      const gl = (blocs[0][j] || '').padEnd(MEDS_COLUMN_WIDTH, NBSP);
      const dl = blocs[1][j] || '';
      lignes.push(`${gl}${NBSP.repeat(MEDS_COLUMN_GAP)}${dl}`.trimEnd());
    }
    return lignes;
  }

  /**
   * Rend un tableau Markdown en liste pointée sur deux colonnes (lecture
   * verticale), comme la rubrique Médicaments.
   *
   * Deux formes sont reconnues, d'après la rangée d'en-tête :
   *   - grille de cellules indépendantes — en-tête à libellé unique ou répété
   *     (« | Médicaments || », les colonnes ne servant qu'à économiser la
   *     hauteur) : le libellé devient un titre de rubrique et CHAQUE cellule
   *     non vide une puce, lue colonne par colonne pour retrouver la
   *     disposition du tableau ;
   *   - rangées de champs d'une même entrée — en-tête à libellés distincts
   *     (« | Médicament | Dose | Indication | Commentaire | ») : chaque rangée
   *     devient une puce, ses cellules liées par « : ».
   *
   * Le cadre et les filets Unicode ont été retirés : mal rendus dans le
   * dossier médical.
   *
   * `enColonnes = false` donne la variante linéaire du « Texte simple » : une
   * puce par médicament, sans colonnes (le champ de destination n'a pas de
   * mise en forme et des colonnes n'y survivent pas).
   */
  function renderBulletTable(rows, enColonnes = true) {
    if (!rows.length) return [];
    const entetes = (rows[0] || []).filter((c) => c && c.trim());
    //: Libellé unique ou répété → grille ; libellés distincts → rangées de champs.
    const grille = entetes.length > 0 && entetes.every((e) => e === entetes[0]);
    const titre = grille ? entetes[0] : '';
    const items = [];
    if (grille) {
      const colonnes = Math.max(...rows.map((r) => r.length));
      for (let c = 0; c < colonnes; c += 1) {
        for (let r = 1; r < rows.length; r += 1) {
          const cellule = (rows[r][c] || '').trim();
          if (cellule) items.push(cellule);
        }
      }
    } else {
      rows.slice(1).forEach((r) => {
        const rangee = r.filter((c) => c && c.trim()).join(' : ');
        if (rangee) items.push(rangee);
      });
    }
    const sortie = !items.length
      ? []
      : enColonnes ? renderMedsColumns(items) : items.map((item) => `• ${item}`);
    if (!titre) return sortie;
    return [titre, '─'.repeat(Math.max(titre.length, 3)), ...sortie];
  }

  //: Largeur de ligne du rendu aligné (listes et tableaux, monospace). Les
  //: items de liste trop longs y sont repliés avec un retrait suspendu : les
  //: lignes de continuation s'alignent sous le texte après la puce/le numéro,
  //: jamais sous la puce elle-même. 89 = marge du DME (largeur d'origine,
  //: un caractère sous la limite de la largeur du dossier).
  const LINE_WIDTH = 89;

  /**
   * Replie un item de liste avec un retrait suspendu : la première ligne porte
   * l'en-tête (« • » ou « N. »), les continuations s'alignent SOUS le texte de
   * la première ligne sur des NBSP — jamais le marqueur répété ni un retour à
   * la marge.
   */
  function alignerRepli(texte, entete) {
    const retrait = NBSP.repeat(entete.length);
    const wrap = wrapText(texte, LINE_WIDTH, retrait);
    if (!wrap.length) return [entete];
    return wrap.map((l, i) => (i === 0 ? `${entete}${l}` : l));
  }

  /**
   * Rend une liste numérotée en un bloc.
   * Les étiquettes « N. » sont élargies à la largeur de la plus large pour que
   * le texte des items s'aligne verticalement entre eux (1., 10., 100.), sur
   * des NBSP comme partout ailleurs (le champ riche du DME aplatit les espaces
   * ordinaires). Le repli porte le retrait suspendu qui aligne les
   * continuations sous le texte, après le numéro.
   */
  function renderNumberedList(items) {
    const largeurEtiquette = Math.max(...items.map((it) => it.label.length + 2));
    return items.flatMap((it) => {
      const etiquette = `${it.label}.`.padEnd(largeurEtiquette, NBSP);
      return alignerRepli(it.texte, `${it.creux}${etiquette}`);
    });
  }

  function markdownToAligned(markdown) {
    const lignes = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let tableau = [];
    //: Cellules « Médicaments » en attente de mise en colonnes, et indicateur
    //: de rubrique. On ne peut pas décider de l'alignement ligne à ligne : il
    //: faut d'abord voir toute la liste pour la couper en deux moitiés.
    const meds = [];
    let inMeds = false;
    //: Items d'une liste numérotée en attente : on doit voir toute la liste
    //: pour élargir les étiquettes à la largeur du plus grand numéro.
    const numList = [];

    const viderTableau = () => {
      if (tableau.length) {
        out.push(...renderBulletTable(tableau));
        tableau = [];
      }
    };

    const viderMeds = () => {
      if (meds.length) {
        out.push(...renderMedsColumns(meds));
        meds.length = 0;
      }
    };

    const viderNum = () => {
      if (numList.length) {
        out.push(...renderNumberedList(numList));
        numList.length = 0;
      }
    };

    lignes.forEach((brute) => {
      const ligne = brute.replace(/\s+$/, '');

      // --- Tableaux : accumulés puis rendus en liste pointée sur deux colonnes ---
      if (/^\s*\|/.test(ligne)) {
        viderMeds();
        viderNum();
        if (!TABLE_SEPARATOR.test(ligne)) tableau.push(splitTableRow(ligne));
        return;
      }
      viderTableau();
      viderNum();

      const titre = ligne.match(/^(#{1,6})\s+(.*)$/);
      if (titre) {
        const niveau = titre[1].length;
        const texte = stripInlineMarkdown(titre[2]).replace(/[:\s]+$/, '');
        viderMeds();
        //: Rubrique « Médicaments » de niveau 2 → rendue sur deux colonnes.
        inMeds = niveau === 2 && MEDS_HEADING_RE.test(texte);
        if (out.length) out.push('');
        if (niveau === 1) {
          out.push(texte, '═'.repeat(Math.max(texte.length, 3)));
        } else if (niveau === 2) {
          out.push(texte, '─'.repeat(Math.max(texte.length, 3)));
        } else {
          // Au-delà du deuxième niveau, un filet de plus nuirait à la
          // lisibilité : la position et le deux-points suffisent.
          out.push(`${texte} :`);
        }
        return;
      }

      // --- Filet horizontal ---
      if (/^\s*([-*_])\1{2,}\s*$/.test(ligne)) {
        viderMeds();
        viderNum();
        out.push('', '─'.repeat(60), '');
        return;
      }

      // --- Listes ---
      const puce = ligne.match(/^(\s*)[-*+]\s+(.*)$/);
      if (puce) {
        const creux = NBSP.repeat(Math.floor(puce[1].length / 2));
        const contenu = stripInlineMarkdown(puce[2]);
        if (inMeds && puce[1].length === 0) {
          //: Puces de premier niveau de la rubrique : accumulées, elles seront
          //: rendues deux par rangée (lecture verticale) à la fin de la rubrique.
          meds.push(contenu);
        } else {
          if (inMeds) viderMeds();
          viderNum();
          //: Retrait suspendu via alignerRepli : les continuations d'une puce
          //: longue s'alignent sous le texte, pas sous « • » ni à la marge.
          out.push(...alignerRepli(contenu, `${creux}• `));
        }
        return;
      }
      const numero = ligne.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (numero) {
        //: On ne rejette rien ici : l'étiquette élargie demande de voir toute
        //: la liste. Les items s'accumulent et seront rendus d'un bloc.
        viderMeds();
        numList.push({
          creux: NBSP.repeat(Math.floor(numero[1].length / 2)),
          label: numero[2],
          texte: stripInlineMarkdown(numero[3]),
        });
        return;
      }

      // --- Citation ---
      const citation = ligne.match(/^\s*>\s?(.*)$/);
      if (citation) {
        viderMeds();
        viderNum();
        out.push(`  | ${stripInlineMarkdown(citation[1])}`);
        return;
      }

      //: Dans la rubrique Médicaments, les lignes vides ne coupent pas la
      //: liste : on continue d'accumuler jusqu'au prochain contenu réel.
      if (inMeds && ligne === '') return;

      viderMeds();
      viderNum();
      out.push(stripInlineMarkdown(ligne));
    });

    viderTableau();
    viderMeds();
    viderNum();

    // Deux sauts de ligne consécutifs au maximum : au-delà, le DME étire la
    // note sur des écrans inutiles.
    return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '') + '\n';
  }

  /**
   * Version « Texte » historique : listes sans alinéa renforcé, ni repli aligné
   * ni numérotées élargies — rendu linéaire simple (espaces ordinaires). C'est
   * le comportement d'origine ; la version alignée vit dans markdownToAligned.
   *
   * Les médicaments y restent une liste de puces, jamais des colonnes : le
   * champ de destination ne porte aucune mise en forme et n'aligne rien. Les
   * tableaux des autres rubriques (résultats) gardent leur alignement ASCII.
   */
  function markdownToPlainText(markdown) {
    const lignes = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let tableau = [];

    const viderTableau = () => {
      if (tableau.length) {
        //: Un tableau de médicaments (en-tête « Médicaments ») redevient une
        //: liste de puces : en texte simple, la rubrique ne tient pas en
        //: colonnes. Un test sur l'en-tête suffit à le distinguer des tableaux
        //: de résultats, qui gardent leur alignement.
        const entetes = (tableau[0] || []).filter((c) => c && c.trim());
        const meds = entetes.length > 0 && MEDS_HEADING_RE.test(entetes[0]);
        out.push(...(meds ? renderBulletTable(tableau, false) : renderPlainTable(tableau)));
        tableau = [];
      }
    };

    lignes.forEach((brute) => {
      const ligne = brute.replace(/\s+$/, '');

      // --- Tableaux : accumulés puis rendus d'un bloc ---
      if (/^\s*\|/.test(ligne)) {
        if (!TABLE_SEPARATOR.test(ligne)) tableau.push(splitTableRow(ligne));
        return;
      }
      viderTableau();

      const titre = ligne.match(/^(#{1,6})\s+(.*)$/);
      if (titre) {
        const niveau = titre[1].length;
        const texte = stripInlineMarkdown(titre[2]).replace(/[:\s]+$/, '');
        if (out.length) out.push('');
        if (niveau === 1) {
          out.push(texte, '═'.repeat(Math.max(texte.length, 3)));
        } else if (niveau === 2) {
          out.push(texte, '─'.repeat(Math.max(texte.length, 3)));
        } else {
          // Au-delà du deuxième niveau, un filet de plus nuirait à la
          // lisibilité : la position et le deux-points suffisent.
          out.push(`${texte} :`);
        }
        return;
      }

      // --- Filet horizontal ---
      if (/^\s*([-*_])\1{2,}\s*$/.test(ligne)) {
        out.push('', '─'.repeat(60), '');
        return;
      }

      // --- Listes ---
      const puce = ligne.match(/^(\s*)[-*+]\s+(.*)$/);
      if (puce) {
        const creux = '  '.repeat(Math.floor(puce[1].length / 2));
        out.push(`${creux}• ${stripInlineMarkdown(puce[2])}`);
        return;
      }
      const numero = ligne.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (numero) {
        const creux = '  '.repeat(Math.floor(numero[1].length / 2));
        out.push(`${creux}${numero[2]}. ${stripInlineMarkdown(numero[3])}`);
        return;
      }

      // --- Citation ---
      const citation = ligne.match(/^\s*>\s?(.*)$/);
      if (citation) {
        out.push(`  | ${stripInlineMarkdown(citation[1])}`);
        return;
      }

      out.push(stripInlineMarkdown(ligne));
    });

    viderTableau();

    // Deux sauts de ligne consécutifs au maximum : au-delà, le DME étire la
    // note sur des écrans inutiles.
    return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '') + '\n';
  }

  async function copyPlainText() {
    const markdown = $('markdownEditor').value;
    if (!markdown.trim()) {
      toast(T('copy.nothing'), 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(markdownToPlainText(markdown));
      toast(T('copy.plain_done'), 'success');
    } catch (err) {
      toast(T('copy.failed', { error: err.message }), 'error');
    }
  }

  async function copyAlignedText() {
    const markdown = $('markdownEditor').value;
    if (!markdown.trim()) {
      toast(T('copy.nothing'), 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(markdownToAligned(markdown));
      toast(T('copy.aligned_done'), 'success');
    } catch (err) {
      toast(T('copy.failed', { error: err.message }), 'error');
    }
  }

  async function copyMarkdown() {
    const markdown = $('markdownEditor').value;
    if (!markdown.trim()) {
      toast(T('copy.nothing'), 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(markdown);
      toast(T('copy.markdown_done'), 'success');
    } catch (err) {
      toast(T('copy.failed', { error: err.message }), 'error');
    }
  }

  /**
   * Export PDF via l'impression du navigateur.
   * Aucune bibliothèque n'est nécessaire : la feuille de style @media print
   * d'index.html produit un document propre, et « Enregistrer au format PDF »
   * est disponible sur toutes les plateformes (macOS, iOS, Windows, Android).
   */
  function exportPdf() {
    const markdown = $('markdownEditor').value;
    if (!markdown.trim()) {
      toast(T('pdf.nothing'), 'warning');
      return;
    }

    const printedOn = new Date().toLocaleString(LOCALE);
    const footer = `<div class="print-footer">
        ${esc(T('pdf.footer'))}
        ${esc(T('pdf.footer_printed', { date: printedOn }))}
      </div>`;

    $('printArea').innerHTML = markdownToHtml(markdown) + footer;
    window.print();
  }

  /* =========================================================================
   * 8. MODALES
   * ====================================================================== */

  /* ---- Gestion des gabarits --------------------------------------------- */

  /**
   * Sur petit écran, la liste et le formulaire ne tiennent pas côte à côte :
   * on navigue de l'un à l'autre. Sur grand écran, les classes max-lg:*
   * n'ont aucun effet et les deux colonnes restent affichées.
   */
  function setTemplateMobileView(view) {
    const showingForm = view === 'form';
    $('templateListPane').classList.toggle('max-lg:hidden', showingForm);
    $('templateForm').classList.toggle('max-lg:hidden', !showingForm);
    $('btnBackToTemplateList').classList.toggle('hidden', !showingForm);
    $('templateListHint').classList.toggle('hidden', showingForm);
  }

  function openTemplatesModal() {
    $('templatesModal').classList.remove('hidden');
    renderTemplateList();
    const selected = currentTemplate();
    if (selected) fillTemplateForm(selected);
    else resetTemplateForm();
    // On ouvre toujours sur la liste : c'est le point d'entrée naturel.
    setTemplateMobileView('list');
  }

  function closeTemplatesModal() {
    $('templatesModal').classList.add('hidden');
  }

  function renderTemplateList() {
    const list = $('templateList');
    list.innerHTML = '';

    state.templates.forEach((tpl) => {
      const item = document.createElement('li');
      const active = String(tpl.id) === $('tplId').value;
      item.className = `px-4 py-3 cursor-pointer hover:bg-white transition ${active ? 'bg-white border-l-4 accent-border' : ''}`;
      // La langue est affichée pour CHAQUE gabarit : c'est elle qui décide de
      // la langue de la note produite, et s'en apercevoir après coup coûte une
      // régénération.
      const langue = (tpl.language || 'fr').toUpperCase();
      item.innerHTML = `
        <div class="font-medium text-sm text-slate-800 flex items-center gap-1.5">
          ${tpl.is_locked ? `<svg class="w-3 h-3 text-amber-600 shrink-0" viewBox="0 0 24 24"
               fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
               <rect x="4" y="11" width="16" height="10" rx="2"/>
               <path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>` : ''}
          <span class="truncate">${esc(tpl.name)}</span>
        </div>
        <div class="text-xs text-slate-500 mt-0.5 line-clamp-2">${esc(tpl.description || T('tpl.no_description'))}</div>
        <div class="mt-1.5 flex items-center gap-1 flex-wrap">
          <span class="text-[10px] px-1.5 py-0.5 rounded accent-badge font-medium">${esc(langue)}</span>
          ${tpl.owner === state.username
            ? `<span class="text-[10px] px-1.5 py-0.5 rounded accent-badge">${esc(T('tpl.personal_badge'))}</span>`
            : `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">${esc(T('tpl.shared_badge'))}</span>`}
          ${tpl.is_locked ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">${esc(T('tpl.locked_badge'))}</span>` : ''}
          ${tpl.is_default && !tpl.is_locked ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">${esc(T('tpl.preloaded'))}</span>` : ''}
        </div>
      `;
      item.addEventListener('click', () => {
        fillTemplateForm(tpl);
        renderTemplateList();
        setTemplateMobileView('form');
      });
      list.appendChild(item);
    });

    if (!state.templates.length) {
      list.innerHTML = `<li class="px-4 py-6 text-sm text-slate-400 text-center">${esc(T('tpl.none'))}</li>`;
    }
  }

  /**
   * Rend le formulaire inerte pour le gabarit ouvert.
   *
   * Un gabarit n'est éditable que s'il n'est pas protégé ET que l'utilisateur
   * a le droit de le réécrire : administrateur pour un gabarit partagé,
   * propriétaire pour un gabarit personnel. Dans le cas contraire les champs
   * restent LISIBLES — on veut pouvoir consulter le gabarit avant de décider
   * de le dupliquer — mais ne s'enregistrent pas. Le serveur refuse de toute
   * façon : ceci n'est que la politesse qui évite de saisir pour rien.
   */
  function applyTemplateLock(locked, editable) {
    const readOnly = Boolean(locked) || !editable;
    const champs = ['tplName', 'tplDescription', 'tplInstructions', 'tplLayout',
                    'tplHints', 'tplOrder', 'tplLanguage'];
    champs.forEach((id) => {
      const el = $(id);
      if (el) el.disabled = readOnly;
    });
    $('tplLockedBanner').classList.toggle('hidden', !locked);
    $('tplReadonlyBanner').classList.toggle('hidden', locked || editable);
    // « Enregistrer » et « Supprimer » n'ont pas de sens ici ; « Dupliquer »
    // est au contraire l'action à mettre en avant.
    const submit = $('templateForm').querySelector('button[type="submit"]');
    if (submit) submit.classList.toggle('hidden', readOnly);
    $('btnDeleteTemplate').classList.toggle('hidden', readOnly);
  }

  function fillTemplateForm(tpl) {
    $('tplId').value = tpl.id;
    $('tplName').value = tpl.name;
    [$('tplInstructions'), $('tplLayout')].forEach(exitMarkdownPreview);
    $('tplDescription').value = tpl.description || '';
    $('tplInstructions').value = tpl.system_instructions || '';
    $('tplLayout').value = tpl.layout_format || '';
    $('tplHints').value = tpl.phrase_hints || '';
    $('tplOrder').value = tpl.sort_order != null ? tpl.sort_order : 100;
    $('tplLanguage').value = tpl.language || 'fr';
    // Supprimer et dupliquer n'ont de sens que sur un gabarit déjà en base.
    $('btnDeleteTemplate').classList.remove('hidden');
    $('btnDuplicateTemplate').classList.remove('hidden');
    // Un gabarit personnel ne se réécrit que par son propriétaire ; un gabarit
    // partagé n'est réécrit que par un administrateur de gabarits.
    const isOwn = Boolean(tpl.owner) && tpl.owner === state.username;
    applyTemplateLock(tpl.is_locked, state.isTemplateAdmin || isOwn);
    $('templateFormStatus').textContent = '';
  }

  function resetTemplateForm() {
    $('tplId').value = '';
    $('tplName').value = '';
    [$('tplInstructions'), $('tplLayout')].forEach(exitMarkdownPreview);
    $('tplDescription').value = '';
    $('tplInstructions').value = '';
    $('tplLayout').value = T('tpl.default_layout');
    $('tplHints').value = '';
    $('tplOrder').value = '100';
    // Nouveau gabarit : la langue de l'interface est le point de départ le plus
    // probable, sans être imposée.
    $('tplLanguage').value = LANG;
    // Tout gabarit créé ici est personnel : son auteur en garde la main.
    applyTemplateLock(false, true);
    $('btnDeleteTemplate').classList.add('hidden');
    $('btnDuplicateTemplate').classList.add('hidden');
    $('templateFormStatus').textContent = '';
    $('tplName').focus();
  }

  async function submitTemplateForm(event) {
    event.preventDefault();

    const id = $('tplId').value;
    const body = {
      name: $('tplName').value.trim(),
      description: $('tplDescription').value.trim(),
      system_instructions: $('tplInstructions').value.trim(),
      layout_format: $('tplLayout').value.trim(),
      phrase_hints: $('tplHints').value.trim(),
      sort_order: parseInt($('tplOrder').value, 10) || 100,
      language: $('tplLanguage').value || 'fr',
    };

    if (!body.name || !body.system_instructions || !body.layout_format) {
      toast(T('tpl.required_fields'), 'warning');
      return;
    }

    $('templateFormStatus').textContent = T('tpl.saving');
    try {
      const saved = id
        ? await api(`/api/templates/${id}`, { method: 'PUT', body })
        : await api('/api/templates', { method: 'POST', body });

      await loadTemplates(saved.id);
      fillTemplateForm(saved);
      renderTemplateList();
      updateTemplateDescription();
      $('templateFormStatus').textContent = '';
      // Retour à la liste sur mobile : confirme visuellement l'enregistrement.
      if (isMobileLayout()) setTemplateMobileView('list');
      toast(id ? T('tpl.updated') : T('tpl.created'), 'success');
    } catch (err) {
      $('templateFormStatus').textContent = '';
      toast(err.message, 'error', 8000);
    }
  }

  /**
   * Duplique le gabarit ouvert dans le formulaire.
   *
   * La copie est faite côté serveur : lui seul peut garantir l'unicité du nom
   * sans laisser l'utilisateur buter sur une erreur 409 à l'enregistrement.
   */
  async function duplicateTemplate() {
    const id = $('tplId').value;
    if (!id) {
      toast(T('tpl.open_first'), 'warning');
      return;
    }

    $('templateFormStatus').textContent = T('tpl.duplicating');
    try {
      const copy = await api(`/api/templates/${id}/duplicate`, { method: 'POST' });
      await loadTemplates(copy.id);
      fillTemplateForm(copy);
      renderTemplateList();
      updateTemplateDescription();
      $('templateFormStatus').textContent = '';
      // On reste sur le formulaire : dupliquer sert toujours à modifier
      // la copie dans la foulée.
      setTemplateMobileView('form');
      $('tplName').focus();
      $('tplName').select();
      toast(T('tpl.duplicated', { name: copy.name }), 'success');
    } catch (err) {
      $('templateFormStatus').textContent = '';
      toast(err.message, 'error', 8000);
    }
  }

  async function deleteTemplate() {
    const id = $('tplId').value;
    if (!id) return;

    const tpl = state.templates.find((t) => String(t.id) === String(id));
    const name = tpl ? tpl.name : T('tpl.this_one');
    if (!window.confirm(T('tpl.confirm_delete', { name }))) return;

    try {
      await api(`/api/templates/${id}`, { method: 'DELETE' });
      await loadTemplates();
      resetTemplateForm();
      renderTemplateList();
      updateTemplateDescription();
      setTemplateMobileView('list');
      toast(T('tpl.deleted'), 'success');
    } catch (err) {
      toast(err.message, 'error', 8000);
    }
  }

  /* ---- Brouillons -------------------------------------------------------- */

  /** Libellé affichable du statut d'un brouillon. Les valeurs en base sont
   *  sans accent (« genere », « finalise ») : on ne les affiche jamais brutes,
   *  sous peine de « GENERE » en majuscules. Inconnu → valeur brute, en repli. */
  function statusLabel(status) {
    const labels = {
      brouillon: 'status.brouillon',
      transcrit: 'status.transcrit',
      genere: 'status.genere',
      finalise: 'status.finalise',
      error: 'status.error',
      abandonnee: 'status.abandonnee',
    };
    const cle = labels[status];
    return cle ? T(cle) : status;
  }

  /**
   * Un brouillon dans la liste.
   *
   * On y met le strict nécessaire pour reconnaître la consultation : la
   * raison, à quelle heure. Volontairement pas d'extrait de la note — l'écran
   * est souvent consulté en présence d'un patient, et un paragraphe de contenu
   * clinique n'aide en rien à retrouver la bonne ligne.
   */
  function renderDraftItem(draft) {
    const item = document.createElement('li');
    // Le survol est posé plus bas : une ligne qui porte déjà une couleur
    // d'état (vert « vide », rouge « abandonnée ») ne doit pas virer au gris
    // sous le curseur.
    item.className = 'px-5 py-3 border-b border-slate-100 transition '
      + 'flex items-start gap-3';

    const name = draft.reason || draft.title || T('drafts.unnamed_patient');
    const reason = draft.reason
      ? `<div class="text-xs text-slate-600 mt-0.5 truncate">${esc(draft.reason)}</div>`
      : `<div class="text-xs text-slate-400 italic mt-0.5">${esc(T('drafts.no_reason'))}</div>`;

    item.innerHTML = `
      <span class="text-xs font-mono tabular-nums text-slate-400 pt-0.5 shrink-0 w-11">
        ${esc(formatTime(draft.created_at))}
      </span>
      <div class="flex-1 min-w-0 cursor-pointer" data-open="${draft.id}">
        <div class="font-medium text-sm text-slate-800 truncate">
          ${esc(name)}
        </div>
        ${reason}
        <div class="text-[11px] text-slate-400 mt-1">
          ${draft.template_name ? esc(draft.template_name) + ' · ' : ''}
          <span class="uppercase tracking-wide${draft.status === 'abandonnee' ? ' text-red-600 font-semibold' : ''}">${esc(statusLabel(draft.status))}</span>
        </div>
      </div>
      <button type="button" data-delete="${draft.id}"
              class="text-xs px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50 shrink-0">
        ${esc(T('drafts.delete'))}
      </button>
    `;
    if (draft.status === 'abandonnee') {
      item.classList.add('bg-red-50/50', 'hover:bg-slate-50');
    } else if (draft.is_empty) {
      // Vert clair : brouillon réellement vide (ni audio, ni document, ni
      // texte). Le repère distingue d'un coup d'œil la note qu'on vient
      // d'ouvrir de celle où l'on a déjà dicté — et de la ligne abandonnée,
      // qui reste rouge pâle.
      item.classList.add('bg-emerald-50');
      item.title = T('drafts.empty_hint');
    } else {
      item.classList.add('hover:bg-slate-50');
    }
    return item;
  }

  /**
   * Liste groupée par jour de dictée, du plus récent au plus ancien, et à
   * l'intérieur d'un jour de l'heure la plus récente à la plus ancienne.
   *
   * Le regroupement se fait ici et non côté serveur : la date d'un même
   * horodatage UTC dépend du fuseau du navigateur, seul le client sait donc
   * dans quel jour tombe réellement une dictée de fin de soirée.
   */
  function renderDraftList(drafts) {
    const list = $('draftList');
    list.innerHTML = '';

    const sorted = drafts.slice().sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );

    let currentDay = null;
    sorted.forEach((draft) => {
      const day = localDayKey(draft.created_at);
      if (day !== currentDay) {
        currentDay = day;
        const heading = document.createElement('li');
        heading.className = 'sticky top-0 z-10 px-5 py-1.5 bg-slate-100 border-y border-slate-200 '
          + 'text-[11px] font-semibold uppercase tracking-wide text-slate-500';
        heading.textContent = formatDayHeading(draft.created_at);
        list.appendChild(heading);
      }
      list.appendChild(renderDraftItem(draft));
    });
  }

  async function openDraftsModal() {
    $('draftsModal').classList.remove('hidden');
    const list = $('draftList');
    list.innerHTML = `<li class="px-5 py-6 text-sm text-slate-400 text-center">${esc(T('drafts.loading'))}</li>`;

    try {
      const data = await api('/api/consultations');
      const drafts = data.consultations || [];

      const notice = $('draftsRetentionNotice');
      if (data.retention_hours > 0) {
        notice.textContent = T('drafts.retention_notice', { hours: data.retention_hours });
        notice.classList.remove('hidden');
      } else {
        notice.classList.add('hidden');
      }

      if (!drafts.length) {
        list.innerHTML = `<li class="px-5 py-8 text-sm text-slate-400 text-center">${esc(T('drafts.none'))}</li>`;
        return;
      }

      renderDraftList(drafts);

      list.querySelectorAll('[data-open]').forEach((node) => {
        node.addEventListener('click', () => loadDraft(node.dataset.open));
      });
      list.querySelectorAll('[data-delete]').forEach((node) => {
        node.addEventListener('click', async (event) => {
          event.stopPropagation();
          if (!window.confirm(T('drafts.confirm_delete'))) return;
          try {
            await api(`/api/consultations/${node.dataset.delete}`, { method: 'DELETE' });
            if (String(state.consultationId) === String(node.dataset.delete)) {
              state.consultationId = null;
            }
            toast(T('drafts.deleted'), 'success');
            openDraftsModal();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      list.innerHTML = `<li class="px-5 py-6 text-sm text-red-600 text-center">${esc(err.message)}</li>`;
    }
  }

  async function loadDraft(id) {
    if (recordingBusy() || state.importing || state.generating) {
      toast(T('drafts.busy_open'), 'warning');
      return;
    }
    // Changer de consultation pendant qu'on suit une génération étrangère :
    // on referme le suivi (jeton, toast) plutôt que de le laisser pendre.
    if (followerGenConsultationId && String(followerGenConsultationId) !== String(id)) {
      terminateFollowerGen();
    }
    clearLiveLines();
    try {
      const draft = await api(`/api/consultations/${id}`);
      state.consultationId = draft.id;
      state.recordedSeconds = draft.audio_seconds || 0;

      $('transcript').value = formatSentences(draft.raw_transcript);
      resetTranscriptReveal();
      resetPipeline();
      // Toujours la dernière note GÉNÉRÉE, jamais une version éditée : une
      // régénération remplace désormais ``edited_markdown`` sans condition
      // (voir api_generate), donc les deux ne divergent plus qu'en cours de
      // relecture — et c'est cet état de relecture qu'on ne veut pas montrer
      // à la réouverture, pour ne jamais rouvrir sur un texte périmé.
      // La note affichée est le corps SANS la rubrique « Corrections », qui
      // part dans l'onglet « Validation ». Repli sur la découpe locale pour
      // les brouillons antérieurs (la rubrique était encore dans le corps).
      const decoupe = splitCorrections(draft.generated_markdown || '');
      state.lastGeneratedMarkdown = decoupe.note;
      $('markdownEditor').value = decoupe.note;
      renderCorrections(draft.corrections_markdown || decoupe.corrections);
      $('timer').textContent = formatDuration(state.recordedSeconds);

      clearMetadata();
      applyMetadata({
        consultation_date: draft.consultation_date,
        reason: draft.reason,
        requester: draft.requester,
        accompanied_by: draft.accompanied_by,
      });

      // « Validation » : réafficher l'audit existant SILENCIEUSEMENT — ce
      // réaffichage ne saute jamais d'onglet seul ; le choix de l'onglet est
      // explicite plus bas, selon la présence d'une note et d'un contenu à
      // valider.
      if (draft.verification_json) {
        try {
          renderSecondPass(JSON.parse(draft.verification_json), false);
        } catch {
          renderSecondPass(null, false);
        }
      } else {
        renderSecondPass(null, false);
      }

      // Revue clinique : réaffichage silencieux, même logique que l'audit.
      if (draft.review_json) {
        try {
          renderClinicalReview(JSON.parse(draft.review_json));
        } catch {
          renderClinicalReview(null);
        }
      } else {
        renderClinicalReview(null);
      }

      // « Correction des médicaments » : restaurer la liste pointée persistée.
      let medItemsPersistés = [];
      if (draft.med_grounding_json) {
        try {
          medItemsPersistés = JSON.parse(draft.med_grounding_json);
        } catch (_) { medItemsPersistés = []; }
      }
      // Tooltips du transcrit à la réouverture (après refresh) : reconstruire
      // le registre à partir des termes gériatriques (calculés à la volée,
      // champ ``geriatric``) + des médicaments persistés.
      if (draft.geriatric || medItemsPersistés.length) {
        transcriptCorrections = buildTranscriptCorrections(draft.geriatric, medItemsPersistés);
        renderTranscriptHtml($('transcript').value);
      } else {
        transcriptCorrections = [];
      }
      if (Array.isArray(medItemsPersistés) && medItemsPersistés.length) {
        state.medGroundingOn = true;
        renderMedItems(medItemsPersistés, draft.geriatric);
      } else {
        renderMedItems([], draft.geriatric);
      }
      // Zone médicaments (LLM) : restaurer la région persistée.
      if (draft.med_region_json) {
        try {
          renderMedRegion(JSON.parse(draft.med_region_json));
        } catch (_) {
          renderMedRegion(null);
        }
      } else {
        renderMedRegion(null);
      }

      if (draft.template_id) {
        $('templateSelect').value = String(draft.template_id);
        updateTemplateDescription();
      }
      updateActionButtons();

      updateTranscriptMeta(null);
      showPreview();
      // On ouvre sur la note si elle existe déjà, sinon sur la dictée.
      setMobilePane($('markdownEditor').value.trim() ? 'note' : 'dictee');
      // Onglet du panneau de dictée dérivé de l'état de la note, pour TOUTE
      // ouverture d'un brouillon (Suivre, liste, relecture après génération…) :
      // pas de note → Transcription (on suit la dictée en direct) ; note déjà
      // générée → Validation dès que la rubrique « Corrections » ou l'audit a
      // quelque chose à y montrer (sinon on reste sur Transcription plutôt que
      // d'afficher un onglet vide — même règle que le post-génération).
      const notePresente = $('markdownEditor').value.trim();
      const contenuValidation = Boolean(
        (draft.corrections_markdown || decoupe.corrections || '').trim() || draft.verification_json
        || medItemsPersistés.length,
      );
      selectDicteeTab(notePresente && contenuValidation ? 'secondpass' : 'transcript');
      state.lastSavedSnapshot = workspaceSnapshot();
      loadRecordings();
      loadDocuments();
      showNoteEngines(draft.stt_used, draft.llm_used, draft.audio_used);
      showTranscriptEngine(draft.stt_used);
      showDebugInfo({
        llm: draft.llm_used,
        stt: draft.stt_used,
        audioUsed: draft.audio_used,
        promptTokens: draft.usage_prompt_tokens,
        outputTokens: draft.usage_output_tokens,
        elapsedSeconds: draft.generation_seconds,
        computeStats: parseComputeStats(draft.compute_stats_json),
      });
      state.transcriptLanguage = draft.stt_language || '';
      setSaveStatus(T('save.loaded_at', { date: formatDateTime(draft.updated_at) }));
      $('draftsModal').classList.add('hidden');
      toast(T('drafts.loaded', { title: draft.title }), 'success', 4500, true);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /** Réinitialise l'espace de travail pour une nouvelle consultation. */
  /** Remise à zéro complète de l'écran, sans confirmation ni garde. */
  function resetWorkspace() {
    terminateFollowerGen();
    state.consultationId = null;
    state.recordedSeconds = 0;
    state.recordingsSeconds = 0;
    state.lastSavedSnapshot = '';
    state.lastGeneratedMarkdown = '';
    $('transcript').value = '';
    resetTranscriptReveal();
    resetPipeline();
    $('markdownEditor').value = '';
    renderCorrections('');
    $('ctxExtra').value = '';
    clearMetadata();
    $('timer').textContent = '00:00';
    $('transcriptMeta').textContent = '';
    setSaveStatus('');
    state.transcriptLanguage = '';
    showNoteEngines('', '');
    showTranscriptEngine('');
    showDebugInfo(null);
    loadRecordings();
    loadDocuments();
    showPreview();
    setMobilePane('dictee');
    selectDicteeTab('transcript');
  }

  function newConsultation() {
    if (recordingBusy() || state.importing || state.generating) {
      toast(T('drafts.busy_new'), 'warning');
      return;
    }
    if ($('transcript').value.trim() || $('markdownEditor').value.trim()) {
      if (!window.confirm(T('drafts.confirm_new'))) {
        return;
      }
    }
    resetWorkspace();
  }

  /**
   * Corbeille : supprime la consultation ENTIÈRE — transcription, note,
   * métadonnées et le brouillon côté serveur — et non seulement le texte à
   * l'écran. Même avertissement que la suppression depuis la liste des
   * brouillons : c'est la même opération, vue depuis la consultation ouverte.
   */
  async function deleteCurrentConsultation() {
    if (recordingBusy() || state.importing || state.generating) {
      toast(T('drafts.busy_new'), 'warning');
      return;
    }
    // Rien à supprimer : ni brouillon serveur, ni contenu local.
    const vide = !$('transcript').value.trim()
      && !$('markdownEditor').value.trim()
      && !state.consultationId;
    if (vide) return;

    if (!window.confirm(T('drafts.confirm_delete'))) return;

    if (state.consultationId) {
      try {
        await api(`/api/consultations/${state.consultationId}`, { method: 'DELETE' });
        toast(T('drafts.deleted'), 'success');
      } catch (err) {
        toast(err.message, 'error');
        return;
      }
    }
    // L'écran repart sur une consultation vierge, comme après « Nouvelle ».
    resetWorkspace();
  }

  /* -------------------------------------------------------------------------
   * Service worker — installation sur l'écran d'accueil
   * ----------------------------------------------------------------------
   * Servi depuis la racine (/sw.js) pour couvrir toute l'application. Il ne
   * met en cache que les ressources statiques : ni la page, ni les appels
   * d'API, qui contiennent des renseignements de santé (voir sw.js).
   * ---------------------------------------------------------------------- */
  /**
   * Vérifie que l'installation en tant qu'application est possible, et
   * explique précisément ce qui bloque le cas échéant.
   *
   * Sans ce contrôle, un échec d'installation est totalement silencieux :
   * l'option « Installer » n'apparaît simplement jamais, sans le moindre
   * message. Les causes réelles sont presque toujours l'une des trois
   * ci-dessous, et aucune n'est devinable depuis l'interface.
   *
   * Le résultat est aussi exposé dans la console via window.consultaiDiag().
   */
  async function diagnosePwa(verbose) {
    const report = {
      contexteSecurise: window.isSecureContext,
      protocole: window.location.protocol,
      serviceWorkerSupporte: 'serviceWorker' in navigator,
      manifeste: T('pwa.state_unchecked'),
      serviceWorkerActif: false,
      installee: isStandalone(),
    };

    // Le manifeste est-il réellement servi, ou intercepté par le SSO ?
    try {
      const response = await fetch('/static/manifest.webmanifest', { credentials: 'same-origin' });
      const type = response.headers.get('content-type') || '';
      if (!response.ok) {
        report.manifeste = `HTTP ${response.status}`;
      } else if (type.includes('html')) {
        // Cas typique : le proxy authentifie encore cette ressource (sa
        // propre authentification devrait être désactivée ici — README §4)
        // et renvoie sa page de connexion au lieu du manifeste.
        report.manifeste = T('pwa.state_sso');
      } else {
        await response.clone().json();
        report.manifeste = 'OK';
      }
    } catch (err) {
      report.manifeste = T('pwa.state_unreadable', { error: err.message });
    }

    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration('/');
      report.serviceWorkerActif = Boolean(registration && registration.active);
    }

    console.table(report);

    if (verbose) {
      if (!report.contexteSecurise) {
        toast(T('pwa.insecure', { protocol: report.protocole }), 'warning', 12000);
      } else if (report.manifeste !== 'OK') {
        toast(T('pwa.manifest_blocked', { state: report.manifeste }), 'warning', 14000);
      }
    }
    return report;
  }

  // Accessible depuis la console du navigateur : consultaiDiag()
  window.consultaiDiag = () => diagnosePwa(false);

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // Un service worker exige un contexte sécurisé ; en HTTP direct
    // (dépannage local), on n'essaie même pas.
    if (!window.isSecureContext) {
      diagnosePwa(true);
      return;
    }
    // Contrôle différé : ne gêne pas le démarrage, mais signale un blocage.
    setTimeout(() => diagnosePwa(true), 3000);

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' })
        .then((registration) => {
          // Nouvelle version déployée : on l'active sans attendre la
          // fermeture de tous les onglets.
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                installing.postMessage('SKIP_WAITING');
                toast(T('pwa.updated'), 'info', 8000);
              }
            });
          });
        })
        .catch((err) => console.warn('Service worker non enregistré :', err));
    });

    // Le nouveau service worker vient de prendre le contrôle, mais la page
    // tourne encore avec l'ANCIEN app.js — un décalage qui ressemble à un
    // bogue d'interface (HTML neuf, JS périmé). On recharge donc soi-même,
    // sauf pendant une dictée : le toast « pwa.updated » invite alors à le
    // faire à la main plutôt que de couper l'enregistrement. Sans garde
    // particulière contre les boucles : controllerchange ne se déclenche
    // qu'un changement de contrôleur, jamais au rechargement sous le même.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Ne JAMAIS recharger en pleine dictée ou génération : un rechargement
      // ici avorte la requête /api/generate en vol (observé : status 0) et
      // fait croire à une panne. On remet à plus tard — la page suivante
      // partira de toute façon sur le nouveau contrôleur.
      if (state.recording || dictation.active || pipeline.queue.length
          || pipeline.promise || pendingGenerate || state.importing
          || state.generating) return;
      window.location.reload();
    });
  }

  /* =========================================================================
   * 8 bis. ENREGISTREMENTS CONSERVÉS
   * ======================================================================
   * L'audio d'une consultation reste attaché à son brouillon. Il ne sert
   * qu'à une chose, mais elle compte : réécouter le passage dont on doute.
   * ====================================================================== */

  function formatBytes(bytes) {
    if (!bytes) return '';
    const mega = bytes / 1048576;
    return mega >= 1 ? `${mega.toFixed(1)} Mo` : `${Math.round(bytes / 1024)} ko`;
  }

  async function loadRecordings() {
    const block = $('recordingsBlock');
    if (!state.consultationId) {
      block.classList.add('hidden');
      $('recordingsList').innerHTML = '';
      state.recordingsCount = 0;
      state.recordingsSeconds = 0;
      updateTranscriptMeta(null);
      updateActionButtons();
      return;
    }
    try {
      const data = await api(`/api/consultations/${state.consultationId}/recordings`);
      renderRecordings(data.recordings || []);
    } catch (err) {
      block.classList.add('hidden');
      console.warn(T('recordings.load_failed'), err);
    }
  }

  function renderRecordings(rows) {
    const block = $('recordingsBlock');
    const list = $('recordingsList');
    state.recordingsCount = rows.length;
    state.recordingsSeconds = rows.reduce(
      (sum, row) => sum + (Number(row.duration_seconds) || 0), 0,
    );
    updateTranscriptMeta(null);

    if (!rows.length) {
      block.classList.add('hidden');
      list.innerHTML = '';
      updateActionButtons();
      return;
    }
    block.classList.remove('hidden');
    $('recordingsCount').textContent = `— ${rows.length}`;

    list.innerHTML = rows.map((row) => {
      const detail = [
        row.source === 'import' ? T('recordings.source_import') : T('recordings.source_dictation'),
        row.duration_seconds ? formatDuration(row.duration_seconds) : '',
        formatBytes(row.size_bytes),
        formatDateTime(row.created_at),
      ].filter(Boolean).join(' · ');

      return `<li class="rounded-lg border border-slate-200 p-2">
        <div class="flex items-center gap-2 text-xs text-slate-600">
          <span class="truncate">${esc(detail)}</span>
          <a class="ml-auto shrink-0 px-2 py-0.5 rounded border border-slate-300 hover:bg-slate-50"
             href="/api/recordings/${row.id}/audio" download>${esc(T('recordings.download'))}</a>
          <button type="button" data-delete="${row.id}"
                  class="shrink-0 px-2 py-0.5 rounded border border-red-200 text-red-600 hover:bg-red-50">
            ${esc(T('recordings.discard'))}</button>
        </div>
        <!-- preload="none" : la liste peut contenir plusieurs dizaines de Mo,
             qu'il serait absurde de télécharger pour l'afficher. -->
        <audio class="w-full mt-1.5 h-9" controls preload="none"
               src="/api/recordings/${row.id}/audio"></audio>
      </li>`;
    }).join('');

    list.querySelectorAll('button[data-delete]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm(T('recordings.confirm_delete'))) return;
        try {
          await api(`/api/recordings/${button.dataset.delete}`, { method: 'DELETE' });
          toast(T('recordings.deleted'), 'info');
          loadRecordings();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
    updateActionButtons();
  }

  /* =========================================================================
   * 8 ter. PANNEAU D'ADMINISTRATION
   * ======================================================================
   * Les champs sont construits à partir du schéma renvoyé par l'API : le
   * serveur (app/runtime_config.py) reste la seule description des réglages,
   * et en ajouter un ne demande de toucher ni à cette fonction ni au HTML.
   *
   * Seuls les champs modifiés sont renvoyés. C'est ce qui permet aux clés
   * d'API de n'être jamais transmises au navigateur : le champ arrive vide,
   * on n'y touche pas, il n'est pas renvoyé, la clé reste en place.
   * ====================================================================== */

  const adminState = {
    fields: [],
    dirty: new Set(),
    groups: [],
    tabs: [],
    tab: null,          // onglet visible ; null = le premier
    //: Valeurs saisies mais pas encore enregistrées, par clé de réglage.
    //
    // INDISPENSABLE depuis l'arrivée des sous-menus : naviguer d'un service à
    // l'autre reconstruit les champs, donc retire du DOM ceux qu'on vient de
    // remplir. Lire les valeurs dans le DOM au moment d'enregistrer, comme
    // avant, perdait silencieusement une clé saisie sous un autre sous-onglet.
    values: {},
    //: Sous-onglet visible, par groupe : { 'group.dictation': 'soniox', … }
    subTab: {},
    people: null,       // réponse de /api/admin/users, chargée à la demande
    backups: null,      // réponse de /api/admin/backup, chargée à la demande
    stats: null,        // réponse de /api/admin/usage, chargée à la demande
    pricing: null,       // réponse de /api/admin/pricing, chargée à la demande
    warnings: {},        // avertissements par onglet (Cohere…), du serveur
    statsRange: null,   // { from, to } — filtre courant de l'onglet Statistiques
    statsOwner: '',     // filtre d'usager de l'onglet Statistiques ('' = tous)
    pricingProvider: '',// onglet fournisseur du tableau des tarifs ('' = tous)
    logPage: 0,         // page courante du journal des générations
  };

  /**
    * Onglets du panneau à écran entièrement personnalisé (listes, actions,
    * pas de simple clé/valeur) : comptes, sauvegarde, statistiques. On compare
    * des CLÉS et jamais des libellés : ceux-ci sont traduits.
    */
  const PEOPLE_GROUP = 'group.access';
  const BACKUP_GROUP = 'group.data';
  const STATS_GROUP = 'group.stats';

  /**
   * Onglets présentés par SERVICE, avec un sous-menu.
   *
   * Le sous-menu remplace la liste déroulante de sélection : on choisit un
   * service en cliquant son onglet, et l'on voit sous celui-ci tout ce qui le
   * concerne. Le serveur déclare la même chose, réglage par réglage, via les
   * ``only_for`` ; cette table ne fait que nommer l'onglet porteur du
   * sous-menu.
   */
  const PROVIDER_GROUPS = {
    'group.dictation': 'stt_provider',
    'group.note': 'llm_provider',
  };

  function adminFieldMarkup(field, groupKey) {
    // Une clé partagée (Cohere, Mistral) est répétée sous deux groupes : sans
    // ce préfixe, les deux copies porteraient le même ``id`` HTML, et
    // l'attribut ``for`` de leur étiquette pointerait toujours vers la
    // PREMIÈRE — l'autre étiquette resterait alors sans effet au clic.
    const id = groupKey ? `adm_${groupKey}_${field.key}` : `adm_${field.key}`;
    const help = field.help
      ? `<p class="text-[11px] text-slate-500 mt-1 leading-relaxed">${esc(field.help)}</p>` : '';
    const origin = field.overridden
      ? `<span class="text-[10px] px-1.5 py-0.5 rounded accent-badge ml-1.5">${esc(T('admin.from_panel'))}</span>`
      : `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 ml-1.5">${esc(T('admin.from_env'))}</span>`;

    let control;
    if (field.kind === 'choice') {
      const options = field.choices.map((choice) =>
        `<option value="${esc(choice.value)}"${choice.value === field.value ? ' selected' : ''}>
           ${esc(choice.label)}</option>`).join('');
      control = `<select id="${id}" data-key="${field.key}"
                   class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
                   ${options}</select>`;
    } else if (field.kind === 'textarea') {
      control = `<textarea id="${id}" data-key="${field.key}" rows="6"
                   placeholder="${esc(field.placeholder)}"
                   class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono
                          leading-relaxed">${esc(field.value || '')}</textarea>`;
    } else if (field.kind === 'secret') {
      const placeholder = field.configured
        ? T('admin.secret_configured', { hint: field.hint })
        : T('admin.secret_missing');
      control = `<div class="flex gap-2">
          <input id="${id}" data-key="${field.key}" type="password" autocomplete="off"
                 placeholder="${esc(placeholder)}"
                 class="flex-1 min-w-0 border border-slate-300 rounded-lg px-3 py-2 text-sm">
          <button type="button" data-clear="${field.key}"
                  class="shrink-0 px-2.5 rounded-lg border border-slate-300 text-xs hover:bg-slate-50"
                  title="${esc(T('admin.secret_clear_title'))}">${esc(T('admin.secret_clear'))}</button>
        </div>`;
    } else {
      const type = field.kind === 'number' ? 'number' : 'text';
      // Les températures se règlent par pas de 0,05 entre 0 et 2 ; un autre
      // champ numérique (budget de raisonnement…) reste un entier libre.
      const step = (field.kind === 'number' && field.key.endsWith('_temperature'))
        ? ' step="0.05" min="0" max="2"' : '';
      // « Modèles disponibles » : le serveur marque lui-même les champs de
      // modèle concernés (``datalist``), principal et rapide de chaque
      // fournisseur de modèle de langage, et le modèle de transcription de
      // chaque fournisseur de reconnaissance vocale.
      const list = field.datalist ? ' list="modelOptions"' : '';
      control = `<input id="${id}" data-key="${field.key}" type="${type}"${step}${list}
                   value="${esc(field.value || '')}" placeholder="${esc(field.placeholder)}"
                   class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm">`;
    }

    return `<div data-box-for="${esc(field.key)}">
      <label for="${id}" class="block text-xs font-medium text-slate-600 mb-1">
        ${esc(field.label)}${origin}
      </label>
      ${control}${help}
    </div>`;
  }



  /**
   * Valeur courante d'un réglage.
   *
   * Ordre : ce qui a été saisi (même sous un autre sous-onglet), puis ce qui est
   * à l'écran, puis ce que le serveur a renvoyé.
   */
  function adminValueOf(key) {
    if (Object.prototype.hasOwnProperty.call(adminState.values, key)) {
      return adminState.values[key];
    }
    const element = $('adminFields').querySelector(`[data-key="${key}"]`);
    if (element) return element.value;
    const field = adminState.fields.find((f) => f.key === key);
    return field ? (field.value || '') : '';
  }


  /** Le service affiché pour ce groupe : celui qu'on visite, sinon l'actif. */
  function currentProvider(groupKey) {
    const cle = PROVIDER_GROUPS[groupKey];
    return adminState.subTab[groupKey] || adminValueOf(cle);
  }

  /** Les services offerts, tels que le serveur les déclare. */
  function providerChoices(groupKey) {
    const champ = adminState.fields.find((f) => f.key === PROVIDER_GROUPS[groupKey]);
    return (champ && champ.choices) || [];
  }

  /**
   * La répartition est DÉDUITE du schéma du serveur : un champ sans
   * ``only_for`` s'applique à tous les services (ou appartient aux sections
   * globales de l'onglet), un champ avec ``only_for`` n'appartient qu'au
   * sien. ``also_in`` répète sous cet onglet une clé partagée entre deux
   * services (Cohere, Mistral, OpenAI) : la saisie écrit le même réglage,
   * inutile de changer d'onglet pour la faire. Le sélecteur de service
   * lui-même n'est pas rendu — le sous-menu le remplace.
   */
  function inAlsoIn(field, groupKey, provider) {
    return (field.also_in || [])
      .some((partage) => partage[0] === groupKey && partage[1] === provider);
  }

  function partitionFields(groupKey, provider) {
    const selecteur = PROVIDER_GROUPS[groupKey];
    const propres = [];
    const communs = [];
    adminState.fields.forEach((field) => {
      const natif = field.group === groupKey;
      if (!natif && !inAlsoIn(field, groupKey, provider)) return;
      if (natif && field.key === selecteur) return;
      // Clé partagée depuis un autre onglet : propre au service visité.
      if (!natif) { propres.push(field); return; }
      if (!field.only_for) communs.push(field);
      else if (field.only_for.key === selecteur && field.only_for.value === provider) {
        propres.push(field);
      }
    });
    return { propres, communs };
  }

  /** Champ « clé d'API » dont dépend le service visité, selon le schéma. */
  function providerKeyField(groupKey, provider) {
    const selecteur = PROVIDER_GROUPS[groupKey];
    const natif = adminState.fields.find((f) =>
      f.group === groupKey && f.kind === 'secret' && f.only_for
      && f.only_for.key === selecteur && f.only_for.value === provider);
    if (natif) return natif;
    return adminState.fields.find((f) => f.kind === 'secret'
      && (f.also_in || []).some((partage) => partage[0] === groupKey && partage[1] === provider));
  }

  /**
   * Visibilité conditionnelle : le serveur envoie, pour chaque champ, les
   * conditions ``visible_if`` (et) sur d'autres réglages — le VAD ne se règle
   * qu'en mode « énoncé », la transcription conservée seulement quand on
   * ignore le STT… MASQUER N'EST PAS EFFACER : la valeur reste en base et le
   * champ masqué n'est simplement pas visible ; s'il avait déjà été modifié,
   * il part quand même à l'enregistrement.
   */
  function visibiliteOk(field) {
    return (field.visible_if || [])
      .every((condition) => String(adminValueOf(condition.key)) === condition.value);
  }

  function applyVisibilities(container) {
    container.querySelectorAll('[data-box-for]').forEach((boite) => {
      const field = adminState.fields.find((f) => f.key === boite.dataset.boxFor);
      if (!field || !(field.visible_if || []).length) return;
      boite.classList.toggle('hidden', !visibiliteOk(field));
    });
  }

  /**
   * Rend une liste de champs : ceux d'avant les sous-titres, puis chaque
   * section (ordre d'apparition), les réglages ``advanced`` repliés sous un
   * bloc « Avancé » dans leur section d'origine.
   */
  function renderBucket(fields, groupKey) {
    const rendu = (list) => {
      const normaux = list.filter((f) => !f.advanced);
      const avancees = list.filter((f) => f.advanced);
      let html = normaux.map((f) => adminFieldMarkup(f, groupKey)).join('');
      if (avancees.length) {
        html += `<details class="rounded-lg border border-slate-200 bg-slate-50">
            <summary class="cursor-pointer select-none px-3 py-2 text-[11px]
                            font-medium uppercase tracking-wide text-slate-500">
              ${esc(T('admin.advanced'))}</summary>
            <div class="p-3 pt-1 space-y-3">
              ${avancees.map((f) => adminFieldMarkup(f, groupKey)).join('')}
            </div>
          </details>`;
      }
      return html;
    };

    const simples = [];
    const sections = [];
    fields.forEach((field) => {
      if (!field.section) { simples.push(field); return; }
      let groupee = sections.find((x) => x.titre === field.section);
      if (!groupee) { groupee = { titre: field.section, champs: [] }; sections.push(groupee); }
      groupee.champs.push(field);
    });

    return rendu(simples)
      + sections.map((section) => `
          <div class="pt-2 space-y-3">
            <p class="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              ${esc(section.titre)}</p>
            ${rendu(section.champs)}
          </div>`).join('');
  }

  function providerSubMenu(groupKey) {
    const actif = adminValueOf(PROVIDER_GROUPS[groupKey]);
    const enregistre = (adminState.fields.find(
      (f) => f.key === PROVIDER_GROUPS[groupKey],
    ) || {}).value;
    const vu = currentProvider(groupKey);

    const boutons = providerChoices(groupKey).map((choix, index) => {
      const estVu = choix.value === vu;
      return `<button type="button" data-subtab="${index}"
                class="shrink-0 px-3 py-1.5 rounded-lg text-xs border transition ${
                  estVu
                    ? 'bg-white border-slate-300 text-slate-800 font-medium shadow-sm'
                    : 'bg-transparent border-transparent text-slate-500 hover:text-slate-700'}">
                ${esc(choix.label)}${choix.value === enregistre
                   ? '<span class="ml-1.5 inline-block w-1.5 h-1.5 rounded-full accent-dot"'
                    + ` title="${esc(T('admin.provider_active'))}"></span>`
                  : ''}</button>`;
    }).join('');

    return `<div class="flex gap-1 overflow-x-auto thin-scroll rounded-lg bg-slate-100 p-1">
              ${boutons}</div>`;
  }

  /** Bandeau d'état du service affiché : actif, en attente, ou à activer. */
  function providerStatus(groupKey) {
    const cle = PROVIDER_GROUPS[groupKey];
    const vu = currentProvider(groupKey);
    const enregistre = (adminState.fields.find((f) => f.key === cle) || {}).value;
    const stage = adminValueOf(cle);
    const libelle = (providerChoices(groupKey).find((c) => c.value === vu) || {}).label || vu;

    // Une clé absente est la première cause de « ça ne marche pas » après un
    // changement de service : on le dit ici plutôt que de laisser découvrir
    // l'échec à la première dictée.
    const champClef = providerKeyField(groupKey, vu);
    const sansClef = champClef && !champClef.configured
      && !adminState.values[champClef.key]
      ? `<p class="text-[11px] text-amber-800 mt-1">${esc(T('admin.provider_no_key'))}</p>`
      : '';

    if (vu === enregistre && vu === stage) {
      return `<div class="flex items-center gap-2 text-xs accent-text">
          <span class="w-1.5 h-1.5 rounded-full accent-dot"></span>
          <span class="font-medium">${esc(libelle)}</span>
          <span class="text-slate-500">— ${esc(T('admin.provider_active'))}</span>
        </div>${sansClef}`;
    }
    if (vu === stage) {
      return `<div class="flex items-center gap-2 text-xs text-amber-800">
          <span class="font-medium">${esc(libelle)}</span>
          <span>— ${esc(T('admin.provider_staged'))}</span>
        </div>${sansClef}`;
    }
    return `<div class="flex items-center gap-2 flex-wrap">
        <span class="text-xs font-medium text-slate-700">${esc(libelle)}</span>
        <button type="button" data-activate="${esc(vu)}" data-provider-key="${esc(cle)}"
                class="accent-btn px-2.5 py-1 rounded-lg text-xs font-medium transition">
          ${esc(T('admin.provider_use'))}</button>
      </div>${sansClef}`;
  }

  function renderAdminFields(groups) {
    const container = $('adminFields');
    const order = (groups && groups.length)
      ? groups.slice()
      : Array.from(new Set(adminState.fields.map((f) => f.group)))
        .map((key) => ({
          key,
          label: (adminState.fields.find((f) => f.group === key) || {}).group_label || key,
        }));

    adminState.groups = order;

    container.innerHTML = '<datalist id="modelOptions"></datalist>' + order.map((group, index) => {
      const parService = PROVIDER_GROUPS[group.key];
      let corps;

      if (parService) {
        const vu = currentProvider(group.key);
        const { propres, communs } = partitionFields(group.key, vu);
        // Les avertissements suivent le service CONSULTÉ et non le service
        // actif : on veut lire les réserves sur Cohere avant de l'activer.
        // Le serveur fournit la liste (déjà traduite), on filtre sur la
        // valeur du service visité.
        const alertes = (adminState.warnings[group.key] || [])
          .filter((a) => a.value === vu)
          .flatMap((a) => a.messages)
          .map((message) => `<p class="rounded-lg border border-amber-300 bg-amber-50 p-2.5
                                  text-[11px] leading-relaxed text-amber-900">${esc(message)}</p>`)
          .join('');

        corps = `
          ${providerSubMenu(group.key)}
          <div class="rounded-lg border border-slate-200 p-3 space-y-3">
            ${providerStatus(group.key)}
            ${alertes}
            ${propres.length
              ? renderBucket(propres, group.key)
              : `<p class="text-[11px] text-slate-500 leading-relaxed">${
                  T('admin.provider_env_only')}</p>`}
          </div>
          ${renderBucket(communs)}`;
      } else {
        const fields = adminState.fields.filter((f) => f.group === group.key);
        if (!fields.length) return '';
        corps = renderBucket(fields);
      }

      return `<section data-group-index="${index}" class="space-y-3">
        <h3 class="text-sm font-semibold text-slate-800 border-b border-slate-200 pb-1">
          ${esc(group.label)}</h3>
        ${corps}
      </section>`;
    }).join('');

    // Première passe de visibilité : les conditions ``visible_if`` décident
    // de ce qui s'affiche dès le rendu (le client réévalue à chaque frappe).
    applyVisibilities(container);

    // La consigne générale est du Markdown au même titre qu'un gabarit.
    container.querySelectorAll('textarea[data-key]').forEach(enableMarkdownEditing);

    container.querySelectorAll('[data-key]').forEach((element) => {
      const mark = () => {
        const key = element.dataset.key;
        adminState.dirty.add(key);
        // Mémorisé dans l'état : la valeur doit survivre à un changement de
        // sous-onglet, qui reconstruit le DOM.
        adminState.values[key] = element.value;
        // Une clé partagée (Cohere, Mistral) existe en DOUBLE — sous Dictée
        // et sous Note. Les deux onglets restent montés en parallèle (seul un
        // ``hidden`` bascule lequel se voit) : sans ce report immédiat, la
        // copie de l'autre onglet resterait affichée avec l'ancienne valeur
        // jusqu'au prochain rendu complet.
        container.querySelectorAll(`[data-key="${key}"]`).forEach((autre) => {
          if (autre !== element) autre.value = element.value;
        });
        // La valeur saisie peut être elle-même condition de visibilité
        // (mode temps réel, audio joint, contournement du STT…) : on
        // réévalue tout le panneau monté, les deux onglets compris.
        applyVisibilities(container);
        $('adminStatus').textContent = T('admin.unsaved');
      };
      element.addEventListener('input', mark);
      element.addEventListener('change', mark);
    });

    // Navigation entre services : aucune écriture, on change ce qu'on regarde.
    container.querySelectorAll('button[data-subtab]').forEach((bouton) => {
      const section = bouton.closest('section[data-group-index]');
      const groupKey = order[Number(section.dataset.groupIndex)].key;
      bouton.addEventListener('click', () => {
        const choix = providerChoices(groupKey)[Number(bouton.dataset.subtab)];
        if (!choix) return;
        adminState.subTab[groupKey] = choix.value;
        renderAdminFields(adminState.groups);
        showAdminTab(adminState.tab);
      });
    });

    // Activation : c'est un acte EXPLICITE, distinct de la navigation. Sans
    // cela, simplement consulter un service pour y coller une clé l'aurait mis
    // en service — le piège exact qu'on cherche à éviter.
    container.querySelectorAll('button[data-activate]').forEach((bouton) => {
      bouton.addEventListener('click', () => {
        adminState.values[bouton.dataset.providerKey] = bouton.dataset.activate;
        adminState.dirty.add(bouton.dataset.providerKey);
        $('adminStatus').textContent = T('admin.unsaved');
        renderAdminFields(adminState.groups);
        showAdminTab(adminState.tab);
      });
    });

    // « Effacer » vide le champ ET le marque modifié : à l'enregistrement, une
    // valeur vide supprime la surcharge, et le réglage revient au .env.
    container.querySelectorAll('button[data-clear]').forEach((button) => {
      button.addEventListener('click', () => {
        // querySelectorAll et non querySelector : une clé partagée (Cohere,
        // Mistral) a une copie sous chaque onglet, toutes deux à vider.
        container.querySelectorAll(`[data-key="${button.dataset.clear}"]`).forEach((input) => {
          input.value = '';
          input.placeholder = T('admin.secret_will_clear');
        });
        adminState.dirty.add(button.dataset.clear);
        adminState.values[button.dataset.clear] = '';
        $('adminStatus').textContent = T('admin.unsaved');
      });
    });

    renderAdminTabs();
    showAdminTab(adminState.tab);
  }

  /* -------------------------------------------------------------------------
   * Onglets du panneau
   * ---------------------------------------------------------------------- */
  function renderAdminTabs() {
    const barre = $('adminTabs');
    if (!barre) return;

    const onglets = adminState.groups.slice();
    if (!adminState.tab || !onglets.some((o) => o.key === adminState.tab)) {
      adminState.tab = onglets.length ? onglets[0].key : null;
    }
    adminState.tabs = onglets;

    // L'identifiant ne traverse PAS le HTML : on ne met qu'un index dans
    // l'attribut et la correspondance se fait en JavaScript. Les libellés de
    // groupe sont des chaînes traduites, et esc() n'échappe pas les guillemets :
    // faire voyager la valeur dans un attribut, c'est en dépendre.
    barre.innerHTML = onglets.map((onglet, index) => {
      const actif = onglet.key === adminState.tab;
      return `<button type="button" data-tab-index="${index}"
                class="shrink-0 px-3 py-2 text-xs font-medium border-b-2 transition ${
                  actif
                    ? 'accent-border accent-text'
                    : 'border-transparent text-slate-500 hover:text-slate-700'}">
                ${esc(onglet.label)}</button>`;
    }).join('');

    barre.querySelectorAll('button[data-tab-index]').forEach((bouton) => {
      bouton.addEventListener('click', () => {
        const onglet = adminState.tabs[Number(bouton.dataset.tabIndex)];
        if (!onglet) return;
        adminState.tab = onglet.key;
        renderAdminTabs();
        showAdminTab(adminState.tab);
      });
    });
  }

  /**
   * Bandeau d'explication de l'onglet courant, et bascule d'affichage.
   *
   * Rendu ICI et non dans chaque section : la bascule pilote un état global, et
   * en afficher une par groupe donnait deux cases à cocher pour un seul
   * réglage. Le rappel sur la surcharge du .env n'apparaît que sur les onglets
   * qui portent effectivement des réglages.
   */
  function renderAdminIntro(tab) {
    const boite = $('adminIntro');
    if (!boite) return;

    // Une recherche en cours remplace tout le contenu par ses résultats : le
    // bandeau de l'onglet n'a alors plus rien à dire.
    if (!tab) { boite.classList.add('hidden'); return; }
    boite.classList.remove('hidden');

    const phrase = T(`admin.intro.${tab}`);
    const reglages = adminState.fields.some((f) => f.group === tab);

    // La bascule « afficher tous les fournisseurs » a disparu : le sous-menu
    // donne accès aux réglages de CHAQUE service, actif ou non. On peut donc y
    // coller une clé sans mettre le service en production, ce qui était le
    // problème que la bascule rustinait.
    boite.innerHTML = `
      <div class="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
        <p class="text-xs text-slate-600 leading-relaxed">${esc(phrase)}</p>
        ${reglages ? `<p class="text-[11px] text-slate-500 mt-1 leading-relaxed">${T('admin.env_note')}</p>` : ''}
      </div>`;
  }

  function showAdminTab(tab) {
    const comptes = tab === PEOPLE_GROUP;
    const sauvegarde = tab === BACKUP_GROUP;
    const stats = tab === STATS_GROUP;

    // L'onglet des comptes affiche ses propres réglages EN PLUS des comptes :
    // #adminFields reste donc visible, seule la section correspondante étant
    // dévoilée. « Modèles disponibles » n'a en revanche rien à y faire.
    $('adminFields').classList.remove('hidden');
    $('adminPeople').classList.toggle('hidden', !comptes);
    $('adminBackup').classList.toggle('hidden', !sauvegarde);
    $('adminStats').classList.toggle('hidden', !stats);

    renderAdminIntro(tab);

    // « Modèles disponibles » n'a de sens que sur les onglets porteurs d'un
    // champ de modèle — le modèle de langage et la reconnaissance vocale ;
    // « Enregistrer » que sur un onglet portant des réglages.
    $('btnListModels').classList.toggle(
      'hidden', tab !== 'group.note' && tab !== 'group.dictation',
    );
    const aDesReglages = adminState.fields.some((f) => f.group === tab);
    $('btnSaveAdmin').classList.toggle('hidden', !aDesReglages);

    // Comparaison par index, pour la même raison que les onglets : les
    // libellés sont traduits, les clés ne le sont pas.
    const indexActif = adminState.groups.findIndex((g) => g.key === tab);
    $('adminFields').querySelectorAll('section[data-group-index]').forEach((section) => {
      section.classList.toggle(
        'hidden', Number(section.dataset.groupIndex) !== indexActif,
      );
    });

    if (comptes && !adminState.people) loadPeople();
    if (sauvegarde && !adminState.backups) loadBackups();
    if (stats && !adminState.stats) loadStats();
  }

  /* -------------------------------------------------------------------------
   * Recherche de réglage
   * ----------------------------------------------------------------------
   * Quatre-vingt-seize réglages, deux niveaux d'onglets : chercher un mot
   * (« pause », « température », « Cohere ») doit y mener directement. La
   * recherche remplace le contenu courant par une liste plate ; cliquer un
   * résultat ouvre l'onglet — et le sous-onglet — où le champ se trouve,
   * puis fait défiler jusqu'à lui.
   * ---------------------------------------------------------------------- */
  function adminSearchResults(requete) {
    const q = requete.trim().toLowerCase();
    if (!q) return [];
    return adminState.fields.filter((field) =>
      [field.label, field.help, field.key, field.group_label]
        .some((texte) => String(texte || '').toLowerCase().includes(q)));
  }

  function renderAdminSearch(requete) {
    const container = $('adminFields');
    const resultats = adminSearchResults(requete);
    if (!resultats.length) {
      container.innerHTML = `<p class="text-sm text-slate-500">${esc(T('admin.search.none'))}</p>`;
      return;
    }
    container.innerHTML = '<div class="space-y-1">' + resultats.map((field) => {
      const service = field.only_for
        ? (providerChoices(field.group).find((c) => c.value === field.only_for.value) || {}).label
        : '';
      const chemin = [field.group_label, service].filter(Boolean).join(' · ');
      return `<button type="button" data-search-jump="${esc(field.key)}"
                class="w-full text-left px-3 py-2 rounded-lg border border-slate-200
                       hover:bg-slate-50 transition">
          <span class="block text-xs font-medium text-slate-700">${esc(field.label)}</span>
          <span class="block text-[11px] text-slate-500">${esc(chemin)}</span>
        </button>`;
    }).join('') + '</div>';

    container.querySelectorAll('button[data-search-jump]').forEach((bouton) => {
      bouton.addEventListener('click', () => jumpToSetting(bouton.dataset.searchJump));
    });
  }

  function jumpToSetting(key) {
    const field = adminState.fields.find((f) => f.key === key);
    if (!field) return;
    $('adminSearchInput').value = '';
    adminState.tab = field.group;
    if (field.only_for && PROVIDER_GROUPS[field.group]) {
      // Le champ n'apparaît que sous le sous-onglet de son service.
      adminState.subTab[field.group] = field.only_for.value;
    }
    renderAdminFields(adminState.groups);
    showAdminTab(adminState.tab);
    requestAnimationFrame(() => {
      // Plusieurs copies pour une clé partagée ; on vise la copie visible.
      const boites = Array.from($('adminFields').querySelectorAll(`[data-box-for="${key}"]`))
        .filter((boite) => !boite.classList.contains('hidden') && boite.offsetParent !== null);
      if (!boites.length) return;
      const boite = boites[0];
      boite.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // Contour éphémère, en style inline : aucune classe Tailwind à générer.
      boite.style.outline = '2px solid #3b82f6';
      setTimeout(() => { boite.style.outline = ''; }, 1400);
    });
  }

  function setupAdminSearch() {
    const champ = $('adminSearchInput');
    if (!champ) return;
    champ.addEventListener('input', () => {
      const requete = champ.value;
      // En dessous de deux caractères, retour au contenu normal : une lettre
      // isolée filtrerait presque tout, sans rien apporter.
      if (requete.trim().length < 2) {
        renderAdminFields(adminState.groups);
        showAdminTab(adminState.tab);
        return;
      }
      renderAdminIntro(null);
      ['adminPeople', 'adminBackup', 'adminStats'].forEach((id) => $(id).classList.add('hidden'));
      $('adminFields').classList.remove('hidden');
      renderAdminSearch(requete);
    });
  }

  /* -------------------------------------------------------------------------
   * Comptes et groupes
   * ----------------------------------------------------------------------
   * Chaque ligne s'applique immédiatement, sans bouton « Enregistrer » global :
   * retirer un droit à quelqu'un ne doit pas pouvoir rester en attente dans un
   * formulaire qu'on oublie de valider.
   * ---------------------------------------------------------------------- */
  async function loadPeople() {
    const boite = $('adminPeople');
    boite.innerHTML = `<p class="text-sm text-slate-500">${esc(T('admin.loading'))}</p>`;
    try {
      adminState.people = await api('/api/admin/users');
      renderPeople();
    } catch (err) {
      boite.innerHTML = `<p class="text-sm text-red-600">${esc(err.message)}</p>`;
    }
  }

  /**
   * Initiales d'un libellé, pour le repli d'avatar dans la liste des comptes.
   *
   * Volontairement plus simple que la version du serveur (app/auth.py), qui
   * écarte les titres de civilité : ici il ne s'agit que d'un carré de 28 px
   * dans une liste d'administration, pas de l'identité affichée en permanence.
   */
  function initialsOf(libelle) {
    const mots = String(libelle || '').split(/[^\p{L}]+/u).filter(Boolean);
    if (!mots.length) return '?';
    if (mots.length === 1) return mots[0].slice(0, 2).toUpperCase();
    return (mots[0][0] + mots[mots.length - 1][0]).toUpperCase();
  }

  function permissionBadges(groupe) {
    const puces = [];
    if (groupe.is_admin) {
      puces.push(`<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">${
        esc(T('people.perm_admin'))}</span>`);
    }
    if (groupe.can_manage_templates && !groupe.is_admin) {
      puces.push(`<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${
        esc(T('people.perm_templates'))}</span>`);
    }
    return puces.join(' ');
  }

  function renderPeople() {
    const data = adminState.people || { users: [], groups: [] };
    const boite = $('adminPeople');

    const lignesUsagers = (data.users || []).map((user) => {
      const moi = user.id === data.current_user_id;
      // L'appartenance en pastilles a bascule plutot qu'en mur de cases a
      // cocher : avec plusieurs groupes, la rangee de cases devenait illisible
      // et ne montrait pas d'un coup d'oeil a quoi l'usager appartient.
      const cases = (data.groups || []).map((groupe) => {
        const coche = (user.groups || []).some((g) => g.id === groupe.id);
        return `<button type="button" data-user="${user.id}" data-group="${groupe.id}"
                  aria-pressed="${coche}"
                  class="px-2 py-0.5 rounded-full text-[11px] border transition ${
                    coche
                      ? 'accent-btn accent-btn-bordered'
                      : 'bg-white text-slate-500 border-slate-300 hover:border-slate-400'}">
                  ${esc(groupe.name)}</button>`;
      }).join(' ');

      const etat = user.is_active
        ? `<span class="text-[10px] px-1.5 py-0.5 rounded accent-badge">${
            esc(T('people.active'))}</span>`
        : `<span class="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700">${
            esc(T('people.disabled'))}</span>`;

      const details = [
        user.email && user.email !== user.username ? esc(user.email) : '',
        T('people.consultations', { count: user.consultation_count }),
        user.has_signed_in
          ? (user.last_login_at
              ? T('people.last_login', { date: formatDateTime(user.last_login_at) })
              : '')
          : T('people.never_signed_in'),
      ].filter(Boolean).join(' · ');

      // Avatar du fournisseur, repli sur les initiales. « onerror » retire
      // l'image et dévoile le repli : une adresse morte laisserait sinon un
      // carré vide, alors que les initiales sont toujours calculables.
      const initiales = initialsOf(user.display_name || user.username);
      const pastille = user.avatar_url
        ? `<span class="w-7 h-7 rounded-full bg-slate-200 overflow-hidden shrink-0
                       grid place-items-center text-[10px] font-semibold text-slate-600">
             <img src="${esc(user.avatar_url)}" alt="" referrerpolicy="no-referrer"
                  class="w-full h-full object-cover"
                  onerror="this.replaceWith(document.createTextNode('${esc(initiales)}'))">
           </span>`
        : `<span class="w-7 h-7 rounded-full bg-slate-200 shrink-0 grid place-items-center
                       text-[10px] font-semibold text-slate-600">${esc(initiales)}</span>`;

      return `<li class="rounded-lg border border-slate-200 p-3 space-y-2">
        <div class="flex items-center gap-2 flex-wrap">
          ${pastille}
          <span class="font-medium text-sm text-slate-800">${esc(user.display_name || user.username)}</span>
          <span class="text-xs text-slate-500">${esc(user.username)}</span>
          ${moi ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">${
            esc(T('people.you'))}</span>` : ''}
          ${etat}
          <button type="button" data-toggle-active="${user.id}"
                  class="ml-auto text-xs px-2 py-1 rounded border transition ${
                    user.is_active
                      ? 'border-red-200 text-red-600 hover:bg-red-50'
                      : 'accent-btn-ghost hover:accent-bg-subtle'}">
            ${esc(user.is_active ? T('people.deactivate') : T('people.reactivate'))}</button>
          ${moi ? '' : `<button type="button" data-delete-user="${user.id}"
                  data-name="${esc(user.display_name || user.username)}"
                  class="ml-2 text-xs px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50">
            ${esc(T('people.delete_user'))}</button>`}
        </div>
        <p class="text-[11px] text-slate-500">${esc(details)}</p>
        <div>${cases}</div>
      </li>`;
    }).join('');

    // Deux niveaux au lieu d'un seul : identite en haut, permissions et actions
    // en bas. En flex-wrap sur une ligne, le nom, les pastilles, le compte de
    // membres, la description et deux cases a cocher se replisaient dans un
    // ordre imprevisible des que la fenetre rétrécissait.
    const lignesGroupes = (data.groups || []).map((groupe) => `
      <li class="rounded-lg border border-slate-200 p-3 space-y-2">
        <div class="flex items-baseline gap-2 flex-wrap">
          <span class="font-medium text-sm text-slate-800">${esc(groupe.name)}</span>
          ${permissionBadges(groupe)}
          <span class="text-[11px] text-slate-500 ml-auto shrink-0">${
            esc(T('people.members', { count: groupe.member_count }))}</span>
        </div>
        ${groupe.description
          ? `<p class="text-[11px] text-slate-500 leading-relaxed">${esc(groupe.description)}</p>`
          : ''}
        <div class="flex items-center gap-4 flex-wrap pt-1 border-t border-slate-100">
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" data-perm-group="${groupe.id}" data-perm="is_admin"
                   ${groupe.is_admin ? 'checked' : ''}
                   class="rounded border-slate-300 accent-ring" style="accent-color: var(--color-accent-border)">
            ${esc(T('people.perm_admin'))}</label>
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" data-perm-group="${groupe.id}" data-perm="can_manage_templates"
                   ${groupe.can_manage_templates ? 'checked' : ''}
                   class="rounded border-slate-300 accent-ring" style="accent-color: var(--color-accent-border)">
            ${esc(T('people.perm_templates'))}</label>
          ${groupe.is_system ? '' : `<button type="button" data-delete-group="${groupe.id}"
                   data-name="${esc(groupe.name)}"
                   class="ml-auto text-xs px-2 py-1 rounded border border-red-200 text-red-600
                          hover:bg-red-50">${esc(T('people.delete_group'))}</button>`}
        </div>
      </li>`).join('');

    boite.innerHTML = `
      <section class="space-y-3">
        <h3 class="text-sm font-semibold text-slate-800 border-b border-slate-200 pb-1">
          ${esc(T('people.users_title'))}</h3>
        <p class="text-[11px] text-slate-500">${esc(T('people.disabled_warning'))}</p>
        <ul class="space-y-2">${lignesUsagers
          || `<li class="text-sm text-slate-500">${esc(T('people.no_users'))}</li>`}</ul>
      </section>
      <section class="space-y-3">
        <h3 class="text-sm font-semibold text-slate-800 border-b border-slate-200 pb-1">
          ${esc(T('people.groups_title'))}</h3>
        <p class="text-[11px] text-slate-500">${esc(T('people.provider_groups_note'))}</p>
        <ul class="space-y-2">${lignesGroupes}</ul>
        <div class="rounded-lg border border-dashed border-slate-300 p-3 space-y-2">
          <p class="text-xs font-medium text-slate-600">${esc(T('people.new_group'))}</p>
          <div class="flex flex-wrap gap-2">
            <input id="newGroupName" type="text" maxlength="80"
                   placeholder="${esc(T('people.group_name_ph'))}"
                   class="flex-1 min-w-[8rem] rounded-lg border-slate-300 text-sm">
            <input id="newGroupDesc" type="text" maxlength="300"
                   placeholder="${esc(T('people.group_desc_ph'))}"
                   class="flex-[2] min-w-[10rem] rounded-lg border-slate-300 text-sm">
            <button type="button" id="btnCreateGroup"
                     class="accent-btn px-3 py-2 rounded-lg text-sm">
              ${esc(T('people.create'))}</button>
          </div>
        </div>
      </section>`;

    bindPeopleActions();
  }

  function bindPeopleActions() {
    const boite = $('adminPeople');

    // Appartenance : on envoie la liste complète des groupes cochés, le serveur
    // remplace. Envoyer un delta obligerait à tenir un état partagé.
    boite.querySelectorAll('button[data-user][data-group]').forEach((pastille) => {
      pastille.addEventListener('click', async () => {
        const userId = Number(pastille.dataset.user);
        const groupId = Number(pastille.dataset.group);
        const actifs = new Set(
          Array.from(boite.querySelectorAll(`button[data-user="${userId}"]`))
            .filter((b) => b.getAttribute('aria-pressed') === 'true')
            .map((b) => Number(b.dataset.group)),
        );
        // Bascule locale, puis on envoie la liste complète : le serveur
        // remplace l'appartenance, il n'applique pas de delta.
        if (actifs.has(groupId)) actifs.delete(groupId);
        else actifs.add(groupId);
        await savePerson(userId, { group_ids: Array.from(actifs) });
      });
    });

    boite.querySelectorAll('button[data-toggle-active]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const userId = Number(bouton.dataset.toggleActive);
        const user = (adminState.people.users || []).find((u) => u.id === userId);
        await savePerson(userId, { is_active: !(user && user.is_active) });
      });
    });

    boite.querySelectorAll('button[data-delete-user]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const nom = bouton.dataset.name;
        if (!window.confirm(T('people.confirm_delete_user', { name: nom }))) return;
        try {
          await api(`/api/admin/users/${bouton.dataset.deleteUser}`, { method: 'DELETE' });
          toast(T('people.user_deleted'), 'success');
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
        await loadPeople();
      });
    });

    boite.querySelectorAll('input[data-perm-group]').forEach((caseACocher) => {
      caseACocher.addEventListener('change', async () => {
        const corps = {};
        corps[caseACocher.dataset.perm] = caseACocher.checked;
        try {
          await api(`/api/admin/groups/${caseACocher.dataset.permGroup}`, {
            method: 'PATCH', body: corps,
          });
          toast(T('people.group_saved'), 'success');
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
        await loadPeople();
      });
    });

    boite.querySelectorAll('button[data-delete-group]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const nom = bouton.dataset.name;
        if (!window.confirm(T('people.confirm_delete_group', { name: nom }))) return;
        try {
          await api(`/api/admin/groups/${bouton.dataset.deleteGroup}`, { method: 'DELETE' });
          toast(T('people.group_deleted'), 'success');
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
        await loadPeople();
      });
    });

    const creer = $('btnCreateGroup');
    if (creer) {
      creer.addEventListener('click', async () => {
        const nom = $('newGroupName').value.trim();
        if (!nom) return;
        try {
          await api('/api/admin/groups', {
            method: 'POST',
            body: { name: nom, description: $('newGroupDesc').value.trim() },
          });
          toast(T('people.group_created'), 'success');
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
        await loadPeople();
      });
    }
  }

  async function savePerson(userId, corps) {
    try {
      await api(`/api/admin/users/${userId}`, { method: 'PATCH', body: corps });
      toast(T('people.saved'), 'success');
    } catch (err) {
      toast(err.message, 'error', 9000);
    }
    // Rechargement systématique, y compris après un échec : le serveur peut
    // avoir refusé (dernier administrateur), et l'écran doit alors revenir à
    // l'état réel plutôt que garder une case cochée à tort.
    await loadPeople();
  }

  /* -------------------------------------------------------------------------
   * Sauvegarde / restauration
   * -------------------------------------------------------------------------
   * Une restauration réussie bloque l'écriture côté serveur (voir le
   * middleware dans app/main.py) jusqu'au redémarrage manuel du conteneur :
   * dès que la réponse le signale, l'écran bascule sur un avis permanent,
   * non refermable — un toast serait trop facile à manquer pour une action
   * de cette gravité.
   * ---------------------------------------------------------------------- */
  function formatBytes(n) {
    if (!n) return '0 Ko';
    const units = ['o', 'Ko', 'Mo', 'Go'];
    let value = n;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
    return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function showRestartRequiredNotice(pending) {
    const boite = $('adminBackup');
    boite.innerHTML = `
      <div class="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
        <p class="text-sm font-medium text-amber-900">${esc(T('admin.backup.restart_required'))}</p>
      </div>`;
    $('btnSaveAdmin').classList.add('hidden');
    $('btnCloseAdmin').setAttribute('disabled', 'disabled');
  }

  async function loadBackups() {
    const boite = $('adminBackup');
    boite.innerHTML = `<p class="text-sm text-slate-500">${esc(T('admin.backup.loading'))}</p>`;
    try {
      adminState.backups = await api('/api/admin/backup');
      if (adminState.backups.restore_pending) {
        showRestartRequiredNotice(adminState.backups.restore_pending);
        return;
      }
      renderBackups();
    } catch (err) {
      boite.innerHTML = `<p class="text-sm text-red-600">${esc(err.message)}</p>`;
    }
  }

  function renderBackups() {
    const data = adminState.backups || { backups: [], retention_count: 0, last_run: {} };
    const boite = $('adminBackup');

    const dernier = data.last_run || {};
    let statutHtml;
    if (!dernier.at) {
      statutHtml = esc(T('admin.backup.last_run_never'));
    } else if (dernier.status === 'error') {
      statutHtml = esc(T('admin.backup.last_run_error', { error: dernier.error || '' }));
    } else {
      statutHtml = esc(T('admin.backup.last_run', { at: formatTime(dernier.at) }));
    }

    const lignes = (data.backups || []).map((b) => `
      <li class="flex items-center gap-3 px-3 py-2 border-b border-slate-100 text-sm">
        <span class="flex-1 min-w-0 truncate">${esc(formatBackupDate(b.created_at))}
          <span class="text-slate-400">· ${esc(T(`admin.backup.kind.${b.kind}`))} · ${esc(formatBytes(b.size_bytes))}</span>
        </span>
        <a href="/api/admin/backup/${encodeURIComponent(b.filename)}"
           class="text-xs px-2 py-1 rounded border border-slate-300 hover:bg-slate-50">${esc(T('admin.backup.download'))}</a>
        <button type="button" data-restore="${esc(b.filename)}"
                class="text-xs px-2 py-1 rounded border border-amber-300 text-amber-700 hover:bg-amber-50">${esc(T('admin.backup.restore'))}</button>
        <button type="button" data-delete-backup="${esc(b.filename)}"
                class="text-xs px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50">${esc(T('admin.backup.delete'))}</button>
      </li>`).join('');

    boite.innerHTML = `
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" id="btnBackupNow"
                class="accent-btn px-3 py-2 rounded-lg text-sm font-medium">${esc(T('admin.backup.now'))}</button>
        <label class="text-xs px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 cursor-pointer">
          ${esc(T('admin.backup.upload_restore'))}
          <input type="file" id="inputRestoreUpload" accept=".zip" class="hidden">
        </label>
        <span class="text-xs text-slate-500">${esc(T('admin.backup.retention_help_count', { count: data.retention_count }))}</span>
      </div>
      <p class="text-xs text-slate-500">${statutHtml}</p>
      <ul class="rounded-lg border border-slate-200 overflow-hidden">
        ${lignes || `<li class="px-3 py-6 text-sm text-slate-400 text-center">${esc(T('admin.backup.empty'))}</li>`}
      </ul>`;

    $('btnBackupNow').addEventListener('click', async (event) => {
      event.target.disabled = true;
      event.target.textContent = T('admin.backup.creating');
      try {
        await api('/api/admin/backup', { method: 'POST' });
        toast(T('admin.backup.now'), 'success');
        await loadBackups();
      } catch (err) {
        toast(err.message, 'error', 9000);
        event.target.disabled = false;
        event.target.textContent = T('admin.backup.now');
      }
    });

    boite.querySelectorAll('[data-delete-backup]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        if (!window.confirm(T('admin.backup.delete_confirm'))) return;
        try {
          await api(`/api/admin/backup/${encodeURIComponent(bouton.dataset.deleteBackup)}`, { method: 'DELETE' });
          await loadBackups();
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
      });
    });

    boite.querySelectorAll('[data-restore]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        if (!window.confirm(T('admin.backup.restore_confirm'))) return;
        try {
          const result = await api(
            `/api/admin/backup/restore/${encodeURIComponent(bouton.dataset.restore)}`,
            { method: 'POST' },
          );
          showRestartRequiredNotice(result.restore);
        } catch (err) {
          toast(err.message, 'error', 12000);
        }
      });
    });

    const inputUpload = $('inputRestoreUpload');
    if (inputUpload) {
      inputUpload.addEventListener('change', async () => {
        const fichier = inputUpload.files && inputUpload.files[0];
        if (!fichier) return;
        if (!window.confirm(T('admin.backup.restore_confirm'))) { inputUpload.value = ''; return; }
        const form = new FormData();
        form.append('file', fichier);
        try {
          const result = await api('/api/admin/backup/restore', { method: 'POST', body: form });
          showRestartRequiredNotice(result.restore);
        } catch (err) {
          toast(err.message, 'error', 12000);
        }
      });
    }
  }

  /* -------------------------------------------------------------------------
   * Statistiques d'usage
   * ---------------------------------------------------------------------- */
  //: Taille d'une page du journal des générations.
  const LOG_PAGE_SIZE = 50;

  function defaultStatsRange() {
    const to = new Date();
    const from = new Date(to.getTime() - 29 * 86400000);
    const iso = (d) => d.toISOString().slice(0, 10);
    return { from: iso(from), to: iso(to) };
  }

  async function loadStats() {
    const boite = $('adminStats');
    boite.innerHTML = `<p class="text-sm text-slate-500">${esc(T('admin.stats.loading'))}</p>`;
    if (!adminState.statsRange) adminState.statsRange = defaultStatsRange();
    try {
      const range = adminState.statsRange;
      const qs = new URLSearchParams({ date_from: range.from, date_to: range.to });
      if (adminState.statsOwner) qs.set('owner', adminState.statsOwner);
      // Le journal est paginé : on n'en charge que la première page ici,
      // les suivantes arrivent par /api/admin/usage/log (voir loadLog).
      const logQs = new URLSearchParams(qs);
      logQs.set('offset', '0');
      logQs.set('limit', String(LOG_PAGE_SIZE));
      const [usageData, pricingData, logData] = await Promise.all([
        api(`/api/admin/usage?${qs}`),
        api('/api/admin/pricing'),
        api(`/api/admin/usage/log?${logQs}`),
      ]);
      adminState.stats = { ...usageData, log: logData };
      adminState.pricing = pricingData.rates || [];
      adminState.logPage = 0;
      renderStats();
    } catch (err) {
      boite.innerHTML = `<p class="text-sm text-red-600">${esc(err.message)}</p>`;
    }
  }

  /** Recharge UNE page du journal sans reconstruire tout l'onglet. */
  async function loadLog() {
    const range = adminState.statsRange;
    const qs = new URLSearchParams({ date_from: range.from, date_to: range.to });
    if (adminState.statsOwner) qs.set('owner', adminState.statsOwner);
    qs.set('offset', String(adminState.logPage * LOG_PAGE_SIZE));
    qs.set('limit', String(LOG_PAGE_SIZE));
    try {
      const data = await api(`/api/admin/usage/log?${qs}`);
      if (!adminState.stats) adminState.stats = {};
      adminState.stats.log = data;
      const zone = $('logSection');
      if (zone) {
        zone.innerHTML = renderLog();
        bindLogPager();
      }
    } catch (err) {
      const zone = $('logSection');
      if (zone) zone.innerHTML = `<p class="text-sm text-red-600">${esc(err.message)}</p>`;
    }
  }

  function changeLogPage(delta) {
    const log = (adminState.stats && adminState.stats.log) || null;
    const totalPages = log ? Math.max(1, Math.ceil(log.total / (log.limit || LOG_PAGE_SIZE))) : 1;
    adminState.logPage = Math.min(Math.max(0, adminState.logPage + delta), totalPages - 1);
    loadLog();
  }

  function bindLogPager() {
    const prev = $('logPrev');
    const next = $('logNext');
    if (prev) prev.addEventListener('click', () => changeLogPage(-1));
    if (next) next.addEventListener('click', () => changeLogPage(1));
  }

  /** Filtre de période + usager, commun au journal et au détail agrégé. */
  function renderStatsFilter() {
    const data = adminState.stats || { total_cost: 0, currency: 'USD' };
    const owners = [...new Set((adminState.stats && adminState.stats.overview
      ? adminState.stats.overview.rows : []).map((r) => r.owner))].sort();
    const options = owners.map((o) =>
      `<option value="${esc(o)}" ${o === adminState.statsOwner ? 'selected' : ''}>${esc(o)}</option>`).join('');
    return `
      <div class="flex flex-wrap items-end gap-3">
        <label class="text-xs text-slate-600">${esc(T('admin.stats.date_from'))}
          <input type="date" id="statsFrom" value="${esc(adminState.statsRange.from)}"
                 class="block border border-slate-300 rounded px-2 py-1 text-sm">
        </label>
        <label class="text-xs text-slate-600">${esc(T('admin.stats.date_to'))}
          <input type="date" id="statsTo" value="${esc(adminState.statsRange.to)}"
                 class="block border border-slate-300 rounded px-2 py-1 text-sm">
        </label>
        ${options ? `<label class="text-xs text-slate-600">${esc(T('admin.stats.col_owner'))}
          <select id="statsOwner" class="block border border-slate-300 rounded px-2 py-1 text-sm">
            <option value="">${esc(T('admin.stats.owner_all'))}</option>
            ${options}
          </select></label>` : ''}
        <span class="ml-auto text-sm font-medium">${esc(T('admin.stats.total_cost'))} :
          ${data.total_cost.toFixed(2)} $</span>
      </div>`;
  }

  /**
   * Récapitulatif par usager : notes générées ET coût, sur les trois derniers
   * mois calendaires, l'année en cours et l'année précédente. Indépendant de
   * la plage de dates choisie pour le journal. Tableau sur grand écran,
   * cartes empilées sur mobile.
   */
  function renderNotesCostOverview() {
    const overview = (adminState.stats && adminState.stats.overview) || null;
    if (!overview || !overview.rows.length) return '';

    const cellule = (notes, cout) => `
      <td class="px-2 py-1.5 text-right tabular-nums">${notes}
        <span class="text-[11px] text-slate-400">${esc(T('admin.stats.notes_short'))}</span><br>
        <span class="text-[11px] text-slate-500">${cout ? cout.toFixed(2) : '—'} $</span></td>`;
    const periode = (label, notes, cout) => `
      <div class="flex items-baseline justify-between gap-2 text-sm">
        <span class="text-slate-500">${label}</span>
        <span class="tabular-nums">${notes}
          <span class="text-[11px] text-slate-400">${esc(T('admin.stats.notes_short'))}</span>
          · ${cout ? cout.toFixed(2) : '—'}
          <span class="text-[11px] text-slate-400">$</span></span>
      </div>`;

    const lignesTable = overview.rows.map((r) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-1.5">${esc(r.owner)}</td>
        ${r.month_notes.map((n, i) => cellule(n, r.month_costs[i])).join('')}
        ${r.year_notes.map((n, i) => cellule(n, r.year_costs[i])).join('')}
      </tr>`).join('');
    const cartesMobile = overview.rows.map((r) => `
      <div class="rounded-lg border border-slate-200 p-3 space-y-1.5">
        <p class="text-sm font-medium text-slate-700">${esc(r.owner)}</p>
        ${overview.months.map((m, i) => periode(monthName(m.year, m.month), r.month_notes[i], r.month_costs[i])).join('')}
        ${overview.years.map((a, i) => periode(`${a}`, r.year_notes[i], r.year_costs[i])).join('')}
      </div>`).join('');

    return `
      <section class="space-y-2">
        <h3 class="text-sm font-semibold text-slate-700">${esc(T('admin.stats.overview_title'))}</h3>
        <div class="hidden sm:block overflow-auto rounded-lg border border-slate-200">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_owner'))}</th>
                ${overview.months.map((m) => `<th class="px-2 py-1.5 text-right">${esc(monthName(m.year, m.month))}</th>`).join('')}
                ${overview.years.map((a) => `<th class="px-2 py-1.5 text-right">${a}</th>`).join('')}
              </tr>
            </thead>
            <tbody>${lignesTable}</tbody>
          </table>
        </div>
        <div class="sm:hidden space-y-3">${cartesMobile}</div>
      </section>`;
  }

  /**
   * Journal des générations : une ligne par appel LLM, une ligne résumée par
   * dictée pour le STT. Respecte la plage de dates et le filtre d'usager, et
   * n'affiche qu'une page à la fois (pagination serveur via loadLog).
   */
  function renderLog() {
    const log = (adminState.stats && adminState.stats.log) || null;
    const entries = (log && log.entries) || [];

    const typeBadge = (kind) => kind === 'stt'
      ? `<span class="text-[11px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-700">${esc(T('admin.stats.kind.stt'))}</span>`
      : `<span class="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${esc(T('admin.stats.kind.llm'))}</span>`;

    const usageText = (e) => {
      if (e.kind === 'stt') {
        const min = e.audio_seconds ? (e.audio_seconds / 60).toFixed(1) : '—';
        return e.segments ? `${min} min · ${e.segments} ${esc(T('admin.stats.segments'))}` : `${min} min`;
      }
      const total = (e.prompt_tokens || 0) + (e.output_tokens || 0) + (e.audio_prompt_tokens || 0);
      if (!total) return '—';
      const cache = e.cached_tokens
        ? ` <span class="text-slate-400" title="${esc(T('admin.stats.cached'))}">·${e.cached_tokens}</span>`
        : '';
      return `${e.prompt_tokens}${e.audio_prompt_tokens ? `+${e.audio_prompt_tokens}♪` : ''}/${e.output_tokens}${cache}`;
    };
    const consultation = (e) => {
      if (!e.consultation_id) return '—';
      const nom = e.consultation_title ? ` — ${esc(e.consultation_title)}` : '';
      return `#${e.consultation_id}${nom}`;
    };
    const cout = (e) => (e.cost != null ? `${e.cost.toFixed(4)} $` : '—');
    const computeText = (e) => {
      if (e.kind !== 'llm' || (e.deterministic_seconds == null && e.ttft_seconds == null)) return '—';
      const det = e.deterministic_seconds != null ? `${e.deterministic_seconds.toFixed(1)} s` : '?';
      const ttft = e.ttft_seconds != null ? `${e.ttft_seconds.toFixed(1)} s` : '?';
      return `${det} · ${ttft}`;
    };

    const lignesTable = entries.map((e) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-1.5 whitespace-nowrap tabular-nums">${esc(formatDateTime(e.created_at))}</td>
        <td class="px-2 py-1.5">${esc(e.owner)}</td>
        <td class="px-2 py-1.5">${typeBadge(e.kind)}</td>
        <td class="px-2 py-1.5 text-slate-500">${consultation(e)}</td>
        <td class="px-2 py-1.5">${esc(e.provider)}${e.model ? ` <span class="text-slate-500">/ ${esc(e.model)}</span>` : ''}</td>
        <td class="px-2 py-1.5 tabular-nums">${usageText(e)}</td>
        <td class="px-2 py-1.5 tabular-nums text-right">${computeText(e)}</td>
        <td class="px-2 py-1.5 tabular-nums text-right">${cout(e)}</td>
      </tr>`).join('');
    const cartesMobile = entries.map((e) => `
      <div class="rounded-lg border border-slate-200 p-3 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-500 tabular-nums">${esc(formatDateTime(e.created_at))}</span>
          <span class="flex items-center gap-2">${typeBadge(e.kind)}<span class="text-sm font-medium tabular-nums">${cout(e)}</span></span>
        </div>
        <p class="text-sm font-medium text-slate-700">${esc(e.owner)}</p>
        <p class="text-xs text-slate-500">${consultation(e)}</p>
        <p class="text-xs text-slate-600">${esc(e.provider)}${e.model ? ` / ${esc(e.model)}` : ''}</p>
        <p class="text-xs text-slate-600 tabular-nums">${usageText(e)}</p>
        ${e.kind === 'llm' && computeText(e) !== '—'
          ? `<p class="text-xs text-slate-500 tabular-nums">${esc(T('admin.stats.col_compute'))} : ${computeText(e)}</p>` : ''}
      </div>`).join('');

    const vide = `<tr><td colspan="8" class="px-2 py-6 text-center text-slate-400">${esc(T('admin.stats.empty'))}</td></tr>`;

    return `
      <section class="space-y-2">
        <h3 class="text-sm font-semibold text-slate-700">${esc(T('admin.stats.log_title'))}</h3>
        <div id="logSection" class="space-y-2">
          <div class="hidden sm:block overflow-auto rounded-lg border border-slate-200">
            <table class="w-full text-sm">
              <thead class="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_date'))}</th>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_owner'))}</th>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_kind'))}</th>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_consultation'))}</th>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_model'))}</th>
                  <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_usage'))}</th>
                  <th class="px-2 py-1.5 text-right">${esc(T('admin.stats.col_compute'))}</th>
                  <th class="px-2 py-1.5 text-right">${esc(T('admin.stats.col_cost'))}</th>
                </tr>
              </thead>
              <tbody>${entries.length ? lignesTable : vide}</tbody>
            </table>
          </div>
          <div class="sm:hidden space-y-3">${entries.length ? cartesMobile : `<p class="text-sm text-center text-slate-400 py-6">${esc(T('admin.stats.empty'))}</p>`}</div>
          ${renderLogPager()}
          <p class="text-[11px] text-slate-400">${esc(T('admin.stats.log_retention_note'))}</p>
        </div>
      </section>`;
  }

  /** Pagination du journal : Précédent / page / Suivant, désactivés aux bornes. */
  function renderLogPager() {
    const log = (adminState.stats && adminState.stats.log) || null;
    if (!log || !log.total) return '';
    const totalPages = Math.max(1, Math.ceil(log.total / (log.limit || LOG_PAGE_SIZE)));
    const page = Math.min(adminState.logPage, totalPages - 1);
    const desactive = 'disabled opacity-40 cursor-default';
    return `
      <nav class="flex items-center justify-between gap-3 pt-1 text-sm">
        <button type="button" id="logPrev" class="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 ${page === 0 ? desactive : ''}">${esc(T('admin.stats.log_prev'))}</button>
        <span class="text-xs text-slate-500 tabular-nums">${esc(T('admin.stats.log_page', { page: page + 1, pages: totalPages, total: log.total }))}</span>
        <button type="button" id="logNext" class="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 ${page >= totalPages - 1 ? desactive : ''}">${esc(T('admin.stats.log_next'))}</button>
      </nav>`;
  }

  /** Détail agrégé coût/jetons par usager × fournisseur × modèle, replié. */
  function renderBreakdownDetails() {
    const data = adminState.stats || { rows: [], total_cost: 0, currency: 'USD' };
    const lignes = data.rows.map((r) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-1.5">${esc(r.owner)}</td>
        <td class="px-2 py-1.5">${esc(r.provider)}</td>
        <td class="px-2 py-1.5 text-slate-500">${esc(r.model || '—')}</td>
        <td class="px-2 py-1.5">${esc(T(`admin.stats.kind.${r.kind}`))}</td>
        <td class="px-2 py-1.5 tabular-nums">${r.event_count || 0}</td>
        <td class="px-2 py-1.5 tabular-nums">${(r.prompt_tokens + r.output_tokens + (r.audio_prompt_tokens || 0)) ? `${r.prompt_tokens}${r.audio_prompt_tokens ? `+${r.audio_prompt_tokens}♪` : ''}/${r.output_tokens}${r.cached_tokens ? ` <span class="text-slate-400" title="${esc(T('admin.stats.cached'))}">·${r.cached_tokens}</span>` : ''}` : '—'}</td>
        <td class="px-2 py-1.5 tabular-nums">${r.audio_seconds ? (r.audio_seconds / 60).toFixed(1) : '—'}</td>
        <td class="px-2 py-1.5 tabular-nums">${r.cost.toFixed(4)} $</td>
      </tr>`).join('');
    return `
      <details class="rounded-lg border border-slate-200">
        <summary class="px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer hover:bg-slate-50">${esc(T('admin.stats.breakdown_title'))}</summary>
        <div class="overflow-auto border-t border-slate-100">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_owner'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_provider'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_model'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_kind'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_events'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_tokens'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_audio'))}</th>
                <th class="px-2 py-1.5 text-left">${esc(T('admin.stats.col_cost'))}</th>
              </tr>
            </thead>
            <tbody>${lignes || `<tr><td colspan="8" class="px-2 py-6 text-center text-slate-400">${esc(T('admin.stats.empty'))}</td></tr>`}</tbody>
          </table>
        </div>
      </details>`;
  }

  const PRICING_UNITS = ['token_input_1m', 'token_output_1m', 'token_audio_input_1m', 'audio_minute'];

  /** Barre d'onglets par fournisseur, au-dessus du tableau des tarifs. */
  function renderPricingTabs() {
    const rates = adminState.pricing || [];
    const providers = [...new Set(rates.map((r) => r.provider).filter(Boolean))];
    const active = adminState.pricingProvider || '';
    const pilule = (val, label) => {
      const on = active === val;
      const cls = on ? 'bg-slate-700 text-white' : 'border border-slate-300 text-slate-600 hover:bg-slate-50';
      return `<button type="button" data-pricing-tab="${esc(val)}"
              class="px-3 py-1 rounded-lg text-xs font-medium leading-6 ${cls}">${esc(label)}</button>`;
    };
    return `
      <div class="flex flex-wrap gap-1.5">
        ${pilule('', T('admin.stats.pricing_all'))}
        ${providers.map((p) => pilule(p, p)).join('')}
      </div>`;
  }

  /** Tableau des tarifs (filtré par l'onglet actif), sans son titre. */
  function renderPricingTable() {
    const all = adminState.pricing || [];
    const active = adminState.pricingProvider || '';
    const rates = active ? all.filter((r) => r.provider === active) : all;
    const lignes = rates.map((r) => `
      <tr class="border-b border-slate-100" data-pricing-row="${r.id}">
        <td class="px-2 py-1.5">${esc(r.provider)}</td>
        <td class="px-2 py-1.5 text-slate-500">${esc(r.model || '—')}</td>
        <td class="px-2 py-1.5">${esc(T(`admin.stats.kind.${r.kind}`))}</td>
        <td class="px-2 py-1.5">${esc(T(`admin.stats.unit.${r.unit}`))}</td>
        <td class="px-2 py-1.5">
          <div class="flex items-center gap-1">
            <input type="number" step="0.0001" value="${r.rate}" data-pricing-rate
                   class="w-24 border border-slate-300 rounded px-1.5 py-0.5 text-sm">
            ${(r.currency && r.currency !== 'USD') ? `<span class="text-[10px] text-slate-400">${esc(r.currency)}</span>` : ''}
          </div>
        </td>
        <td class="px-2 py-1.5">
          <button type="button" data-save-pricing="${r.id}"
                  class="text-xs px-2 py-1 rounded border border-slate-300 hover:bg-slate-50">${esc(T('admin.save'))}</button>
          <button type="button" data-delete-pricing="${r.id}"
                  class="text-xs px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50">${esc(T('admin.backup.delete'))}</button>
        </td>
      </tr>`).join('');

    return `
      <div class="space-y-2">
        ${renderPricingTabs()}
        <div class="overflow-auto rounded-lg border border-slate-200">
          <table class="w-full text-sm">
            <tbody>${lignes}</tbody>
          </table>
        </div>
      </div>
      <!-- Un <div>, jamais un <form> : cette section vit à l'intérieur de
           #adminForm (le formulaire du panneau admin, voir index.html) — un
           <form> imbriqué dans un autre est invalide en HTML, le navigateur
           l'ignore silencieusement, et le bouton ne déclenche alors plus
           rien. -->
      <div id="formAddPricing" class="flex flex-wrap items-end gap-2">
        <input name="provider" required placeholder="${esc(T('admin.stats.pricing_provider'))}"
               class="border border-slate-300 rounded px-2 py-1 text-sm w-32">
        <input name="model" placeholder="${esc(T('admin.stats.pricing_model'))}"
               class="border border-slate-300 rounded px-2 py-1 text-sm w-40">
        <select name="kind" class="border border-slate-300 rounded px-2 py-1 text-sm">
          <option value="llm">${esc(T('admin.stats.kind.llm'))}</option>
          <option value="stt">${esc(T('admin.stats.kind.stt'))}</option>
        </select>
        <select name="unit" class="border border-slate-300 rounded px-2 py-1 text-sm">
          ${PRICING_UNITS.map((u) => `<option value="${u}">${esc(T(`admin.stats.unit.${u}`))}</option>`).join('')}
        </select>
        <input name="rate" type="number" step="0.0001" required placeholder="${esc(T('admin.stats.pricing_rate'))}"
               class="border border-slate-300 rounded px-2 py-1 text-sm w-24">
        <button type="button" id="btnAddPricing" class="accent-btn px-3 py-1.5 rounded-lg text-sm font-medium">${esc(T('admin.stats.pricing_add'))}</button>
      </div>`;
  }

  /** Les tarifs dans un <details> replié : la masse CRUD n'écrase plus l'onglet. */
  function renderPricingDetails() {
    return `
      <details id="pricingDetails" class="rounded-lg border border-slate-200">
        <summary class="px-3 py-2 text-sm font-semibold text-slate-700 cursor-pointer hover:bg-slate-50">${esc(T('admin.stats.pricing_title'))}</summary>
        <div class="p-3 space-y-3 border-t border-slate-100">${renderPricingTable()}</div>
      </details>`;
  }

  function renderStats() {
    const boite = $('adminStats');
    boite.innerHTML =
      renderStatsFilter() +
      renderNotesCostOverview() +
      renderLog() +
      renderBreakdownDetails() +
      renderPricingDetails();

    ['statsFrom', 'statsTo'].forEach((id) => {
      $(id).addEventListener('change', () => {
        adminState.statsRange = { from: $('statsFrom').value, to: $('statsTo').value };
        loadStats();
      });
    });
    const selectOwner = $('statsOwner');
    if (selectOwner) {
      selectOwner.addEventListener('change', () => {
        adminState.statsOwner = selectOwner.value;
        loadStats();
      });
    }
    bindLogPager();

    // Tarifs : sauvegarde/suppression/ajout — la section vit dans un
    // <details>, les écouteurs parcourent tout le conteneur comme avant.
    boite.querySelectorAll('[data-save-pricing]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const id = bouton.dataset.savePricing;
        const row = adminState.pricing.find((r) => String(r.id) === id);
        if (!row) return;
        const rateInput = boite.querySelector(`tr[data-pricing-row="${id}"] [data-pricing-rate]`);
        try {
          await api(`/api/admin/pricing/${id}`, {
            method: 'PUT',
            body: { ...row, rate: Number(rateInput.value) },
          });
          toast(T('admin.save'), 'success');
          await loadStats();
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
      });
    });

    boite.querySelectorAll('[data-delete-pricing]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        if (!window.confirm(T('admin.stats.pricing_delete_confirm'))) return;
        try {
          await api(`/api/admin/pricing/${bouton.dataset.deletePricing}`, { method: 'DELETE' });
          await loadStats();
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
      });
    });

    boite.querySelectorAll('[data-pricing-tab]').forEach((pilule) => {
        pilule.addEventListener('click', async () => {
          adminState.pricingProvider = pilule.dataset.pricingTab;
          await loadStats();
          const d = $('pricingDetails');
          if (d) d.setAttribute('open', '');
        });
      });

      const zoneAjout = $('formAddPricing');
    const btnAjout = $('btnAddPricing');
    if (zoneAjout && btnAjout) {
      btnAjout.addEventListener('click', async () => {
        const champ = (nom) => zoneAjout.querySelector(`[name="${nom}"]`).value;
        const provider = champ('provider').trim();
        const rateBrut = champ('rate');
        if (!provider || rateBrut === '') {
          zoneAjout.querySelector('[name="provider"]').reportValidity();
          return;
        }
        try {
          await api('/api/admin/pricing', {
            method: 'POST',
            body: {
              provider,
              model: champ('model').trim(),
              kind: champ('kind'),
              unit: champ('unit'),
              rate: Number(rateBrut),
              currency: 'USD',
            },
          });
          await loadStats();
        } catch (err) {
          toast(err.message, 'error', 9000);
        }
      });
    }
  }

  async function openAdminModal() {
    $('adminModal').classList.remove('hidden');
    $('adminStatus').textContent = '';
    // Rechargé à chaque ouverture : les comptes peuvent avoir changé ailleurs.
    adminState.people = null;
    adminState.backups = null;
    adminState.stats = null;
    adminState.pricing = null;
    adminState.statsOwner = '';
    adminState.warnings = {};
    adminState.dirty = new Set();
    adminState.values = {};
    adminState.subTab = {};
    const recherche = $('adminSearchInput');
    if (recherche) recherche.value = '';
    $('adminFields').innerHTML = `<p class="text-sm text-slate-500">${esc(T('admin.loading'))}</p>`;
    try {
      const data = await api('/api/admin/settings');
      adminState.fields = data.settings || [];
      adminState.warnings = data.warnings || {};
      adminState.dirty = new Set();
      renderAdminFields(data.groups);
    } catch (err) {
      $('adminFields').innerHTML =
        `<p class="text-sm text-red-600">${esc(err.message)}</p>`;
    }
  }

  async function saveAdminSettings() {
    if (!adminState.dirty.size) {
      $('adminStatus').textContent = T('admin.nothing_to_save');
      return;
    }
    // Depuis l'état et non depuis le DOM : un champ rempli sous un autre
    // sous-onglet n'est plus à l'écran, et sa valeur serait perdue.
    const values = {};
    adminState.dirty.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(adminState.values, key)) {
        values[key] = adminState.values[key];
        return;
      }
      const element = $('adminFields').querySelector(`[data-key="${key}"]`);
      if (element) values[key] = element.value;
    });

    $('adminStatus').textContent = T('admin.saving');
    try {
      const result = await api('/api/admin/settings', { method: 'PUT', body: { values } });

      adminState.fields = result.settings || [];
      adminState.warnings = result.warnings || {};
      adminState.dirty = new Set();
      adminState.values = {};
      renderAdminFields(result.groups || null);
      $('adminStatus').textContent = T('admin.saved_count', { count: result.changed.length });
      toast(T('admin.applied'), 'success');
      // Le bandeau et les cadences du client dépendent de ces valeurs.
      await refreshClientConfig();
    } catch (err) {
      $('adminStatus').textContent = '';
      toast(err.message, 'error', 10000);
    }
  }

  /** Interroge le fournisseur sélectionné et propose ses modèles dans le champ. */
  async function listAvailableModels() {
    // Le bouton est partagé par deux onglets : c'est l'onglet visible qui
    // décide de ce qu'on interroge — les modèles de reconnaissance vocale
    // (Dictée) ou de langage (Note).
    const tab = adminState.tab;
    if (tab !== 'group.note' && tab !== 'group.dictation') return;
    const stt = tab === 'group.dictation';
    // Le sélecteur de service n'est pas rendu (le sous-menu le remplace) :
    // c'est le service CONSULTÉ qu'il faut interroger, pas nécessairement
    // l'actif — sans quoi ce bouton renseignait toujours les modèles du
    // fournisseur en service, même en visitant l'onglet d'un autre.
    const provider = currentProvider(tab);
    const endpoint = stt ? '/api/stt/models' : '/api/models';
    $('adminStatus').textContent = T('admin.querying');
    try {
      const data = await api(`${endpoint}?provider=${encodeURIComponent(provider)}`);
      // Fournisseur sans API de liste (Soniox, AssemblyAI, Modulate, Google) :
      // rien à proposer, le champ se saisit à la main.
      if (data.supported === false) {
        $('adminStatus').textContent = '';
        toast(T('admin.stt_models_unsupported'), 'info', 10000);
        return;
      }
      // Une seule liste, mais rattachée aux champs de modèle du fournisseur
      // interrogé — principal et rapide côté langage, modèle de transcription
      // côté vocale : ils portent tous ``list="modelOptions"`` depuis leur
      // rendu (marque ``datalist`` du schéma serveur), il suffit donc de
      // remplir le datalist partagé.
      const datalist = $('modelOptions');
      datalist.innerHTML = (data.models || [])
        .map((name) => `<option value="${esc(name)}"></option>`).join('');

      $('adminStatus').textContent = T('admin.models_listed', { count: data.models.length });
      if (stt) {
        if (data.configured && !data.configured_available) {
          toast(T('admin.stt_model_missing', { model: data.configured }), 'warning', 10000);
        }
      } else {
        if (!data.configured_available) {
          toast(T('admin.model_missing', { model: data.configured }), 'warning', 10000);
        }
        if (data.fast_model && !data.fast_model_available) {
          toast(T('admin.fast_model_missing', { model: data.fast_model }), 'warning', 10000);
        }
      }
    } catch (err) {
      $('adminStatus').textContent = '';
      toast(err.message, 'error', 10000);
    }
  }

  /* =========================================================================
   * 8 quater. IDENTITÉ ET DÉCONNEXION
   * ======================================================================
   * Une seule route serveur, /auth/logout (main.auth_logout) : elle ferme la
   * session locale PUIS redirige vers le point de déconnexion OIDC du
   * fournisseur (RP-initiated logout). Le client n'a rien d'autre à faire
   * qu'y naviguer.
   * ====================================================================== */

  function toggleIdentityMenu(force) {
    const menu = $('identityMenu');
    const ouvrir = force === undefined ? menu.classList.contains('hidden') : force;
    menu.classList.toggle('hidden', !ouvrir);
    $('btnIdentity').setAttribute('aria-expanded', ouvrir ? 'true' : 'false');
    if (!ouvrir) $('logoutHint').classList.add('hidden');
    if (ouvrir) loadMyUsage();
  }

  /**
   * Récapitulatif d'usage personnel, 30 derniers jours — rechargé à chaque
   * ouverture du menu plutôt que mis en cache : c'est un coup d'œil
   * occasionnel, pas un écran qu'on garde ouvert, autant refléter l'instant.
   */
  async function loadMyUsage() {
    const boite = $('myUsage');
    if (!boite) return;
    boite.textContent = T('identity.usage.loading');
    try {
      const data = await api('/api/me/usage');

      const rendreMois = (mois) => {
        const morceaux = [];
        const tokens = (mois.prompt_tokens || 0) + (mois.output_tokens || 0) + (mois.audio_prompt_tokens || 0);
        if (tokens) morceaux.push(T('identity.usage.tokens', { count: tokens.toLocaleString() }));
        if (mois.audio_seconds) {
          morceaux.push(T('identity.usage.audio_minutes', { count: (mois.audio_seconds / 60).toFixed(1) }));
        }
        const lignes = morceaux.length
          ? `<p>${esc(morceaux.join(' · '))}</p>`
          + (mois.cost ? `<p class="mt-0.5 text-slate-500">${esc(T('identity.usage.cost', { amount: mois.cost.toFixed(2) }))}</p>` : '')
          : `<p class="text-slate-400">${esc(T('identity.usage.empty'))}</p>`;
        return `<div>
          <p class="text-[11px] text-slate-500 mb-1">${esc(T('identity.usage.month', { month: monthName(mois.year, mois.month) }))}</p>
          <div class="text-xs text-slate-600">${lignes}</div>
        </div>`;
      };

      boite.className = 'space-y-3';
      boite.innerHTML = rendreMois(data.current) + rendreMois(data.previous);
    } catch (err) {
      boite.textContent = '';
    }
  }

  function showLogoutHint(message, ton) {
    const hint = $('logoutHint');
    hint.textContent = message;
    hint.className = `px-3 pb-2 pt-1 text-[11px] leading-relaxed ${
      ton === 'error' ? 'text-red-700' : 'text-slate-500'}`;
  }

  /**
   * Déconnexion.
   *
   * Une navigation de premier niveau (pas un fetch) : /auth/logout se termine
   * par une redirection 302 vers le fournisseur OIDC, que seule une vraie
   * navigation du navigateur peut suivre jusqu'au bout.
   */
  async function logout() {
    if (recordingBusy() || state.importing || state.generating) {
      showLogoutHint(T('identity.logout_busy'), 'error');
      return;
    }
    showLogoutHint(T('identity.logout_progress'));
    // Navigation de premier niveau vers notre propre route : elle ferme la
    // session locale PUIS renvoie au fournisseur. L'ordre compte — voir
    // main.auth_logout.
    window.location.href = state.logoutUrl || '/auth/logout';
  }

  /* -------------------------------------------------------------------------
   * Choix de la langue
   * ----------------------------------------------------------------------
   * Préférence personnelle, enregistrée côté serveur sous l'identité
   * authentifiée plutôt que dans le témoin de session : elle doit survivre à
   * l'expiration du témoin et suivre l'usager d'un appareil à l'autre (voir
   * database.UserPreference).
   *
   * Le rechargement est nécessaire et non un raccourci : toute l'interface est
   * rendue par le serveur avec le catalogue de la langue courante, et les
   * consignes envoyées au modèle en dépendent aussi. Il est sans danger — le
   * brouillon est déjà en base — sauf pendant une dictée, d'où le garde-fou.
   * ---------------------------------------------------------------------- */

  function renderLanguageChoices(langues, courante) {
    const boite = $('languageChoices');
    if (!boite) return;

    boite.innerHTML = (langues || []).map((langue, index) => {
      const actif = langue.value === courante;
      const bordure = index === 0 ? '' : 'border-l border-slate-200';
      const fond = actif
        ? 'accent-tab font-medium'
        : 'hover:bg-slate-50 text-slate-600';
      return `<button type="button" role="menuitem" data-lang="${esc(langue.value)}"
                      aria-current="${actif ? 'true' : 'false'}"
                      class="px-3 py-1.5 transition ${bordure} ${fond}">
                ${esc(langue.label)}</button>`;
    }).join('');

    boite.querySelectorAll('button[data-lang]').forEach((bouton) => {
      bouton.addEventListener('click', () => setLanguage(bouton.dataset.lang));
    });
  }

  async function setLanguage(langue) {
    if (langue === LANG) {
      toggleIdentityMenu(false);
      return;
    }
    if (recordingBusy() || state.importing || state.generating) {
      showLogoutHint(T('identity.logout_busy'), 'error');
      return;
    }
    try {
      await api('/api/me/language', { method: 'PUT', body: { language: langue } });
      showLogoutHint(T('identity.language_saved'));
      window.location.reload();
    } catch (err) {
      showLogoutHint(T('identity.language_failed', { error: err.message }), 'error');
    }
  }

  /* ------ Thème de couleur ------ */

  /**
   * Applique un thème en posant l'attribut ``data-theme`` sur ``<html>``,
   * ce qui active le bloc de variables CSS correspondant dans la feuille
   * de style. Sans rechargement de page.
   */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme || 'teal');
    state.accentWaveColor = accentColor('--color-accent-wave') || '#14b8a6';
  }

  function renderThemeChoices(themes, courant) {
    const boite = $('themeChoices');
    if (!boite) return;

    boite.innerHTML = (themes || []).map((couleur) => {
      const actif = couleur.value === courant;
      const ring = actif
        ? 'border-slate-700 shadow-[inset_0_0_0_1px_rgba(255,255,255,.45)]'
        : 'border-transparent hover:border-slate-400';
      const etiquette = LANG === 'en' ? couleur.label_en : couleur.label_fr;
      return `<button type="button" data-theme="${esc(couleur.value)}"
                      title="${esc(etiquette)}" aria-label="${esc(etiquette)}"
                      aria-current="${actif ? 'true' : 'false'}"
                      class="w-5 h-5 rounded-full border-2 transition ${ring}"
                      style="background-color:${esc(couleur.hex || '#0f766e')}"></button>`;
    }).join('');

    boite.querySelectorAll('button[data-theme]').forEach((bouton) => {
      bouton.addEventListener('click', () => setTheme(bouton.dataset.theme));
    });
  }

  async function setTheme(theme) {
    if (theme === (document.documentElement.getAttribute('data-theme') || 'teal')) {
      toggleIdentityMenu(false);
      return;
    }
    try {
      const resp = await api('/api/me/theme', { method: 'PUT', body: { theme } });
      applyTheme(resp.theme);
      renderThemeChoices(resp.themes, resp.theme);
      toggleIdentityMenu(false);
    } catch (err) {
      toast(T('identity.language_failed', { error: err.message }), 'error');
    }
  }

  /* =========================================================================
   * 9. INITIALISATION
   * ====================================================================== */

  /**
   * Lit /api/config et en applique les conséquences visibles.
   *
   * Rappelée après un enregistrement dans le panneau : le fournisseur affiché
   * dans le pied de page et les cadences de dictée viennent de là.
   */
  async function refreshClientConfig() {
    const config = await api('/api/config');
    state.isTemplateAdmin = config.is_template_admin;
    state.username = config.username || '';

    if (config.dictation_chunk_seconds) {
      dictationConfig.chunkSeconds = config.dictation_chunk_seconds;
    }
    if (config.dictation_segment_seconds) {
      dictationConfig.segmentSeconds = config.dictation_segment_seconds;
    }

    // Temps réel : le mode EFFECTIF (validé serveur contre le fournisseur
    // actif) et les paramètres du détecteur de parole. Le VAD n'étant utile
    // qu'en mode « vad »/« sse », tout le reste se replie sur un état inerte.
    dictationConfig.realtimeMode = config.stt_realtime_mode || 'off';
    dictationConfig.vadSensitivity = config.stt_vad_sensitivity || 'medium';
    dictationConfig.vadSpeechMs = Number(config.stt_vad_speech_ms) || 150;
    dictationConfig.vadSilenceMs = Number(config.stt_vad_silence_ms) || 450;

    $('btnNewTemplate').classList.toggle('hidden', false);
    state.logoutUrl = config.logout_url || '/auth/logout';
    state.isAdmin = Boolean(config.is_admin);
    state.llmBypassStt = Boolean(config.llm_bypass_stt);
    state.llmBypassSttKeepTranscript = Boolean(config.llm_bypass_stt_keep_transcript);
    state.llmNotePages = Boolean(config.llm_note_pages);
    // « Validation » : capable = fournisseur audio ; interrupteur GLOBAL du
    // panneau d'administration (plus de bascule par usager).
    state.verificationCapable = Boolean(config.verification_capable);
    state.secondPass = Boolean(config.second_pass) && state.verificationCapable;
    // « Correction des médicaments » : réglage admin global.
    state.medGroundingOn = Boolean(config.dictation_grounding);
    if (config.max_document_mb) {
      state.documentsLimitMb = Number(config.max_document_mb) || 25;
    }
    updateActionButtons();
    updateBypassSttNotice();
    renderLanguageChoices(config.languages, config.language || LANG);

    if (config.theme) applyTheme(config.theme);
    if (config.themes) renderThemeChoices(config.themes, config.theme || 'teal');

    // Le panneau est réservé aux administrateurs, pas à quiconque peut écrire
    // un gabarit : ce sont deux droits distincts depuis l'arrivée des groupes.
    $('btnAdmin').classList.toggle('hidden', !state.isAdmin);
    $('btnAdmin').classList.toggle('flex', state.isAdmin);

    // Quel moteur travaille réellement : la question se pose dès qu'une note
    // sort différente de d'habitude, et la réponse n'était nulle part.
    const label = $('engineLabel');
    if (label) {
      const stt = config.stt_provider === 'custom' && config.stt_model
        ? config.stt_model
        : config.stt_provider;
      // Contournement du STT actif : même s'il tourne encore pour
      // l'affichage pendant la dictée (voir llmBypassSttKeepTranscript), son
      // résultat n'entre JAMAIS dans la génération — la flèche « → »
      // suggérerait à tort qu'il fait partie de la chaîne qui produit la
      // note, entre parenthèses ça ne dit plus que « pour information ».
      const sttOutOfPipeline = state.llmBypassStt;
      const sttShort = shortModelName(stt);
      const llmShort = shortModelName(config.llm_model);
      label.textContent = sttOutOfPipeline
        ? `(${sttShort}) - ${llmShort}`
        : `${sttShort} → ${llmShort}`;
      // Infobulle : fournisseur + version EXACTE du code en cours d'exécution
      // — diagnostic de fraîcheur immédiat (un JavaScript périmé s'affiche ici).
      label.title = `${config.llm_provider || ''} — v${config.version || '?'} + ${config.verification_capable ? 'Validation ✓' : 'Validation ✗'}`;
    }
    return config;
  }

  /* =========================================================================
   * 9 bis. DIFFUSION EN DIRECT (SSE)
   * ========================================================================
   * Un même médecin ouvre parfois la même consultation sur deux appareils à
   * la fois (téléphone en dictée, bureau en lecture). Un seul flux SSE par
   * onglet, ouvert une fois pour toute la session, reçoit tout ce que
   * live.publish() (voir app/live.py) diffuse pour cet usager : nouvelle
   * tranche dictée, note générée, enregistrement ajouté/retiré, brouillon
   * modifié ailleurs. Chaque évènement porte de quoi reconnaître ses propres
   * écritures (voir X-ConsultAI-Tab dans api()) pour ne jamais se les
   * appliquer à soi-même une seconde fois.
   * ====================================================================== */

  let liveSource = null;

  /** Y a-t-il, dans CET onglet, quelque chose qu'un rechargement ferait perdre ? */
  function hasUnsavedChanges() {
    return Boolean(dictation.active || pipeline.queue.length || pipeline.promise)
      || workspaceSnapshot() !== state.lastSavedSnapshot;
  }

  /**
   * Bloque l'édition et impose un rechargement.
   *
   * Volontairement sans échappatoire (pas de croix, pas de clic en dehors —
   * voir la modale dans index.html) : la seule sortie est « Recharger », qui
   * part sur la version la plus récente et abandonne ce que cet onglet avait
   * en cours. Fermer la modale sans agir laisserait croire que tout va bien
   * jusqu'à la prochaine sauvegarde automatique, qui écraserait alors en
   * silence ce que l'autre appareil vient d'écrire.
   */
  function showBlockingSyncModal(messageKey) {
    $('syncModalMessage').textContent = T(messageKey);
    $('syncModal').classList.remove('hidden');
  }

  function hideBlockingSyncModal() {
    $('syncModal').classList.add('hidden');
  }

  function onSyncTranscript(evt) {
    const payload = JSON.parse(evt.data);
    // Notre propre passage (actif ou en cours de transcription) : sa mise à
    // jour passe par sa réponse HTTP / sa scrutation, jamais par le flux.
    if (payload.session_id
        && transcriptPassages.some((p) => p.sessionId === payload.session_id)) return;
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (!payload.text) return;

    if (hasUnsavedChanges()) {
      showBlockingSyncModal('sync.conflict_transcript');
      return;
    }
    // Texte d'une session étrangère (autre onglet) : on l'ajoute comme un
    // passage synthétique à la fin, pour que la reconstruction ordonnée le
    // conserve sans écraser nos propres passages.
    let synthetic = transcriptPassages.find(
      (p) => p.synthetic && p.sessionId === payload.session_id,
    );
    if (!synthetic) {
      synthetic = { synthetic: true, sessionId: payload.session_id, parts: [] };
      transcriptPassages.push(synthetic);
    }
    synthetic.parts.push(payload.text);
    rebuildCommittedText();
    updateTranscriptMeta({ duration_seconds: payload.audio_seconds });
    updateActionButtons();
    // Le texte poussé est déjà durable côté serveur : ne pas le marquer
    // « à sauvegarder » — la révélation (transcriptReveal) synchronise le
    // snapshot au fil du dévoilement, donc il ne reste jamais « en attente ».
  }

  /* --- Correction par l'arrière (grounding) -------------------------------
   * ``transcript_correct`` : le texte se stabilise quelques secondes après la
   * dictée (mots de frontière ré-écoutés) — on remplace les parts localement.
   * ``med_grounding`` / ``med_grounding_result`` : liste pointée des
   * médicaments normalisés (live puis définitive), alimentant la liste sous
   * le transcrit et l'onglet « Validation ».
   * ---------------------------------------------------------------------- */

  function onTranscriptCorrect(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    applyTranscriptCorrection(payload);
  }

  function onMedGrounding(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (payload.geriatric || payload.items) {
      transcriptCorrections = buildTranscriptCorrections(payload.geriatric, payload.items);
      renderTranscriptHtml($('transcript').value);
    }
    if (payload.items) {
      state.medGroundingOn = true;
      renderMedItems(payload.items, payload.geriatric);
    }
    if (payload.med_region) {
      renderMedRegion(payload.med_region);
    }
  }

  function onMedGroundingResult(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    // L'onglet qui a émis ignore son propre résultat (il le pose par la
    // réponse HTTP) ; les suiveurs l'appliquent.
    if (payload.origin_tab && payload.origin_tab === state.tabId) return;
    if (payload.geriatric || payload.items) {
      transcriptCorrections = buildTranscriptCorrections(payload.geriatric, payload.items);
      renderTranscriptHtml($('transcript').value);
    }
    if (payload.items) {
      state.medGroundingOn = true;
      renderMedItems(payload.items, payload.geriatric);
    }
    if (payload.med_region) {
      renderMedRegion(payload.med_region);
    }
  }

  /** Le service STT est redevenu injoignable (SSE) — avis immédiat. */
  function onSttUnavailable(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    // Seul un onglet qui mène une des dictées de ce brouillon porte l'avis :
    // un onglet suiveur qui suit la dictée d'un autre client ne doit pas
    // afficher une alarme sur une session qu'il ne contrôle pas.
    const known = dictation.sessionId === payload.session_id
      || transcriptPassages.some((p) => p.sessionId === payload.session_id);
    if (!known) return;
    updateSttAvailabilityNotice(
      payload.message || T('dictation.stt_unavailable'),
    );
  }

  /* -------------------------------------------------------------------------
   * Lignes provisoires (mode « streaming »)
   * ----------------------------------------------------------------------
   * Le texte en cours de reconnaissance arrive en deltas (transcript_delta)
   * et s'affiche en italique sous la transcription, HORS de la zone committée.
   * transcript_final retire la ligne : le texte définitif, lui, rejoint la
   * transcription par les voies habituelles (événement « transcript » pour
   * les onglets suiveurs, applyDictationParts pour l'onglet qui dicte). Un
   * delta perdu en route est rattrapé par le « text » complet que chaque
   * événement porte. Volontairement fragile et éphémère : rien ici ne doit
   * jamais entrer dans la note.
   * ---------------------------------------------------------------------- */

  const liveLines = new Map();  // utterance_id → { el }

  function liveLinesBox() {
    return $('liveLines');
  }

  function clearLiveLines() {
    const box = liveLinesBox();
    if (box) {
      box.replaceChildren();
      box.classList.add('hidden');
    }
    liveLines.clear();
  }

  function onTranscriptDelta(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (!payload.delta && !payload.text) return;
    const box = liveLinesBox();
    if (!box) return;
    let entry = liveLines.get(payload.utterance_id);
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'live-line';
      box.appendChild(el);
      // Révélation propre à l'énoncé : la ligne « dactylographie » au fil des
      // deltas, comme la note structurée.
      entry = {
        el,
        accum: '',
        reveal: createTextReveal((shown) => { el.textContent = shown; }),
      };
      liveLines.set(payload.utterance_id, entry);
    }
    // « text » = énoncé complet tel qu'accumulé par le serveur (auto-réparation
    // d'un delta perdu) ; « delta » = incrément. ``accum`` suit la cible sans
    // dépendre du contenu affiché (préfixe pendant la révélation).
    entry.accum = payload.text || entry.accum + (payload.delta || '');
    entry.reveal.set(entry.accum);
    box.classList.remove('hidden');
    scrollTranscriptToBottom();
  }

  function onTranscriptFinal(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    const entry = liveLines.get(payload.utterance_id);
    if (!entry) return;
    entry.reveal.reset();
    entry.el.remove();
    liveLines.delete(payload.utterance_id);
    const box = liveLinesBox();
    if (box && !liveLines.size) box.classList.add('hidden');
  }

  function onSyncRecording(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab === state.tabId) return;
    if (String(payload.consultation_id) === String(state.consultationId)) loadRecordings();
  }

  function onSyncGeneratedOrPatched(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab === state.tabId) return;
    if (String(payload.consultation_id) !== String(state.consultationId)) {
      if (evt.type === 'consultation_patched' && !$('draftsModal').classList.contains('hidden')) {
        openDraftsModal();
      }
      return;
    }
    // Fin d'une génération suivie : refermer la machinerie de rendu et le
    // toast AVANT la relecture — la note finale repart de loadDraft.
    if (evt.type === 'generated') finishFollowerGen();
    if (hasUnsavedChanges()) {
      showBlockingSyncModal('sync.conflict_generic');
      return;
    }
    loadDraft(state.consultationId);
    if (!$('draftsModal').classList.contains('hidden')) openDraftsModal();
  }

  /** (Ré)arme le filet du suivi : arrête le toast si la génération étrangère
   * ne se conclut jamais (flux SSE coupé). Rafraîchi à chaque événement suivi. */
  function filetFollowerGen() {
    clearTimeout(followerGenTimer);
    followerGenTimer = setTimeout(() => {
      if (followerGenToken) terminateFollowerGen();
    }, 5 * 60 * 1000);
  }

  /**
   * Prépare l'écran à suivre en direct la génération lancée par un autre
   * appareil : l'espace de travail passe sur la note (aperçu), la machinerie
   * de rendu est réarmée et le toast de progression s'ouvre. Le jeton posé
   * identifie la génération suivie — les morceaux d'un autre jeton sont
   * ignorés, et un clic « Mettre en forme » local le retire d'abord.
   */
  function armFollowerGen(token) {
    followerGenToken = token;
    followerGenConsultationId = state.consultationId;
    if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
    genText = ''; genSeq = 0; genShown = ''; lastGenRender = 0;
    genThoughtPhase = false; genTextStarted = false;
    hideThinkingIndicator();
    showPreview();
    setMobilePane('note');
    setGenerating(true);
    if (progressToast && progressToast.setMessage) {
      progressToast.setMessage(T('generate.processing'));
    }
    filetFollowerGen();
  }

  /** Enlève la teinte « génération en cours » (voir setGenerating). */
  function effacerGenPane() {
    $('previewPane').classList.remove('gen-pane');
    $('markdownEditor').classList.remove('gen-pane');
  }

  /** Arrête le suivi d'une génération étrangère (fin, échec, abandon). */
  function terminateFollowerGen() {
    clearTimeout(followerGenTimer);
    followerGenTimer = null;
    if (!followerGenToken) return;
    followerGenToken = null;
    followerGenConsultationId = null;
    if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
    hideThinkingIndicator();
    effacerGenPane();
    if (progressToast) { progressToast.dismiss(); progressToast = null; }
  }

  /**
   * Fin de la génération suivie (événement ``generated``) : la note finale
   * repart de ``loadDraft`` juste après ; on referme la machinerie de rendu et
   * le toast bascule sur « Validation » si l'audit se met à couler aussitôt,
   * sinon il s'éteint dans un instant.
   */
  function finishFollowerGen() {
    if (!followerGenToken) return;
    const t = progressToast;
    clearTimeout(followerGenTimer);
    followerGenTimer = null;
    followerGenToken = null;
    followerGenConsultationId = null;
    if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
    hideThinkingIndicator();
    effacerGenPane();
    // Le flux a rempli l'éditeur de la version transitoire : on la considère
    // « sauvegardée » pour que la relecture de loadDraft ne s'étrangle pas
    // dans la modale de conflit (voir onSyncGeneratedOrPatched).
    state.lastSavedSnapshot = workspaceSnapshot();
    followerGenTimer = setTimeout(() => {
      if (progressToast === t) {
        progressToast.dismiss();
        progressToast = null;
      }
    }, 3000);
  }

  /**
   * Le serveur a fini d'envoyer la requête au fournisseur LLM (ConsultAI
   * n'exécute pas le modèle : le signal part à la soumission de l'appel, pas
   * au lancement interne). Le toast de génération passe à la phase
   * « Traitement en cours… » — le modèle raisonne, la note n'a pas encore
   * commencé. Le premier morceau `generation_chunk` fera avancer vers
   * « La note se génère… » (garde-fou si cet événement se perd).
   */
  function onGenerationStarted(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (pendingGenerate) {
      if (!payload.generation_token || payload.generation_token !== state.generationToken) return;
      state.genStarted = true;
      if (!genTextStarted && progressToast && progressToast.setMessage) {
        progressToast.setMessage(T('generate.processing'));
      }
      return;
    }
    // Suiveur : une génération démarre sur un autre appareil, sur la
    // consultation ouverte — l'écran se prépare à la recevoir en direct.
    if (!payload.generation_token) return;
    if (followerGenToken !== payload.generation_token) armFollowerGen(payload.generation_token);
    state.genStarted = true;
    if (progressToast && progressToast.setMessage) {
      progressToast.setMessage(T('generate.processing'));
    }
  }

  /**
   * Un morceau du texte de la note, diffusé par le serveur pendant que
   * /api/generate attend encore. Le flux porte soit des DELTAS (texte nouveau
   * depuis le morceau précédent), soit — toutes les ~1 s et toujours à la fin
   * — un SNAPSHOT du texte complet : un delta perdu en route (file SSE
   * saturée) est ainsi corrigé par le snapshot suivant. Seuls les morceaux de
   * CETTE tentative (même jeton de corrélation, même brouillon) sont pris en
   * compte. La réponse JSON finale de /api/generate reste la source de
   * vérité : elle remplace ce texte brut par la version définitive.
   */
  function onGenerationChunk(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (pendingGenerate) {
      if (!payload.generation_token || payload.generation_token !== state.generationToken) return;

      // La note a commencé : verrou — toute pensée encore en retard est ignorée
      // par onGenerationThought et ne réapparaît plus à l'écran.
      const debutNote = !genTextStarted;
      genTextStarted = true;

      // Premier morceau de TEXTE de la note : le raisonnement (thinking) s'est
      // terminé — on efface la pensée de l'écran (elle n'est jamais persistée),
      // puis la note défile à son tour.
      if (genThoughtPhase) {
        genThoughtPhase = false;
        hideThinkingIndicator();
        if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
        genText = '';
        genSeq = 0;
        genShown = '';
        lastGenRender = 0;
        applyGenShown();
      }

      // Le premier morceau de texte est LA preuve que le modèle a répondu : il
      // fait avancer le toast vers la phase « La note se génère… » même si
      // l'événement dédié `generation_started` s'est perdu (file SSE saturée).
      if (debutNote) {
        state.genStarted = true;
        if (progressToast && progressToast.setMessage) {
          progressToast.setMessage(T('generate.streaming'));
        }
      }

      if (payload.type === 'snapshot' || !payload.type) {
        // Snapshot (ou ancien format, texte complet) : remplace tout.
        genText = payload.markdown || '';
        genSeq = payload.seq || 0;
      } else {
        // Delta : on n'ajoute que s'il est contigu au précédent, sinon on
        // attend le prochain snapshot — un trou se répare tout seul.
        if (genSeq + 1 === payload.seq || genSeq === 0) {
          genText += payload.delta || '';
        }
        genSeq = payload.seq || genSeq;
      }

      startGenReveal();
      return;
    }

    // Suiveur : on applique le flux d'une génération étrangère sur la
    // consultation ouverte — mêmes règles que l'émetteur (verrou de pensée,
    // snapshots/deltas, révélation).
    if (!payload.generation_token) return;
    if (followerGenToken !== payload.generation_token) armFollowerGen(payload.generation_token);
    filetFollowerGen();
    const debutNote = !genTextStarted;
    genTextStarted = true;
    if (genThoughtPhase) {
      genThoughtPhase = false;
      hideThinkingIndicator();
      if (genRaf) { cancelAnimationFrame(genRaf); genRaf = null; }
      genText = '';
      genSeq = 0;
      genShown = '';
      lastGenRender = 0;
      applyGenShown();
    }
    if (debutNote) {
      state.genStarted = true;
      if (progressToast && progressToast.setMessage) {
        progressToast.setMessage(T('generate.streaming'));
      }
    }
    if (payload.type === 'snapshot' || !payload.type) {
      genText = payload.markdown || '';
      genSeq = payload.seq || 0;
    } else {
      if (genSeq + 1 === payload.seq || genSeq === 0) {
        genText += payload.delta || '';
      }
      genSeq = payload.seq || genSeq;
    }
    startGenReveal();
  }

  /**
   * Raisonnement (thinking) du modèle, diffusé par le serveur pendant la
   * génération (événement SSE ``generation_thought``). Il défile dans la même
   * fenêtre que la note, puis est effacé dès le premier morceau de texte de
   * la note (voir onGenerationChunk) — jamais persisté. Une fois la note
   * commencée, les éventuels événements de pensée encore en retard sont
   * ignorés : le raisonnement ne réapparaît jamais pendant le streaming.
   */
  function onGenerationThought(evt) {
    const payload = JSON.parse(evt.data || '{}');
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (pendingGenerate) {
      if (!payload.generation_token || payload.generation_token !== state.generationToken) return;

      // La note a déjà commencé : la pensée est finie — on ne la réaffiche pas.
      if (genTextStarted) return;

      if (!genThoughtPhase) {
        genThoughtPhase = true;
        showThinkingIndicator();
      }

      // Même preuve d'activité que le texte de la note : le modèle a répondu —
      // le toast reste en phase « Traitement en cours… » (le raisonnement
      // précède la note).
      if (!state.genStarted && progressToast && progressToast.setMessage) {
        state.genStarted = true;
        progressToast.setMessage(T('generate.processing'));
      }

      if (payload.type === 'snapshot' || !payload.type) {
        genText = payload.markdown || '';
        genSeq = payload.seq || 0;
      } else {
        if (genSeq + 1 === payload.seq || genSeq === 0) {
          genText += payload.delta || '';
        }
        genSeq = payload.seq || genSeq;
      }

      startGenReveal();
      return;
    }

    // Suiveur : le raisonnement d'une génération étrangère défile sur la
    // consultation ouverte, jusqu'au premier morceau de texte de la note.
    if (!payload.generation_token) return;
    if (followerGenToken !== payload.generation_token) armFollowerGen(payload.generation_token);
    filetFollowerGen();
    if (genTextStarted) return;
    if (!genThoughtPhase) {
      genThoughtPhase = true;
      showThinkingIndicator();
    }
    if (!state.genStarted && progressToast && progressToast.setMessage) {
      state.genStarted = true;
      progressToast.setMessage(T('generate.processing'));
    }
    if (payload.type === 'snapshot' || !payload.type) {
      genText = payload.markdown || '';
      genSeq = payload.seq || 0;
    } else {
      if (genSeq + 1 === payload.seq || genSeq === 0) {
        genText += payload.delta || '';
      }
      genSeq = payload.seq || genSeq;
    }
    startGenReveal();
  }

  function showThinkingIndicator() {
    const el = $('thinkingIndicator');
    if (el) el.classList.remove('hidden');
  }

  function hideThinkingIndicator() {
    const el = $('thinkingIndicator');
    if (el) el.classList.add('hidden');
  }

  /**
   * Révélation progressive d'un texte — la même mécanique que la note
   * structurée (voir genRevealFrame/applyGenShown), réutilisée pour la
   * transcription et les lignes provisoires.
   *
   * ``set(cible)`` poursuit le dévoilement vers la cible : des appels
   * successifs étendent la cible sans repartir de zéro. ``reset()`` annule.
   * ``onApply(préfixe)`` reçoit le texte à afficher, borné à ~50 ms de rendu.
   */
  function createTextReveal(onApply) {
    let shown = '';
    let target = '';
    let raf = null;
    let lastRender = 0;

    function frame(now) {
      raf = null;
      if (shown.length < target.length) {
        // Rattrapage proportionnel : gros retard → grandes enjambées ; en fin
        // de course, pas minuscules (finition lissée).
        const remaining = target.length - shown.length;
        const step = Math.max(2, Math.round(remaining * 0.15));
        shown = target.slice(0, shown.length + Math.min(step, remaining));
      } else {
        shown = target;  // à jour — ou cible qui a rembobiné
      }

      if (shown.length >= target.length || now - lastRender >= 50) {
        lastRender = now;
        onApply(shown);
      }

      if (shown.length < target.length) {
        raf = requestAnimationFrame(frame);
      }
    }

    return {
      /** Dévoile vers ``next`` (étend la cible si un dévoilement est en cours). */
      set(next) {
        target = next;
        if (shown.length > target.length) shown = target;
        if (!raf) raf = requestAnimationFrame(frame);
      },
      reset() {
        if (raf) { cancelAnimationFrame(raf); raf = null; }
        shown = '';
        target = '';
        lastRender = 0;
      },
      get shown() { return shown; },
    };
  }

  /** Démarre (ou relance) la boucle d'animation qui dévoile le texte. */
  function startGenReveal() {
    if (genRaf) return;
    genRaf = requestAnimationFrame(genRevealFrame);
  }

  /**
   * Avance ``genShown`` vers ``genText`` à chaque frame, par petits pas
   * proportionnels au retard restant : le texte s'écoule en continu — effet
   * « token par token » — quelle que soit la taille des morceaux du modèle.
   * Le rendu markdown, lui, reste borné à ~50 ms pour ne pas peser sur le
   * CPU (la frame finale se rend toujours, sans attendre).
   */
  function genRevealFrame(now) {
    genRaf = null;
    if (genShown.length < genText.length) {
      // Rattrapage proportionnel : gros retard → grandes enjambées ; en fin
      // de course, pas minuscules (finition lissée).
      const remaining = genText.length - genShown.length;
      const step = Math.max(2, Math.round(remaining * 0.15));
      genShown = genText.slice(0, genShown.length + Math.min(step, remaining));
    } else {
      // À jour — ou snapshot qui a rembobiné (trou réparé) : on recale.
      genShown = genText;
    }

    if (genShown.length >= genText.length || now - lastGenRender >= 50) {
      lastGenRender = now;
      applyGenShown();
    }

    if (genShown.length < genText.length) {
      genRaf = requestAnimationFrame(genRevealFrame);
    }
  }

  /** Applique le texte dévoilé : éditeur, rendu markdown et défilement. */
  function applyGenShown() {
    // La rubrique « Corrections et éléments à valider » ne s'affiche JAMAIS
    // dans la fenêtre de note : elle est détachée ici et streamée dans
    // l'onglet « Validation » à la place (voir renderCorrections).
    const { note, corrections } = splitCorrections(genShown);
    $('markdownEditor').value = note;
    renderCorrections(corrections);
    renderMarkdown();
    // Suivi d'une génération étrangère : le flux est déjà durable côté
    // serveur — il ne doit jamais déclencher de faux conflit à la relecture
    // ni de sauvegarde automatique intermédiaire (voir scheduleSave).
    if (followerGenToken) state.lastSavedSnapshot = workspaceSnapshot();
    // On suit toujours la fin du texte en cours de génération, quelle que
    // soit la vue active (Aperçu ou Éditer).
    if (state.editingMarkdown) {
      $('markdownEditor').scrollTop = $('markdownEditor').scrollHeight;
    } else {
      const pane = $('previewPane');
      pane.scrollTop = pane.scrollHeight;
    }
  }

  function onSyncConsultationCreated() {
    if (!$('draftsModal').classList.contains('hidden')) openDraftsModal();
  }

  /**
   * Une dictée démarre ailleurs (autre onglet, autre appareil) sur une
   * consultation qu'on ne regarde pas déjà : proposer d'y basculer pour la
   * suivre en direct, plutôt que de laisser le médecin la découvrir plus
   * tard dans « Mes brouillons ». Celle qu'on regarde déjà se met à jour
   * toute seule (voir onSyncTranscript) — rien à proposer dans ce cas.
   *
   * Le toast est persistant (durationMs = 0) : une invitation qui disparaît
   * au bout de 12 s obligeait à recharger la page quand on n'avait pas les
   * yeux dessus.
   */
  function onSyncDictationStarted(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab === state.tabId) return;
    if (String(payload.consultation_id) === String(state.consultationId)) return;
    toastWithAction(
      T('sync.dictation_started', { title: payload.title }),
      T('sync.follow'),
      () => loadDraft(payload.consultation_id),
      0,
    );
  }

  /**
   * Un brouillon vient d'être marqué « abandonnée » (navigateur fermé en
   * plein enregistrement, détecté par un autre appareil) : on prévient en
   * direct. Le brouillon est dans la liste, son audio a été conservé.
   */
  function onSyncConsultationAbandoned(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab === state.tabId) return;
    if (state.abandonedToasts.has(String(payload.consultation_id))) return;
    state.abandonedToasts.add(String(payload.consultation_id));
    toastWithAction(
      T('drafts.abandoned_toast', { count: 1 }),
      T('drafts.view'),
      () => openDraftsModal(),
      10000,
    );
  }

  /**
   * Au chargement : signale discrètement les brouillons « abandonnée » qui
   * attendent dans la liste. Appelé à CHAQUE chargement tant qu'un tel
   * brouillon existe — le toast est dismissable, et l'entrée reste visible et
   * supprimable dans la liste.
   */
  async function refreshAbandonedState() {
    if (recordingBusy() || state.importing || state.generating) return;
    let data;
    try {
      data = await api('/api/dictation');
    } catch (_) {
      return; // hors ligne : rien à annoncer
    }
    const abandoned = data.abandoned || [];
    if (!abandoned.length || state.abandonedToastShown) return;
    state.abandonedToastShown = true;
    abandoned.forEach((id) => state.abandonedToasts.add(String(id)));
    toastWithAction(
      T('drafts.abandoned_toast', { count: abandoned.length }),
      T('drafts.view'),
      () => openDraftsModal(),
      10000,
    );
  }

  /**
   * Documents photographiés : un autre onglet (ou un autre appareil) a envoyé,
   * lu ou supprimé un document de CE brouillon.
   *
   * L'onglet qui a fait le geste s'ignore (``origin_tab``) — il a déjà mis son
   * écran à jour. Les autres relisent l'état réel plutôt que d'appliquer un
   * différentiel : c'est le serveur qui fait foi, et une lecture d'extraction
   * peut avoir changé beaucoup de lignes d'un coup.
   */
  function onSyncDocuments(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab && payload.origin_tab === state.tabId) return;
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    if (payload.document_id) {
      // « Lecture en cours » : l'attente devient visible sur les autres écrans.
      state.extractingId = String(payload.document_id);
    }
    loadDocuments();
  }

  function onSyncDocumentsChanged(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab && payload.origin_tab === state.tabId) return;
    if (String(payload.consultation_id) !== String(state.consultationId)) return;
    state.extractingId = null;
    loadDocuments();
  }

  function onSyncConsultationDeleted(evt) {
    const payload = JSON.parse(evt.data);
    if (payload.origin_tab === state.tabId) return;
    if (!$('draftsModal').classList.contains('hidden')) openDraftsModal();
    if (String(payload.consultation_id) === String(state.consultationId)) {
      toast(T('sync.consultation_deleted'), 'warning', 8000);
      resetWorkspace();
    }
  }

  /** Récupère un audit « Validation » dont l'évènement de résultat a été manqué.
   *
   * Le résultat final part en SSE ``verification_result`` ; si le flux était
   * interrompu au moment de la publication (redémarrage du conteneur,
   * coupure réseau), l'onglet ne reçoit jamais l'audit — la roue retombe au
   * filet et la section reste vide alors que le serveur a persisté le JSON.
   * À la reconnexion, on relit la consultation : si un audit est déjà écrit
   * pour une vérification toujours en attente, on l'affiche (sans saut
   * d'onglet). S'il n'est pas encore persisté (vérification en vol), on
   * laisse le flux et le filet terminer le travail.
   */
  function recoverMissedVerification() {
    if (!state.consultationId || verificationPendingToken === null) return;
    api(`/api/consultations/${state.consultationId}`)
      .then((draft) => {
        if (!draft || !draft.verification_json) return;
        try {
          renderSecondPass(JSON.parse(draft.verification_json), false);
        } catch (_) { /* JSON invalide : le filet reste maître. */ }
      })
      .catch(() => { /* Relecture au mieux : jamais bloquante. */ });
  }

  /**
   * Même filet pour la revue clinique : si le flux SSE s'est rompu pendant son
   * calcul, on relit la consultation persistée. Indépendant de l'audit — les
   * deux appels sont séparés et peuvent revenir dans n'importe quel ordre.
   */
  function recoverMissedReview() {
    if (!state.consultationId || reviewPendingToken === null) return;
    api(`/api/consultations/${state.consultationId}`)
      .then((draft) => {
        if (!draft || !draft.review_json) return;
        try {
          renderClinicalReview(JSON.parse(draft.review_json));
        } catch (_) { /* JSON invalide : le filet reste maître. */ }
      })
      .catch(() => { /* Relecture au mieux : jamais bloquante. */ });
  }

  /** Ouvre (ou rouvre) le flux SSE de cet usager. Un seul à la fois. */
  function connectLiveEvents() {
    if (liveSource) liveSource.close();
    liveSource = new EventSource('/api/events');
    liveSource.addEventListener('transcript', onSyncTranscript);
    liveSource.addEventListener('transcript_delta', onTranscriptDelta);
    liveSource.addEventListener('transcript_final', onTranscriptFinal);
    liveSource.addEventListener('dictation_started', onSyncDictationStarted);
    liveSource.addEventListener('documents_reading', onSyncDocuments);
    liveSource.addEventListener('documents_changed', onSyncDocumentsChanged);
    liveSource.addEventListener('recording_added', onSyncRecording);
    liveSource.addEventListener('recording_deleted', onSyncRecording);
    liveSource.addEventListener('generated', onSyncGeneratedOrPatched);
    liveSource.addEventListener('generation_chunk', onGenerationChunk);
    liveSource.addEventListener('generation_thought', onGenerationThought);
    liveSource.addEventListener('generation_started', onGenerationStarted);
    liveSource.addEventListener('verification_chunk', onVerificationChunk);
    liveSource.addEventListener('verification_result', onVerificationResult);
    liveSource.addEventListener('review_chunk', onReviewChunk);
    liveSource.addEventListener('review_result', onReviewResult);
    liveSource.addEventListener('transcript_correct', onTranscriptCorrect);
    liveSource.addEventListener('med_grounding', onMedGrounding);
    liveSource.addEventListener('med_grounding_result', onMedGroundingResult);
    liveSource.addEventListener('stt_unavailable', onSttUnavailable);
    liveSource.addEventListener('transcription_progress', onTranscriptionProgress);
    liveSource.addEventListener('consultation_patched', onSyncGeneratedOrPatched);
    liveSource.addEventListener('consultation_created', onSyncConsultationCreated);
    liveSource.addEventListener('consultation_deleted', onSyncConsultationDeleted);
    liveSource.addEventListener('consultation_abandoned', onSyncConsultationAbandoned);
    // À chaque (ré)ouverture du flux : un « Verification » qui attendait encore
    // pendant une coupure reçoit ici son résultat déjà persisté.
    liveSource.onopen = () => { recoverMissedVerification(); recoverMissedReview(); };
    // EventSource se reconnecte déjà tout seul (avec le délai « retry: » du
    // serveur) : on se contente de journaliser plutôt que de dupliquer cette
    // logique.
    liveSource.onerror = () => console.warn('Flux en direct interrompu, reconnexion automatique en cours.');
  }

  /* -------------------------------------------------------------------------
   * Documents photographiés
   * ----------------------------------------------------------------------
   * La revue du dossier précède la dictée : on photographie la liste de
   * médicaments, les antécédents, un bilan, puis on envoie, on relit ce que
   * le modèle a lu, on coche — et seulement après on dicte.
   *
   * Les prises sont d'abord écrites en IndexedDB : entre la photo et
   * l'envoi il y a un geste humain (« Envoyer »), et un téléphone qui
   * s'endort entre les deux ne doit pas emporter six pages.
   *
   * À l'envoi, les photos d'un même lot sont réunies côté SERVEUR en un PDF
   * multipage (un PDF importé passe tel quel) : le modèle reçoit UN document
   * et le segmente lui-même.
   * ---------------------------------------------------------------------- */

  const DOC_DB_NAME = 'consultai-documents';
  //: Côté long maximal envoyé au modèle. Une page PDF est facturée au forfait
  //: (258 jetons) et affichée jusqu'à 3072 px : descendre plus bas ne gagne
  //: rien et perd les petits caractères d'une posologie.
  const DOC_MAX_SIDE = 3072;
  //: Plancher de résolution quand un lot doit être resserré pour tenir sous la
  //: limite d'envoi. En deçà, une page de posologie perd ses petits caractères :
  //: mieux vaut refuser le lot et laisser l'usager l'envoyer en deux fois.
  const DOC_MIN_SIDE = 2048;
  //: Part de la limite serveur (`MAX_DOCUMENT_MB`) qu'un lot s'autorise. Un
  //: téléphone récent produit des pages de 2 à 3 Mo à 3072 px : quinze pages
  //: suffisaient déjà à dépasser 25 Mo. Voir `encodeWithin`.
  const DOC_SEND_FILL = 0.95;
  let docDbPromise = null;

  function openDocDb() {
    if (docDbPromise) return docDbPromise;
    docDbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB indisponible'));
        return;
      }
      const request = indexedDB.open(DOC_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('pending')) {
          db.createObjectStore('pending', { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return docDbPromise;
  }

  const pendingDocs = {
    async put(record) {
      const db = await openDocDb();
      await new Promise((resolve, reject) => {
        const store = db.transaction('pending', 'readwrite').objectStore('pending');
        const r = store.put(record);
        r.onsuccess = () => resolve();
        r.onerror = () => reject(r.error);
      });
    },
    async all() {
      try {
        const db = await openDocDb();
        const rows = await new Promise((resolve, reject) => {
          const store = db.transaction('pending').objectStore('pending');
          const r = store.getAll();
          r.onsuccess = () => resolve(r.result || []);
          r.onerror = () => reject(r.error);
        });
        return rows.sort((a, b) => a.createdAt - b.createdAt);
      } catch (_) {
        return [];
      }
    },
    async remove(id) {
      try {
        const db = await openDocDb();
        await new Promise((resolve) => {
          const store = db.transaction('pending', 'readwrite').objectStore('pending');
          const r = store.delete(id);
          r.onsuccess = () => resolve();
          r.onerror = () => resolve();
        });
      } catch (_) { /* rien à retirer */ }
    },
    async clear() {
      try {
        const db = await openDocDb();
        await new Promise((resolve) => {
          const store = db.transaction('pending', 'readwrite').objectStore('pending');
          const r = store.clear();
          r.onsuccess = () => resolve();
          r.onerror = () => resolve();
        });
      } catch (_) { /* IndexedDB refuse : rien à vider */ }
    },
  };

  /**
   * Décode une photo, orientation EXIF appliquée.
   *
   * ``createImageBitmap`` est la voie rapide, mais il échoue sur les images
   * très grandes (un capteur de 48 Mpx et plus dépasse la mémoire qu'il
   * s'autorise, surtout sur un téléphone) et sur les formats qu'il ne connaît
   * pas (HEIC hors Safari). Le repli par ``<img>`` décode hors du fil
   * principal, applique l'EXIF de lui-même et couvre ces deux cas.
   *
   * Sans ce repli, l'original partait tel quel au serveur : deux photos d'un
   * téléphone récent dépassaient la limite d'envoi et tout le lot échouait en
   * 413, avec un message qui parlait de « document trop volumineux » alors
   * que rien n'était trop gros sur le téléphone — seulement pas converti.
   *
   * Renvoie null quand le navigateur ne sait pas décoder le fichier : mieux
   * vaut le dire tout de suite que d'envoyer des octets que le serveur
   * refusera après l'attente du téléversement.
   */
  async function decodePhoto(file) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw(ctx, largeur, hauteur) { ctx.drawImage(bitmap, 0, 0, largeur, hauteur); },
        release() { if (bitmap.close) bitmap.close(); },
      };
    } catch (_) { /* repli ci-dessous */ }
    if (!window.URL || !URL.createObjectURL) return null;
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch (_) {
      URL.revokeObjectURL(url);
      return null;
    }
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw(ctx, largeur, hauteur) { ctx.drawImage(image, 0, 0, largeur, hauteur); },
      release() { URL.revokeObjectURL(url); },
    };
  }

  /** Redimensionne une photo en JPEG, orientation EXIF appliquée. */
  async function documentToJpeg(file) {
    const photo = await decodePhoto(file);
    if (!photo) return null;
    try {
      const echelle = Math.min(1, DOC_MAX_SIDE / Math.max(photo.width, photo.height));
      const largeur = Math.max(1, Math.round(photo.width * echelle));
      const hauteur = Math.max(1, Math.round(photo.height * echelle));
      const canvas = document.createElement('canvas');
      canvas.width = largeur;
      canvas.height = hauteur;
      photo.draw(canvas.getContext('2d'), largeur, hauteur);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      // Une toile de 3072 px garde ~28 Mo de pixels : on la vide tout de
      // suite, sinon trois photos suffisent à faire tomber un téléphone.
      canvas.width = 0;
      canvas.height = 0;
      return blob;
    } finally {
      photo.release();
    }
  }

  /**
   * Ré-encode une page pour qu'elle tienne sous ``maxBytes``.
   *
   * On ne touche à la qualité que lorsque le lot déborde, et par paliers : la
   * plupart des envois gardent les 3072 px à 0,85. Les paliers commencent par
   * la qualité — les petits caractères d'une posologie se perdent plus vite en
   * résolution qu'en compression — et ne descendent qu'ensuite en taille,
   * jamais sous ``DOC_MIN_SIDE``.
   *
   * Les paliers sont parcourus dans l'ordre et on renvoie le premier qui
   * tient ; à défaut, le plus petit obtenu (l'appelant tranche alors).
   */
  async function encodeWithin(blob, maxBytes) {
    const photo = await decodePhoto(blob);
    if (!photo) return null;
    const paliers = [
      [DOC_MAX_SIDE, 0.85],
      [DOC_MAX_SIDE, 0.75],
      [DOC_MAX_SIDE, 0.66],
      [2560, 0.72],
      [2304, 0.68],
      [DOC_MIN_SIDE, 0.66],
    ];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let plusPetit = null;
    try {
      for (const [cote, qualite] of paliers) {
        const echelle = Math.min(1, cote / Math.max(photo.width, photo.height));
        const largeur = Math.max(1, Math.round(photo.width * echelle));
        const hauteur = Math.max(1, Math.round(photo.height * echelle));
        canvas.width = largeur;
        canvas.height = hauteur;
        photo.draw(ctx, largeur, hauteur);
        const encode = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', qualite));
        if (!encode) continue;
        if (!plusPetit || encode.size < plusPetit.size) plusPetit = encode;
        if (encode.size <= maxBytes) return encode;
      }
      return plusPetit;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      photo.release();
    }
  }

  // ---------------------------------------------------------------------
  // Prise de vue dans l'application
  // ---------------------------------------------------------------------
  // Un seul flux caméra, autant de prises qu'on veut : le sélecteur de
  // fichiers du système ne peut pas garder la caméra ouverte (iOS la referme
  // après chaque photo, Android redemande quelle application employer).
  // ImageCapture.takePhoto() donne l'image native plein format quand il
  // existe (Safari 18.4+, Chrome 60+) ; sinon on dessine une image du flux
  // dans un canvas — même résultat, un peu moins fidèle.
  const camera = { stream: null, capture: null, wakeLock: null, lenses: [], lensIndex: 0 };

  // Chrome sur Android expose chaque objectif arrière comme une caméra
  // distincte (« camera2 0, facing back », « camera2 2, facing back »…) et,
  // quand on ne demande que facingMode, ouvre souvent l'ultra grand-angle —
  // moins net pour lire une page. On liste donc les objectifs arrière, on
  // ouvre le principal par défaut, et on laisse basculer ; le choix est
  // mémorisé, une bascule ne se fait qu'une fois.
  const LENS_STORAGE = 'consultai.camera.lens';

  function lensRank(label) {
    const m = /camera2 (\d+)/i.exec(label || '');
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
  }

  async function rearLenses() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    let appareils = [];
    try {
      appareils = await navigator.mediaDevices.enumerateDevices();
    } catch (_) {
      return [];
    }
    return appareils
      .filter((d) => d.kind === 'videoinput' && d.deviceId
        && /facing back|back camera|arri[eè]re/i.test(d.label || ''))
      .map((d) => ({ id: d.deviceId, label: d.label || '' }))
      // « camera2 0 » est l'objectif principal sur la quasi-totalité des
      // Android : le tri par numéro le met en tête.
      .sort((a, b) => lensRank(a.label) - lensRank(b.label));
  }

  function preferredLens() {
    try { return localStorage.getItem(LENS_STORAGE); } catch (_) { return null; }
  }

  function rememberLens(id) {
    try { localStorage.setItem(LENS_STORAGE, id); } catch (_) { /* mode privé */ }
  }

  function openCameraStream(deviceId) {
    // 4:3, l'aspect du capteur : une page y tient en entier, sans bandes.
    const video = { width: { ideal: 4032 }, height: { ideal: 3024 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: 'environment' };
    return navigator.mediaDevices.getUserMedia({ video, audio: false });
  }

  function renderLensButton() {
    const bouton = $('btnCameraLens');
    if (!bouton) return;
    const total = camera.lenses.length;
    bouton.classList.toggle('hidden', total < 2);
    if (total < 2) return;
    bouton.textContent = T('doc.cam_lens', { n: camera.lensIndex + 1, total });
    bouton.title = T('doc.cam_lens_title');
  }

  /** Bascule sur un objectif : l'aperçu et la capture suivent le nouveau flux. */
  async function applyLens(index) {
    const cible = camera.lenses[index];
    if (!cible) return;
    const bouton = $('btnCameraLens');
    if (bouton) bouton.disabled = true;
    const ancien = camera.stream;
    const anciennePiste = ancien ? ancien.getVideoTracks()[0] : null;
    const ancienId = anciennePiste ? anciennePiste.getSettings().deviceId : null;
    // Android refuse souvent deux flux caméra à la fois : on rend l'objectif
    // avant d'en demander un autre, et on revient au précédent si l'ouverture
    // échoue — l'aperçu ne doit pas rester noir.
    if (ancien) ancien.getTracks().forEach((t) => t.stop());
    let flux = null;
    try {
      flux = await openCameraStream(cible.id);
    } catch (err) {
      try {
        flux = await openCameraStream(ancienId || null);
        camera.stream = flux;
        const video = $('cameraVideo');
        if (video) video.srcObject = flux;
        const piste = flux.getVideoTracks()[0];
        camera.capture = (typeof window.ImageCapture === 'function' && piste)
          ? new window.ImageCapture(piste) : null;
      } catch (_) { /* plus de flux : le message ci-dessous suffit */ }
      toast(T('doc.cam_failed') + ' ' + ((err && err.message) || ''), 'error');
      if (bouton) bouton.disabled = false;
      return;
    }
    camera.stream = flux;
    const video = $('cameraVideo');
    if (video) video.srcObject = flux;
    const piste = flux.getVideoTracks()[0];
    camera.capture = (typeof window.ImageCapture === 'function' && piste)
      ? new window.ImageCapture(piste) : null;
    camera.lensIndex = index;
    rememberLens(cible.id);
    renderLensButton();
    if (bouton) bouton.disabled = false;
  }

  function switchLens() {
    if (camera.lenses.length < 2) return;
    applyLens((camera.lensIndex + 1) % camera.lenses.length);
  }

  async function renderCameraThumbs() {
    const zone = $('cameraThumbs');
    if (!zone) return;
    const rows = await pendingDocs.all();
    const compte = $('cameraCount');
    if (compte) compte.textContent = String(rows.length);
    zone.innerHTML = '';
    rows.forEach((row) => {
      if (row.type === 'application/pdf') return;
      const figure = document.createElement('figure');
      figure.className = 'relative shrink-0 w-14';
      const img = document.createElement('img');
      img.src = URL.createObjectURL(row.blob);
      img.className = 'w-14 h-[4.5rem] object-cover rounded border border-white/40';
      img.alt = '';
      figure.appendChild(img);
      const croix = document.createElement('button');
      croix.type = 'button';
      croix.className = 'absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-white/90 text-slate-900 '
        + 'text-[11px] leading-none grid place-items-center shadow';
      croix.textContent = '×';
      croix.title = T('doc.retake');
      croix.addEventListener('click', async () => {
        await pendingDocs.remove(row.id);
        await renderCameraThumbs();
        await renderPendingDocuments();
      });
      figure.appendChild(croix);
      zone.appendChild(figure);
    });
  }

  async function stopCamera() {
    if (camera.stream) {
      camera.stream.getTracks().forEach((track) => track.stop());
      camera.stream = null;
    }
    camera.capture = null;
    const video = $('cameraVideo');
    if (video) video.srcObject = null;
    if (camera.wakeLock) {
      try { await camera.wakeLock.release(); } catch (_) { /* déjà rendu */ }
      camera.wakeLock = null;
    }
  }

  async function openCameraSheet() {
    const sheet = $('cameraSheet');
    const video = $('cameraVideo');
    if (!sheet || !video) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast(T('doc.cam_unavailable'), 'error');
      return;
    }
    const hint = $('cameraHint');
    if (hint) hint.textContent = T('doc.cam_hint');
    // L'objectif mémorisé est demandé d'emblée ; s'il a disparu (autre
    // téléphone, identifiant régénéré), on retombe sur le comportement
    // ordinaire plutôt que d'échouer.
    let flux = null;
    const prefere = preferredLens();
    if (prefere) {
      try { flux = await openCameraStream(prefere); } catch (_) { flux = null; }
    }
    if (!flux) {
      try {
        flux = await openCameraStream(null);
      } catch (err) {
        // Refus de permission ou caméra absente : on rend la main à l'import,
        // qui reste le chemin sûr.
        toast(
          (err && err.name === 'NotAllowedError' ? T('doc.cam_denied') : T('doc.cam_failed'))
          + ' ' + ((err && err.message) || ''),
          'error',
        );
        return;
      }
    }
    camera.stream = flux;
    video.srcObject = flux;
    sheet.classList.remove('hidden');
    camera.lenses = await rearLenses();
    const track = flux.getVideoTracks()[0];
    const reglages = track ? track.getSettings() : {};
    const rang = camera.lenses.findIndex((l) => l.id === reglages.deviceId);
    camera.lensIndex = rang >= 0 ? rang : 0;
    camera.capture = (typeof window.ImageCapture === 'function' && track)
      ? new window.ImageCapture(track)
      : null;
    renderLensButton();
    // Premier usage sur Android : si le navigateur a ouvert un autre objectif
    // que le principal, on y bascule une fois — le choix est ensuite mémorisé.
    // Le garde-fou « camera2 » évite de le faire sur iOS, où l'ordre des
    // objectifs n'a pas cette signification. Un objectif mémorisé devenu
    // introuvable repart du principal.
    const numerote = camera.lenses.some((l) => /camera2 \d+/i.test(l.label));
    if (prefere && rang < 0 && camera.lenses.length) await applyLens(0);
    else if (!prefere && numerote && camera.lensIndex > 0) await applyLens(0);
    // L'écran ne doit pas s'éteindre entre deux pages d'une même liste.
    try {
      if (navigator.wakeLock) camera.wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) { /* non critique */ }
    await renderCameraThumbs();
  }

  async function closeCameraSheet() {
    const sheet = $('cameraSheet');
    if (sheet) sheet.classList.add('hidden');
    await stopCamera();
    await renderPendingDocuments();
  }

  // Chrome sur Android reconfigure la caméra pour takePhoto() : la capture
  // part 300 à 800 ms APRÈS l'appui, quand le téléphone a déjà bougé vers la
  // page suivante — d'où des pages floues alors que l'aperçu était net (relevé
  // le 2026-11-13 : 5 pages sur 10, filées verticalement). Sur Android on
  // prend donc l'image du flux à l'instant de l'appui, exactement ce que le
  // médecin voit. Ailleurs (Safari, ordinateur), takePhoto() reste la voie
  // native, plus définie.
  const CAPTURE_DEPUIS_FLUX = /Android/i.test(navigator.userAgent || '');

  /** Image du flux, prise maintenant : aucune latence, aucun bougé. */
  async function frameFromVideo() {
    const video = $('cameraVideo');
    if (!video) return null;
    const largeur = video.videoWidth;
    const hauteur = video.videoHeight;
    if (!largeur || !hauteur) return null;
    const echelle = Math.min(1, DOC_MAX_SIDE / Math.max(largeur, hauteur));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(largeur * echelle);
    canvas.height = Math.round(hauteur * echelle);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  }

  /** Voile blanc : sans retour immédiat, on croit que l'appui n'a pas pris. */
  function flashCamera() {
    const flash = $('cameraFlash');
    if (!flash) return;
    flash.style.transition = 'none';
    flash.style.opacity = '0.85';
    requestAnimationFrame(() => {
      flash.style.transition = 'opacity 220ms ease-out';
      flash.style.opacity = '0';
    });
  }

  async function takePhoto() {
    const bouton = $('btnCameraShutter');
    if (bouton) bouton.disabled = true;
    flashCamera();
    try {
      let blob = null;
      if (!CAPTURE_DEPUIS_FLUX && camera.capture) {
        try {
          blob = await camera.capture.takePhoto();
        } catch (_) {
          blob = null; // flux sans photo native : on retombe sur le canvas
        }
      }
      if (!blob) blob = await frameFromVideo();
      if (!blob) return;
      // L'image du flux est déjà un JPEG à la bonne taille : la repasser dans
      // documentToJpeg la ré-encoderait une deuxième fois (0,92 → 0,85).
      const jpeg = CAPTURE_DEPUIS_FLUX ? blob : await documentToJpeg(blob);
      if (!jpeg) {
        toast(T('doc.unreadable', { name: 'photo.jpg' }), 'error');
        return;
      }
      await pendingDocs.put({
        id: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()),
        createdAt: Date.now(),
        name: 'photo.jpg',
        type: 'image/jpeg',
        blob: jpeg,
      });
      await renderCameraThumbs();
      await renderPendingDocuments();
    } finally {
      if (bouton) bouton.disabled = false;
    }
  }

  async function receiveDocumentFiles(fileList) {
    const fichiers = Array.from(fileList || []);
    if (!fichiers.length) return;
    for (const fichier of fichiers) {
      const estPdf = (fichier.type || '').toLowerCase() === 'application/pdf';
      let blob = fichier;
      if (!estPdf) {
        blob = await documentToJpeg(fichier);
        if (!blob) {
          // Rien n'est mis en file : un fichier que le navigateur ne sait pas
          // décoder échouerait de toute façon à l'envoi, avec un message qui
          // ne dirait pas de quel fichier il s'agit.
          toast(T('doc.unreadable', { name: fichier.name || T('doc.photo') }), 'error');
          continue;
        }
      }
      await pendingDocs.put({
        id: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()),
        createdAt: Date.now(),
        name: fichier.name || 'photo',
        type: estPdf ? 'application/pdf' : 'image/jpeg',
        blob,
      });
    }
    await renderPendingDocuments();
  }

  async function renderPendingDocuments() {
    const zone = $('documentsPending');
    const liste = $('documentsThumbs');
    if (!zone || !liste) return;
    const rows = await pendingDocs.all();
    if (!rows.length) {
      zone.classList.add('hidden');
      liste.innerHTML = '';
      return;
    }
    zone.classList.remove('hidden');
    // Le compte porte aussi le poids du lot : c'est lui qui décide si l'envoi
    // passera, et l'usager n'a aucun autre moyen de le voir avant de cliquer.
    const octets = rows.reduce((n, row) => n + (row.blob ? row.blob.size : 0), 0);
    $('documentsPendingCount').textContent = T('doc.pending_count', {
      pages: rows.length,
      size: (octets / (1024 * 1024)).toLocaleString(LOCALE, {
        maximumFractionDigits: octets < 10 * 1024 * 1024 ? 1 : 0,
      }),
    });
    liste.innerHTML = '';
    rows.forEach((row) => {
      const url = URL.createObjectURL(row.blob);
      const figure = document.createElement('figure');
      figure.className = 'relative shrink-0 w-16';
      if (row.type === 'application/pdf') {
        figure.innerHTML = `<div class="w-16 h-20 rounded border border-amber-300 bg-white grid place-items-center text-[10px] text-amber-800">PDF</div>`;
      } else {
        const img = document.createElement('img');
        img.src = url;
        img.className = 'w-16 h-20 object-cover rounded border border-amber-300 bg-white';
        img.alt = row.name || '';
        figure.appendChild(img);
      }
      // Retirer une prise : c'est le geste de reprise, et il vaut pour les
      // deux chemins (aperçu caméra ou import).
      const croix = document.createElement('button');
      croix.type = 'button';
      // La croix est DANS l'image (coin supérieur droit), pas à l'extérieur :
      // un débordement négatif se fait rogner par la bande de vignettes
      // (overflow-x-auto), et le rognage variait d'un navigateur à l'autre.
      croix.className = 'absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-slate-800/90 text-white '
        + 'text-[11px] leading-none grid place-items-center shadow';
      croix.textContent = '×';
      croix.title = T('doc.retake');
      croix.addEventListener('click', async () => {
        await pendingDocs.remove(row.id);
        await renderPendingDocuments();
        await renderCameraThumbs();
      });
      figure.appendChild(croix);
      liste.appendChild(figure);
    });
  }

  /** Envoie le lot : UN document côté serveur, puis lecture par le modèle. */
  async function sendPendingDocuments() {
    if (state.documentsBusy) return;
    const rows = await pendingDocs.all();
    if (!rows.length) return;
    state.documentsBusy = true;
    const bouton = $('btnDocumentsSend');
    if (bouton) { bouton.disabled = true; bouton.textContent = T('doc.sending'); }
    try {
      const consultationId = state.consultationId || await ensureConsultation();
      const limite = Math.floor(
        (state.documentsLimitMb || 25) * 1024 * 1024 * DOC_SEND_FILL
      );
      const envoi = rows.map((row) => ({
        name: row.name || 'photo.jpg',
        type: row.type || 'image/jpeg',
        blob: row.blob,
      }));
      let total = envoi.reduce((n, entree) => n + entree.blob.size, 0);
      if (total > limite) {
        // Le lot déborde la limite serveur : on resserre les pages plutôt que
        // de laisser le téléversement échouer en 413 après l'attente (et sans
        // que les prises soient perdues : elles restent en IndexedDB).
        if (bouton) bouton.textContent = T('doc.compressing');
        const parPage = Math.max(256 * 1024, Math.floor(limite / envoi.length));
        for (const entree of envoi) {
          if (entree.blob.size <= parPage) continue;
          const reduit = await encodeWithin(entree.blob, parPage);
          if (!reduit) {
            // Une page qui reste énorme ET que le navigateur ne décode pas :
            // c'est un format qu'il ne sait pas lire, pas un lot trop lourd.
            // Le cas existe encore pour les prises déjà en file avant cette
            // version, qui avaient gardé l'original faute de conversion.
            if (entree.type !== 'application/pdf') {
              throw new Error(T('doc.unreadable', { name: entree.name }));
            }
            continue;
          }
          entree.blob = reduit;
        }
        total = envoi.reduce((n, entree) => n + entree.blob.size, 0);
        if (total > limite) {
          // Même au plancher, le lot ne tient pas : le dire AVANT d'envoyer,
          // avec ce qu'il faut retirer pour que ça passe.
          throw new Error(T('doc.too_large_batch', {
            pages: envoi.length,
            size: (total / (1024 * 1024)).toLocaleString(LOCALE, { maximumFractionDigits: 0 }),
            limit: state.documentsLimitMb || 25,
          }));
        }
      }
      const form = new FormData();
      envoi.forEach((entree) => form.append('files', entree.blob, entree.name));
      const stored = await api(`/api/consultations/${consultationId}/documents`, {
        method: 'POST',
        body: form,
      });
      await pendingDocs.clear();
      await renderPendingDocuments();
      // Le document est enregistré AVANT la lecture : on bascule tout de
      // suite sur l'onglet et on y montre l'attente. La lecture (quelques
      // secondes) se fait sous les yeux, pas derrière un bouton figé.
      await loadDocuments();
      selectDicteeTab('documents');
      await extractDocument(stored.id);
      await loadDocuments();
    } catch (err) {
      toast(T('doc.send_failed') + ' ' + (err.message || err), 'error');
    } finally {
      state.documentsBusy = false;
      if (bouton) { bouton.disabled = false; bouton.textContent = T('doc.send'); }
    }
  }

  async function extractDocument(documentId) {
    const badge = $('documentsBadge');
    if (badge) badge.classList.remove('hidden');
    state.extractingId = String(documentId);
    renderDocuments();
    // La lecture n'est pas instantanée (lecture + réconciliation de la liste) :
    // sans ce témoin, « Envoyer » semble ne rien faire tant qu'on ne rouvre
    // pas l'onglet. Le toast persistant suit l'appel et disparaît avec lui.
    const progress = toast(T('doc.reading'), 'info', 0);
    try {
      const data = await api(`/api/documents/${documentId}/extract`, { method: 'POST' });
      // La réponse porte la lecture fraîche : sans la replacer dans l'état, la
      // ré-extraction mettait la base à jour mais l'écran réaffichait l'ancien
      // texte — « Relire » semblait ne rien faire.
      const liste = state.documents || [];
      const position = liste.findIndex((d) => String(d.id) === String(documentId));
      if (position >= 0) liste[position] = data;
      else liste.push(data);
      state.documents = liste;
    } catch (err) {
      // Le document reste enregistré : seul l'extraction a échoué. On le dit
      // et on laisse le bouton « Relire » pour réessayer.
      toast(T('doc.extract_failed') + ' ' + (err.message || err), 'error');
    } finally {
      progress.dismiss();
      state.extractingId = null;
      if (badge) badge.classList.add('hidden');
      renderDocuments();
    }
  }

  async function loadDocuments() {
    if (!state.consultationId) {
      state.documents = [];
      state.medMerge = null;
      renderDocuments();
      return;
    }
    try {
      const data = await api(`/api/consultations/${state.consultationId}/documents`);
      state.documents = data.documents || [];
      state.medMerge = data.med_merge || null;
    } catch (_) {
      state.documents = [];
    }
    renderDocuments();
  }

  function documentKindLabel(kind) {
    const cle = `doc.kind.${kind}`;
    return CATALOG[cle] !== undefined ? T(cle) : kind;
  }

  function renderDocuments() {
    const liste = $('documentsList');
    const vide = $('documentsEmpty');
    const badge = $('documentsBadge');
    if (!liste) return;
    const docs = state.documents || [];
    if (badge) {
      badge.textContent = docs.length || '';
      badge.classList.toggle('hidden', !docs.length);
    }
    if (vide) vide.classList.toggle('hidden', docs.length > 0);
    liste.innerHTML = '';
    // Un seul médecin de famille pour la consultation : la fusion l'a résolu
    // (médecin nommé > clinique, puis document le plus récent). Il s'affiche
    // une fois, en tête — les blocs gardent le prescripteur de chaque
    // document, qui est une provenance et peut être une clinique.
    const famille = state.medMerge && state.medMerge.family_doctor;
    if (famille && famille.name) {
      const bandeau = document.createElement('div');
      bandeau.className = 'text-[11px] text-slate-600 px-1';
      const permis = famille.license ? ` (${famille.license})` : '';
      bandeau.textContent = `${T('doc.family_doctor')} ${famille.name}${permis}`;
      liste.appendChild(bandeau);
    }
    docs.forEach((doc) => liste.appendChild(renderDocumentBlock(doc)));
    // Les cases des documents changent ce qui entrera dans la note : le
    // bouton « Mettre en forme » doit s'activer dès qu'un élément est coché,
    // même sans transcription.
    updateActionButtons();
  }

  function renderDocumentBlock(doc) {
    const extractionData = doc.extraction || {};
    const blocs = extractionData.documents || [];
    const items = extractionData.items || [];
    const observations = extractionData.observations || [];
    const entete = document.createElement('section');
    entete.className = 'rounded-lg border border-slate-200 bg-white';
    entete.dataset.documentId = doc.id;

    const barre = document.createElement('div');
    barre.className = 'flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2';
    const titre = document.createElement('span');
    titre.className = 'font-semibold text-xs text-slate-700';
    titre.textContent = doc.title || (doc.mime_type === 'application/pdf' ? 'PDF' : T('doc.photo'));
    barre.appendChild(titre);

    const pages = document.createElement('span');
    pages.className = 'text-[11px] text-slate-400';
    pages.textContent = `${doc.pages || 1} ${T('doc.pages')}`;
    barre.appendChild(pages);

    // Combien d'éléments entreront réellement dans la note : c'est le chiffre
    // qui compte, pas le nombre de lignes lues.
    const compte = document.createElement('span');
    compte.className = 'text-[11px] font-semibold text-slate-500';
    // Le décompte suit ce qui s'affiche : les médicaments comptent par LIGNE
    // réconciliée, pas par item lu (leur texte brut n'est plus montré).
    const lignesListe = extractionData.med_list || [];
    const tous = (extractionData.items || []).filter(
      (item) => !(lignesListe.length && item.kind === 'medications'),
    );
    const total = tous.length + observations.length + lignesListe.length;
    const retenus = tous.filter((i) => i.included).length
      + observations.filter((o) => o.included).length
      + lignesListe.filter((l) => l.included !== false).length;
    compte.textContent = `${retenus}/${total} ${T('doc.included')}`;    barre.appendChild(compte);

    // Le prescripteur de l'en-tête (« Groupe méd. : NOM (04965, M.D.) » ou une
    // clinique « (GAP) ») : c'est lui qui remplit le champ « Médecin de
    // famille » de la note. Il n'était visible nulle part avant la note.
    const prescripteur = extractionData.prescriber || {};
    if (prescripteur.name) {
      const med = document.createElement('span');
      med.className = 'text-[11px] text-slate-500';
      const libelle = prescripteur.type === 'clinique'
        ? T('doc.clinic') : T('doc.prescriber');
      const permis = prescripteur.license ? ` (${prescripteur.license})` : '';
      med.textContent = `${libelle} ${prescripteur.name}${permis}`;
      med.title = med.textContent;
      barre.appendChild(med);
    }

    // Fusion des listes : quelle liste la note écrit, quelle liste sert aux
    // divergences. Sans ce repère, l'onglet montre deux listes équivalentes
    // alors qu'une seule entre dans la note.
    const fusion = state.medMerge || null;
    const estReference = Boolean(fusion && String(fusion.reference_id) === String(doc.id));
    // « Comparée » suppose une vraie fusion : `med_merged_json` existe aussi
    // quand il ne porte que le médecin de famille, et la liste unique se
    // retrouvait alors repliée, sans cases.
    const estComparee = Boolean(
      fusion && fusion.reference_id && !estReference && (extractionData.med_list || []).length,
    );
    if (estReference || estComparee) {
      const badge = document.createElement('span');
      badge.className = estReference
        ? 'text-[10px] font-semibold uppercase tracking-wide text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5'
        : 'text-[10px] font-semibold uppercase tracking-wide text-slate-500 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5';
      badge.textContent = estReference ? T('doc.reference') : T('doc.compared');
      badge.title = estReference ? T('doc.reference_hint') : T('doc.compared_hint');
      barre.appendChild(badge);
    }

    // CE QUE CHAQUE PAGE A DONNÉ. Une page lue qui ne produit rien est le
    // signe d'une photo ratée (floue, tournée, page de garde) — et c'est
    // exactement ce qu'on ne voyait pas : le modèle le disait dans sa
    // réponse, personne ne l'affichait. Mieux vaut le voir avant de chercher
    // un médicament manquant dans la note.
    const nbPages = Number(doc.pages || 1);
    // Pages que le modèle a déclarées illisibles : on les nomme, avec sa
    // raison (« floue »), pour que la reprise soit évidente. Sans cela, une
    // page sautée ressemblait à une page sans contenu.
    const illisibles = {};
    (extractionData.unreadable || []).forEach((row) => {
      if (row && row.page) illisibles[Number(row.page)] = row.reason || '';
    });
    if (nbPages > 1 || total > 0) {
      const carte = document.createElement('div');
      carte.className = 'flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-[11px] text-slate-500 border-b border-slate-100';
      const notes = {};
      const couvertureParPage = {};
      (extractionData.coverage || []).forEach((row) => {
        if (!row || !row.page) return;
        const page = Number(row.page);
        notes[page] = row.note || '';
        couvertureParPage[page] = row;
      });
      const documentsParId = {};
      (extractionData.documents || []).forEach((d) => {
        if (d && d.id) documentsParId[d.id] = d;
      });
      const pagesManquantes = new Set((extractionData.missing || []).map(Number));
      for (let page = 1; page <= nbPages; page += 1) {
        const surPage = tous.filter((i) => Number(i.source_page) === page);
        const couverture = couvertureParPage[page];
        const docPage = couverture && couverture.document_id
          ? documentsParId[couverture.document_id] : null;
        const typesPage = docPage
          ? [documentKindLabel(docPage.kind)]
          : (extractionData.documents || [])
            .filter((d) => (d.pages || []).map(Number).includes(page))
            .map((d) => documentKindLabel(d.kind));
        const morceau = document.createElement('span');
        const floue = illisibles[page] !== undefined;
        const lue = Boolean(couverture);
        const manquante = pagesManquantes.has(page);
        const vide = surPage.length === 0 && nbPages > 1;
        // Une page LUE qui ne produit aucun élément n'est pas une photo ratée :
        // elle peut être une continuation de liste ou un doublon. On l'affiche
        // avec le type du document et « (0) », sans alarme ; le motif éventuel
        // du modèle est en infobulle. Seule une page NON couverte (ou déclarée
        // illisible) mérite « rien d'exploitable — vérifier la photo ».
        const alerte = floue || (vide && !lue);
        morceau.className = alerte ? 'text-amber-600 font-medium' : '';
        if (floue) {
          morceau.textContent = `${T('doc.page')} ${page} — ${T('doc.page_unreadable')}`;
          morceau.title = illisibles[page];
        } else if (vide && !lue) {
          morceau.textContent = manquante
            ? `${T('doc.page')} ${page} — ${T('doc.page_missing')}`
            : `${T('doc.page')} ${page} — ${T('doc.page_nothing')}`;
          morceau.title = manquante ? T('doc.page_missing') : T('doc.page_nothing');
        } else {
          morceau.textContent = `${T('doc.page')} ${page} · ${typesPage[0] || T('doc.other_doc')} (${surPage.length})`;
          if (notes[page]) morceau.title = notes[page];
          else if (vide && lue) morceau.title = T('doc.page_read_nothing');
        }
        carte.appendChild(morceau);
      }
      entete.appendChild(carte);
    }

    // Pages que le modèle n'a pas rendues : on le dit, sans rien bloquer et
    // sans jeter la lecture des autres.
    const manquantes = extractionData.missing || [];
    if (manquantes.length) {
      const oubli = document.createElement('span');
      oubli.className = 'text-[11px] text-amber-600';
      oubli.textContent = `${T('doc.missing_pages')} ${manquantes.join(', ')}`;
      barre.appendChild(oubli);
    }
    // Pages déclarées illisibles : le document reste utilisable, mais la
    // reprise doit sauter aux yeux — une page floue, c'est du contenu absent
    // de la note sans que rien ne le dise.
    const pagesIllisibles = Object.keys(illisibles).map(Number).sort((a, b) => a - b);
    if (pagesIllisibles.length) {
      const avertissement = document.createElement('span');
      avertissement.className = 'text-[11px] text-amber-600 font-medium';
      avertissement.textContent = T('doc.unreadable_pages', { pages: pagesIllisibles.join(', ') });
      avertissement.title = pagesIllisibles
        .map((page) => `${page} : ${illisibles[page] || '—'}`).join(' · ');
      barre.appendChild(avertissement);
    }

    const select = document.createElement('select');
    select.className = 'ml-auto rounded border-slate-300 text-[11px] py-0.5';
    ['medications', 'history', 'labs', 'imaging', 'other'].forEach((kind) => {
      const option = document.createElement('option');
      option.value = kind;
      option.textContent = documentKindLabel(kind);
      option.selected = (doc.kind || 'other') === kind;
      select.appendChild(option);
    });
    select.addEventListener('change', async () => {
      try {
        await api(`/api/documents/${doc.id}`, {
          method: 'PATCH',
          body: { kind: select.value },
        });
        doc.kind = select.value;
      } catch (err) {
        toast(T('doc.save_failed'), 'error');
      }
    });
    barre.appendChild(select);

    const lien = document.createElement('a');
    lien.href = `/api/documents/${doc.id}/file`;
    lien.target = '_blank';
    lien.rel = 'noopener';
    lien.className = 'text-[11px] text-slate-500 underline';
    lien.textContent = T('doc.view');
    barre.appendChild(lien);

    // Tout cocher / tout décocher : un document entier reconnu « autre »
    // (photo d'écran, en-tête, page de garde) arrive décoché — c'est le bon
    // défaut, mais cocher douze lignes une par une ne l'est pas.
    const tout = document.createElement('button');
    tout.type = 'button';
    tout.className = 'text-[11px] text-slate-500 underline';
    tout.textContent = T('doc.check_all');
    tout.addEventListener('click', () => {
      const cases = entete.querySelectorAll('[data-role="include"]');
      const toutesCochees = Array.from(cases).every((c) => c.checked);
      cases.forEach((c) => { c.checked = !toutesCochees; });
      tout.textContent = toutesCochees ? T('doc.check_all') : T('doc.uncheck_all');
      saveDocumentReview(doc, entete);
    });
    barre.appendChild(tout);

    const relire = document.createElement('button');
    relire.type = 'button';
    relire.className = 'text-[11px] text-slate-500 underline';
    relire.textContent = T('doc.reread');
    relire.addEventListener('click', async () => {
      if (!confirm(T('doc.reread_confirm'))) return;
      relire.disabled = true;
      await extractDocument(doc.id);
      await loadDocuments();
    });
    barre.appendChild(relire);

    const supprimer = document.createElement('button');
    supprimer.type = 'button';
    supprimer.className = 'text-[11px] text-red-600 underline';
    supprimer.textContent = T('doc.delete');
    supprimer.addEventListener('click', async () => {
      if (!confirm(T('doc.delete_confirm'))) return;
      try {
        await api(`/api/documents/${doc.id}`, { method: 'DELETE' });
        await loadDocuments();
      } catch (err) {
        toast(T('doc.save_failed'), 'error');
      }
    });
    barre.appendChild(supprimer);

    entete.appendChild(barre);

    // Ce que la lecture PRODUIT, pas seulement ce qu'elle lit : la liste
    // réconciliée est ce qui entre dans la note (conditionnements fondus,
    // dose administrée, cours terminé en fin de liste). Sans elle, l'onglet
    // ne montrait que le texte OCR et il fallait générer la note pour voir le
    // résultat.
    const reconciliees = extractionData.med_list || [];
    if (reconciliees.length && estComparee) {
      // Liste comparée : elle n'entre pas dans la note. Repliée, sans cases —
      // deux listes dépliées donnaient l'impression qu'il fallait les traiter
      // toutes les deux.
      const details = document.createElement('details');
      details.className = 'px-3 py-2 border-b border-slate-100 bg-slate-50/60';
      const resume = document.createElement('summary');
      resume.className = 'text-[11px] text-slate-500 cursor-pointer';
      resume.textContent = `${T('doc.compared_list')} · ${reconciliees.length} ${T('doc.lines')} — ${T('doc.compared_hint')}`;
      details.appendChild(resume);
      const ul = document.createElement('ul');
      ul.className = 'mt-1 text-[12px] leading-snug text-slate-400';
      reconciliees.forEach((entry) => {
        const li = document.createElement('li');
        li.textContent = entry.line;
        ul.appendChild(li);
      });
      details.appendChild(ul);
      entete.appendChild(details);
    } else if (reconciliees.length) {
      const panneau = document.createElement('div');
      panneau.className = 'px-3 py-2 border-b border-slate-100 bg-slate-50/60';
      const titreListe = document.createElement('div');
      titreListe.className = 'text-[11px] font-semibold uppercase tracking-wide text-slate-500';
      titreListe.textContent = `${T('doc.reconciled')} · ${reconciliees.length}`;
      panneau.appendChild(titreListe);
      const ul = document.createElement('ul');
      ul.className = 'mt-0.5 space-y-0.5 text-[12px] leading-snug text-slate-700';
      reconciliees.forEach((entry, position) => {
        const ligne = document.createElement('li');
        ligne.dataset.role = 'line';
        ligne.className = 'flex items-start gap-2 rounded px-1 py-0.5 hover:bg-white';
        const case_ = document.createElement('input');
        case_.type = 'checkbox';
        case_.className = 'mt-0.5 shrink-0 rounded border-slate-300';
        case_.dataset.role = 'include';
        case_.dataset.index = String(position);
        case_.checked = entry.included !== false;
        case_.addEventListener('change', () => scheduleDocumentReview(doc, entete));
        const zone = document.createElement('div');
        zone.className = 'flex-1 min-w-0';
        const champ = document.createElement('textarea');
        champ.value = entry.line || '';
        champ.rows = 1;
        champ.className = 'w-full resize-y rounded border-slate-200 text-[12px] leading-snug py-0.5 px-1 focus:border-slate-400 focus:ring-0';
        champ.dataset.role = 'text';
        // La ligne EST ce qui entre dans la note : elle s'édite ici, comme le
        // texte des items d'historique ou de laboratoire.
        champ.addEventListener('input', () => scheduleDocumentReview(doc, entete));
        zone.appendChild(champ);
        // Dernière délivrance : un fait imprimé sur le DSQ (colonnes
        // « Dernière délivrance » et « Statut »), qui décide de la place de
        // la ligne dans la note. Affiché seulement quand il existe.
        const details = [];
        if (entry.last_fill) {
          const jours = Number(entry.delay_days);
          details.push(Number.isFinite(jours)
            ? T('doc.fill_info', { date: entry.last_fill, days: jours })
            : T('doc.fill_date', { date: entry.last_fill }));
        }
        // La date tranche : un statut imprimé à côté d'une délivrance récente
        // ne décrit qu'un renouvellement à venir (« En att » sur le DSQ).
        if (entry.pending) {
          details.push(T('doc.fill_pending'));
        } else if (!entry.last_fill && entry.status) {
          details.push(entry.status);
        }
        if (details.length) {
          const info = document.createElement('div');
          info.className = (entry.stale || entry.pending)
            ? 'text-[10px] font-medium text-amber-600'
            : 'text-[10px] text-slate-400';
          info.textContent = details.join(' · ');
          zone.appendChild(info);
        }
        ligne.append(case_, zone);
        ul.appendChild(ligne);
      });
      panneau.appendChild(ul);
      // Les écarts décidés à l'import : ils s'écrivent en prose dans la note,
      // sous la liste, et se lisent ici avant de générer.
      if (estReference && fusion && fusion.divergences) {
        const ecarts = document.createElement('div');
        ecarts.className = 'mt-1 border-t border-slate-200 pt-1 text-[12px] italic text-slate-600';
        ecarts.textContent = `${T('doc.divergences')} ${fusion.divergences}`;
        panneau.appendChild(ecarts);
      }
      entete.appendChild(panneau);
    }

    const corps = document.createElement('div');
    corps.className = 'p-3 space-y-3';

    if (!items.length && !observations.length) {
      const attente = document.createElement('p');
      attente.className = 'italic text-slate-400 text-xs';
      attente.textContent = state.extractingId === String(doc.id)
        ? T('doc.reading')
        : (extractionData.documents ? T('doc.nothing_kept') : T('doc.not_read'));
      corps.appendChild(attente);
    }

    // Un sous-bloc par DOCUMENT logique reconnu (le modèle peut en voir
    // plusieurs dans un même envoi).
    blocs.forEach((bloc) => {
      // Les médicaments ne s'affichent plus en lignes brutes : la liste
      // réconciliée au-dessus porte l'arbitrage (une case par ligne).
      const duBloc = items.filter(
        (item) => (item.document_id || 'd1') === bloc.id
          && !(reconciliees.length && item.kind === 'medications'),
      );
      if (!duBloc.length) return;
      const titreBloc = document.createElement('div');
      titreBloc.className = 'text-[11px] font-semibold uppercase tracking-wide text-slate-500';
      titreBloc.textContent = `${documentKindLabel(bloc.kind)} · ${T('doc.pages')} ${(bloc.pages || []).join(', ')}`;
      corps.appendChild(titreBloc);
      duBloc.forEach((item) => corps.appendChild(
        renderDocumentItem(doc, item, false, items.indexOf(item)),
      ));
    });

    if (observations.length) {
      const titreObs = document.createElement('div');
      titreObs.className = 'text-[11px] font-semibold uppercase tracking-wide text-violet-600 mt-2';
      titreObs.textContent = T('doc.observations');
      corps.appendChild(titreObs);
      observations.forEach((obs) => corps.appendChild(
        renderDocumentItem(doc, obs, true, observations.indexOf(obs)),
      ));
    }

    entete.appendChild(corps);
    // Toute modification (case ou texte) part au serveur après une pause :
    // l'arbitrage survit à la fermeture de l'onglet.
    entete.addEventListener('input', () => scheduleDocumentReview(doc, entete));
    entete.addEventListener('change', () => {
      // Le compteur se met à jour tout de suite : c'est lui qui dit si l'on
      // est en train de verser la page entière ou seulement l'essentiel.
      const cases = entete.querySelectorAll('[data-role="include"]');
      const n = Array.from(cases).filter((c) => c.checked).length;
      if (cases.length) compte.textContent = `${n}/${cases.length} ${T('doc.included')}`;
      scheduleDocumentReview(doc, entete);
    });
    return entete;
  }

  function renderDocumentItem(doc, item, estObservation, index) {
    // PAS de <label> autour de la zone de texte : un clic dans le champ
    // basculerait la case. La case reste donc seule dans son enveloppe.
    const ligne = document.createElement('div');
    ligne.dataset.role = estObservation ? 'observation' : 'item';
    ligne.className = 'flex items-start gap-2 rounded px-1 py-0.5 hover:bg-slate-50';
    const case_ = document.createElement('input');
    case_.type = 'checkbox';
    case_.className = 'mt-0.5 shrink-0 rounded border-slate-300';
    case_.checked = Boolean(item.included);
    case_.dataset.role = 'include';
    case_.dataset.index = String(index);
    const zone = document.createElement('div');
    zone.className = 'flex-1 min-w-0';
    const champ = document.createElement('textarea');
    champ.value = item.text || '';
    champ.rows = Math.min(6, Math.max(1, Math.ceil((item.text || '').length / 70)));
    champ.className = 'w-full resize-y rounded border-slate-200 text-[12px] leading-snug py-0.5 px-1 focus:border-slate-400 focus:ring-0';
    champ.dataset.role = 'text';
    zone.appendChild(champ);
    // Provenance : la ligne IMPRIMÉE reste accessible en infobulle. Aucun
    // avertissement de « normalisation » : le texte affiché est celui du
    // modèle, éditable, et c'est le médecin qui juge.
    if (item.fields && item.fields.as_printed) champ.title = item.fields.as_printed;
    if (item.source_page) {
      const source = document.createElement('span');
      source.className = 'text-[10px] text-slate-400';
      source.textContent = `${T('doc.page')} ${item.source_page}`;
      zone.appendChild(source);
    }
    if (estObservation) ligne.classList.add('bg-violet-50');
    ligne.appendChild(case_);
    ligne.appendChild(zone);
    return ligne;
  }

  let documentReviewTimers = new WeakMap();

  function scheduleDocumentReview(doc, element) {
    const precedent = documentReviewTimers.get(element);
    if (precedent) clearTimeout(precedent);
    documentReviewTimers.set(element, setTimeout(() => saveDocumentReview(doc, element), 800));
  }

  async function saveDocumentReview(doc, element) {
    const items = [];
    const observations = [];
    const lines = [];
    // Les listes sont reconstruites dans l'ordre du DOM : lignes réconciliées,
    // éléments, puis observations.
    element.querySelectorAll('[data-role="include"]').forEach((box) => {
      const ligne = box.closest('[data-role="item"], [data-role="observation"], [data-role="line"]');
      const role = ligne ? ligne.dataset.role : 'item';
      const entree = {
        index: Number(box.dataset.index),
        included: box.checked,
      };
      if (role === 'line') {
        const champ = box.parentElement.querySelector('[data-role="text"]');
        lines.push({
          index: Number(box.dataset.index),
          included: box.checked,
          text: champ ? champ.value : '',
        });
        return;
      }
      const champ = box.parentElement.querySelector('[data-role="text"]');
      entree.text = champ ? champ.value : '';
      if (role === 'observation') observations.push(entree);
      else items.push(entree);
    });
    try {
      const data = await api(`/api/documents/${doc.id}/review`, {
        method: 'POST',
        body: { items, observations, lines },
      });
      doc.extraction = data.extraction;
    } catch (err) {
      toast(T('doc.save_failed'), 'error');
    }
  }

  async function init() {
    // Date du jour pré-remplie : c'est le cas de très loin le plus fréquent,
    // et une valeur déjà présente n'est jamais écrasée par l'extraction.
    $('metaDate').value = new Date().toISOString().slice(0, 10);

    // --- Enregistrement ---
    $('btnRecord').addEventListener('click', toggleRecording);
    $('tabTranscript').addEventListener('click', () => selectDicteeTab('transcript'));
    $('tabSecondPass').addEventListener('click', () => selectDicteeTab('secondpass'));
    if ($('tabDocuments')) {
      $('tabDocuments').addEventListener('click', () => selectDicteeTab('documents'));
    }

    // --- Documents photographiés ---
    if ($('documentFileInput')) {
      $('documentFileInput').addEventListener('change', async (event) => {
        await receiveDocumentFiles(event.target.files);
        event.target.value = '';
      });
    }
    // Le bouton caméra ouvre l'aperçu intégré quand la capture vidéo est
    // disponible ; sinon il laisse le champ de fichier faire son travail
    // (sélecteur système, import de PDF).
    if ($('documentInputLabel')) {
      $('documentInputLabel').addEventListener('click', (event) => {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
        event.preventDefault();
        openCameraSheet();
      });
    }
    if ($('btnCameraShutter')) {
      $('btnCameraShutter').addEventListener('click', takePhoto);
    }
    if ($('btnCameraClose')) {
      $('btnCameraClose').addEventListener('click', closeCameraSheet);
    }
    if ($('btnCameraLens')) {
      $('btnCameraLens').addEventListener('click', switchLens);
    }
    // iOS coupe le flux quand l'application passe en arrière-plan : on ferme
    // proprement plutôt que de garder une vidéo figée et une caméra active.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && camera.stream) closeCameraSheet();
    });
    if ($('btnDocumentsSend')) {
      $('btnDocumentsSend').addEventListener('click', sendPendingDocuments);
    }
    if ($('btnDocumentsClear')) {
      $('btnDocumentsClear').addEventListener('click', async () => {
        await pendingDocs.clear();
        await renderPendingDocuments();
        await renderCameraThumbs();
      });
    }
    renderPendingDocuments();
    if ($('btnRetryPassage')) {
      $('btnRetryPassage').addEventListener('click', retryFailedPassage);
    }

    // --- Miroir HTML du transcrit : sync du défilement + rollover ---
    $('transcript').addEventListener('scroll', syncTranscriptScroll);
    if ($('transcriptHtml')) {
      // La surface visible est le miroir : rouler dessus doit aussi déplacer
      // le textarea (scrollbar native + lecture du ``scrollTop``), et son
      // propre défilement doit refléter la position du textarea.
      $('transcriptHtml').addEventListener('scroll', () => {
        const box = $('transcript');
        if (box) box.scrollTop = $('transcriptHtml').scrollTop;
      });
      $('transcriptHtml').addEventListener('pointerover', (ev) => {
        const t = ev.target.closest('.term-corr');
        if (t) showTranscriptTooltip(t);
        else hideTranscriptTooltip();
      });
      $('transcriptHtml').addEventListener('pointerout', hideTranscriptTooltip);
    }
    if ($('transcriptTooltip')) hideTranscriptTooltip();

    // --- Import d'un fichier audio existant ---
    $('audioFileInput').addEventListener('change', async (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      await sendForTranscription(file, file.name);
      event.target.value = ''; // permet de réimporter le même fichier
    });

    // --- Gabarits ---
    $('templateSelect').addEventListener('change', () => {
      updateTemplateDescription();
      scheduleSave();
      updateActionButtons();
      // Le seul moment où l'on peut s'apercevoir que la dictée a été
      // transcrite dans la mauvaise langue.
      maybeOfferRetranscription();
    });
    const handleRetranscribeClick = () => {
      const tpl = currentTemplate();
      const langue = languageName(
        (tpl && tpl.language) ? tpl.language : state.transcriptLanguage,
      );
      runRetranscription(tpl, T('retranscribe.confirm_manual', { langue }));
    };
    $('btnRetranscribe').addEventListener('click', handleRetranscribeClick);
    $('btnRetranscribeMobile').addEventListener('click', handleRetranscribeClick);
    $('btnManageTemplates').addEventListener('click', openTemplatesModal);
    $('btnCloseTemplates').addEventListener('click', closeTemplatesModal);
    $('btnNewTemplate').addEventListener('click', () => {
      resetTemplateForm();
      renderTemplateList();
      setTemplateMobileView('form');
    });
    // Instructions et mise en page contiennent du Markdown que le modèle
    // reproduit tel quel ; le vocabulaire ne l'est pas, mais la correction
    // automatique y détruirait tout autant « périndopril » ou « CIUSSS ».
    enableMarkdownEditing($('tplInstructions'));
    enableMarkdownEditing($('tplLayout'));
    disableTextRewriting($('tplHints'));

    $('templateForm').addEventListener('submit', submitTemplateForm);
    $('btnDuplicateTemplate').addEventListener('click', duplicateTemplate);
    // Les bandeaux des gabarits protégés et des gabarits partagés en lecture
    // seule proposent la même action, mise en avant.
    $('btnDuplicateLocked').addEventListener('click', duplicateTemplate);
    $('btnDuplicateReadonly').addEventListener('click', duplicateTemplate);
    $('btnDeleteTemplate').addEventListener('click', deleteTemplate);

    // --- Brouillons ---
    $('btnDrafts').addEventListener('click', openDraftsModal);
    $('btnCloseDrafts').addEventListener('click', () => $('draftsModal').classList.add('hidden'));

    // --- Politique de confidentialité ---
    $('btnPrivacyPolicy').addEventListener('click', () => $('privacyModal').classList.remove('hidden'));
    $('btnClosePrivacy').addEventListener('click', () => $('privacyModal').classList.add('hidden'));

    // --- Synchronisation en direct ---
    $('btnSyncReload').addEventListener('click', () => {
      hideBlockingSyncModal();
      loadDraft(state.consultationId);
    });

    // --- Identité et déconnexion ---
    $('btnIdentity').addEventListener('click', (event) => {
      event.stopPropagation();
      toggleIdentityMenu();
    });
    $('btnLogout').addEventListener('click', logout);
    // Un clic ailleurs referme le menu ; le clic sur le menu lui-même ne doit
    // pas remonter jusque-là, sinon toute interaction le fermerait.
    $('identityMenu').addEventListener('click', (event) => event.stopPropagation());
    document.addEventListener('click', () => toggleIdentityMenu(false));

    // --- Panneau d'administration ---
    $('btnAdmin').addEventListener('click', openAdminModal);
    $('btnCloseAdmin').addEventListener('click', () => $('adminModal').classList.add('hidden'));
    $('btnSaveAdmin').addEventListener('click', saveAdminSettings);
    $('btnListModels').addEventListener('click', listAvailableModels);
    setupAdminSearch();

    // --- Sélecteur de panneau (mobile) ---
    $('paneTabDictee').addEventListener('click', () => setMobilePane('dictee'));
    $('paneTabNote').addEventListener('click', () => setMobilePane('note'));
    $('btnBackToTemplateList').addEventListener('click', () => setTemplateMobileView('list'));

    // --- Génération et édition ---
    // Deux boutons « Mettre en forme » : celui de l'en-tête du panneau
    // (grand écran) et celui de la barre d'action basse (mobile), qui reste
    // atteignable même depuis l'onglet « Note structurée ».
    $('btnGenerate').addEventListener('click', generateNote);
    $('btnGenerateMobile').addEventListener('click', generateNote);
    // La corbeille supprime la consultation entière, des deux côtés.
    $('btnClearTranscript').addEventListener('click', deleteCurrentConsultation);
    $('btnClearTranscriptMobile').addEventListener('click', deleteCurrentConsultation);
    $('btnNew').addEventListener('click', newConsultation);
    $('tabPreview').addEventListener('click', showPreview);
    $('tabEdit').addEventListener('click', showEditor);

    $('markdownEditor').addEventListener('input', scheduleSave);
    // La frappe à la main fait aussi sortir la note de « vide » : le repère
    // vert doit s'effacer au premier caractère, sans attendre une génération.
    $('markdownEditor').addEventListener('input', refreshEmptyNoteCue);
    Object.values(META_ELEMENTS).forEach((id) => {
      $(id).addEventListener('input', scheduleSave);
    });

    // --- Export ---
    $('btnCopyRich').addEventListener('click', copyRichText);
    $('btnCopyPlain').addEventListener('click', copyPlainText);
    $('btnCopyAligned').addEventListener('click', copyAlignedText);
    $('btnCopyMd').addEventListener('click', copyMarkdown);
    $('btnPdf').addEventListener('click', exportPdf);

    // --- Fermeture des modales ---
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeTemplatesModal();
        $('draftsModal').classList.add('hidden');
        $('adminModal').classList.add('hidden');
        $('privacyModal').classList.add('hidden');
        toggleIdentityMenu(false);
      }
      // Ctrl/Cmd + S : sauvegarde immédiate
      if ((event.ctrlKey || event.metaKey) && event.key === 's') {
        event.preventDefault();
        scheduleSave();
      }
      // Ctrl/Cmd + Entrée : mise en forme
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        generateNote();
      }
    });
    [$('templatesModal'), $('draftsModal'), $('adminModal'), $('privacyModal')].forEach((modal) => {
      modal.addEventListener('click', (event) => {
        if (event.target === modal) modal.classList.add('hidden');
      });
    });

    // --- Chargement initial ---
    try {
      await refreshClientConfig();
      await loadTemplates();
    } catch (err) {
      toast(T('app.load_failed', { error: err.message }), 'error', 12000);
    }

    connectLiveEvents();

    // Un brouillon « abandonnée » qui attend dans la liste se signale par un
    // toast dismissable à chaque chargement, tant qu'il existe.
    refreshAbandonedState().catch((err) => console.warn('Brouillons abandonnés :', err));

    // Audio resté dans le navigateur (onglet rechargé, session serveur
    // disparue) : on le remonte comme un enregistrement plutôt que de
    // le laisser pourrir dans IndexedDB.
    recoverLocalSessions().catch((err) => console.warn('Récupération des dictées :', err));

    // Le réseau revient : les files repartent sans attendre le prochain
    // fragment, qui pourrait ne jamais venir si le médecin est en pause.
    window.addEventListener('online', () => {
      if (dictation.sessionId) {
        dictation.failures = 0;
        pumpQueue(dictation);
      }
      // Seul le passage en TÊTE peut téléverser : les suivants attendent leur
      // tour pour que le serveur écrive le transcript dans l'ordre.
      const head = pipeline.queue[0];
      if (head) {
        head.failures = 0;
        if (head.sessionId) pumpQueue(head);
      }
      if (pipeline.failed) retryFailedPassage();
      else if (pipeline.queue.length) pumpPipeline();
      if (liveSource && liveSource.readyState === EventSource.CLOSED) connectLiveEvents();
    });

    resetTranscriptReveal();
    resetPipeline();
    updateRecordingUI();
    setupWaveform();
    showPreview();
    setMobilePane('dictee');
    updateActionButtons();

    // Raccourci « Nouvelle consultation » du manifeste (appui long sur
    // l'icône de l'écran d'accueil) : /?nouvelle=1
    if (new URLSearchParams(window.location.search).has('nouvelle')) {
      history.replaceState(null, '', '/');
    }

    registerServiceWorker();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
