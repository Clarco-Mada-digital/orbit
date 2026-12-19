// ---------------------------------------------------------------------------
// Preload injecté dans chaque <webview> (page d'app embarquée).
//
// Gestion des identifiants, DEUX sources fusionnées côté processus principal :
//   • KeePassXC (pont natif, pour qui l'utilise déjà) ;
//   • le coffre-fort intégré d'Orbit (trousseaux chiffrés).
// La page ne connaît qu'un seul canal — `credentials:*` — et affiche une seule
// liste de comptes, chacun étiqueté par sa provenance.
//
// Ce que fait ce script :
//   - au FOCUS sur un champ de connexion → remplissage automatique
//   - si PLUSIEURS comptes existent pour le site → liste de choix affichée à
//     côté du champ : un clic remplit le compte choisi
//   - pages à un champ à la fois (ex. Gmail : identifiant puis mot de passe) :
//     le compte choisi est mémorisé (sessionStorage) et le mot de passe se
//     remplit automatiquement sur l'étape suivante
//   - un bouton « 🔑 » apparaît à côté du champ → clic = remplir / choisir
//   - sur un formulaire d'INSCRIPTION (deux champs mot de passe) → proposition
//     de générer un mot de passe fort
//   - après une CONNEXION ou une INSCRIPTION réussie → proposition d'enregistrer
//     l'identifiant dans un trousseau ouvert (« Enregistrer » / « Jamais ici »)
//
// Notes de sécurité : ce script tourne dans le monde isolé du webview
// (contextIsolation) — les scripts de la page ne peuvent PAS l'appeler ni
// accéder à ipcRenderer. Il ne demande que les identifiants de l'URL réelle
// de la page (window.location.href), jamais une URL arbitraire. Les mots de
// passe transitent uniquement du principal vers le champ à remplir ; rien
// n'est conservé dans la page au-delà du remplissage.
// ---------------------------------------------------------------------------
const { ipcRenderer, contextBridge, webFrame } = require('electron');

window.addEventListener('click', (event) => {
  if (!event.isTrusted || event.button !== 0 || !event.shiftKey || event.altKey) return;
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
  if (!link || link.hasAttribute('download') || !/^https?:$/i.test(link.protocol)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  ipcRenderer.send('guest:link', link.href, event.ctrlKey || event.metaKey);
}, true);

// ---------------------------------------------------------------------------
// Détection des champs de CONNEXION
// ---------------------------------------------------------------------------
// Cette préload tourne dans un webview SANDBOXÉ : `require` ne peut pas charger
// un fichier local. Les helpers restent donc dans ce fichier — ils sont purs
// (aucun accès au DOM global) pour rester lisibles et vérifiables.
//
// Une détection trop large faisait apparaître le 🔑 et sa bulle sur une barre
// de recherche ou un filtre, où ils masquaient le contenu voisin.
// --- début helpers de détection (extraits par test/loginFields.test.js) ---
const LOGIN_HINTS =
  /(user|login|mail|account|identifier|email|identifiant|utilisateur|courriel|pseudo|compte)/i;
const SEARCH_HINTS = /(search|recherche|rechercher|filter|filtre|query|\bq\b)/i;

function attr(el, name) {
  if (!el || typeof el.getAttribute !== 'function') return '';
  return el.getAttribute(name) || '';
}

// Texte descriptif d'un champ. Le `type` est volontairement exclu : sinon tout
// `input[type=email]` contiendrait « email » et passerait pour un identifiant,
// même dans un formulaire d'inscription à une infolettre.
function fieldText(el) {
  if (!el) return '';
  return `${el.name || ''} ${el.id || ''} ${el.autocomplete || ''} ${attr(el, 'placeholder')} ${attr(
    el,
    'aria-label'
  )} ${attr(el, 'title')}`;
}

// Un champ de recherche ou de filtre. On le reconnaît au type HTML, au rôle
// ARIA, à son conteneur de recherche, et à défaut à ses libellés.
function isSearchField(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false;

  const type = `${attr(el, 'type') || el.type || ''}`.toLowerCase();
  if (type === 'search') return true;
  if (`${attr(el, 'role')}`.toLowerCase() === 'searchbox') return true;
  if (`${attr(el, 'enterkeyhint')}`.toLowerCase() === 'search') return true;
  if (typeof el.closest === 'function' && el.closest('[role="search"], search')) return true;

  return SEARCH_HINTS.test(fieldText(el));
}

// Conteneur qui donne un sens au mot « formulaire de connexion » : le <form>
// d'abord, puis une boîte de dialogue (beaucoup de sites modernes n'utilisent
// plus de <form>).
function authScope(el) {
  if (!el) return null;
  if (el.form) return el.form;
  if (typeof el.closest !== 'function') return null;
  return el.closest('form, dialog, [role="dialog"]') || null;
}

function sameAuthScope(a, b) {
  const scope = authScope(a);
  if (!scope || scope !== authScope(b)) return false;
  if (typeof scope.contains !== 'function') return false;
  return scope.contains(a) && scope.contains(b);
}

// Champ qui peut porter un identifiant : jamais un mot de passe, jamais une
// recherche, jamais un select/textarea, jamais un champ de nouveau mot de passe
// ou de code à usage unique.
function isLoginUserField(el, pass) {
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  if (el === pass || el.disabled || el.readOnly) return false;
  if (isSearchField(el)) return false;

  const type = `${attr(el, 'type') || el.type || 'text'}`.toLowerCase();
  if (!['text', 'email', 'tel'].includes(type)) return false;

  const autocomplete = `${el.autocomplete || attr(el, 'autocomplete')}`.toLowerCase();
  if (/\bnew-password\b|\bone-time-code\b/.test(autocomplete)) return false;

  if (
    autocomplete === 'username' ||
    autocomplete === 'email' ||
    LOGIN_HINTS.test(fieldText(el))
  ) {
    return true;
  }

  // Un identifiant sans aucun libellé reste valable s'il partage le formulaire
  // (ou la boîte de dialogue) du champ mot de passe.
  return Boolean(pass && sameAuthScope(el, pass));
}

function isLoginInput(el, pass) {
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  const type = `${attr(el, 'type') || el.type || ''}`.toLowerCase();
  if (type === 'password') return true;
  return isLoginUserField(el, pass);
}
// --- fin helpers de détection ---

// ---------------------------------------------------------------------------
// Ctrl + molette → zoom de la page
// ---------------------------------------------------------------------------
// Le geste standard d'un navigateur. Chromium ne l'applique pas aux pages
// embarquées d'Electron : on le reproduit ici, et on prévient le processus
// principal pour que le zoom soit mémorisé sur l'app (il survit au prochain
// démarrage, et les boutons de la barre restent cohérents).
//
// Seul Ctrl est intercepté : la molette seule, le défilement horizontal et le
// pincement du trackpad gardent leur comportement d'origine.
//
// Les annonces au processus principal sont regroupées (une rafale de molette
// ne doit pas inonder l'IPC), mais la DERNIÈRE valeur part toujours : c'est
// elle que le principal réapplique après une navigation. Sans ce dernier envoi,
// un zoom rapide était oublié et la page revenait à 100 % au chargement suivant.
let lastZoomNotice = 0;
let zoomNoticeTimer = null;
let pendingZoomNotice = null;
// Sens du dernier cran (+1 agrandir, -1 réduire) : la vue responsive d'Orbit
// s'en sert pour agrandir sa PRÉSENTATION au lieu de la page, dont la largeur
// doit rester celle de l'appareil.
let pendingZoomDir = 0;

function notifyZoom(factor, dir = 0) {
  if (dir) pendingZoomDir = dir;
  const send = (value) => {
    const d = pendingZoomDir;
    pendingZoomDir = 0;
    try {
      ipcRenderer.send('guest:zoom', { factor: value, dir: d });
    } catch {
      /* fenêtre en cours de fermeture */
    }
  };
  pendingZoomNotice = factor;
  const elapsed = Date.now() - lastZoomNotice;
  if (elapsed >= 120) {
    lastZoomNotice = Date.now();
    pendingZoomNotice = null;
    send(factor);
    return;
  }
  clearTimeout(zoomNoticeTimer);
  zoomNoticeTimer = setTimeout(() => {
    if (pendingZoomNotice === null) return;
    const value = pendingZoomNotice;
    pendingZoomNotice = null;
    lastZoomNotice = Date.now();
    send(value);
  }, 120 - elapsed);
}

// LA PAGE D'ABORD, comme dans Chrome. Les apps qui ont leur propre zoom
// (Figma, Miro, Google Maps, Excalidraw, tableurs…) écoutent Ctrl + molette —
// et le pincement du trackpad, que Chromium leur livre sous la même forme — et
// appellent `preventDefault()` pour dire « ce geste est à moi ». Avant, Orbit
// l'interceptait sans les consulter : c'est toute l'interface de l'app qui
// grossissait au lieu de son canevas.
//
// On n'agit donc qu'APRÈS la fin de la distribution de l'événement (une tâche
// plus tard : tous les écouteurs de la page sont passés, y compris ceux posés
// sur `window` après le nôtre), et seulement si personne ne l'a réclamé. Une
// page qui arrête la propagation ne nous l'envoie même pas : même effet.
//
// Le zoom d'Orbit reste toujours accessible au clavier (Alt + / Alt − / Alt 0,
// ⌘ sur macOS) et par les boutons de la barre, y compris dans ces apps.
function applyWheelZoom(deltaY) {
  const current = webFrame.getZoomFactor();
  const next = Math.min(
    3,
    Math.max(0.5, Math.round((current - Math.sign(deltaY) * 0.1) * 100) / 100)
  );
  if (next === current) return;
  webFrame.setZoomFactor(next);
  notifyZoom(next, -Math.sign(deltaY));
}

try {
  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      if (!event.deltaY || event.defaultPrevented) return;
      const { deltaY } = event;
      setTimeout(() => {
        if (event.defaultPrevented) return; // la page a pris le geste
        applyWheelZoom(deltaY);
      }, 0);
    },
    // Passif : on n'annule plus rien nous-mêmes. Un écouteur de molette NON
    // passif sur window obligeait Chromium à attendre le JavaScript à chaque
    // cran avant de défiler — sur toutes les pages, Ctrl ou pas.
    { passive: true }
  );
} catch {
  /* pas de webFrame dans ce contexte : on laisse le geste au système */
}

// Palier de zoom affiché dans la page (fenêtres sans barre d'outils : fenêtre
// détachée, pop-up). Un badge discret en haut au centre, comme celui d'un
// navigateur, qui s'efface tout seul.
let zoomBadgeEl = null;
let zoomBadgeTimer = null;

function showZoomBadge(factor) {
  const percent = Math.round(Number(factor) * 100);
  if (!Number.isFinite(percent) || !document.body) return;
  try {
    if (!zoomBadgeEl || !zoomBadgeEl.isConnected) {
      zoomBadgeEl = document.createElement('div');
      zoomBadgeEl.id = '__orbit_zoom_badge__';
      Object.assign(zoomBadgeEl.style, {
        position: 'fixed',
        zIndex: '2147483647',
        left: '50%',
        top: '14px',
        transform: 'translateX(-50%)',
        background: 'rgba(17, 24, 39, 0.94)',
        color: '#f3f4f6',
        border: '1px solid #374151',
        borderRadius: '999px',
        padding: '7px 14px',
        font: '600 13px/1 system-ui, -apple-system, sans-serif',
        letterSpacing: '0.01em',
        boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        pointerEvents: 'none',
        opacity: '0',
        transition: 'opacity 160ms ease',
      });
      document.body.appendChild(zoomBadgeEl);
    }
    zoomBadgeEl.textContent = `${percent} %`;
    // Redémarre le fondu même si le badge était encore affiché.
    zoomBadgeEl.style.opacity = '0';
    void zoomBadgeEl.offsetWidth;
    zoomBadgeEl.style.opacity = '1';
    clearTimeout(zoomBadgeTimer);
    zoomBadgeTimer = setTimeout(() => {
      if (zoomBadgeEl) zoomBadgeEl.style.opacity = '0';
    }, 1100);
  } catch {
    /* jamais bloquant pour la page */
  }
}

try {
  ipcRenderer.on('orbit-window:zoom', (_event, payload) => {
    showZoomBadge(payload && payload.factor);
  });
} catch {
  /* IPC indisponible : on continue sans badge */
}

// ---------------------------------------------------------------------------
// Dialogues de la page : alert / confirm / prompt
// ---------------------------------------------------------------------------
// Sans intervention, Electron affiche sa propre boîte grise, hors du style
// d'Orbit. On remplace donc les trois fonctions par un pont vers l'interface.
//
// La contrainte, c'est que `confirm()` doit RENDRE un booléen sur-le-champ :
// la page écrit `if (confirm('Supprimer ?'))`. Un pont asynchrone renverrait
// une promesse — toujours vraie — et tout serait accepté. On bloque donc
// réellement la page avec de l'IPC synchrone, le temps que l'utilisateur
// réponde. C'est ce que fait un vrai navigateur.
//
// Le preload vit dans un monde isolé et ne peut pas écrire dans les globales
// de la page : `contextBridge.executeInMainWorld` sert de passerelle, et les
// fonctions passées en argument gardent leur retour synchrone.
function orbitAskDialog(type, message, defaultText) {
  let opened;
  try {
    opened = ipcRenderer.sendSync('orbit-dialog:open', { type, message, defaultText });
  } catch {
    return { ok: false };
  }
  // Pas d'interface pour afficher la modale (fenêtre secondaire) : l'appelant
  // retombe sur la boîte native d'Electron plutôt que d'ignorer la question.
  if (!opened || !opened.supported) return { ok: false };
  if (opened.done) return { ok: true, value: opened.value };

  const giveUpAt = Date.now() + 3 * 60 * 1000;
  for (;;) {
    let res;
    try {
      res = ipcRenderer.sendSync('orbit-dialog:poll', opened.id);
    } catch {
      return { ok: true, value: type === 'confirm' ? false : null };
    }
    // Dialogue disparu (fenêtre fermée…) : on répond comme une annulation.
    if (!res) return { ok: true, value: type === 'confirm' ? false : null };
    if (res.done) return { ok: true, value: res.value };
    if (Date.now() > giveUpAt) {
      try { ipcRenderer.sendSync('orbit-dialog:drop', opened.id); } catch { /* tant pis */ }
      return { ok: true, value: type === 'confirm' ? false : null };
    }
  }
}

