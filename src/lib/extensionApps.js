// ---------------------------------------------------------------------------
// Apps d'extension — LOGIQUE PURE, partagée par le processus principal
// (electron/extension-apps.js) et l'interface. Aucune dépendance.
//
// Une extension peut porter une APP complète : sa page (`orbit.app.page`) est
// affichée par Orbit dans sa zone de contenu, et tout son code — interface,
// logique, lecteur — voyage DANS le ZIP. Orbit ne fournit que des outils
// génériques, accordés selon ce que le manifeste demande :
//
//   "orbit": {
//     "app": { "id": "onda", "page": "app.html", "title": "Onda",
//              "background": true, "color": "#0ea5e9" },
//     "permissions": ["net", "media", "files", "folders", "dialog",
//                     "notify", "tts", "focus"],
//     "contributes": {
//       "commands": [{ "id": "matinale", "title": "…", "palette": true,
//                      "automation": true, "context": ["link", "page"] }],
//       "tools": [{ "name": "onda", "description": "…", "parameters": {…} }]
//     }
//   }
//
// Conséquence voulue : corriger ou enrichir une app ne demande qu'un push de
// son ZIP — pas une nouvelle version d'Orbit. Il n'en faut une que pour un
// NOUVEL outil générique.
// ---------------------------------------------------------------------------

// Outils que l'hôte sait prêter. `app` et `data` sont toujours accordés : une
// app sans eux ne pourrait ni s'annoncer ni retenir quoi que ce soit.
export const APP_PERMISSIONS = [
  'net', 'media', 'files', 'folders', 'dialog', 'notify', 'tts', 'focus',
  // Capacités qui donnent accès à des canaux EXISTANTS d'Orbit (voir
  // IPC_PERMISSIONS) : l'app réutilise le code déjà éprouvé du processus
  // principal (bibliothèque de notes, pilotes SQL, adb…) au lieu de le copier.
  'notes', 'documents', 'database', 'api', 'phone',
  // « Ne pas déranger » et mode concentration d'Orbit (lire, changer).
  'dnd',
  // Surface flottante au-dessus de la fenêtre d'Orbit (`orbit.app.overlay`).
  'overlay',
  // Commander une AUTRE app, mais seulement ses commandes déclarées `external`.
  'apps',
];
// Ce que chaque permission permet, dit à l'utilisateur avant l'installation.
export const PERMISSION_LABELS = {
  net: 'Se connecter à n’importe quel site',
  media: 'Lire les listes de chaînes et de playlists',
  files: 'Télécharger des fichiers dans son dossier',
  folders: 'Lire les dossiers que vous choisirez',
  dialog: 'Ouvrir et enregistrer les fichiers que vous choisirez',
  notify: 'Afficher des notifications',
  tts: 'Parler avec les voix d’Orbit',
  focus: 'Lire et changer l’état de concentration',
  notes: 'Lire et modifier vos notes',
  documents: 'Exporter et imprimer des documents',
  database: 'Se connecter à vos bases de données',
  api: 'Envoyer des requêtes HTTP',
  phone: 'Contrôler votre téléphone Android connecté',
  dnd: 'Activer ou couper « Ne pas déranger »',
  overlay: 'S’afficher par-dessus la fenêtre d’Orbit',
  apps: 'Commander d’autres extensions',
};

const manifestPermissions = (manifest) =>
  (Array.isArray(manifest?.orbit?.permissions) ? manifest.orbit.permissions : []).filter((p) => APP_PERMISSIONS.includes(p));

// Accès demandés par `next` que `previous` (version installée) n'avait pas.
export function newPermissions(next, previous = null) {
  const had = new Set(manifestPermissions(previous));
  return [...new Set(manifestPermissions(next))].filter((p) => !had.has(p));
}
export const ALWAYS_GRANTED = ['app', 'data', 'ipc'];

export function extensionIdFromUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'chrome-extension:' ? url.hostname || null : null;
  } catch {
    return null;
  }
}

