// ---------------------------------------------------------------------------
// Air Focus joué par Orbit.
//
// Le panneau d'Air Focus est dessiné par Orbit (src/lib/airFocusPanel.js) et
// lui confie le SON. Les anciennes versions de l'extension, qui vivaient dans
// les pages, passent par le pont electron/air-focus-bridge-preload.cjs →
// main.js → ici. Même moteur
// (engine.js), mais dans la fenêtre d'Orbit, qui ne dort jamais : le Boost
// survit à la mise en veille d'une app, à son rechargement, à sa fermeture.
//
// En prime, puisque c'est Orbit qui joue :
//   • « Ne pas déranger » pendant le Boost (rétabli à la fin) ;
//   • mode concentration : les autres apps de la barre s'estompent ;
//   • « Ma musique » : les fichiers audio choisis par l'utilisateur ;
//   • touches média du système, assistant et palette peuvent le piloter.
//
// Le moteur (≈ 40 Ko) n'est chargé qu'au premier Boost.
// ---------------------------------------------------------------------------
import { useStore } from '../stores/useStore';
import { DEFAULT_CFG, sanitizeHostConfig } from './airFocusConfig';

const CFG_KEY = 'orbit-airfocus-host-v1';
// Posé quand un Boost a activé « Ne pas déranger » : si Orbit se ferme en
// plein Boost, on le rétablit au lancement suivant.
const DND_MARK = 'orbit-airfocus-dnd';

function markDnd(on) {
  try {
    if (on) localStorage.setItem(DND_MARK, '1');
    else localStorage.removeItem(DND_MARK);
  } catch {
    /* ignore */
  }
}

export function restoreDndAfterExit() {
  try {
    if (localStorage.getItem(DND_MARK) !== '1') return;
    localStorage.removeItem(DND_MARK);
    const store = useStore.getState();
    if (store.settings?.dnd === true) store.updateSettings({ dnd: false });
  } catch {
    /* ignore */
  }
}

function loadCfg() {
  try {
    return sanitizeHostConfig(JSON.parse(localStorage.getItem(CFG_KEY) || 'null'));
  } catch {
    return { ...DEFAULT_CFG, levels: { ...DEFAULT_CFG.levels } };
  }
}

// Objet MUTÉ en place : le moteur le relit à chaque réglage.
const cfg = typeof localStorage === 'undefined' ? sanitizeHostConfig(null) : loadCfg();
let LIB = null;
let engine = null;
let loading = null;
let endTimer = null;
let dndBefore = null;
let musicOffset = 0;
let state = { playing: false };
const listeners = new Set();

function saveCfg() {
  try {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  } catch {
    /* stockage plein : la config reste en mémoire */
  }
}

async function load() {
  if (engine) return engine;
  if (!loading) {
    loading = (async () => {
      await import('../../electron/extensions/air-focus/lib.js');
      await import('../../electron/extensions/air-focus/engine.js');
      LIB = globalThis.AirFocus;
      engine = globalThis.AirFocusEngine.create(cfg, { ownMusic });
      return engine;
    })();
  }
  return loading;
}

// « Ma musique » : un fichier lu par main, décodé ici. Ordre de départ au
// hasard à chaque Boost.
async function ownMusic(index, ctx) {
  const res = await window.electronAPI?.airFocus?.readTrack?.(index + musicOffset);
  const bytes = res?.data;
  if (!bytes?.byteLength) return null;
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  try {
    return await ctx.decodeAudioData(copy);
  } catch {
    return null;
  }
}

// Ce que voit le panneau d'Air Focus (et les pages, ancienne version).
export function publicAirFocusState() {
  return {
    playing: state.playing,
    boostId: state.boostId,
    name: state.name,
    hz: state.hz,
    startedAt: state.startedAt,
    endAt: state.endAt,
    counted: state.counted !== false,
  };
}