try {
  contextBridge.executeInMainWorld({
    func: (bridge) => {
      if (window.__orbitDialogs) return;
      window.__orbitDialogs = true;
      // On garde les fonctions d'origine : elles servent de repli quand Orbit
      // ne peut pas afficher sa modale.
      const native = {
        alert: window.alert,
        confirm: window.confirm,
        prompt: window.prompt,
      };
      const run = (type, message, defaultText, fallback) => {
        let res = null;
        try {
          res = bridge.ask(
            type,
            message === undefined || message === null ? '' : String(message),
            defaultText === undefined || defaultText === null ? '' : String(defaultText)
          );
        } catch {
          res = null;
        }
        if (!res || !res.ok) return fallback();
        return res.value;
      };
      window.alert = function alert(message) {
        run('alert', message, '', () => native.alert.call(window, message));
      };
      window.confirm = function confirm(message) {
        return run('confirm', message, '', () => native.confirm.call(window, message)) === true;
      };
      window.prompt = function prompt(message, defaultText) {
        const value = run('prompt', message, defaultText, () =>
          native.prompt.call(window, message, defaultText)
        );
        return typeof value === 'string' ? value : null;
      };
    },
    args: [{ ask: orbitAskDialog }],
  });
} catch {
  /* executeInMainWorld absent (Electron ancien) : les boîtes natives restent */
}

// ---------------------------------------------------------------------------
// Autorisations : rendre l'état « pas encore demandé ».
//
// Electron ne répond que oui/non aux vérifications de permission. Tant que
// l'utilisateur n'a rien décidé, `Notification.permission` valait donc
// 'denied' et `navigator.permissions.query({ name: 'camera' })` aussi — et la
// plupart des sites renoncent alors à DEMANDER : ils affichent « autorisation
// bloquée dans votre navigateur » sans que la question d'Orbit ne s'affiche
// jamais. On corrige l'état présenté à la page quand le processus principal
// indique que la question reste à poser ('prompt').
function orbitPermissionState(permission) {
  try {
    return ipcRenderer.sendSync('permissions:state', { permission });
  } catch {
    return null;
  }
}

try {
  contextBridge.executeInMainWorld({
    func: (bridge) => {
      if (window.__orbitPermissions) return;
      window.__orbitPermissions = true;
      // Petit cache : certains sites lisent Notification.permission en boucle.
      const cache = new Map();
      const state = (permission) => {
        const hit = cache.get(permission);
        const now = Date.now();
        if (hit && now - hit.at < 1500) return hit.value;
        let value = null;
        try {
          value = bridge.state(permission);
        } catch {
          value = null;
        }
        cache.set(permission, { value, at: now });
        return value;
      };
      // Noms de l'API Permissions → noms de permission d'Electron.
      const NAMES = {
        notifications: 'notifications',
        camera: 'media',
        microphone: 'media',
        geolocation: 'geolocation',
        'clipboard-read': 'clipboard-read',
        'idle-detection': 'idle-detection',
        'window-management': 'window-management',
      };

      try {
        const N = window.Notification;
        const desc = N && Object.getOwnPropertyDescriptor(N, 'permission');
        if (desc && desc.get && desc.configurable) {
          Object.defineProperty(N, 'permission', {
            configurable: true,
            enumerable: desc.enumerable,
            get() {
              const real = desc.get.call(N);
              if (real !== 'denied') return real;
              return state('notifications') === 'prompt' ? 'default' : real;
            },
          });
          // Une réponse donnée à l'instant doit se voir tout de suite.
          const request = N.requestPermission;
          if (typeof request === 'function') {
            N.requestPermission = function requestPermission(...args) {
              cache.clear();
              return request.apply(N, args).then((r) => {
                cache.clear();
                return r;
              });
            };
          }
        }
      } catch {
        /* Notification absent ou figé : on laisse l'état natif */
      }

      try {
        const P = window.Permissions && window.Permissions.prototype;
        const query = P && P.query;
        if (typeof query === 'function') {
          P.query = function query_(descriptor) {
            return query.call(this, descriptor).then((status) => {
              try {
                const name = NAMES[descriptor && descriptor.name];
                if (name && status && status.state === 'denied' && state(name) === 'prompt') {
                  Object.defineProperty(status, 'state', {
                    configurable: true,
                    get: () => 'prompt',
                  });
                }
              } catch {
                /* objet natif récalcitrant : état d'origine */
              }
              return status;
            });
          };
        }
      } catch {
        /* API Permissions absente */
      }
    },
    args: [{ state: orbitPermissionState }],
  });
} catch {
  /* executeInMainWorld absent (Electron ancien) */
}

// NB : ce preload ne touche plus à l'identité du navigateur. Elle est fixée
// une fois pour toutes dans main.js (CHROME_UA), et toute retouche
// supplémentaire — navigator.userAgent, navigator.userAgentData, en-têtes
// Sec-CH-UA — s'est révélée contre-productive : réécrire userAgentData pour
// y annoncer « Google Chrome » fait refuser la connexion par Google.

const PASSWORD_SELECTOR = 'input[type="password"]';
// Mémorise le compte choisi (page identifiant → page mot de passe, Gmail…)
const STORAGE_KEY = '__orbit_cred_selected_login__';

// Canal de diagnostic : les logs remontent au main process (visibles dans le
// terminal de `npm run electron:dev`) — utiles pour vérifier que le preload
// tourne bien dans chaque webview.
const dbg = (...args) => {
  try {
    ipcRenderer.send('keepass:dbg', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a).slice(0, 150))).join(' '));
  } catch { /* ignore */ }
};
dbg('preload chargé dans ' + window.location.href.slice(0, 80));

let busy = false;
let autoFilled = false; // remplissage automatique déjà fait sur cette page ?

// Le remplissage AUTOMATIQUE n'a lieu qu'après une vraie interaction de
// l'utilisateur avec la page. Sans ça, une page peut appeler `.focus()` sur un
// champ dès le chargement et récolter l'identifiant sans que personne n'ait
// rien fait. Le clic sur 🔑 reste possible à tout moment : c'est un geste
// explicite, il n'a pas besoin de cette garantie.
let userInteracted = false;
let interactionLogged = false;
const markInteraction = (e) => {
  if (!e || !e.isTrusted) return;
  userInteracted = true;
  // Une seule trace par page : de quoi savoir si la détection de champs voit
  // le formulaire, sans inonder le journal à chaque frappe.
  if (!interactionLogged) {
    interactionLogged = true;
    try {
      const f = findFields();
      dbg(
        'première interaction — champs détectés : ' +
          (f
            ? `identifiant=${f.user ? f.user.type + '/' + (f.user.name || f.user.id || '?') : 'aucun'} ` +
              `motdepasse=${f.pass ? 'oui' : 'aucun'}`
            : 'AUCUN')
      );
    } catch (err) {
      dbg('détection de champs en erreur : ' + String((err && err.message) || err));
    }
  }
};
document.addEventListener('pointerdown', markInteraction, true);
document.addEventListener('keydown', markInteraction, true);

// Signale à Orbit qu'on vient de cliquer DANS la page. Un <webview> a son
// propre processus de rendu : ses événements souris n'atteignent jamais le
// document de l'interface. Sans ce relais, un menu ou un panneau ouvert dans
// Orbit ne peut pas savoir qu'on a cliqué ailleurs — il restait donc affiché
// tant qu'on ne cliquait pas sur l'interface elle-même.
let lastPing = 0;
document.addEventListener(
  'pointerdown',
  () => {
    // Un clic humain est rare ; la limite évite juste qu'une page qui simule
    // des clics en rafale n'inonde le canal.
    const now = Date.now();
    if (now - lastPing < 120) return;
    lastPing = now;
    try {
      ipcRenderer.send('guest:interact');
    } catch {
      /* ignore */
    }
  },
  true
);

// Relay clicks to close context menus and panels in the UI
// (webview clicks don't propagate to the React layer otherwise)
document.addEventListener(
  'mousedown',
  () => {
    try {
      ipcRenderer.send('guest:interact');
    } catch {
      /* ignore */
    }
  },
  true
);
let currentFields = null; // { user, pass } du formulaire focalisé

// Un champ contient-il déjà une saisie de l'utilisateur ? On ne l'écrase
// JAMAIS automatiquement — sinon impossible de saisir un autre compte à la
// main (le remplissage auto reprenait le dessus à chaque focus).
function hasUserInput(fields) {
  return Boolean((fields.user && fields.user.value) || (fields.pass && fields.pass.value));
}
let keyBtn = null;
let hintEl = null;
let hintTimer = null;
let btnTimer = null;
// Bouton « code 2FA », proposé après le remplissage d'un compte qui en a un
let totpBtn = null;
let totpTimer = null;
let pickerEl = null;
let pickerOpenedAt = 0; // anti-course : clic qui a ouvert le sélecteur

// ---------------------------------------------------------------------------
// Détection des champs
// ---------------------------------------------------------------------------
// Un champ RÉELLEMENT visible. On utilise getBoundingClientRect() (plus fiable
// que offsetParent, qui est null pour position:fixed, <body>, <html>, et les
// éléments inside Shadow DOM). Un champ de 1 px, ou repoussé hors de l'écran,
// est rejeté. C'est exactement ce qu'utilise un piège à remplissage automatique.
function reallyVisible(el) {
  if (!el || el.disabled || el.readOnly || el.type === 'hidden') return false;
  const r = el.getBoundingClientRect();
  // offsetParent est null pour les elements position:fixed, <body>, <html>,
  // et les elements à l'interieur de Shadow DOM. On ne l'utilise plus comme
  // test bloquant : getBoundingClientRect() est plus fiable.
  if (r.width === 0 && r.height === 0) return false;
  if (r.width < 40 || r.height < 10) return false;
  // Hors de la fenêtre (marges larges : un champ peut être légitimement
  // au-dessus de la zone visible si la page est défilée).
  if (r.bottom < -400 || r.top > window.innerHeight + 400) return false;
  if (r.right < -400 || r.left > window.innerWidth + 400) return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.opacity === '0') return false;
  return true;
}

// ---------------------------------------------------------------------------
// Recherche d'elements dans les Shadow DOM.
// Google, Microsoft, et d'autres utilisent des composants custom avec
// Shadow DOM pour leurs formulaires de connexion. document.querySelectorAll
// ne penetre pas les frontières shadow → les inputs ne sont jamais trouvés.
function deepQueryAll(root, selector) {
  const results = Array.from(root.querySelectorAll(selector));
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) {
      results.push(...deepQueryAll(el.shadowRoot, selector));
    }
  }
  return results;
}

function findFields() {
  const pass = deepQueryAll(document, PASSWORD_SELECTOR).find(reallyVisible) || null;
  const inputs = deepQueryAll(document, 'input').filter(reallyVisible);

  let user = null;
  if (pass) {
    // Formulaire classique : on reste dans le même formulaire (ou la même
    // boîte de dialogue) que le mot de passe. Une recherche ailleurs sur la
    // page ne doit jamais hériter du 🔑 ni de sa bulle.
    const scope = authScope(pass);
    const candidates = inputs.filter(
      (i) => isLoginUserField(i, pass) && (!scope || scope.contains(i))
    );
    const beforePass = (i) => {
      const index = inputs.indexOf(i);
      const passIndex = inputs.indexOf(pass);
      return index < 0 || passIndex < 0 || index < passIndex;
    };
    user =
      candidates.find((i) => beforePass(i) && LOGIN_HINTS.test(fieldText(i))) ||
      candidates.find(
        (i) => beforePass(i) && (i.autocomplete === 'username' || i.autocomplete === 'email')
      ) ||
      candidates.find((i) => beforePass(i) && i.type === 'email') ||
      candidates.find(beforePass) ||
      null;
  } else {
    // Pas encore de champ mot de passe (ex. Gmail : identifiant d'abord) :
    // on ne cible que des champs explicitement marqués comme identifiant.
    user =
      inputs.find(
        (i) => i.type === 'email' && isLoginUserField(i, null) && LOGIN_HINTS.test(fieldText(i))
      ) ||
      inputs.find(
        (i) =>
          isLoginUserField(i, null) &&
          (i.autocomplete === 'username' || i.autocomplete === 'email')
      ) ||
      null;
  }

  return user || pass ? { user, pass } : null;
}