// Canaux d'Orbit qu'une permission ouvre à l'app : `invoke` (appels) et
// `events` (messages qu'Orbit envoie à son interface, relayés à l'app). Une
// liste NOMINATIVE : une permission n'ouvre jamais un préfixe entier.
export const IPC_PERMISSIONS = {
  notes: { invoke: ['notes:call'], events: [] },
  documents: { invoke: ['documents:saveAs', 'documents:exportPdf', 'documents:print'], events: [] },
  database: {
    invoke: ['db:driverStatus', 'db:list', 'db:save', 'db:remove', 'db:test', 'db:connect', 'db:disconnect', 'db:tables', 'db:schema', 'db:columns', 'db:query', 'db:browse', 'db:update', 'db:insert', 'db:delete', 'db:analyze', 'db:pickSqlite', 'devfiles:open', 'devfiles:pick', 'devfiles:save'],
    events: [],
  },
  api: { invoke: ['api:send', 'api:cancel', 'devfiles:open', 'devfiles:pick', 'devfiles:save'], events: [] },
  phone: {
    invoke: ['phone:appSession', 'phone:calendar', 'phone:callLog', 'phone:cancelDrag', 'phone:clearCache', 'phone:connect', 'phone:disconnect', 'phone:discoverWireless', 'phone:dismissNotification', 'phone:dismissNotifications', 'phone:engineStatus', 'phone:expandShade', 'phone:foreground', 'phone:forgetWireless', 'phone:getIcon', 'phone:getSettings', 'phone:installEngine', 'phone:key', 'phone:launch', 'phone:listApps', 'phone:listDir', 'phone:media', 'phone:mediaKey', 'phone:notifications', 'phone:openFile', 'phone:openSettings', 'phone:openUrl', 'phone:pair', 'phone:placeCall', 'phone:prefetch', 'phone:pullFiles', 'phone:pushDropped', 'phone:qrCancel', 'phone:qrStart', 'phone:qrWait', 'phone:refreshDevices', 'phone:screen', 'phone:sendFiles', 'phone:setDnd', 'phone:setRadio', 'phone:setRingerMode', 'phone:setSettings', 'phone:showReceived', 'phone:startApp', 'phone:startDrag', 'phone:startMirror', 'phone:status', 'phone:stopApp', 'phone:stopMirror', 'phone:storage', 'phone:swipe', 'phone:switchToWireless', 'phone:tap', 'phone:text'],
    events: ['phone:engine-progress', 'phone:file-synced', 'phone:mirror-stopped', 'phone:notifications', 'phone:open-request'],
  },
};

// Données qu'une app gardait, AVANT d'être une app d'extension, dans le
// stockage de l'interface d'Orbit : relues une seule fois à son premier
// lancement (`app.legacyStorage`). Liste fermée, par app.
export const LEGACY_STORAGE = {
  api: ['orbit-api-client'],
  database: ['orbit-db-ui'],
  airfocus: [
    'orbit-airfocus-host-v1',
    'orbit-airfocus:airFocus.config',
    'orbit-airfocus:airFocus.stats',
    'orbit-airfocus:airFocus.usage',
    'orbit-airfocus:airFocus.play',
  ],
};

export function allowedChannel(app, channel, kind = 'invoke') {
  const name = String(channel || '');
  return (app?.permissions || []).some((p) => IPC_PERMISSIONS[p]?.[kind]?.includes(name));
}

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const CMD_ID = /^[A-Za-z][\w-]{0,39}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const CONTEXTS = ['link', 'page'];