function emit() {
  const snapshot = { ...state };
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      /* un abonné cassé n'arrête pas les autres */
    }
  }
  window.electronAPI?.airFocus?.publish?.(publicAirFocusState());
}

export function subscribeAirFocus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function airFocusState() {
  return { ...state };
}

// ── Effets sur Orbit ─────────────────────────────────────────────────────────
function applyFocusEffects() {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const store = useStore.getState();
  const wantDnd = state.playing && cfg.orbitDnd;
  if (wantDnd && dndBefore === null) {
    dndBefore = store.settings?.dnd === true;
    if (!dndBefore) {
      store.updateSettings({ dnd: true });
      markDnd(true);
    }
  } else if (!wantDnd && dndBefore !== null) {
    // On ne rétablit que ce qu'on a changé : si l'utilisateur a coupé « Ne pas
    // déranger » entre-temps, on n'y touche plus.
    if (!dndBefore && useStore.getState().settings?.dnd === true) store.updateSettings({ dnd: false });
    markDnd(false);
    dndBefore = null;
  }
  if (root) {
    if (state.playing && cfg.orbitDim) root.dataset.airFocus = 'dim';
    else delete root.dataset.airFocus;
  }
}

// Touches média (casque, clavier) : la fenêtre d'Orbit joue, c'est donc elle
// que le système pilote.
function updateMediaSession() {
  const media = typeof navigator !== 'undefined' ? navigator.mediaSession : null;
  if (!media) return;
  try {
    if (state.playing) {
      if (typeof MediaMetadata !== 'undefined') {
        media.metadata = new MediaMetadata({ title: state.name || 'Air Focus', artist: 'Air Focus', album: `${state.hz} Hz` });
      }
      media.playbackState = 'playing';
      media.setActionHandler('pause', () => stopFocusBoost());
      media.setActionHandler('stop', () => stopFocusBoost());
      media.setActionHandler('play', null);
    } else {
      media.playbackState = 'none';
      for (const action of ['pause', 'stop', 'play']) media.setActionHandler(action, null);
    }
  } catch {
    /* API partielle */
  }
}

function scheduleEnd() {
  clearTimeout(endTimer);
  endTimer = null;
  if (!state.playing || !state.endAt) return;
  const wait = Math.max(0, state.endAt - Date.now());
  // Minuteur long : on se réveille au plus toutes les 10 min pour recaler.
  endTimer = setTimeout(() => {
    if (state.endAt && Date.now() >= state.endAt - 250) stopFocusBoost(2.5);
    else scheduleEnd();
  }, Math.min(wait, 600000));
}

// ── Commandes ────────────────────────────────────────────────────────────────
// `counted` : le Boost est-il déjà dans les statistiques d'Air Focus ? Une
// page qui le lance l'y met elle-même ; lancé depuis Orbit (assistant,
// palette), c'est la première page Air Focus qui le « réclame » (voir 'claim').
async function play({ boostId, name, band, hz, ambient, music, endAt, config, counted = true }) {
  if (config) Object.assign(cfg, sanitizeHostConfig(config, cfg));
  await load();
  const boost = LIB.boostById(boostId);
  const ok = await engine.start({
    hz: Math.min(40, Math.max(1, Number(hz) || boost.hz)),
    ambient: LIB.AMBIENCES.some((a) => a.id === ambient) ? ambient : boost.ambient,
    music: music === 'own' || LIB.MUSIC_TRACKS.some((m) => m.id === music) ? music : boost.music,
    band: LIB.BANDS[band] ? band : boost.band,
  });
  if (!ok) return false;
  musicOffset = Math.floor(Math.random() * 1000);
  cfg.lastBoost = boost.id;
  saveCfg();
  state = {
    playing: true,
    boostId: boost.id,
    name: String(name || boost.name).slice(0, 120),
    hz: Number(hz) || boost.hz,
    startedAt: Date.now(),
    endAt: Number(endAt) > Date.now() ? Number(endAt) : 0,
    counted,
  };
  applyFocusEffects();
  updateMediaSession();
  scheduleEnd();
  emit();
  return true;
}