// ---------------------------------------------------------------------------
// Remplissage
// ---------------------------------------------------------------------------
function setValue(el, value) {
  if (!el) return;
  // Le champ doit avoir le focus : certains frameworks (et certains gestionnaires
  // de formulaire) ignorent une valeur posée sur un champ « non touché ».
  try {
    el.focus();
  } catch {
    /* ignore */
  }
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
    el.textContent = value;
  } else if (el.tagName?.toLowerCase() === 'select') {
    el.value = value;
  } else {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
  }
  // input + change couvrent React/Vue ; keydown/keyup réveillent les frameworks
  // qui n'écoutent que le clavier ; beforeinput aide les éditeurs riches.
  el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: value }));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function highlight(el) {
  if (!el) return;
  const prev = el.style.outline;
  el.style.outline = '2px solid #10b981';
  el.style.outlineOffset = '1px';
  setTimeout(() => {
    el.style.outline = prev;
  }, 1800);
}

function showFakeInfo(message) {
  const existing = document.getElementById('__orbit_fake_info__');
  existing?.remove();
  const box = document.createElement('div');
  box.id = '__orbit_fake_info__';
  box.textContent = message;
  Object.assign(box.style, {
    position: 'fixed',
    zIndex: '2147483647',
    left: '50%',
    bottom: '24px',
    transform: 'translateX(-50%)',
    maxWidth: 'min(560px, 90vw)',
    background: '#111827',
    color: '#f3f4f6',
    border: '1px solid #374151',
    borderRadius: '10px',
    padding: '10px 14px',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '13px',
    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
    pointerEvents: 'none',
  });
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

// Remplit le formulaire avec le compte choisi et mémorise le choix (pour les
// pages à plusieurs étapes comme Gmail).
function fillEntry(fields, entry) {
  if (fields.user && entry.login && !isSearchField(fields.user)) {
    setValue(fields.user, entry.login);
    highlight(fields.user);
  }
  if (fields.pass && entry.password) {
    setValue(fields.pass, entry.password);
    highlight(fields.pass);
  }
  if (entry.login) {
    try {
      sessionStorage.setItem(STORAGE_KEY, entry.login);
    } catch { /* ignore */ }
  }
  removeKeyBtn();
  removePicker();
  // Compte à double facteur : on propose le code juste après avoir rempli,
  // c'est l'instant exact où il va servir. Le code n'est PAS demandé tout de
  // suite — il expire en 30 s, l'obtenir avant que le champ existe le
  // périmerait souvent avant la validation.
  if (entry.hasTotp) showTotpBtn(entry);
}

// Champ de code à usage unique. Les sites le balisent de plus en plus
// (`autocomplete="one-time-code"`), mais pas tous : on complète par les
// indices habituels, en excluant un champ déjà rempli.
const TOTP_HINT = /(otp|one-?time|2fa|mfa|totp|verification|authenticator|code|jeton|token)/i;

function findTotpField() {
  const inputs = deepQueryAll(document, 'input').filter(reallyVisible);
  const marked = inputs.find((i) => /one-time-code/i.test(i.autocomplete || ''));
  if (marked) return marked;
  return (
    inputs.find(
      (i) =>
        /^(text|tel|number)$/.test(i.type || '') &&
        TOTP_HINT.test(
          `${i.name || ''} ${i.id || ''} ${i.autocomplete || ''} ${i.getAttribute('placeholder') || ''} ${
            (i.getAttribute && i.getAttribute('aria-label')) || ''
          }`
        ) &&
        // Un champ de recherche nommé « code » ne doit pas recevoir un TOTP :
        // on exige une longueur plausible quand elle est déclarée.
        (!i.maxLength || i.maxLength <= 0 || (i.maxLength >= 4 && i.maxLength <= 10))
    ) || null
  );
}

function removeTotpBtn() {
  if (totpBtn) {
    totpBtn.remove();
    totpBtn = null;
  }
  clearTimeout(totpTimer);
}

function showTotpBtn(entry) {
  removeTotpBtn();
  totpBtn = document.createElement('button');
  totpBtn.type = 'button';
  totpBtn.textContent = '⏱ Code 2FA';
  totpBtn.title = 'Remplir ou copier le code à usage unique (Orbit)';
  Object.assign(totpBtn.style, {
    position: 'fixed',
    zIndex: '2147483647',
    height: '26px',
    padding: '0 9px',
    border: 'none',
    borderRadius: '7px',
    background: '#6366f1',
    color: '#fff',
    cursor: 'pointer',
    font: '500 12px/26px system-ui, sans-serif',
    boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
    display: 'block',
  });
  totpBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const field = findTotpField();
      const res = await ipcRenderer.invoke('credentials:totp', {
        vaultId: entry.vaultId,
        entryId: entry.entryId,
        // Sans champ à remplir, le code est copié par Orbit et n'entre jamais
        // dans le contexte de la page.
        copy: !field,
      });
      if (!res || !res.success) {
        totpBtn.textContent = '⏱ indisponible';
        return;
      }
      if (field && res.code) {
        setValue(field, res.code);
        highlight(field);
        removeTotpBtn();
      } else {
        // Le site montre souvent le champ à l'étape SUIVANTE : on annonce la
        // copie plutôt que de ne rien faire.
        totpBtn.textContent = '⏱ copié';
      }
    } catch (err) {
      dbg('totp a échoué : ' + String((err && err.message) || err));
    }
  });
  document.body.appendChild(totpBtn);
  positionTotpBtn();
  // Un bouton flottant qui reste indéfiniment finit par gêner la page. 60 s
  // plutôt que les 8 s du bouton 🔑 : l'étape 2FA arrive souvent après un
  // chargement de page et un SMS qu'on attend.
  totpTimer = setTimeout(removeTotpBtn, 60000);
}

function positionTotpBtn() {
  if (!totpBtn) return;
  const anchor = findTotpField() || currentFields?.pass || currentFields?.user;
  if (!anchor) {
    // Aucun champ sous la main : on se range en bas à droite plutôt que de
    // se coller au coin supérieur gauche, où les sites mettent leur logo.
    totpBtn.style.right = '14px';
    totpBtn.style.bottom = '14px';
    totpBtn.style.left = 'auto';
    totpBtn.style.top = 'auto';
    return;
  }
  try {
    const rect = anchor.getBoundingClientRect();
    let left = rect.right + 5;
    if (left + 90 > window.innerWidth) left = Math.max(4, rect.left - 91);
    totpBtn.style.left = left + 'px';
    totpBtn.style.top = Math.max(4, rect.top + rect.height / 2 - 13) + 'px';
    totpBtn.style.right = 'auto';
    totpBtn.style.bottom = 'auto';
  } catch {
    /* ignore */
  }
}

