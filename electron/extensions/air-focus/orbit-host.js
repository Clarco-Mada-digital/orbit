// ---------------------------------------------------------------------------
// Air Focus dans Orbit — TOUT son code est dans cette extension.
//
// Cette page est la « surface flottante » d'Air Focus (`orbit.app.overlay`) :
// Orbit la pose, transparente, au-dessus de toute sa fenêtre, et ne lui donne
// la souris que sur les zones qu'elle déclare (le panneau, la mini-barre).
// Elle ne dort jamais : le Boost survit à la mise en veille d'une app.
//
// Ici vivent : le lecteur (engine.js), le pont du panneau (content.js, protocole
// DOM 'orbit:airfocus-out' / '-in'), « Ma musique » (un dossier choisi, outil
// `folders`), « Ne pas déranger » et le mode concentration d'Orbit (outil
// `dnd`), et l'état publié pour les autres apps (Onda attend la fin d'un Boost).
// ---------------------------------------------------------------------------
const orbit = globalThis.orbit;
const call = async (cap, action, payload = {}) => {
  try {
    return (await orbit?.call(cap, action, payload)) || { ok: false };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
};

// ── Stockage : data.json de l'app ───────────────────────────────────────────
// Clés d'Air Focus ; reprises une fois du stockage d'Orbit, où la version 2.0
// les gardait (LEGACY_STORAGE côté Orbit).
const PANEL_KEYS = ['airFocus.config', 'airFocus.stats', 'airFocus.usage', 'airFocus.play'];
const LEGACY = { host: 'orbit-airfocus-host-v1', prefix: 'orbit-airfocus:' };
let store = {};
let saveTimer = null;
const persist = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => call('data', 'write', { data: store }), 400);
};

async function loadStore() {
  const res = await call('data', 'read');
  store = res?.ok && res.data && typeof res.data === 'object' ? res.data : {};
  if (store.migrated) return;
  const keys = [LEGACY.host, ...PANEL_KEYS.map((k) => LEGACY.prefix + k)];
  const legacy = await call('app', 'legacyStorage', { keys });
  for (const [key, raw] of Object.entries(legacy?.values || {})) {
    try {
      const value = JSON.parse(raw);
      if (key === LEGACY.host) store.hostConfig = value;
      else store[key.slice(LEGACY.prefix.length)] = value;
    } catch {
      /* valeur illisible : ignorée */
    }
  }
  store.migrated = true;
  persist();
}

const storage = {
  get(keys) {
    const out = {};
    for (const key of Array.isArray(keys) ? keys : [keys]) if (store[key] !== undefined) out[key] = store[key];
    return out;
  },
  set(key, value) {
    store[key] = value;
    persist();
  },
};

// ── Réglages du lecteur ─────────────────────────────────────────────────────
const DEFAULT_CFG = {
  levels: { binaural: 0.35, ambient: 0.5, music: 0.45 },
  masterVolume: 0.7,
  beatMode: 'binaural',
  orbitDnd: true,
  pauseOnda: false,
  orbitDim: false,
  lastBoost: 'focused-calm',
};
const clamp01 = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
};
function sanitize(raw, base = DEFAULT_CFG) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const levels = src.levels && typeof src.levels === 'object' ? src.levels : {};
  return {
    levels: {
      binaural: clamp01(levels.binaural, base.levels.binaural),
      ambient: clamp01(levels.ambient, base.levels.ambient),
      music: clamp01(levels.music, base.levels.music),
    },
    masterVolume: clamp01(src.masterVolume, base.masterVolume),
    beatMode: src.beatMode === 'speakers' ? 'speakers' : src.beatMode === 'binaural' ? 'binaural' : base.beatMode,
    orbitDnd: typeof src.orbitDnd === 'boolean' ? src.orbitDnd : base.orbitDnd,
    pauseOnda: typeof src.pauseOnda === 'boolean' ? src.pauseOnda : base.pauseOnda,
    orbitDim: typeof src.orbitDim === 'boolean' ? src.orbitDim : base.orbitDim,
    lastBoost: typeof src.lastBoost === 'string' && /^[a-z0-9-]{1,40}$/.test(src.lastBoost) ? src.lastBoost : base.lastBoost,
  };
}
// Le lecteur (engine.js) garde une référence à CET objet : on le met à jour
// sur place, jamais `cfg = …` — sinon il lirait les anciens niveaux et le
// mixage ne changerait rien au son.
const cfg = sanitize(null);
const applyCfg = (raw) => Object.assign(cfg, sanitize(raw, cfg));
const saveCfg = () => storage.set('hostConfig', cfg);

