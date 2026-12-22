// ---------------------------------------------------------------------------
// Mémoire d'Onda : un seul objet, enregistré par Orbit dans le dossier de
// l'app (<userData>/extension-data/onda/data.json) — il part avec
// l'extension quand on la désinstalle.
// ---------------------------------------------------------------------------
import { call } from './host.js';
import { normalizeShow, normalizeSettings, emptyMemory, voiceParams, voiceFor } from './lib.js';

export const MAX_SHOWS = 80;
export const MAX_EPISODES = 400;

export const state = {
  shows: [],
  episodes: [],
  settings: normalizeSettings(null),
  memory: {}, // showId → { played, cursor, last }
  notified: {}, // clé de passage → horodatage
  missed: [],
  watch: {}, // showId → { at, foundDay, error }
  checks: {}, // clé de passage → { status, title, reason, at }
  week: null, // { at, rows: { clé: { status, titles, reason } } }
  images: {}, // showId → pochette (https)
  banned: {}, // showId → clés de morceaux à ne plus jamais jouer
  renewals: {}, // showId → { at, step } : dernier renouvellement de la réserve
  lastCheck: 0,
  lastEvening: '',
};

const listeners = new Set();
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// Voix d'Onda → paramètres de l'outil `tts` d'Orbit (`lang`, `voice`).
// `usage` : 'matinale', 'announce', 'jingle' (voix propre à l'usage, si
// choisie) ; `own` : la voix d'une source « Voix ».
export const voiceArgs = (usage = '', own = null) => voiceParams(usage ? voiceFor(state.settings, usage, own) : state.settings.voice);

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 400);
}

export async function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  // Les passages notifiés de plus de 3 jours ne servent plus.
  const limit = Date.now() - 3 * 86400000;
  for (const [k, at] of Object.entries(state.notified)) if (at < limit) delete state.notified[k];
  for (const [k, c] of Object.entries(state.checks)) if ((c.at || 0) < limit) delete state.checks[k];
  const { week: _week, ...persisted } = state;
  await call('data', 'write', { data: { version: 2, ...persisted } });
}

// Une modification : on enregistre et on prévient l'interface.
export function changed() {
  save();
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      console.error('[onda]', err);
    }
  }
}

let seq = 0;
export const newId = (p) => `${p}${Date.now().toString(36)}${(seq += 1).toString(36)}`;

// Onda 1 (intégrée à Orbit) gardait un chemin absolu ; Onda 2 un nom de
// fichier dans son dossier.
function migrateEpisode(e) {
  if (e.src) return e;
  const file = typeof e.file === 'string' && e.file ? e.file.split(/[\\/]/).pop() : '';
  const { file: _old, guid, ...rest } = e;
  return { ...rest, key: e.key || guid || e.url || e.id, occ: e.occ || e.occurrence || null, src: file ? { type: 'file', file } : null };
}

export async function load() {
  const res = await call('data', 'read');
  const raw = res?.ok && res.data && typeof res.data === 'object' ? res.data : null;
  if (!raw) return false;
  state.shows = (raw.shows || []).map((s) => normalizeShow(s, () => newId('s'))).filter(Boolean).slice(0, MAX_SHOWS);
  state.episodes = (Array.isArray(raw.episodes) ? raw.episodes : []).filter((e) => e && e.id).map(migrateEpisode).slice(0, MAX_EPISODES);
  state.settings = normalizeSettings(raw.settings);
  state.memory = raw.memory && typeof raw.memory === 'object' ? raw.memory : {};
  // Onda 1 : « déjà vus » par émission.
  if (raw.seen && typeof raw.seen === 'object') {
    for (const [id, keys] of Object.entries(raw.seen)) if (!state.memory[id] && Array.isArray(keys)) state.memory[id] = { ...emptyMemory(), played: keys.slice(0, 500) };
  }
  state.notified = raw.notified && typeof raw.notified === 'object' ? raw.notified : {};
  state.missed = Array.isArray(raw.missed) ? raw.missed.slice(0, 20) : [];
  state.watch = raw.watch && typeof raw.watch === 'object' ? raw.watch : {};
  state.checks = raw.checks && typeof raw.checks === 'object' ? raw.checks : {};
  state.lastCheck = Number(raw.lastCheck) || 0;
  state.lastEvening = typeof raw.lastEvening === 'string' ? raw.lastEvening : '';
  state.banned = raw.banned && typeof raw.banned === 'object' ? raw.banned : {};
  state.renewals = raw.renewals && typeof raw.renewals === 'object' ? raw.renewals : {};
  state.images = raw.images && typeof raw.images === 'object' ? raw.images : {};
  // Un téléchargement interrompu par la fermeture d'Orbit ne reprendra pas.
  for (const e of state.episodes) if (e.status === 'downloading') Object.assign(e, { status: 'error', error: 'interrompu' });
  return true;
}