function getStoredLogin() {
  try {
    return sessionStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Indicateurs visuels (bouton 🔑 + badge d'info + sélecteur de compte)
// ---------------------------------------------------------------------------
function removeKeyBtn() {
  if (keyBtn) {
    keyBtn.remove();
    keyBtn = null;
  }
  clearTimeout(btnTimer);
}

function showKeyBtn(anchor) {
  removeKeyBtn();
  if (!anchor) return;
  // Jamais sur une recherche ou un select : la bulle sous le bouton finit par
  // masquer le champ voisin, et il n'y a rien à remplir dans un filtre.
  if (anchor.tagName?.toLowerCase() !== 'input' || isSearchField(anchor)) return;
  keyBtn = document.createElement('button');
  keyBtn.textContent = '🔑';
  // Pas de `title` : l'infobulle native s'affiche sous le bouton et recouvre
  // le contenu. `aria-label` garde l'explication pour les lecteurs d'écran.
  keyBtn.setAttribute('aria-label', 'Identifiants Orbit — remplir ou choisir un compte');
  Object.assign(keyBtn.style, {
    position: 'fixed',
    zIndex: '2147483647',
    width: '26px',
    height: '26px',
    padding: '0',
    border: 'none',
    borderRadius: '7px',
    background: '#6366f1',
    cursor: 'pointer',
    fontSize: '14px',
    lineHeight: '26px',
    textAlign: 'center',
    boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
    display: 'block',
  });
  keyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    doFill(currentFields, true);
  });
  document.body.appendChild(keyBtn);
  positionKeyBtn(anchor);
  // Disparaît au bout d'un moment si l'utilisateur ne fait rien
  btnTimer = setTimeout(removeKeyBtn, 8000);
  return keyBtn;
}

function positionKeyBtn(anchor) {
  if (!keyBtn || !anchor) return;
  try {
    const rect = anchor.getBoundingClientRect();
    let left = rect.right + 5;
    if (left + 30 > window.innerWidth) left = Math.max(4, rect.left - 31);
    const top = Math.max(4, rect.top + rect.height / 2 - 13);
    keyBtn.style.left = left + 'px';
    keyBtn.style.top = top + 'px';
  } catch {
    /* ignore */
  }
}

function removeHint() {
  if (hintEl) {
    hintEl.remove();
    hintEl = null;
  }
  clearTimeout(hintTimer);
}

function showHint(message, anchorEl) {
  try {
    removeHint();
    // Une recherche ne doit jamais recevoir de bulle d'identifiants : elle
    // n'en a pas besoin, et la bulle recouvrait le champ situé dessous.
    if (anchorEl && anchorEl.tagName?.toLowerCase() === 'input' && isSearchField(anchorEl)) return;
    hintEl = document.createElement('div');
    hintEl.textContent = '🔑 ' + message;
    Object.assign(hintEl.style, {
      position: 'fixed',
      zIndex: '2147483646',
      background: '#1f2937',
      color: '#f3f4f6',
      fontSize: '12px',
      fontFamily: 'system-ui, sans-serif',
      padding: '6px 10px',
      borderRadius: '6px',
      boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
      pointerEvents: 'none',
      lineHeight: '1.35',
      // On laisse le texte revenir à la ligne : une bulle de 60 vw sur une
      // seule ligne masquait tout ce qui se trouvait derrière.
      maxWidth: 'min(420px, calc(100vw - 16px))',
      overflow: 'hidden',
    });
    document.body.appendChild(hintEl);
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : null;
    hintEl.style.left =
      (rect ? Math.max(4, Math.min(rect.left, window.innerWidth - hintEl.offsetWidth - 8)) : 8) + 'px';
    const below = rect ? rect.bottom + 6 : 8;
    const above = rect ? rect.top - hintEl.offsetHeight - 6 : 8;
    hintEl.style.top =
      (rect && below + hintEl.offsetHeight > window.innerHeight - 8 ? Math.max(8, above) : below) +
      'px';
    hintTimer = setTimeout(removeHint, 4500);
  } catch {
    /* jamais bloquant */
  }
}

// Sélecteur de compte : liste déroulante affichée près du champ quand
// plusieurs identifiants existent pour le site.
function showPicker(entries, fields, anchor) {
  removePicker();
  removeKeyBtn();
  if (!anchor || !entries || entries.length === 0) return;

  pickerEl = document.createElement('div');
  Object.assign(pickerEl.style, {
    position: 'fixed',
    zIndex: '2147483647',
    width: '260px',
    maxHeight: '320px',
    overflowY: 'auto',
    background: '#111827',
    border: '1px solid #374151',
    borderRadius: '10px',
    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    fontFamily: 'system-ui, sans-serif',
    padding: '4px',
  });

  const title = document.createElement('div');
  title.textContent = '🔑 Choisir un compte';
  Object.assign(title.style, {
    padding: '6px 10px 8px',
    fontSize: '12px',
    fontWeight: '600',
    color: '#9ca3af',
    borderBottom: '1px solid #1f2937',
    marginBottom: '4px',
  });
  pickerEl.appendChild(title);

  entries.forEach((entry) => {
    const row = document.createElement('button');
    Object.assign(row.style, {
      display: 'block',
      width: '100%',
      textAlign: 'left',
      background: 'transparent',
      border: 'none',
      borderRadius: '8px',
      padding: '8px 10px',
      cursor: 'pointer',
      fontFamily: 'inherit',
    });
    row.addEventListener('mouseenter', () => {
      row.style.background = '#1f2937';
    });
    row.addEventListener('mouseleave', () => {
      row.style.background = 'transparent';
    });
    const name = document.createElement('div');
    name.textContent = entry.name || entry.login || 'Compte';
    Object.assign(name.style, {
      fontSize: '13px',
      fontWeight: '600',
      color: '#f3f4f6',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
    const login = document.createElement('div');
    login.textContent = entry.login || '';
    Object.assign(login.style, {
      fontSize: '11px',
      color: '#9ca3af',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
    // Provenance : deux sources cohabitent (KeePassXC et les trousseaux
    // intégrés). Sans étiquette, impossible de savoir où l'on va corriger un
    // mot de passe quand deux comptes portent le même nom.
    const origin = document.createElement('div');
    origin.textContent = entry.source === 'vault' ? entry.vaultName || 'Trousseau' : 'KeePassXC';
    Object.assign(origin.style, {
      fontSize: '10px',
      color: '#6b7280',
      marginTop: '2px',
      textTransform: 'uppercase',
      letterSpacing: '0.04em',
    });
    row.appendChild(name);
    row.appendChild(login);
    row.appendChild(origin);
    row.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      fillEntry(fields, entry);
    });
    pickerEl.appendChild(row);
  });

  document.body.appendChild(pickerEl);
  dbg('sélecteur affiché — ' + entries.length + ' comptes');

  const rect = anchor.getBoundingClientRect();
  const maxH = Math.min(320, window.innerHeight - rect.bottom - 16);
  pickerEl.style.maxHeight = Math.max(140, maxH) + 'px';
  let left = Math.max(4, Math.min(rect.left, window.innerWidth - 268));
  let top = rect.bottom + 6;
  if (top + 160 > window.innerHeight) top = Math.max(4, rect.top - 166);
  pickerEl.style.left = left + 'px';
  pickerEl.style.top = top + 'px';

  // Horodatage : les clics qui déclenchent l'ouverture (course mousedown/click)
  // arrivent APRÈS l'affichage du sélecteur et ne doivent pas le fermer.
  pickerOpenedAt = Date.now();

  // Fermeture : clic ailleurs (après la période de grâce) ou Échap
  const onDocClick = (e) => {
    if (!pickerEl) return;
    if (pickerEl.contains(e.target)) return;
    if (Date.now() - pickerOpenedAt < 400) return; // laisse le temps de cliquer
    removePicker();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') removePicker();
  };
  pickerEl._cleanup = () => {
    document.removeEventListener('click', onDocClick, { capture: true });
    document.removeEventListener('keydown', onKey, { capture: true });
  };
  setTimeout(() => {
    if (!pickerEl) return;
    document.addEventListener('click', onDocClick, { capture: true });
    document.addEventListener('keydown', onKey, { capture: true });
  }, 0);
}

function removePicker() {
  if (pickerEl) {
    if (typeof pickerEl._cleanup === 'function') pickerEl._cleanup();
    pickerEl.remove();
    pickerEl = null;
  }
}

// ---------------------------------------------------------------------------
// Logique de remplissage
// ---------------------------------------------------------------------------
async function doFill(fields, manual) {
  if (busy || !fields) return;
  // Garde-fou : même si un appelant se trompe, on ne propose jamais de
  // remplir une barre de recherche.
  if (fields.user && isSearchField(fields.user)) return;

  // Remplissage AUTOMATIQUE (focus) : ne jamais s'imposer.
  //   • si l'utilisateur a déjà saisi quelque chose → on ne touche à rien
  //     (il est en train de taper un autre compte), on montre juste le 🔑 ;
  //   • une seule tentative auto par page → après avoir effacé un champ, le
  //     focus ne le re-remplit plus tout seul.
  // Le clic sur 🔑 (manual = true) passe outre : c'est une action explicite.
  if (!manual && (autoFilled || hasUserInput(fields) || !userInteracted)) {
    dbg(
      'remplissage auto refusé — ' +
        (autoFilled ? 'déjà rempli' : hasUserInput(fields) ? 'champ déjà saisi' : 'aucune interaction') +
        ' (bouton 🔑 proposé)'
    );
    showKeyBtn(fields.pass || fields.user);
    return;
  }

  busy = true;
  const anchor = fields.pass || fields.user;
  try {
    const res = await ipcRenderer.invoke('credentials:getLogins', {
      url: window.location.href,
    });
    dbg('focus sur champ login → getLogins:', res && res.success ? res.count + ' entrées' : JSON.stringify(res));

    if (res && res.success && res.entries && res.entries.length > 0) {
      const entries = res.entries;
      if (entries.length === 1) {
        // Un seul compte → remplissage direct
        fillEntry(fields, entries[0]);
        if (!manual) autoFilled = true;
        removeKeyBtn();
      } else {
        // Plusieurs comptes → on mémorise le choix fait sur l'étape précédente
        // (Gmail) : si on est sur la page mot de passe et que le compte choisi
        // correspond, on remplit sans redemander.
        const stored = getStoredLogin();
        const preferred = stored ? entries.find((e) => e.login === stored) : null;
        if (fields.pass && !fields.user && preferred) {
          fillEntry(fields, preferred);
          if (!manual) autoFilled = true;
        } else {
          dbg('plusieurs comptes → sélecteur affiché (' + entries.length + ')');
          showPicker(entries, fields, fields.pass || fields.user);
        }
      }
    } else if (res && res.disabled) {
      // L'utilisateur a coupé les propositions d'identifiants : on s'efface
      // complètement plutôt que d'annoncer une absence d'entrée.
      removeKeyBtn();
    } else if (res && res.success) {
      // Rien trouvé : la raison la plus fréquente est un trousseau encore
      // fermé — on le dit, plutôt que de laisser croire à une absence d'entrée.
      if (res.lockedVaults > 0 && res.openVaults === 0) {
        showHint('Trousseau verrouillé — ouvrez-le dans Orbit (Réglages → Mots de passe)', anchor);
      } else if (res.keepassError) {
        showHint('KeePassXC : ' + res.keepassError, anchor);
      } else {
        showHint("Aucun identifiant enregistré pour ce site", anchor);
      }
    } else if (res && res.error) {
      showHint('Identifiants : ' + res.error, anchor);
    }
  } catch (err) {
    // Ne jamais perturber la page de l'app — mais ne plus disparaître en
    // silence non plus : une erreur avalée ici, c'est une panne invisible.
    dbg('getLogins a échoué : ' + String((err && err.message) || err));
  } finally {
    setTimeout(() => {
      busy = false;
    }, 700);
  }
}

// Le champ réellement focalisé (à travers un Shadow DOM) peut-il être un
// identifiant ou un mot de passe ? Aucune mesure de mise en page ici.
function mayBeLoginTarget(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const el = path[0] && path[0].nodeType === 1 ? path[0] : event.target;
  if (!el || el.tagName?.toLowerCase() !== 'input') return false;
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
  const pass =
    (el.form && el.form.querySelector(PASSWORD_SELECTOR)) ||
    (root && root !== document && root.querySelector ? root.querySelector(PASSWORD_SELECTOR) : null) ||
    document.querySelector(PASSWORD_SELECTOR);
  return isLoginInput(el, pass);
}

function maybeFill(event) {
  const target = event.target;
  if (!target || typeof target.matches !== 'function') return;

  // Un select ou une recherche ne doit jamais garder le 🔑 ni la bulle d'un
  // champ précédent : c'est précisément ce qui masquait le contenu voisin.
  if (isSearchField(target) || target.tagName?.toLowerCase() === 'select') {
    removeKeyBtn();
    removeHint();
    return;
  }

  // Pré-filtre PEU COÛTEUX. La suite n'agit que si le champ qui reçoit le
  // focus EST un champ de connexion ; or findFields() parcourt toute la page
  // (Shadow DOM compris) et mesure chaque champ, ce qui force un recalcul de
  // mise en page. Le faire à CHAQUE focus de n'importe quel champ ralentissait
  // toutes les pages qui en manipulent beaucoup (éditeurs, listes, chats) :
  // Speedometer passait de 23 à 14. On teste d'abord ce seul champ, avec les
  // mêmes critères (isLoginInput), sans rien mesurer.
  if (!mayBeLoginTarget(event)) return;

  let fields = findFields();

  // Si findFields() ne trouve rien (Shadow DOM fermé — ex. Google, Microsoft),
  // on cherche le vrai <input> dans composedPath(). Les événements traversent
  // les frontières Shadow DOM et composedPath() préserve le chemin complet,
  // même quand event.target est re-targeté vers l'hôte shadow.
  if (!fields) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const pathPass = path.find((el) => el && el.matches && el.matches(PASSWORD_SELECTOR)) || null;
    const realInput = path.find(
      (el) =>
        el &&
        el.matches &&
        el.matches('input') &&
        reallyVisible(el) &&
        isLoginInput(el, pathPass)
    );
    if (realInput) {
      const isPassword = realInput.matches(PASSWORD_SELECTOR);
      if (isPassword) {
        fields = { user: null, pass: realInput };
      } else {
        fields = { user: realInput, pass: null };
      }
      dbg('champ trouvé via composedPath (Shadow DOM) : ' + realInput.type + '/' + (realInput.name || realInput.id || realInput.autocomplete || '?'));
    } else {
      return;
    }
  }
  // Pour le Shadow DOM : la cible peut être re-targetée, on vérifie si le
  // champ trouvé EST dans composedPath (c'est lui qui a reçu le focus).
  if (target !== fields.pass && target !== fields.user) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (!path.includes(fields.pass || fields.user)) return;
  }

  currentFields = fields;
  // Bouton 🔑 visible à côté du champ (action explicite)
  showKeyBtn(fields.pass || fields.user);
  // Remplissage automatique au focus (ou sélecteur si plusieurs comptes)
  doFill(fields, false);

  // Repositionne le bouton si la page défile
  const onScroll = () => positionKeyBtn(fields.pass || fields.user);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  setTimeout(() => document.removeEventListener('scroll', onScroll, { capture: true }), 8000);
}

function onBlur() {
  setTimeout(() => {
    // Cache le bouton si aucun champ du formulaire n'est plus focalisé.
    // En Shadow DOM fermé, document.activeElement est re-targeté vers l'hôte
    // shadow, pas vers le vrai <input>. On vérifie aussi currentFields pour
    // gérer ce cas.
    const active = document.activeElement;
    const stillOnField =
      active === currentFields?.pass ||
      active === currentFields?.user ||
      (currentFields?.pass && currentFields.pass.getRootNode()?.activeElement === currentFields.pass) ||
      (currentFields?.user && currentFields.user.getRootNode()?.activeElement === currentFields.user);
    if (!stillOnField) {
      removeKeyBtn();
    }
  }, 150);
}

document.addEventListener('focusin', maybeFill, true);
document.addEventListener('focusout', onBlur, true);

// Rattrapage du champ DÉJÀ focalisé.
//
// Beaucoup de pages de connexion donnent elles-mêmes le focus au champ
// identifiant au chargement (autofocus, ou focus posé par leur script). Ce
// `focusin`-là arrive avant que l'utilisateur ait touché à quoi que ce soit :
// le remplissage automatique le refuse, à raison (un champ focalisé tout seul
// puis relu est le piège classique à récolte d'identifiants).
//
// Mais `focusin` ne se redéclenche pas sur un champ qui a déjà le focus. Le
// clic de l'utilisateur ne relançait donc plus rien : ni proposition
// KeePassXC, ni sélecteur de comptes. On rejoue la tentative sur ce clic —
// qui est, lui, une interaction réelle.
document.addEventListener(
  'pointerdown',
  (event) => {
    if (!event.isTrusted || pickerEl) return;
    const target = event.target;
    if (!target || target.nodeType !== 1) return;
    let fields = findFields();
    // Shadow DOM fermé : composedPath() pour trouver le vrai <input>
    if (!fields) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      const pathPass = path.find((el) => el && el.matches && el.matches(PASSWORD_SELECTOR)) || null;
      const realInput = path.find(
        (el) =>
          el &&
          el.matches &&
          el.matches('input') &&
          reallyVisible(el) &&
          isLoginInput(el, pathPass)
      );
      if (realInput) {
        const isPassword = realInput.matches(PASSWORD_SELECTOR);
        fields = isPassword ? { user: null, pass: realInput } : { user: realInput, pass: null };
      } else {
        return;
      }
    }
    const anchor = fields.pass || fields.user;
    if (target !== fields.pass && target !== fields.user) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (!path.includes(anchor)) return;
    }
    dbg('clic sur un champ déjà focalisé → nouvelle tentative');
    currentFields = fields;
    showKeyBtn(anchor);
    doFill(fields, false);
  },
  true
);

// ---------------------------------------------------------------------------
// Panneau flottant réutilisable (proposition d'enregistrement, générateur)
// ---------------------------------------------------------------------------
// Les pages embarquées imposent leur propre CSS : tous les styles sont donc
// posés en ligne, et le z-index est au maximum. On n'utilise pas de Shadow DOM
// pour rester compatible avec les pages qui réécrivent `attachShadow`.
let panelEl = null;

function removePanel() {
  if (panelEl) {
    panelEl.remove();
    panelEl = null;
  }
}

function createPanel({ title, subtitle }) {
  removePanel();
  panelEl = document.createElement('div');
  Object.assign(panelEl.style, {
    position: 'fixed',
    top: '14px',
    right: '14px',
    zIndex: '2147483647',
    width: '320px',
    background: '#111827',
    border: '1px solid #374151',
    borderRadius: '12px',
    boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#f3f4f6',
    padding: '14px',
    boxSizing: 'border-box',
  });

  const head = document.createElement('div');
  head.textContent = title;
  Object.assign(head.style, { fontSize: '13px', fontWeight: '700', marginBottom: '2px' });
  panelEl.appendChild(head);

  if (subtitle) {
    const sub = document.createElement('div');
    sub.textContent = subtitle;
    Object.assign(sub.style, {
      fontSize: '12px',
      color: '#9ca3af',
      marginBottom: '10px',
      wordBreak: 'break-all',
    });
    panelEl.appendChild(sub);
  }

  document.body.appendChild(panelEl);
  return panelEl;
}

function makeButton(label, kind) {
  const b = document.createElement('button');
  b.textContent = label;
  Object.assign(b.style, {
    flex: kind === 'primary' ? '1' : '0 0 auto',
    padding: '7px 12px',
    borderRadius: '8px',
    border: kind === 'primary' ? 'none' : '1px solid #374151',
    background: kind === 'primary' ? '#6366f1' : 'transparent',
    color: kind === 'primary' ? '#fff' : '#9ca3af',
    fontSize: '12px',
    fontWeight: '600',
    fontFamily: 'inherit',
    cursor: 'pointer',
  });
  return b;
}