const text = (v, max) =>
  Array.from(String(v ?? ''), (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('').trim().slice(0, max);

// Chemin relatif sûr dans le ZIP : pas de remontée, pas d'adresse absolue.
function safePage(v) {
  const s = String(v || '').trim();
  if (!s || s.length > 120 || s.startsWith('/') || s.includes('\\') || s.includes('..') || /^[a-z]+:/i.test(s)) return null;
  return /^[\w./-]+\.html?$/i.test(s) ? s : null;
}

function normalizeCommand(raw) {
  if (!raw || typeof raw !== 'object' || !CMD_ID.test(String(raw.id || ''))) return null;
  const title = text(raw.title, 80);
  if (!title) return null;
  const palette = raw.palette === 'page' ? 'page' : raw.palette === true;
  return {
    id: raw.id,
    title,
    subtitle: text(raw.subtitle, 140),
    keywords: Array.isArray(raw.keywords) ? raw.keywords.map((k) => text(k, 40)).filter(Boolean).slice(0, 20) : [],
    // Palette : true = commande simple ; 'page' = s'applique à la page affichée.
    palette,
    automation: raw.automation === true,
    context: Array.isArray(raw.context) ? raw.context.filter((c) => CONTEXTS.includes(c)) : [],
    // La commande montre l'app (sinon elle travaille en arrière-plan).
    open: raw.open === true,
    // Appelable par une autre app (permission `apps`) : l'auteur de l'app doit
    // l'avoir voulu, une commande ordinaire reste hors de portée.
    external: raw.external === true,
    // Raccourci Alt+<lettre> (⌘ sur macOS), s'il n'est pas déjà pris.
    key: /^[a-z]$/.test(String(raw.key || '')) ? raw.key : null,
    // Rôle reconnu par Orbit : 'break' = une pause proposée par le coach d'usage.
    provides: ['break'].includes(raw.provides) ? raw.provides : null,
  };
}

function normalizeTool(raw) {
  if (!raw || typeof raw !== 'object' || !TOOL_NAME.test(String(raw.name || ''))) return null;
  const description = text(raw.description, 1200);
  const parameters = raw.parameters;
  if (!description || !parameters || parameters.type !== 'object') return null;
  // Le schéma passe par JSON : ni fonction ni référence cyclique.
  let schema;
  try {
    schema = JSON.parse(JSON.stringify(parameters));
  } catch {
    return null;
  }
  if (JSON.stringify(schema).length > 8000) return null;
  return { name: raw.name, description, parameters: schema };
}

// Manifeste → description de l'app, ou null si l'extension n'en porte pas.
export function parseAppManifest(manifest) {
  const orbit = manifest?.orbit;
  const app = orbit?.app;
  if (!app || typeof app !== 'object' || !ID.test(String(app.id || ''))) return null;
  // Une app a une page (affichée dans la zone de contenu), une surface
  // flottante, ou les deux.
  const page = safePage(app.page);
  const perms = Array.isArray(orbit.permissions) ? orbit.permissions.filter((p) => APP_PERMISSIONS.includes(p)) : [];
  const overlay = safePage(app.overlay);
  if (!page && !(overlay && perms.includes('overlay'))) return null;
  const contributes = orbit.contributes && typeof orbit.contributes === 'object' ? orbit.contributes : {};
  const commands = (Array.isArray(contributes.commands) ? contributes.commands : [])
    .map(normalizeCommand)
    .filter(Boolean)
    .slice(0, 30);
  const tools = (Array.isArray(contributes.tools) ? contributes.tools : [])
    .map(normalizeTool)
    .filter(Boolean)
    .slice(0, 4);
  return {
    id: app.id,
    title: text(app.title || manifest.name, 60) || app.id,
    page,
    // Surface flottante : une seconde page, transparente, posée par Orbit
    // au-dessus de sa fenêtre (dock, bandeau d'appel…). Les clics la
    // traversent, sauf sur les zones qu'elle déclare (`app.overlayHits`).
    // La surface flottante exige sa permission : elle se pose au-dessus de
    // l'interface d'Orbit.
    overlay: overlay && perms.includes('overlay') ? overlay : null,
    // Clic sur l'icône de l'extension : afficher la page, ou envoyer la
    // commande `launch` (Air Focus : ouvrir son panneau flottant).
    launch: app.launch === 'command' || !page ? 'command' : 'page',
    background: app.background === true,
    color: COLOR.test(String(app.color || '')) ? app.color : '#6366f1',
    permissions: [...new Set(perms)],
    commands,
    tools,
    // Recherche dans la palette (Alt+K) : Orbit envoie `search` { query },
    // l'app répond { items: [{ id, title, subtitle }] } ; choisir un résultat
    // envoie `openItem` { id }.
    search: contributes.search === true,
    // Fichiers que l'app sait ouvrir (Orbit lui passe ceux qu'on y ouvre).
    files: (Array.isArray(contributes.files) ? contributes.files : [])
      .map((f) => ({
        extensions: (Array.isArray(f?.extensions) ? f.extensions : []).map((e) => String(e).toLowerCase()).filter((e) => /^[a-z0-9]{1,10}$/.test(e)).slice(0, 12),
        kind: /^[a-z][a-z0-9-]{0,20}$/.test(String(f?.kind || '')) ? f.kind : 'file',
        text: f?.text !== false,
      }))
      .filter((f) => f.extensions.length)
      .slice(0, 6),
  };
}

// L'app qui ouvre ce fichier, d'après son extension : { app, kind, text } ou null.
export function appForFile(apps, filePath) {
  const ext = String(filePath || '').split(/[\\/]/).pop().split('.').slice(1).pop()?.toLowerCase() || '';
  if (!ext) return null;
  for (const app of apps || []) {
    const f = (app.files || []).find((x) => x.extensions.includes(ext));
    if (f) return { app, kind: f.kind, text: f.text };
  }
  return null;
}

// Résultats de recherche renvoyés par une app : nettoyés et plafonnés.
export function normalizeSearchItems(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((i) => (i && /^[\w.:@-]{1,120}$/.test(String(i.id || '')) && text(i.title, 120) ? { id: String(i.id), title: text(i.title, 120), subtitle: text(i.subtitle, 160) } : null))
    .filter(Boolean)
    .slice(0, 8);
}

export function hasPermission(app, cap) {
  return ALWAYS_GRANTED.includes(cap) || Boolean(app?.permissions?.includes(cap));
}

// Nom de fichier proposé par une app : un seul segment, caractères sûrs.
export function safeFileName(name) {
  const s = String(name || '').trim();
  if (!s || s.length > 120 || s === '.' || s === '..' || s.startsWith('.')) return null;
  return /^[\w.-]+$/.test(s) ? s : null;
}

// Chemin relatif DANS un dossier accordé : segments sûrs, sans remontée.
export function safeRelPath(rel) {
  const parts = String(rel || '').split('/').filter(Boolean);
  if (!parts.length || parts.length > 8) return null;
  for (const p of parts) if (p === '.' || p === '..' || p.includes('\\') || p.length > 255) return null;
  return parts.join('/');
}

// En-tête Range → { start, end } ou null (pas de plage) ou 'invalid'.
export function parseRange(header, size) {
  const m = /bytes=(\d*)-(\d*)/.exec(String(header || ''));
  if (!m) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2] || 0));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