// ── « Ma musique » : un dossier choisi par l'utilisateur ────────────────────
let musicFiles = null;
async function musicList() {
  const id = store.musicFolder?.id;
  if (!id) return [];
  if (musicFiles) return musicFiles;
  const res = await call('folders', 'list', { id, depth: 3 });
  musicFiles = res.ok ? res.files : [];
  return musicFiles;
}
async function musicInfo() {
  const files = await musicList();
  return { count: files.length, names: files.slice(0, 50).map((f) => f.name) };
}
let musicOffset = 0;
async function ownMusic(index, ctx) {
  const files = await musicList();
  if (!files.length) return null;
  const f = files[(index + musicOffset) % files.length];
  const res = await call('folders', 'url', { id: store.musicFolder.id, rel: f.rel });
  if (!res.ok) return null;
  try {
    return await ctx.decodeAudioData(await (await fetch(res.url)).arrayBuffer());
  } catch {
    return null;
  }
}

// ── Lecteur ─────────────────────────────────────────────────────────────────
const LIB = globalThis.AirFocus;
let engine = null;
let state = { playing: false };
let endTimer = null;
let dndMine = false;
// Le mini-lecteur d'Air Focus est affiché : Orbit n'ajoute pas sa pastille.
let panelMini = false;

const publicState = () => ({
  playing: state.playing,
  boostId: state.boostId,
  name: state.name,
  hz: state.hz,
  startedAt: state.startedAt,
  endAt: state.endAt,
  counted: state.counted !== false,
});

function send(msg) {
  document.documentElement.dispatchEvent(new CustomEvent('orbit:airfocus-in', { detail: JSON.stringify(msg) }));
}

function emit() {
  send({ type: 'state', state: publicState() });
  // Pour les autres apps (Onda attend la fin d'un Boost) et le mini-lecteur.
  call('focus', 'publish', { state: publicState() });
  call('app', 'setStatus', {
    status: state.playing && !panelMini
      ? { title: state.name || 'Air Focus', subtitle: `Boost · ${state.hz} Hz`, playing: true, actions: [{ id: 'stop', label: 'Arrêter', icon: 'stop' }, { id: 'toggle', label: 'Panneau', icon: 'open' }] }
      : null,
  });
}

// Onda en pause pendant un Boost (réglage facultatif). Onda est une AUTRE
// extension : absente, ou Orbit trop ancien, l'appel échoue et on continue.
let ondaPausedByMe = false;
async function applyOndaPause() {
  try {
    if (state.playing && cfg.pauseOnda && !ondaPausedByMe) {
      const res = await call('apps', 'run', { app: 'onda', command: 'pauseIfPlaying' });
      ondaPausedByMe = res?.ok === true && res.result === 'paused';
    } else if ((!state.playing || !cfg.pauseOnda) && ondaPausedByMe) {
      ondaPausedByMe = false;
      await call('apps', 'run', { app: 'onda', command: 'resumeIfPaused' });
    }
  } catch {
    ondaPausedByMe = false;
  }
}

async function applyFocusEffects() {
  applyOndaPause();
  const wantDnd = state.playing && cfg.orbitDnd;
  if (wantDnd && !dndMine) {
    const cur = await call('dnd', 'get');
    if (cur.ok && !cur.on) {
      await call('dnd', 'set', { on: true });
      dndMine = true;
    }
  } else if (!wantDnd && dndMine) {
    // On ne rétablit que ce qu'on a changé.
    await call('dnd', 'set', { on: false });
    dndMine = false;
  }
  call('dnd', 'dim', { on: Boolean(state.playing && cfg.orbitDim) });
}

function updateMediaSession() {
  const media = navigator.mediaSession;
  if (!media) return;
  try {
    if (state.playing) {
      media.metadata = new MediaMetadata({ title: state.name || 'Air Focus', artist: 'Air Focus', album: `${state.hz} Hz` });
      media.playbackState = 'playing';
      media.setActionHandler('pause', () => stopBoost());
      media.setActionHandler('stop', () => stopBoost());
    } else {
      media.playbackState = 'none';
      media.setActionHandler('pause', null);
      media.setActionHandler('stop', null);
    }
  } catch {
    /* API partielle */
  }
}