export function stopFocusBoost(fade = 0.9) {
  if (!state.playing) return false;
  engine?.stopNodes(Math.min(5, Math.max(0.05, Number(fade) || 0.9)));
  state = { playing: false };
  clearTimeout(endTimer);
  endTimer = null;
  applyFocusEffects();
  updateMediaSession();
  emit();
  return true;
}

// Lancé depuis Orbit (assistant, palette) : Boost choisi ou dernier joué,
// avec son ambiance et sa musique d'origine.
export async function startFocusBoost({ boostId, minutes } = {}) {
  const info = await window.electronAPI?.airFocus?.info?.();
  if (!info?.enabled) return { ok: false, error: 'air-focus-disabled' };
  await load();
  const id = boostId || cfg.lastBoost;
  if (boostId && !LIB.BOOSTS.some((b) => b.id === boostId)) return { ok: false, error: 'unknown-boost' };
  const boost = LIB.boostById(id);
  const mins = Math.min(240, Math.max(0, Number(minutes) || 0));
  const ok = await play({
    boostId: boost.id,
    name: boost.name,
    band: boost.band,
    hz: boost.hz,
    ambient: boost.ambient,
    music: boost.music,
    endAt: mins ? Date.now() + mins * 60000 : 0,
    counted: false,
  });
  return ok ? { ok: true, boost: { id: boost.id, name: boost.name, hz: boost.hz }, minutes: mins || null } : { ok: false, error: 'audio-unavailable' };
}

export async function listFocusBoosts() {
  await load();
  return LIB.BOOSTS.map((b) => ({ id: b.id, name: b.name, band: b.band, hz: b.hz }));
}

// Commandes venues du panneau d'Air Focus. `reply(ok)` répond à 'start' et
// 'claim' : par défaut à la page émettrice (ancienne version de l'extension,
// via main.js, 'air-focus:command') ; le panneau d'Orbit fournit le sien.
export async function handleAirFocusCommand(cmd = {}, reply = null) {
  const api = window.electronAPI?.airFocus;
  const ack = reply || ((ok) => api?.ack?.({ to: cmd.from, id: cmd.id, ok }));
  switch (cmd.op) {
    case 'start': {
      let ok = false;
      try {
        ok = await play({
          boostId: String(cmd.boost?.id || ''),
          name: cmd.boost?.name,
          band: cmd.boost?.band,
          hz: cmd.hz,
          ambient: cmd.ambient,
          music: cmd.music,
          endAt: cmd.endAt,
          config: cmd.config,
        });
      } catch (err) {
        console.warn('[air-focus] lecture par Orbit impossible', err);
      }
      ack(ok);
      break;
    }
    case 'stop':
      stopFocusBoost(cmd.fade);
      break;
    case 'config':
      Object.assign(cfg, sanitizeHostConfig(cmd.config, cfg));
      saveCfg();
      engine?.setLevels();
      if (state.playing) applyFocusEffects();
      break;
    case 'beat':
      if (cmd.config) Object.assign(cfg, sanitizeHostConfig(cmd.config, cfg));
      if (state.playing && engine) {
        const hz = Math.min(40, Math.max(1, Number(cmd.hz) || state.hz));
        engine.startBinaural(hz);
        state = { ...state, hz };
        emit();
      }
      break;
    case 'claim': {
      // Une seule page compte le Boost, même si plusieurs le réclament.
      const ok = state.playing && state.counted === false && Number(cmd.startedAt) === state.startedAt;
      if (ok) {
        state = { ...state, counted: true };
        emit();
      }
      ack(ok);
      break;
    }
    case 'timer':
      if (state.playing) {
        state = { ...state, endAt: Number(cmd.endAt) > Date.now() ? Number(cmd.endAt) : 0 };
        scheduleEnd();
        emit();
      }
      break;
    default:
      break;
  }
}