// Choix de voix d'une app, validé : `lang` réduit à sa langue (« en-US » →
// « en »), `voice` au format d'un identifiant de voix (« modèle » ou
// « modèle#n »). `lang: 'auto'` (Orbit ≥ 1.28.0) : Orbit reconnaît la
// langue du texte. Tout le reste est ignoré.
export function voiceChoice({ lang, voice } = {}) {
  const raw = String(lang || '').trim().slice(0, 35).toLowerCase();
  const l = /^([a-z]{2,3})(?:[-_][A-Za-z0-9]{2,8})*$/.exec(raw);
  const v = String(voice || '').trim();
  return {
    lang: raw === 'auto' ? 'auto' : l ? l[1] : '',
    voice: /^[A-Za-z0-9][\w.-]{0,119}(?:#\d{1,4})?$/.test(v) ? v : '',
  };
}

export const AUDIO_TYPES = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm',
};
// Fichiers qu'une app peut écrire elle-même (files.write) : de l'audio, rien
// d'exécutable. 60 Mo au plus par fichier.
export const WRITABLE_EXTENSIONS = ['wav', 'mp3', 'm4a', 'ogg', 'opus', 'webm', 'flac'];
export const MAX_WRITE_BYTES = 60 * 1024 * 1024;
export function writableName(name, ext) {
  const e = String(ext || '').toLowerCase();
  if (!WRITABLE_EXTENSIONS.includes(e)) return null;
  const base = safeFileName(name);
  return base && !base.includes('.') ? `${base}.${e}` : null;
}

export const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
export const AUDIO_FILE = /\.(mp3|m4a|mp4|aac|ogg|oga|opus|wav|flac|webm)$/i;