function scheduleEnd() {
  clearTimeout(endTimer);
  if (!state.playing || !state.endAt) return;
  const wait = Math.max(0, state.endAt - Date.now());
  endTimer = setTimeout(() => {
    if (state.endAt && Date.now() >= state.endAt - 250) stopBoost(2.5);
    else scheduleEnd();
  }, Math.min(wait, 600000));
}

async function play({ boostId, name, band, hz, ambient, music, endAt, config, counted = true }) {
  if (config) applyCfg(config);
  if (!engine) engine = globalThis.AirFocusEngine.create(cfg, { ownMusic });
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

function stopBoost(fade = 0.9) {
  if (!state.playing) return false;
  engine?.stopNodes(Math.min(5, Math.max(0.05, Number(fade) || 0.9)));
  state = { playing: false };
  clearTimeout(endTimer);
  applyFocusEffects();
  updateMediaSession();
  emit();
  return true;
}

async function startBoost({ boostId, minutes } = {}) {
  const id = boostId || cfg.lastBoost;
  if (boostId && !LIB.BOOSTS.some((b) => b.id === boostId)) return { ok: false, error: 'unknown boost' };
  const boost = LIB.boostById(id);
  const mins = Math.min(240, Math.max(0, Number(minutes) || 0));
  const ok = await play({ boostId: boost.id, name: boost.name, band: boost.band, hz: boost.hz, ambient: boost.ambient, music: boost.music, endAt: mins ? Date.now() + mins * 60000 : 0, counted: false });
  return ok ? { ok: true, result: { boost: { id: boost.id, name: boost.name, hz: boost.hz }, minutes: mins || null } } : { ok: false, error: 'audio unavailable' };
}

// ── Pont du panneau (content.js) ────────────────────────────────────────────
async function onPanelMessage(event) {
  let msg = null;
  try {
    msg = JSON.parse(event.detail);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  const ack = (ok) => send({ type: 'ack', id: String(msg.id || ''), ok: ok === true });
  switch (msg.op) {
    case 'hello':
      send({ type: 'ready', state: publicState(), music: await musicInfo() });
      break;
    case 'pickMusic': {
      const res = await call('folders', 'pick', { title: 'Air Focus — ma musique' });
      if (res.ok) {
        store.musicFolder = { id: res.id, name: res.name };
        musicFiles = null;
        persist();
      }
      send({ type: 'music', music: await musicInfo() });
      break;
    }
    case 'clearMusic':
      if (store.musicFolder?.id) call('folders', 'forget', { id: store.musicFolder.id });
      delete store.musicFolder;
      musicFiles = null;
      persist();
      send({ type: 'music', music: await musicInfo() });
      break;
    case 'start': {
      let ok = false;
      try {
        ok = await play({ boostId: String(msg.boost?.id || ''), name: msg.boost?.name, band: msg.boost?.band, hz: msg.hz, ambient: msg.ambient, music: msg.music, endAt: msg.endAt, config: msg.config });
      } catch (err) {
        console.warn('[air-focus]', err);
      }
      ack(ok);
      break;
    }
    case 'claim': {
      const ok = state.playing && state.counted === false && Number(msg.startedAt) === state.startedAt;
      if (ok) {
        state = { ...state, counted: true };
        emit();
      }
      ack(ok);
      break;
    }
    case 'stop':
      stopBoost(msg.fade);
      break;
    case 'mini':
      if (panelMini !== (msg.visible === true)) {
        panelMini = msg.visible === true;
        emit();
      }
      break;
    case 'config':
      applyCfg(msg.config);
      saveCfg();
      engine?.setLevels();
      if (state.playing) applyFocusEffects();
      break;
    case 'beat':
      if (msg.config) applyCfg(msg.config);
      if (state.playing && engine) {
        const hz = Math.min(40, Math.max(1, Number(msg.hz) || state.hz));
        engine.startBinaural(hz);
        state = { ...state, hz };
        emit();
      }
      break;
    case 'timer':
      if (state.playing) {
        state = { ...state, endAt: Number(msg.endAt) > Date.now() ? Number(msg.endAt) : 0 };
        scheduleEnd();
        emit();
      }
      break;
    default:
      break;
  }
}

// ── Zones cliquables de la surface ──────────────────────────────────────────
// Ce qui prend la souris : les éléments interactifs dont le parent la laisse
// passer (le panneau, la mini-barre, le rappel), y compris dans le Shadow DOM.
function collectHits() {
  const hits = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
      const cs = getComputedStyle(el);
      if (cs.pointerEvents === 'none' || cs.display === 'none' || cs.visibility === 'hidden') continue;
      const parent = el.parentElement || el.getRootNode()?.host;
      if (parent && getComputedStyle(parent).pointerEvents !== 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) hits.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
  };
  walk(document);
  return hits;
}

function trackHits() {
  let hits = [];
  let hover = false;
  let pressed = false;
  let sent = '';
  const inside = (x, y) => hits.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  const send = () => {
    const sig = JSON.stringify([hover || pressed, hits]);
    if (sig === sent) return;
    sent = sig;
    call('app', 'overlayHits', { hits, hover: hover || pressed });
  };
  const refresh = () => {
    hits = collectHits();
    send();
  };
  window.addEventListener('mousemove', (e) => {
    hover = inside(e.clientX, e.clientY);
    send();
  }, true);
  window.addEventListener('mousedown', () => {
    pressed = hover;
  }, true);
  window.addEventListener('mouseup', () => {
    pressed = false;
    refresh();
  }, true);
  setInterval(refresh, 400);
  refresh();
}

// ── Commandes d'Orbit (barre, Alt+A, palette, assistant, mini-lecteur) ──────
let panel = null;
const waiting = [];
const withPanel = (fn) => (panel ? fn(panel) : waiting.push(fn));

async function onCommand(ev) {
  let result = { ok: true };
  try {
    switch (ev.command) {
      case 'launch': // clic sur l'icône de l'extension dans la barre d'Orbit
      case 'toggle':
        withPanel((p) => p.toggle());
        break;
      case 'breathe':
        withPanel((p) => p.breathe());
        break;
      case 'start':
        result = await startBoost(ev.args || {});
        break;
      case 'stop':
        result = { ok: true, result: stopBoost(ev.args?.fade) ? 'stopped' : 'nothing was playing' };
        break;
      case 'focus_boost': {
        // Outil de l'assistant (déclaré dans le manifeste).
        const { action, boostId, minutes } = ev.args || {};
        if (action === 'stop') result = { ok: true, result: stopBoost() ? 'stopped' : 'nothing was playing' };
        else if (action === 'list') result = { ok: true, result: LIB.BOOSTS.map((b) => ({ id: b.id, name: b.name, band: b.band, hz: b.hz })) };
        else result = await startBoost({ boostId, minutes });
        break;
      }
      default:
        result = { ok: false, error: `commande inconnue : ${ev.command}` };
    }
  } catch (err) {
    result = { ok: false, error: String(err?.message || err) };
  }
  call('app', 'reply', { replyId: ev.replyId, result });
}

// ── Démarrage ───────────────────────────────────────────────────────────────
(async () => {
  if (!orbit) return;
  orbit.on((ev) => {
    if (ev?.type === 'command') onCommand(ev);
    else if (ev?.type === 'layout') {
      // Hauteur des barres d'Orbit : le panneau se place entre elles.
      const host = document.getElementById('airfocus-host');
      host?.style.setProperty('--af-top', `${Math.max(0, Math.round(ev.top || 0))}px`);
      host?.style.setProperty('--af-bottom', `${Math.max(0, Math.round(ev.bottom || 0))}px`);
    }
  });
  call('app', 'hello');
  await loadStore();
  Object.assign(cfg, sanitize(store.hostConfig));
  document.documentElement.addEventListener('orbit:airfocus-out', onPanelMessage);
  let idle = 0;
  setInterval(async () => {
    const res = await call('app', 'idleSeconds');
    if (res.ok) idle = res.seconds;
  }, 5000);
  globalThis.AirFocusOrbit = {
    storage,
    idleSeconds: () => idle,
    // `choice` : { lang, voice } (voir LIB.voiceParams) ; un Orbit plus
    // ancien l'ignore et lit avec sa propre voix.
    speak: (text, choice = {}) => call('tts', 'speak', { ...choice, text: String(text).slice(0, 2000) }),
    // Voix installées dans Orbit (1.27.0 et plus) → { ok, voices, default }.
    voices: () => call('tts', 'voices'),
    stopVoice: () => call('tts', 'stop'),
    attach(api) {
      panel = api;
      api.setEnabled(true);
      while (waiting.length) waiting.shift()(api);
    },
  };
  // Le panneau lit AirFocusOrbit au chargement : il vient en dernier.
  const script = document.createElement('script');
  script.src = 'content.js';
  document.body.append(script);
  emit();
  trackHits();
})();