// ---------------------------------------------------------------------------
// Création d'un trousseau depuis le panneau d'enregistrement
// ---------------------------------------------------------------------------
// Quand aucun trousseau n'est ouvert, on propose d'en créer un directement
// depuis la page de connexion, sans forcer l'utilisateur à quitter l'app.
function showSavePanel(pending, offer) {
  const panel = createPanel({
    title: offer.update ? 'Mettre à jour ce mot de passe ?' : 'Enregistrer ce mot de passe ?',
    subtitle: `${pending.login || 'sans identifiant'} — ${location.hostname}`,
  });

  const vaults = offer.vaults || [];
  const NEW = '__new__';

  const fieldStyle = {
    width: '100%', padding: '7px 8px', marginBottom: '8px', borderRadius: '8px',
    background: '#1f2937', border: '1px solid #374151', color: '#f3f4f6',
    fontSize: '12px', fontFamily: 'inherit', boxSizing: 'border-box',
  };

  // Sélecteur unifié : TOUS les trousseaux (🔓 ouvert / 🔒 verrouillé) + « ➕ Nouveau ».
  const select = document.createElement('select');
  Object.assign(select.style, fieldStyle);
  vaults.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.unlocked ? '🔓' : '🔒'} ${v.icon || ''} ${v.name}`.replace(/\s+/g, ' ').trim();
    select.appendChild(opt);
  });
  const newOpt = document.createElement('option');
  newOpt.value = NEW;
  newOpt.textContent = '➕ Nouveau trousseau…';
  select.appendChild(newOpt);
  panel.appendChild(select);

  const firstUnlocked = vaults.find((v) => v.unlocked);
  let def = offer.vaultId || (firstUnlocked && firstUnlocked.id) || (vaults[0] && vaults[0].id) || NEW;
  if (offer.createVault || vaults.length === 0) def = NEW;
  select.value = def;

  // Champs conditionnels : nom (Nouveau) et mot de passe maître (Nouveau ou verrouillé).
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Nom du trousseau (ex : Personnel)';
  nameInput.value = 'Personnel';
  Object.assign(nameInput.style, fieldStyle);
  panel.appendChild(nameInput);

  const masterInput = document.createElement('input');
  masterInput.type = 'password';
  masterInput.placeholder = 'Mot de passe maître (8+ caractères)';
  Object.assign(masterInput.style, { ...fieldStyle, marginBottom: '10px' });
  panel.appendChild(masterInput);

  const selectedVault = () => vaults.find((v) => v.id === select.value) || null;

  function refresh() {
    const isNew = select.value === NEW;
    const v = selectedVault();
    const needMaster = isNew || (v && !v.unlocked);
    nameInput.style.display = isNew ? 'block' : 'none';
    masterInput.style.display = needMaster ? 'block' : 'none';
    save.textContent = isNew
      ? 'Créer et enregistrer'
      : v && !v.unlocked
        ? 'Déverrouiller et enregistrer'
        : offer.update
          ? 'Mettre à jour'
          : 'Enregistrer';
  }

  const row = document.createElement('div');
  Object.assign(row.style, { display: 'flex', gap: '6px', alignItems: 'center', marginTop: '2px' });

  const save = makeButton('Enregistrer', 'primary');
  save.addEventListener('click', async () => {
    const val = select.value;
    const v = selectedVault();
    const prev = save.textContent;
    const fail = (el) => { save.disabled = false; save.textContent = prev; if (el) el.focus(); };
    save.disabled = true;
    save.textContent = '…';
    let res;
    if (val === NEW) {
      const name = nameInput.value.trim();
      const master = masterInput.value;
      if (!name) return fail(nameInput);
      if (master.length < 8) return fail(masterInput);
      res = await ipcRenderer.invoke('credentials:createAndSave', {
        name, password: master, entry: { title: document.title || location.hostname },
      });
    } else if (v && !v.unlocked) {
      const master = masterInput.value;
      if (!master) return fail(masterInput);
      res = await ipcRenderer.invoke('credentials:unlockAndSave', {
        vaultId: val, password: master,
        entryId: offer.update ? offer.entryId : null,
        title: document.title || location.hostname,
      });
    } else {
      res = await ipcRenderer.invoke('credentials:save', {
        vaultId: val,
        entryId: offer.update ? offer.entryId : null,
        title: document.title || location.hostname,
      });
    }
    if (!res || res.success === false) {
      save.disabled = false;
      save.textContent = prev;
      const msg =
        res?.error === 'bad-password' ? 'Mot de passe maître incorrect'
        : res?.error === 'weak-master' ? 'Mot de passe maître trop court (8+ caractères)'
        : 'Enregistrement impossible (trousseau verrouillé ?)';
      showHint(msg, document.body);
      return;
    }
    removePanel();
  });

  const never = makeButton('Jamais ici', 'ghost');
  never.title = "Ne plus proposer d'enregistrer un mot de passe pour ce site";
  never.addEventListener('click', () => {
    ipcRenderer.invoke('credentials:ignore', { url: location.href });
    removePanel();
  });

  const close = makeButton('✕', 'ghost');
  close.title = 'Pas maintenant';
  close.addEventListener('click', removePanel);

  row.appendChild(save);
  row.appendChild(never);
  row.appendChild(close);
  panel.appendChild(row);

  select.addEventListener('change', refresh);
  refresh();

  setTimeout(() => {
    if (panelEl === panel) removePanel();
  }, 45000);
}

async function maybeOfferSave(pending) {
  if (!pending) return;
  // Aucun paramètre : le processus principal se fonde sur la soumission qu'il
  // a lui-même mise de côté. Le mot de passe n'est jamais redescendu ici.
  const offer = await ipcRenderer.invoke('credentials:shouldOffer');
  if (!offer || !offer.offer) {
    dbg('pas de proposition d\'enregistrement:', (offer && offer.reason) || 'inconnu');
    return;
  }
  showSavePanel(pending, offer);
}

// Capture de la soumission. Trois déclencheurs, parce qu'un seul ne suffit
// jamais : `submit` (formulaire classique), le clic sur le bouton d'envoi
// (formulaires pilotés en JavaScript, qui n'émettent pas `submit`), et la
// touche Entrée dans le champ mot de passe.
function snapshotCredentials() {
  const pass = deepQueryAll(document, PASSWORD_SELECTOR).find(reallyVisible);
  if (!pass || !pass.value) return null;
  const fields = findFields();
  // L'identifiant peut avoir été saisi à l'étape précédente (Gmail) : on
  // retombe alors sur le compte mémorisé pour cette session.
  const login = (fields && fields.user && fields.user.value) || getStoredLogin() || '';
  // L'URL n'est pas transmise : le processus principal la lit sur le
  // webContents émetteur, une page ne peut donc pas se faire passer pour une
  // autre.
  return { login, password: pass.value };
}

function captureSubmit() {
  const snap = snapshotCredentials();
  if (!snap) return;
  // Mise de côté côté processus principal : si la page navigue (cas normal
  // d'une connexion réussie), c'est la page suivante qui reprendra le relais.
  ipcRenderer.invoke('credentials:stashPending', snap);

  // Pas de navigation (application monopage) : au bout de 2,5 s, si le champ
  // mot de passe a disparu, la connexion a réussi — on propose.
  setTimeout(async () => {
    // Même critère de visibilité : un champ mot de passe caché ne doit pas
    // faire croire qu'on est encore sur le formulaire de connexion.
    const stillThere = Array.from(document.querySelectorAll(PASSWORD_SELECTOR)).find(reallyVisible);
    if (stillThere) return; // toujours sur le formulaire
    const pending = await ipcRenderer.invoke('credentials:takePending');
    if (pending && pending.success) maybeOfferSave(pending);
  }, 2500);
}

document.addEventListener('submit', captureSubmit, true);
document.addEventListener(
  'click',
  (e) => {
    // Clic RÉEL seulement : un `.click()` lancé par le script de la page (très
    // fréquent dans les applications web) déclenchait à chaque fois une
    // recherche complète des identifiants. L'envoi par Entrée et l'événement
    // `submit` restent surveillés, eux.
    if (!e.isTrusted) return;
    const el = e.target && e.target.closest ? e.target.closest('button, input[type="submit"], [role="button"]') : null;
    if (!el) return;
    if (el.type === 'button' && !/(login|log in|sign|connexion|connecter|continue|suivant|next|submit)/i.test(el.textContent || el.value || '')) return;
    captureSubmit();
  },
  true
);
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Enter') return;
    const t = e.target;
    if (t && t.matches && t.matches(PASSWORD_SELECTOR)) captureSubmit();
  },
  true
);

// Au chargement d'une page : y a-t-il une soumission en attente venue de la
// page précédente ? Si oui, la connexion a abouti → on propose d'enregistrer.
async function checkPendingOnLoad() {
  try {
    const pending = await ipcRenderer.invoke('credentials:takePending');
    if (!pending || !pending.success) return;
    // Toujours un formulaire de connexion visible = la connexion a échoué
    // (mauvais mot de passe, 2FA refusée) : on n'enregistre surtout pas.
    const pass = deepQueryAll(document, PASSWORD_SELECTOR).find(reallyVisible);
    if (pass) return;
    maybeOfferSave(pending);
  } catch {
    /* jamais bloquant */
  }
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
  setTimeout(checkPendingOnLoad, 900);
} else {
  window.addEventListener('DOMContentLoaded', () => setTimeout(checkPendingOnLoad, 900));
}

// ---------------------------------------------------------------------------
// Générateur de mot de passe sur les formulaires d'inscription
// ---------------------------------------------------------------------------
// Deux champs mot de passe visibles (« mot de passe » + « confirmation ») =
// inscription ou changement de mot de passe. C'est le seul moment où proposer
// un mot de passe fort a du sens ; le proposer sur une page de connexion
// n'aurait aucun intérêt.
function isSignupForm() {
  const passes = deepQueryAll(document, PASSWORD_SELECTOR).filter(reallyVisible);
  if (passes.length >= 2) return passes;
  const only = passes[0];
  if (only && /new-password/.test(only.autocomplete || '')) return passes;
  return null;
}

let generatorShownFor = null;

async function offerGenerator(field, force = false) {
  // Auto : uniquement sur un formulaire d'inscription détecté, une fois par page.
  // Manuel (force) : sur n'importe quel champ mot de passe, à la demande.
  let passes = isSignupForm();
  if (!passes) {
    if (!force) return;
    passes = deepQueryAll(document, PASSWORD_SELECTOR).filter(reallyVisible);
    if (passes.length === 0 && field) passes = [field];
    if (passes.length === 0) return;
  }
  if (!force) {
    if (generatorShownFor === location.href) return;
    generatorShownFor = location.href;
  }

  const res = await ipcRenderer.invoke('credentials:generate', { length: 20, symbols: true });
  if (!res || !res.password) return;

  const panel = createPanel({
    title: 'Mot de passe fort suggéré',
    subtitle: 'Généré sur votre machine, jamais transmis.',
  });

  const value = document.createElement('div');
  value.textContent = res.password;
  Object.assign(value.style, {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '13px',
    background: '#1f2937',
    border: '1px solid #374151',
    borderRadius: '8px',
    padding: '8px 10px',
    marginBottom: '10px',
    wordBreak: 'break-all',
    userSelect: 'all',
  });
  panel.appendChild(value);

  const row = document.createElement('div');
  Object.assign(row.style, { display: 'flex', gap: '6px' });

  const use = makeButton('Utiliser', 'primary');
  use.addEventListener('click', () => {
    // Remplit les DEUX champs : le champ de confirmation aussi, sinon le
    // formulaire refuse la validation.
    passes.forEach((p) => {
      setValue(p, res.password);
      highlight(p);
    });
    removePanel();
    // Le mot de passe sera proposé à l'enregistrement à la soumission —
    // c'est le même chemin que pour une connexion normale.
  });

  const dismiss = makeButton('Non merci', 'ghost');
  dismiss.addEventListener('click', removePanel);

  row.appendChild(use);
  row.appendChild(dismiss);
  panel.appendChild(row);

  setTimeout(() => {
    if (panelEl === panel) removePanel();
  }, 30000);
  void field;
}

// L'extension « Fake Data Filler » (installée via ZIP) signale sa présence
// dans le DOM (data-orbit-fake-ext). Dans ce cas on la laisse gérer : elle a
// SA propre modale mot de passe (modifiable) et son propre bouton 🎲 — si le
// natif ouvrait le sien aussi, les deux panneaux se superposaient (même
// position) et « Utiliser » remplissait une valeur différente de celle
// affichée. Un seul acteur = le comportement attendu.
function fakeExtPresent() {
  try {
    return (
      document.documentElement.getAttribute('data-orbit-fake-ext') === '1' ||
      !!document.querySelector('script[src*="fake-data"]')
    );
  } catch {
    return false;
  }
}

document.addEventListener(
  'focusin',
  (e) => {
    const t = e.target;
    if (!t || !t.matches || !t.matches(PASSWORD_SELECTOR)) return;
    if (fakeExtPresent()) return; // l'extension s'en charge
    offerGenerator(t);
  },
  true
);

// ---------------------------------------------------------------------------
// Données de test (« Fake data ») : bouton 🎲 sur TOUT champ, remplissage
// selon le type détecté (mot de passe, email, nom, ville, date…). Les valeurs
// personnalisées (Réglages) priment sur l'aléatoire.
// ---------------------------------------------------------------------------
let fakeCustom = {};
let fakeDataEnabled = true;

// Publie la config fake data dans le DOM (attribut + événement) pour que
// l'extension « Fake Data Filler » installée depuis le ZIP puisse la lire :
// son content script tourne en monde isolé, sans accès à electronAPI, mais il
// partage le DOM de la page. L'attribut data-orbit-fake-data est relu à
// chaque refresh ; l'événement permet une mise à jour sans attendre.
function publishFakeDataToDom() {
  try {
    document.documentElement.setAttribute('data-orbit-fake-data', JSON.stringify(fakeCustom || {}));
    document.documentElement.setAttribute('data-orbit-fake-enabled', fakeDataEnabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent('orbit:fake-data', { detail: fakeCustom || {} }));
  } catch {
    /* ignore */
  }
}

function refreshFakeDataState() {
  ipcRenderer
    .invoke('fakedata:get')
    .then((r) => {
      if (r) {
        if (r.custom) fakeCustom = r.custom;
        if (r.enabled !== undefined) fakeDataEnabled = r.enabled;
      }
      publishFakeDataToDom();
    })
    .catch(() => {});
}

refreshFakeDataState();

// Écouter les changements de l'état fakeData (activation/désactivation)
ipcRenderer.on('fakeData:stateChanged', () => {
  refreshFakeDataState();
});

const FAKE_FIRST = ['Camille', 'Alex', 'Marie', 'Lucas', 'Sofia', 'Noah', 'Emma', 'Léo', 'Jade', 'Adam'];
const FAKE_LAST = ['Martin', 'Bernard', 'Dubois', 'Robert', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Roux', 'Blanc'];
const FAKE_CITY = ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nantes', 'Bordeaux', 'Lille', 'Nice', 'Rennes'];
const FAKE_STREET = ['12 rue des Lilas', '8 avenue Victor Hugo', '25 boulevard Voltaire', '3 impasse du Moulin'];
const FAKE_COMPANY = ['Orbit SAS', 'Nova Labs', 'Studio Meridian', 'Atelier Kairos', 'Groupe Lumen'];
const FAKE_COUNTRY = ['France', 'Belgique', 'Suisse', 'Canada', 'Allemagne', 'Espagne', 'Italie', 'Portugal'];
const FAKE_REGION = ['Île-de-France', 'Auvergne-Rhône-Alpes', 'Occitanie', 'Nouvelle-Aquitaine', 'Bretagne', 'Normandie'];
const FAKE_JOBS = ['Product designer', 'Développeur logiciel', 'Chef de projet', 'Analyste de données', 'Responsable marketing', 'Technicien support'];
const FAKE_SUBJECTS = ['Demande de démonstration', 'Question sur le produit', 'Retour utilisateur', 'Proposition de partenariat', 'Demande de renseignements'];
const FAKE_GENDERS = ['Femme', 'Homme', 'Non précisé'];
const LOREM_WORDS = [
  'lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit', 'integer',
  'vitae', 'justo', 'efficitur', 'congue', 'nunc', 'sagittis', 'sollicitudin', 'nullam',
  'mattis', 'ligula', 'euismod', 'viverra', 'mauris', 'aliquam', 'faucibus', 'vestibulum',
  'ornare', 'sapien', 'finibus', 'pulvinar', 'tempor', 'placerat', 'pharetra', 'rutrum',
  'facilisis', 'dictum', 'elementum', 'commodo', 'suscipit', 'hendrerit', 'varius', 'magna',
];
const frand = (arr) => arr[Math.floor(Math.random() * arr.length)];
const frandInt = (n) => Math.floor(Math.random() * n);
const loremText = (min = 2, max = 5) =>
  Array.from({ length: min + frandInt(max - min + 1) }, () => {
    const words = Array.from({ length: 7 + frandInt(12) }, () => frand(LOREM_WORDS));
    words[0] = words[0][0].toUpperCase() + words[0].slice(1);
    return `${words.join(' ')}.`;
  }).join(' ');
const fslug = (s) =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
const fakePhotosEnabled = () => fakeCustom.photos !== 'off';

// IBAN français de test, VALIDE (clé ISO 13616 calculée par modulo 97) : les
// formulaires qui vérifient l'IBAN avant d'envoyer acceptent la valeur.
function fakeIban() {
  const digits = (n) => Array.from({ length: n }, () => frandInt(10)).join('');
  const bban = digits(23);
  const rearranged = `${bban}FR00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of rearranged) rest = (rest * 10 + Number(digit)) % 97;
  return `FR${String(98 - rest).padStart(2, '0')}${bban}`;
}

