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
export const APP_PERMISSIONS = ['net', 'media', 'files', 'folders', 'dialog', 'notify', 'tts', 'focus'];
export const ALWAYS_GRANTED = ['app', 'data'];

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
  const page = safePage(app.page);
  if (!page) return null;
  const perms = Array.isArray(orbit.permissions) ? orbit.permissions.filter((p) => APP_PERMISSIONS.includes(p)) : [];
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
    background: app.background === true,
    color: COLOR.test(String(app.color || '')) ? app.color : '#6366f1',
    permissions: [...new Set(perms)],
    commands,
    tools,
  };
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

export const AUDIO_TYPES = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm',
};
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