// Extension d'un fichier audio d'après son adresse, sinon son type MIME.
export function audioExtFrom(url, type = '') {
  const m = String(url).split(/[?#]/)[0].match(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i);
  if (m) return m[1].toLowerCase();
  if (/mpeg/.test(type)) return 'mp3';
  if (/aac|mp4|m4a/.test(type)) return 'm4a';
  if (/ogg|opus/.test(type)) return 'ogg';
  if (/webm/.test(type)) return 'webm';
  if (/wav/.test(type)) return 'wav';
  if (/flac/.test(type)) return 'flac';
  return 'mp3';
}

// Sortie de `ffmpeg -af silencedetect,volumedetect -f null -` → durée, volume
// moyen, silences [[début, fin], …].
export function parseAudioAnalysis(stderr) {
  const out = { duration: 0, meanDb: null, silences: [] };
  const s = String(stderr || '');
  const dur = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (dur) out.duration = +dur[1] * 3600 + +dur[2] * 60 + +dur[3];
  const mean = s.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
  if (mean) out.meanDb = Number(mean[1]);
  let start = null;
  for (const line of s.split(/\r?\n/)) {
    const a = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (a) start = Math.max(0, Number(a[1]));
    const b = line.match(/silence_end:\s*(\d+(?:\.\d+)?)/);
    if (b && start !== null) {
      out.silences.push([start, Number(b[1])]);
      start = null;
    }
  }
  out.silences = out.silences.filter(([a, b]) => b - a >= 1.2).slice(0, 2000);
  return out;
}

// Liste .m3u / .pls d'une webradio → première adresse de flux.
export function firstPlaylistUrl(body) {
  for (const line of String(body || '').split(/\r?\n/)) {
    const v = line.replace(/^File\d+=/i, '').trim();
    if (/^https?:\/\//i.test(v)) return v;
  }
  return null;
}

// Statut affiché par Orbit pour une app (mini-lecteur quand l'app est cachée).
export function normalizeStatus(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title, 120);
  if (!title) return null;
  return {
    title,
    subtitle: text(raw.subtitle, 160),
    playing: raw.playing === true,
    progress: Number.isFinite(raw.progress) ? Math.min(1, Math.max(0, raw.progress)) : null,
    actions: normalizeActions(raw.actions),
  };
}

// Carte affichée par Orbit (« C'est l'heure », question d'enchaînement…).
export function normalizePrompt(raw) {
  if (!raw || typeof raw !== 'object' || !CMD_ID.test(String(raw.id || ''))) return null;
  const title = text(raw.title, 120);
  if (!title) return null;
  return { id: raw.id, title, body: text(raw.body, 300), actions: normalizeActions(raw.actions), timeout: Math.min(3600, Math.max(0, Number(raw.timeout) || 0)) };
}

const ICONS = ['play', 'pause', 'stop', 'next', 'open', 'close', 'music', 'check', 'x'];
function normalizeActions(list) {
  return (Array.isArray(list) ? list : [])
    .map((a) => (a && CMD_ID.test(String(a.id || '')) ? { id: a.id, label: text(a.label, 40), icon: ICONS.includes(a.icon) ? a.icon : null, primary: a.primary === true } : null))
    .filter((a) => a && (a.label || a.icon))
    .slice(0, 5);
}

// Zones cliquables d'une surface flottante : rectangles entiers, plafonnés.
export function normalizeHits(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((r) => (r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0 ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } : null))
    .filter(Boolean)
    .slice(0, 20);
}

// Une surface qui réclame plus de 60 % de la fenêtre n'est pas un widget : on
// lui refuse la souris (elle pourrait se faire passer pour Orbit).
export function hitsAllowed(hits, width, height) {
  const area = (hits || []).reduce((t, r) => t + r.w * r.h, 0);
  return width > 0 && height > 0 && area <= width * height * 0.6;
}

export const pointInHits = (hits, x, y) => (hits || []).some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);

// Flux de notifications publié par une app dans la cloche d'Orbit
// (notifications du téléphone…). Les actions reviennent à l'app en commandes :
// feedOpen { id }, feedDismiss { id }, feedClear, feedMore.
export function normalizeFeed(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .map((i) => {
      const id = text(i?.id, 200);
      const title = text(i?.title, 140);
      return id && title ? { id, title, body: text(i.body, 280) } : null;
    })
    .filter(Boolean)
    .slice(0, 60);
  return {
    title: text(raw.title, 60),
    empty: text(raw.empty, 140),
    items,
    clear: raw.clear === true,
    more: text(raw.more, 60), // libellé d'une action en plus (« Ouvrir le volet »)
  };
}