// Numéro de carte de test à 16 chiffres, VALIDE au sens de Luhn, préfixé 4242
// (le préfixe des cartes de test Visa) : refusé par les vrais paiements, mais
// accepté par les formulaires qui ne font que vérifier la forme.
function fakeCardNumber() {
  const base = `4242${Array.from({ length: 11 }, () => frandInt(10)).join('')}`;
  let sum = 0;
  for (let i = 0; i < base.length; i += 1) {
    let n = Number(base[base.length - 1 - i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return `${base}${(10 - (sum % 10)) % 10}`;
}

function futureExpiry() {
  const month = 1 + frandInt(12);
  const year = (new Date().getFullYear() + 1 + frandInt(4)) % 100;
  return `${String(month).padStart(2, '0')}/${String(year).padStart(2, '0')}`;
}

function fakeBirthDate() {
  const date = new Date(Date.UTC(1950 + frandInt(55), frandInt(12), 1 + frandInt(28)));
  return date.toISOString().slice(0, 10);
}

// --- début bloc fake data partagé ---
// Ce bloc est COPIÉ À L'IDENTIQUE dans electron/credentials-preload.cjs et dans
// electron/extensions/fake-data-filler-orbit/content.js : le remplissage 🎲
// doit deviner le même type de champ qu'on passe par le natif ou par
// l'extension installée depuis le ZIP. test/fakeFieldKind.test.js extrait les
// deux copies, vérifie qu'elles sont identiques et teste les règles.
// Il ne dépend de rien : ni require, ni electronAPI, ni réseau.

// Texte d'indice normalisé : accents retirés, camelCase et snake_case coupés
// en mots, tout séparateur réduit à une espace. « Prénom », « firstName » et
// « first_name » donnent tous le même texte, ce qui permet d'écrire les règles
// sur des MOTS entiers (\b…\b) au lieu de chercher des morceaux au hasard —
// c'est ce qui faisait prendre le « nom » de « prenom_2 » pour un patronyme.
function fakeNorm(value) {
  return String(value == null ? '' : value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function fakeAttr(el, name) {
  if (!el || typeof el.getAttribute !== 'function') return '';
  return el.getAttribute(name) || '';
}

function fakeShortText(value) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  // Un « libellé » de 200 caractères est en réalité un paragraphe voisin : le
  // lire ferait entrer n'importe quel mot dans les indices.
  return text.length > 0 && text.length <= 120 ? text : '';
}

// Libellé visible d'un champ. C'est LA correction du « champ Nom rempli avec
// du Lorem » : beaucoup de formulaires ne mettent aucun indice dans name/id
// (« field_3 », « input-2 », des identifiants générés) et ne comptent que sur
// le <label>. Sans ce texte, la détection n'avait rien à lire et retombait sur
// « text ».
function fakeLabelText(el) {
  if (!el) return '';
  const parts = [];
  const push = (value) => {
    const text = fakeShortText(value);
    if (text) parts.push(text);
  };

  try {
    // <label for="…"> : el.labels le fait nativement ; sinon on cherche.
    const labels = el.labels && el.labels.length ? Array.from(el.labels) : [];
    for (const label of labels) push(label.textContent);
    if (!labels.length && el.id && typeof document !== 'undefined') {
      const id =
        typeof CSS !== 'undefined' && CSS.escape
          ? CSS.escape(el.id)
          : String(el.id).replace(/["\\]/g, '\\$&');
      push(document.querySelector(`label[for="${id}"]`)?.textContent);
    }
  } catch {
    /* ignore */
  }

  try {
    // aria-labelledby et aria-describedby : le libellé est ailleurs dans la page.
    for (const attribute of ['aria-labelledby', 'aria-describedby']) {
      const ids = fakeAttr(el, attribute).split(/\s+/).filter(Boolean);
      for (const id of ids) {
        if (typeof document === 'undefined') break;
        push(document.getElementById(id)?.textContent);
      }
    }
  } catch {
    /* ignore */
  }

  try {
    // Champ enveloppé dans son libellé : <label>Nom <input></label>.
    if (typeof el.closest === 'function') {
      const wrapping = el.closest('label');
      if (wrapping) push(wrapping.textContent);
      const legend = el.closest('fieldset')?.querySelector?.('legend');
      if (legend) push(legend.textContent);
    }
  } catch {
    /* ignore */
  }

  try {
    // Dernier recours : le texte juste avant le champ (libellé posé en frère,
    // sans `for`). On ne remonte que de deux niveaux pour ne pas ramasser la
    // moitié du formulaire.
    let node = el;
    for (let depth = 0; depth < 2 && node; depth += 1) {
      const previous = node.previousElementSibling;
      const tag = previous && previous.tagName ? previous.tagName.toLowerCase() : '';
      if (['label', 'span', 'div', 'p', 'dt', 'th', 'strong', 'b'].includes(tag)) {
        push(previous.textContent);
        break;
      }
      node = node.parentElement;
    }
  } catch {
    /* ignore */
  }

  return parts.join(' ');
}

// Tous les indices d'un champ, normalisés. Les attributs des frameworks
// (formControlName d'Angular, data-testid, v-model) portent souvent le seul
// nom métier du champ.
function fakeFieldHint(el) {
  if (!el) return '';
  return fakeNorm(
    [
      el.name,
      el.id,
      el.autocomplete || fakeAttr(el, 'autocomplete'),
      fakeAttr(el, 'placeholder'),
      fakeAttr(el, 'aria-label'),
      fakeAttr(el, 'title'),
      fakeAttr(el, 'data-testid'),
      fakeAttr(el, 'data-test'),
      fakeAttr(el, 'data-name'),
      fakeAttr(el, 'data-field'),
      fakeAttr(el, 'formcontrolname'),
      fakeAttr(el, 'ng-model'),
      fakeAttr(el, 'v-model'),
      fakeLabelText(el),
    ]
      .filter(Boolean)
      .join(' ')
  );
}

// `autocomplete` est la seule déclaration de type écrite par l'auteur de la
// page : quand elle est là, elle passe avant toute devinette sur les libellés.
const FAKE_AUTOCOMPLETE_KINDS = {
  'given-name': 'firstName',
  'additional-name': 'firstName',
  'family-name': 'lastName',
  name: 'fullName',
  'cc-name': 'fullName',
  nickname: 'username',
  username: 'username',
  email: 'email',
  tel: 'phone',
  'tel-national': 'phone',
  'tel-local': 'phone',
  organization: 'company',
  'organization-title': 'jobTitle',
  'street-address': 'address',
  'address-line1': 'address',
  'address-line2': 'address',
  'address-line3': 'address',
  'address-level1': 'region',
  'address-level2': 'city',
  'postal-code': 'zip',
  country: 'country',
  'country-name': 'country',
  bday: 'birthdate',
  sex: 'gender',
  url: 'url',
  photo: 'avatar',
  'cc-number': 'creditCard',
  'cc-exp': 'cardExpiry',
  'cc-csc': 'cardCvc',
};

function fakeAutocompleteKind(el) {
  const raw = String((el && (el.autocomplete || fakeAttr(el, 'autocomplete'))) || '')
    .toLowerCase()
    .trim();
  if (!raw || raw === 'on' || raw === 'off') return null;
  // « shipping street-address », « section-a billing postal-code » : seul le
  // dernier mot porte le type, mais on accepte n'importe quelle position.
  for (const token of raw.split(/\s+/)) {
    if (Object.prototype.hasOwnProperty.call(FAKE_AUTOCOMPLETE_KINDS, token)) {
      return FAKE_AUTOCOMPLETE_KINDS[token];
    }
  }
  return null;
}

// Règles de libellé, DANS L'ORDRE : la première qui correspond gagne. Les
// pièges de « nom » et de « name » (nom d'utilisateur, nom de société, nom du
// produit…) sont donc levés avant les règles larges.
const FAKE_HINT_RULES = [
  // Identifiant de connexion : « nom d'utilisateur » n'est pas un nom.
  [/\b(nom (d |de |du )?(utilisateur|usager|compte|connexion)|user ?name|pseudo(nyme)?|login|identifiant|nickname|handle)\b/, 'username'],
  // Nom complet avant nom/prénom séparés.
  [/\b(nom complet|nom et prenom|prenom et nom|nom prenom|full ?name|complete name|your name|display name|nom affiche|titulaire|cardholder|name on card)\b/, 'fullName'],
  // Société avant « nom » : « nom de l'entreprise » est une société.
  [/\b(raison sociale|nom (de |d |de la |du )?(societe|entreprise|organisation|organisme|compagnie|boite|structure)|company|business name|societe|entreprise|organi[sz]ation|employeur|employer|siret|siren)\b/, 'company'],
  [/\b(prenom|first ?name|given ?name|forename)\b/, 'firstName'],
  [/\b(nom (de |d |de la )?(famille|naissance|jeune fille)|last ?name|surname|family ?name|patronyme)\b/, 'lastName'],
  // E-mail et téléphone.
  [/\b(e ?mail|mail|courriel)\b/, 'email'],
  [/\b(tel|telephone|phone|mobile|portable|gsm|whatsapp|cellulaire)\b/, 'phone'],
  // Images : l'avatar (une personne) avant les images décoratives.
  [/\b(avatar|profile pic\w*|profile image|profile photo|photo de profil|image de profil|portrait|headshot|trombinoscope)\b/, 'avatar'],
  [/\b(image|picture|photo|cover|banniere|banner|thumbnail|vignette|illustration|logo|affiche|visuel)\b/, 'image'],
  // Identité.
  [/\b(sexe|genre|gender|civilite)\b/, 'gender'],
  [/\b(date de naissance|birth ?date|date of birth|dob|birthday|anniversaire|ne le)\b/, 'birthdate'],
  [/\b(age)\b/, 'age'],
  // Paiement et banque : données de test, jamais de vraies coordonnées.
  [/\b(iban|rib)\b/, 'iban'],
  [/\b(card number|cc number|numero de carte|card ?no|ccnum|numero de la carte)\b/, 'creditCard'],
  [/\b(expir\w*|exp date|valid thru|date d expiration|mm yy|mm aa)\b/, 'cardExpiry'],
  [/\b(cvc|cvv|cvn|security code|cryptogramme)\b/, 'cardCvc'],
  // Adresse : le code postal et la ville avant « adresse », qui est large.
  [/\b(code postal|zip( code)?|postal code|postcode|cp)\b/, 'zip'],
  [/\b(ville|city|commune|localite|town)\b/, 'city'],
  [/\b(pays|country|nationalite|nationality)\b/, 'country'],
  [/\b(region|state|province|departement|county)\b/, 'region'],
  // « Adresse du site » est une URL, pas une rue : testé avant l'adresse.
  [/\b(site web|website|homepage|adresse (du |de la )?(site|page|web))\b/, 'url'],
  [/\b(adresse|address|rue|street|voie|avenue|boulevard|domicile)\b/, 'address'],
  // Métier, sujet, texte libre.
  [/\b(fonction|poste|job ?title|position|profession|occupation|metier|role)\b/, 'jobTitle'],
  [/\b(objet|subject|sujet|titre|title|motif)\b/, 'subject'],
  [/\b(description|commentaire|comment|message|bio|biographie|about|a propos|notes?|remarques?|details?|contenu|content|texte|body)\b/, 'lorem'],
  // « Nom du produit », « nom du fichier »… : un intitulé court, pas une
  // personne. Sans cette règle, le « nom » qui suit les enverrait sur un
  // patronyme.
  [/\bnom (du |de la |de l |des |d )?(produit|article|fichier|dossier|domaine|projet|tache|evenement|groupe|equipe|champ|colonne|categorie|rubrique|marque|modele|boutique|magasin|serveur|hote|reseau|wifi|carte|liste|modele)\b/, 'subject'],
  // Le nom tout court, en dernier : tout ce qui pouvait le désambiguïser a
  // déjà été essayé. « Nom » seul en français est un nom de famille ;
  // « name » seul en anglais est un nom complet.
  [/\b(nom)\b/, 'lastName'],
  [/\b(name)\b/, 'fullName'],
  // Site web après tout le reste : « url » apparaît dans beaucoup de champs.
  [/\b(site( web)?|website|homepage|url|lien|link|www)\b/, 'url'],
  [/\b(quantite|quantity|nombre|number|montant|amount|prix|price|numero|num)\b/, 'number'],
];

function fakeHintKind(hint) {
  if (!hint) return null;
  for (const [pattern, kind] of FAKE_HINT_RULES) {
    if (pattern.test(hint)) return kind;
  }
  return null;
}

// Types dont la valeur reste écrivable dans un <input type="number"> : les
// autres (une adresse, un nom) n'ont rien à y faire.
const FAKE_NUMERIC_KINDS = new Set(['age', 'zip', 'phone', 'creditCard', 'cardCvc', 'number']);

// Champ de fichier pouvant recevoir une image (avatar, couverture, produit).
// Un `<input type="file" accept=".pdf">` n'est JAMAIS touché : on ne remplit
// que les champs qui attendent une image (ou qui ne précisent rien).
function acceptsFakeImage(el) {
  if (!el || !el.tagName || el.tagName.toLowerCase() !== 'input') return false;
  if (String(fakeAttr(el, 'type') || '').toLowerCase() !== 'file') return false;
  const accept = fakeAttr(el, 'accept').toLowerCase().trim();
  if (!accept) {
    // Aucun `accept` : on ne remplit que si le champ parle d'image. Sinon un
    // « déposez votre CV » recevrait un PNG.
    return /\b(avatar|photo|image|picture|portrait|logo|cover|banner|illustration|profil|visuel|vignette)\b/.test(
      fakeFieldHint(el)
    );
  }
  return accept
    .split(',')
    .map((part) => part.trim())
    .some((part) => part.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(part));
}

function detectFieldKind(el) {
  if (!el || !el.tagName) return 'text';
  const tag = el.tagName.toLowerCase();
  const type = String(fakeAttr(el, 'type') || el.type || 'text').toLowerCase().trim();

  if (type === 'password') return 'password';
  if (type === 'file') return acceptsFakeImage(el) ? 'imageFile' : 'file';
  if (type === 'checkbox') return 'boolean';
  if (type === 'radio') return 'choice';
  if (type === 'color') return 'color';

  // L'auteur de la page a déclaré le type : on le croit.
  const declared = fakeAutocompleteKind(el);
  const hint = fakeFieldHint(el);
  const guessed = fakeHintKind(hint);

  if (type === 'email') return 'email';
  if (type === 'tel') return 'phone';
  if (type === 'url') {
    // Un `<input type="url" name="avatarUrl">` attend une photo, pas un site.
    if (guessed === 'avatar' || guessed === 'image') return guessed;
    return declared === 'avatar' ? 'avatar' : 'url';
  }
  if (type === 'number' || type === 'range') {
    const kind = declared || guessed;
    return FAKE_NUMERIC_KINDS.has(kind) ? kind : 'number';
  }
  if (['date', 'datetime-local', 'month', 'week', 'time'].includes(type)) {
    // Une date de naissance doit tomber dans le passé, pas n'importe quand.
    return type === 'date' && (declared === 'birthdate' || guessed === 'birthdate')
      ? 'birthdate'
      : type;
  }

  if (declared) return declared;
  if (guessed) return guessed;

  if (tag === 'select') return 'choice';
  if (tag === 'textarea' || el.isContentEditable) return 'lorem';
  return 'text';
}

// --- Images de test -------------------------------------------------------
// Un seul service donnait toujours la même sorte d'image. On tire au hasard
// parmi plusieurs familles, pour que le remplissage ressemble à ce qu'on
// rencontre vraiment : des initiales, un avatar dessiné, un portrait de stock,
// un visage généré qui n'appartient à personne, un robot… Seule l'ADRESSE est
// insérée ; c'est la page qui décide de la charger.
//
// Quand les photos sont coupées dans les Réglages (`photos: off`), plus aucun
// service externe n'est appelé : l'image est DESSINÉE SUR PLACE et renvoyée en
// data: URI. Elle s'affiche donc même hors ligne — là où l'ancienne adresse
// d'exemple (example.com/avatar.png) ne montrait jamais rien.
const FAKE_AVATAR_DIRS = ['women', 'men'];
const FAKE_DICEBEAR_STYLES = [
  'lorelei', 'notionists', 'avataaars', 'personas', 'micah', 'open-peeps',
  'adventurer', 'miniavs', 'bottts', 'big-ears', 'fun-emoji', 'thumbs',
];
const FAKE_ROBOHASH_SETS = ['set1', 'set2', 'set3', 'set4'];

function fakePick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Grain aléatoire : il change à chaque appel, donc deux remplissages de suite
// ne donnent pas la même image (et le cache du navigateur ne s'en mêle pas).
function fakeSeed() {
  return Math.random().toString(36).slice(2, 10);
}

function fakeInitials(first, last) {
  const letters = `${first || ''} ${last || ''}`
    .trim()
    .split(/\s+/)
    .map((word) => word[0])
    .filter(Boolean);
  return (letters.join('') || 'OT').slice(0, 2).toUpperCase();
}

function fakeLocalImageUrl(label, { square = false } = {}) {
  const hue = Math.floor(Math.random() * 360);
  const width = square ? 512 : 1200;
  const height = square ? 512 : 800;
  const text = String(label || '').replace(/[<>&"]/g, '');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="hsl(${hue} 60% 46%)"/>` +
    `<text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="#ffffff" ` +
    `font-family="system-ui, sans-serif" font-size="${square ? 220 : 110}">${text}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// Photo de profil. Le nom déjà tiré pour le formulaire sert de graine : les
// initiales et l'avatar dessiné correspondent à la personne remplie.
function fakeAvatarUrl(first, last, external) {
  if (!external) return fakeLocalImageUrl(fakeInitials(first, last), { square: true });
  const name = encodeURIComponent(`${first || 'Orbit'} ${last || 'Test'}`.trim());
  const seed = fakeSeed();
  return fakePick([
    // Initiales sur fond coloré (ui-avatars) : les « lettres ».
    () => `https://ui-avatars.com/api/?name=${name}&size=512&background=random`,
    // Avatar dessiné, déterministe pour une graine donnée (DiceBear).
    () => `https://api.dicebear.com/10.x/${fakePick(FAKE_DICEBEAR_STYLES)}/svg?seed=${seed}`,
    // Portraits de stock (Random User Generator).
    () =>
      `https://randomuser.me/api/portraits/${fakePick(FAKE_AVATAR_DIRS)}/${Math.floor(
        Math.random() * 100
      )}.jpg`,
    () => `https://i.pravatar.cc/512?u=${seed}`,
    // Visage généré : cette personne n'existe pas.
    () => `https://thispersondoesnotexist.com/random-person.jpeg?${seed}`,
    // Robot, alien ou chat (Robohash).
    () => `https://robohash.org/${seed}?set=${fakePick(FAKE_ROBOHASH_SETS)}&size=512x512`,
  ])();
}

// Image quelconque (couverture, illustration, photo de produit).
function fakePictureUrl(external) {
  if (!external) return fakeLocalImageUrl('1200 × 800');
  const seed = fakeSeed();
  return fakePick([
    () => `https://picsum.photos/seed/${seed}/1200/800`,
    () => `https://placehold.co/1200x800?text=${encodeURIComponent('Image de test')}`,
    () => `https://dummyimage.com/1200x800/4f46e5/ffffff&text=${encodeURIComponent('Image de test')}`,
    () => `https://placecats.com/1200/800?${seed}`,
    () => `https://placedog.net/1200/800?random=${seed}`,
    () => `https://placebear.com/1200/800?${seed}`,
    () => `https://baconmockup.com/1200/800?${seed}`,
  ])();
}

// --- Valeurs personnalisées (Réglages) ------------------------------------
// Trois sources possibles pour un type de champ, dans cet ordre :
//   1. une LISTE de valeurs (`lists.city = ['Lyon', 'Nantes']`) → tirage au
//      hasard dedans, ce qui permet du contenu varié mais maîtrisé ;
//   2. une valeur unique (`city = 'Lyon'`, l'ancien format, toujours lu) ;
//   3. rien → les listes intégrées à Orbit décident.
// `source: 'builtin'` coupe 1 et 2 sans rien effacer : l'utilisateur garde ses
// listes enregistrées et revient aux valeurs intégrées en un clic.
function fakeCustomValues(config, kind) {
  if (!config || typeof config !== 'object' || !kind) return [];
  if (config.source === 'builtin') return [];
  const clean = (list) =>
    list.map((value) => String(value == null ? '' : value).trim()).filter(Boolean);

  const list = config.lists && config.lists[kind];
  if (Array.isArray(list)) {
    const values = clean(list);
    if (values.length) return values;
  } else if (typeof list === 'string') {
    // Une liste saisie dans une zone de texte : une valeur par ligne.
    const values = clean(list.split('\n'));
    if (values.length) return values;
  }

  // Ancien format : une valeur unique par type. Elle n'est PAS découpée en
  // lignes — le texte libre personnalisé est souvent un paragraphe.
  const single = config[kind];
  if (Array.isArray(single)) return clean(single);
  if (typeof single === 'string' && single.trim()) return [single.trim()];
  return [];
}

function fakeCustomValue(config, kind) {
  const values = fakeCustomValues(config, kind);
  if (!values.length) return null;
  return values[Math.floor(Math.random() * values.length)];
}
// --- fin bloc fake data partagé ---

async function fakeValueFor(kind) {
  // Valeur (ou liste) personnalisée définie dans les Réglages : elle prime,
  // sauf si l'utilisateur a choisi les valeurs intégrées (`source: builtin`).
  const custom = fakeCustomValue(fakeCustom, kind);
  if (custom !== null) return custom;
  const first = fakeCustomValue(fakeCustom, 'firstName') || frand(FAKE_FIRST);
  const last = fakeCustomValue(fakeCustom, 'lastName') || frand(FAKE_LAST);
  switch (kind) {
    case 'password': {
      const res = await ipcRenderer.invoke('credentials:generate', { length: 16, symbols: true });
      return (res && res.password) || 'Aa1!' + Math.random().toString(36).slice(2, 10);
    }
    case 'email':
      return `${fslug(first)}.${fslug(last)}@example.com`;
    case 'firstName':
      return first;
    case 'lastName':
      return last;
    case 'fullName':
      return `${first} ${last}`;
    case 'username':
      return `${fslug(first)}${frandInt(1000)}`;
    case 'phone':
      return `06${String(frandInt(1e8)).padStart(8, '0')}`;
    case 'avatar':
      return fakeAvatarUrl(first, last, fakePhotosEnabled());
    case 'image':
      return fakePictureUrl(fakePhotosEnabled());
    case 'gender':
      return frand(FAKE_GENDERS);
    case 'birthdate':
      return fakeBirthDate();
    case 'age':
      return String(18 + frandInt(53));
    case 'iban':
      return fakeIban();
    case 'creditCard':
      return fakeCardNumber();
    case 'cardExpiry':
      return futureExpiry();
    case 'cardCvc':
      return String(100 + frandInt(900));
    case 'city':
      return frand(FAKE_CITY);
    case 'zip':
      return String(10000 + frandInt(89999));
    case 'address':
      return frand(FAKE_STREET);
    case 'company':
      return frand(FAKE_COMPANY);
    case 'country':
      return frand(FAKE_COUNTRY);
    case 'region':
      return frand(FAKE_REGION);
    case 'jobTitle':
      return frand(FAKE_JOBS);
    case 'subject':
      return frand(FAKE_SUBJECTS);
    case 'url':
      return `https://${fslug(first)}-${fslug(last)}.example.com`;
    case 'number':
      return String(1 + frandInt(9999));
    case 'imageFile':
      return '';
    case 'date':
    case 'datetime-local':
    case 'month':
    case 'week':
    case 'time': {
      const date = new Date(Date.now() - frandInt(3e10));
      if (kind === 'month') return date.toISOString().slice(0, 7);
      if (kind === 'week') {
        const firstDay = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
        const week = Math.ceil(((date - firstDay) / 86400000 + firstDay.getUTCDay() + 1) / 7);
        return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
      }
      if (kind === 'time') {
        return `${String(frandInt(24)).padStart(2, '0')}:${String(frandInt(60)).padStart(2, '0')}`;
      }
      if (kind === 'datetime-local') {
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      }
      return date.toISOString().slice(0, 10);
    }
    case 'color':
      return `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0')}`;
    case 'lorem':
    case 'text':
    default:
      return loremText(kind === 'lorem' ? 3 : 1, kind === 'lorem' ? 6 : 3);
  }
}

const FAKE_TYPES = new Set([
  'text', 'email', 'tel', 'url', 'number', 'search', 'password', 'date',
  'datetime-local', 'month', 'week', 'time', 'range', 'color', 'checkbox',
  'radio', ''
]);
function isFillable(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') {
    return reallyVisible(el) && !el.disabled && !el.readOnly;
  }
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
    return reallyVisible(el) && el.getAttribute('aria-readonly') !== 'true';
  }
  if (tag !== 'input') return false;
  const t = (el.getAttribute('type') || 'text').toLowerCase();
  if (t === 'file') return acceptsFakeImage(el) && !el.disabled && reallyVisible(el);
  if (['hidden', 'submit', 'reset', 'button', 'image'].includes(t)) return false;
  if (!FAKE_TYPES.has(t)) return false;
  if (el.readOnly || el.disabled) return false;
  return reallyVisible(el);
}

// ---------------------------------------------------------------------------
// Image de test pour un <input type="file">.
// Dessinée LOCALEMENT dans un <canvas> (aucune requête réseau), puis injectée
// comme un vrai fichier via DataTransfer : les aperçus, les contrôles de type
// et les envois multipart la voient exactement comme un fichier choisi à la
// main. Avatar (carré, tête + épaules) ou image générique (paysage) selon le
// champ.
// ---------------------------------------------------------------------------
function fakeImageCanvas(el) {
  const square = /avatar|profile|portrait|photo|headshot|profil/i.test(
    [el.name, el.id, el.getAttribute('accept'), el.closest('label')?.textContent]
      .filter(Boolean)
      .join(' ')
  );
  const width = square ? 512 : 1200;
  const height = square ? 512 : 800;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const hue = frandInt(360);
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, `hsl(${hue} 62% 52%)`);
  gradient.addColorStop(1, `hsl(${(hue + 48) % 360} 58% 32%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  if (square) {
    // Silhouette simple : tête + épaules, lisible en vignette.
    ctx.beginPath();
    ctx.arc(width / 2, height * 0.38, width * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(width / 2, height * 0.95, width * 0.34, height * 0.34, 0, Math.PI, 0);
    ctx.fill();
  } else {
    // Paysage abstrait : collines + soleil.
    ctx.beginPath();
    ctx.arc(width * 0.76, height * 0.28, width * 0.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(width * 0.3, height * 1.05, width * 0.55, height * 0.42, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.ellipse(width * 0.8, height * 1.1, width * 0.5, height * 0.36, 0, Math.PI, 0);
    ctx.fill();
  }
  return { canvas, square };
}

function fakeImageBlob(el) {
  const drawn = fakeImageCanvas(el);
  if (!drawn) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      drawn.canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

async function fillFakeImageFile(el) {
  const blob = await fakeImageBlob(el);
  if (!blob || typeof DataTransfer !== 'function') return false;
  try {
    const file = new File([blob], 'orbit-test.png', { type: 'image/png', lastModified: Date.now() });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    el.files = transfer.files;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch (err) {
    console.error('[orbit] image de test impossible:', err);
    return false;
  }
}

function isFakeLoginField(el) {
  if (el?.tagName?.toLowerCase() !== 'input') return false;
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (!['text', 'email', 'password', ''].includes(type)) return false;
  if (/\b(?:username|current-password)\b/i.test(el.autocomplete || '')) return true;
  const form = el.form || el.closest('form');
  const loginScope = form || el.closest('dialog, [role="dialog"]');
  if (!loginScope) return false;
  const passwords = Array.from(loginScope.querySelectorAll('input[type="password"]')).filter(reallyVisible);
  return passwords.length === 1 && !/\bnew-password\b/i.test(passwords[0].autocomplete || '');
}

function focusedFakeField(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  return path.find((node) => isFillable(node)) || document.activeElement;
}

async function fillFakeElement(el) {
  const tag = el.tagName?.toLowerCase();
  const type = (el.getAttribute('type') || el.type || 'text').toLowerCase();
  if (type === 'file') {
    await fillFakeImageFile(el);
    return;
  }
  if (tag === 'select') {
    const options = Array.from(el.options || []).filter(
      (option) => !option.disabled && !option.hidden && option.value.trim()
    );
    if (!options.length) return;
    if (el.multiple) {
      const count = 1 + frandInt(options.length);
      const selected = new Set(options.sort(() => Math.random() - 0.5).slice(0, count));
      for (const option of el.options) option.selected = selected.has(option);
    } else {
      el.value = frand(options).value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (type === 'checkbox') {
    el.checked = Math.random() >= 0.5;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (type === 'radio') {
    const group = el.name
      ? Array.from((el.form || document).querySelectorAll('input[type="radio"]')).filter(
          (radio) => radio.name === el.name && !radio.disabled && reallyVisible(radio)
        )
      : [el];
    const selected = frand(group.length ? group : [el]);
    for (const radio of group) radio.checked = radio === selected;
    selected.dispatchEvent(new Event('input', { bubbles: true }));
    selected.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const kind = detectFieldKind(el);
  if (type === 'range') {
    const min = el.min !== '' && Number.isFinite(Number(el.min)) ? Number(el.min) : 0;
    const max = el.max !== '' && Number.isFinite(Number(el.max)) ? Number(el.max) : 100;
    const step = Number(el.step) > 0 ? Number(el.step) : 1;
    const steps = Math.max(0, Math.floor((Math.max(min, max) - min) / step));
    setValue(el, String(min + frandInt(steps + 1) * step));
  } else {
    setValue(el, await fakeValueFor(kind));
  }
}

function fieldsInFakeScope(scope) {
  const fields = new Set(scope.elements ? Array.from(scope.elements) : []);
  const walk = (root) => {
    root.querySelectorAll?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]').forEach(
      (el) => fields.add(el)
    );
    root.querySelectorAll?.('*').forEach((el) => {
      if (el.shadowRoot) walk(el.shadowRoot);
    });
  };
  walk(scope);
  return Array.from(fields);
}

async function fillFocusedFakeForm(active) {
  const scope = active?.form || active?.closest?.('form, dialog, [role="dialog"]');
  if (!scope) return 0;
  const candidates = fieldsInFakeScope(scope);
  if (!candidates.includes(active)) candidates.push(active);
  const fields = candidates.filter((field) => isFillable(field) && !isFakeLoginField(field));
  if (!fields.length) return 0;

  const passwordFields = fields.filter(
    (field) =>
      field.tagName?.toLowerCase() === 'input' &&
      (field.getAttribute('type') || '').toLowerCase() === 'password'
  );
  if (passwordFields.length) {
    const password = await fakeValueFor('password');
    for (const field of passwordFields) {
      setValue(field, password);
      highlight(field);
    }
  }

  const seenRadioGroups = new Map();
  let filled = passwordFields.length;
  for (const field of fields) {
    if (passwordFields.includes(field)) continue;
    if ((field.getAttribute('type') || '').toLowerCase() === 'radio') {
      const owner = field.form || scope;
      const name = field.name || field;
      let names = seenRadioGroups.get(owner);
      if (!names) {
        names = new Set();
        seenRadioGroups.set(owner, names);
      }
      if (names.has(name)) continue;
      names.add(name);
    }
    await fillFakeElement(field);
    highlight(field);
    filled += 1;
  }
  return filled;
}

let fakeBtn = null;
let fakeTimer = null;
function removeFakeBtn() {
  if (fakeBtn) {
    fakeBtn.remove();
    fakeBtn = null;
  }
  clearTimeout(fakeTimer);
}
function positionFakeBtn(anchor) {
  if (!fakeBtn || !anchor) return;
  try {
    const r = anchor.getBoundingClientRect();
    let left = r.right + 5;
    if (left + 30 > window.innerWidth) left = Math.max(4, r.left - 31);
    const baseTop = r.top + r.height / 2 - 13;
    // Sous le 🔑 si présent (champ de connexion), sinon centré à droite du champ.
    fakeBtn.style.left = left + 'px';
    fakeBtn.style.top = Math.max(4, keyBtn ? baseTop + 29 : baseTop) + 'px';
  } catch {
    /* ignore */
  }
}
function showFakeBtn(anchor) {
  removeFakeBtn();
  fakeBtn = document.createElement('button');
  fakeBtn.textContent = '🎲';
  // Pas de `title` : l'infobulle native s'affichait sous le bouton et
  // recouvrait le champ voisin, notamment sur les selects et les recherches.
  fakeBtn.setAttribute('aria-label', 'Remplir avec des données de test (Alt+F)');
  Object.assign(fakeBtn.style, {
    position: 'fixed',
    zIndex: '2147483647',
    width: '26px',
    height: '26px',
    padding: '0',
    border: 'none',
    borderRadius: '7px',
    background: '#0ea5e9',
    cursor: 'pointer',
    fontSize: '14px',
    lineHeight: '26px',
    textAlign: 'center',
    boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
    display: 'block',
  });
  // mousedown preventDefault : ne pas voler le focus du champ avant de le remplir.
  fakeBtn.addEventListener('mousedown', (e) => e.preventDefault());
  fakeBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const button = fakeBtn;
    const anchorField = button?._anchor || anchor;
    if (isFakeLoginField(anchorField)) return;
    const kind = detectFieldKind(anchorField);
    if (kind === 'password') {
      if (fakeExtPresent()) return; // l'extension (modale modifiable) s'en charge
      offerGenerator(anchorField, true); // panneau : voir/modifier avant d'utiliser
      return;
    }
    try {
      await fillFakeElement(anchorField);
      highlight(anchorField);
    } catch (err) {
      console.error('[orbit] remplissage fake data impossible:', err);
    }
  });
  document.body.appendChild(fakeBtn);
  positionFakeBtn(anchor);
  const onScroll = () => positionFakeBtn(anchor);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  fakeTimer = setTimeout(() => {
    removeFakeBtn();
    document.removeEventListener('scroll', onScroll, { capture: true });
  }, 8000);
}

// Le 🎲 est décidé APRÈS la tâche en cours, une seule fois : une page qui
// donne et retire le focus par script (listes, éditeurs) ne paie plus une
// mesure de visibilité à chaque fois. Pour une personne, le délai est nul.
let fakeFocusTimer = null;
let fakeFocusTarget = null;
document.addEventListener(
  'focusin',
  (e) => {
    if (!fakeDataEnabled) return;
    fakeFocusTarget = e.target;
    if (fakeFocusTimer) return;
    fakeFocusTimer = setTimeout(() => {
      fakeFocusTimer = null;
      const target = fakeFocusTarget;
      fakeFocusTarget = null;
      // Le focus est déjà parti ailleurs : rien à proposer.
      if (!target || document.activeElement !== target) return;
      if (fakeExtPresent()) return; // l'extension pose son propre 🎲
      if (isFillable(target) && !isFakeLoginField(target)) showFakeBtn(target);
      else removeFakeBtn();
    }, 0);
  },
  true
);
document.addEventListener('keydown', async (e) => {
  if (!e.altKey || !['f', 'F'].includes(e.key)) return;
  const active = focusedFakeField(e);
  if (
    !fakeDataEnabled ||
    fakeExtPresent() ||
    !isFillable(active) ||
    (!e.shiftKey && isFakeLoginField(active))
  ) return;
  e.preventDefault();
  e.stopPropagation();
  removeFakeBtn();
  if (e.shiftKey) {
    try {
      const count = await fillFocusedFakeForm(active);
      showFakeInfo(
        count
          ? `${count} champ(s) rempli(s) dans le formulaire actif (\u{1F5D1}\u{FE0F} Alt+Maj+F)`
          : 'Aucun champ remplissable dans le formulaire actif'
      );
    } catch (err) {
      console.error('[orbit] remplissage du formulaire fake data impossible:', err);
    }
    return;
  }
  const kind = detectFieldKind(active);
  if (kind === 'password') {
    offerGenerator(active, true);
    return;
  }
  try {
    await fillFakeElement(active);
    highlight(active);
  } catch (err) {
    console.error('[orbit] remplissage fake data impossible:', err);
  }
});
document.addEventListener(
  'focusout',
  () => {
    setTimeout(() => {
      if (!isFillable(document.activeElement) || isFakeLoginField(document.activeElement)) {
        removeFakeBtn();
      }
    }, 200);
  },
  true
);
