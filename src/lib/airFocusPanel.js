// ---------------------------------------------------------------------------
// Panneau Air Focus, dessiné par Orbit — UN SEUL pour toute l'application.
//
// Jusqu'à la version 1.x, l'extension posait son panneau dans CHAQUE page
// (content script) : rien sur l'accueil ni dans les apps natives, un panneau
// différent par app, une jauge d'énergie par page. Or Air Focus concerne la
// personne, pas le site affiché : c'est à Orbit de le porter.
//
// Depuis la version 2 (`orbit.panel: "orbit"` dans le manifeste), l'extension
// ne sert plus que d'interrupteur : Orbit charge son interface
// (electron/extensions/air-focus/content.js) dans sa propre fenêtre, une fois,
// et lui fournit `globalThis.AirFocusOrbit` :
//   • le stockage (localStorage d'Orbit, au lieu d'un chrome.storage par app) ;
//   • le pont vers le lecteur d'Orbit (lib/airFocusHost.js), en direct ;
//   • l'activité du système, pour la jauge d'énergie ;
//   • la voix d'Orbit pour les pauses guidées.
//
// Le panneau garde son protocole DOM ('orbit:airfocus-out' / '-in') : c'est le
// même que celui des pages, donc content.js n'a presque pas changé.
// ---------------------------------------------------------------------------
import {
  handleAirFocusCommand,
  publicAirFocusState,
  stopFocusBoost,
  subscribeAirFocus,
} from './airFocusHost';
import { pickLegacyCopy } from './airFocusConfig';

const STORE_PREFIX = 'orbit-airfocus:';
const MIGRATED = 'orbit-airfocus-migrated';
const KEYS = ['airFocus.config', 'airFocus.stats', 'airFocus.usage', 'airFocus.play'];

let panel = null; // interface exposée par content.js (attach)
let mounting = null;
let enabled = false;
let idle = 0;
let idleTimer = null;
const waiting = [];

// ── Stockage ────────────────────────────────────────────────────────────────
function read(key) {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value));
  } catch {
    /* stockage plein : le panneau continue en mémoire */
  }
}

const storage = {
  get(keys) {
    const out = {};
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      const value = read(key);
      if (value !== undefined) out[key] = value;
    }
    return out;
  },
  set: write,
};

async function migrateOnce() {
  try {
    if (localStorage.getItem(MIGRATED) === '1') return;
    if (read('airFocus.config') === undefined) {
      const copies = await Promise.race([
        window.electronAPI?.airFocus?.legacyData?.() ?? Promise.resolve([]),
        new Promise((resolve) => setTimeout(() => resolve([]), 20000)),
      ]);
      const best = pickLegacyCopy(copies);
      if (best) for (const key of KEYS) if (best[key] !== undefined) write(key, best[key]);
    }
    localStorage.setItem(MIGRATED, '1');
  } catch {
    /* rien à reprendre : on part de zéro */
  }
}

// ── Pont panneau ↔ lecteur d'Orbit ──────────────────────────────────────────
function send(msg) {
  try {
    document.documentElement.dispatchEvent(new CustomEvent('orbit:airfocus-in', { detail: JSON.stringify(msg) }));
  } catch {
    /* fenêtre en cours de fermeture */
  }
}

async function musicInfo() {
  try {
    return (await window.electronAPI?.airFocus?.info?.())?.music || { count: 0, names: [] };
  } catch {
    return { count: 0, names: [] };
  }
}

async function onPanelMessage(event) {
  let msg = null;
  try {
    msg = JSON.parse(event.detail);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  const api = window.electronAPI?.airFocus;
  const ack = (ok) => send({ type: 'ack', id: String(msg.id || ''), ok: ok === true });
  switch (msg.op) {
    case 'hello':
      send({ type: 'ready', state: publicAirFocusState(), music: await musicInfo() });
      break;
    case 'pickMusic':
      send({ type: 'music', music: (await api?.pickMusic?.()) || (await musicInfo()) });
      break;
    case 'clearMusic':
      send({ type: 'music', music: (await api?.clearMusic?.()) || (await musicInfo()) });
      break;
    case 'start':
    case 'claim':
      if (!enabled) return ack(false);
      handleAirFocusCommand(msg, ack).catch(() => ack(false));
      break;
    case 'stop':
    case 'config':
    case 'beat':
    case 'timer':
      handleAirFocusCommand(msg).catch(() => {});
      break;
    default:
      break;
  }
}

// ── Montage ─────────────────────────────────────────────────────────────────
function measureBars() {
  const host = document.getElementById('airfocus-host');
  if (!host) return;
  const top = document.querySelector('[data-orbit-bar="top"]')?.getBoundingClientRect();
  const bottom = document.querySelector('[data-orbit-bar="bottom"]')?.getBoundingClientRect();
  host.style.setProperty('--af-top', `${top && top.height ? Math.max(0, Math.round(top.bottom)) : 0}px`);
  host.style.setProperty(
    '--af-bottom',
    `${bottom && bottom.height ? Math.max(0, Math.round(window.innerHeight - bottom.top)) : 0}px`,
  );
}

function pollIdle() {
  clearInterval(idleTimer);
  const tick = () => {
    window.electronAPI?.airFocus
      ?.idleSeconds?.()
      .then((sec) => {
        idle = Number(sec) || 0;
      })
      .catch(() => {});
  };
  tick();
  idleTimer = setInterval(tick, 5000);
}

async function mount() {
  if (panel) return panel;
  if (mounting) return mounting;
  mounting = (async () => {
    await migrateOnce();
    document.documentElement.addEventListener('orbit:airfocus-out', onPanelMessage);
    subscribeAirFocus(() => send({ type: 'state', state: publicAirFocusState() }));
    globalThis.AirFocusOrbit = {
      storage,
      idleSeconds: () => idle,
      speak: (text) => {
        window.electronAPI?.tts?.speak?.(String(text).slice(0, 2000))?.catch?.(() => {});
      },
      stopVoice: () => {
        window.electronAPI?.tts?.stop?.()?.catch?.(() => {});
      },
      attach(api) {
        panel = api;
      },
    };
    await import('../../electron/extensions/air-focus/lib.js');
    await import('../../electron/extensions/air-focus/engine.js');
    await import('../../electron/extensions/air-focus/content.js');
    measureBars();
    window.addEventListener('resize', measureBars);
    return panel;
  })();
  try {
    return await mounting;
  } finally {
    mounting = null;
  }
}

// Appelé à chaque synchronisation des extensions (voir App.jsx).
export async function setAirFocusPanel({ enabled: on = false, panel: mode = false } = {}) {
  const want = Boolean(on && mode);
  if (want === enabled) return;
  enabled = want;
  if (want) {
    pollIdle();
    const api = await mount();
    if (!enabled) return; // désactivé pendant le chargement
    api?.setEnabled(true);
    while (waiting.length) waiting.shift()(api);
  } else {
    clearInterval(idleTimer);
    idleTimer = null;
    panel?.setEnabled(false);
    stopFocusBoost(0.5);
  }
}

export function airFocusPanelActive() {
  return enabled;
}

// Actions : icône de la barre, Alt+A, palette. Si le panneau finit de se
// charger, l'action attend au lieu d'être perdue.
function withPanel(fn) {
  if (!enabled) return false;
  measureBars();
  if (panel) fn(panel);
  else waiting.push(fn);
  return true;
}

export const toggleAirFocusPanel = () => withPanel((p) => p.toggle());
export const breatheWithAirFocus = () => withPanel((p) => p.breathe());
