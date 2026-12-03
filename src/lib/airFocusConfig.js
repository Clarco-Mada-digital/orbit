// Config d'Air Focus côté Orbit (voir airFocusHost.js) — module pur, testable.
export const DEFAULT_CFG = {
  levels: { binaural: 0.35, ambient: 0.5, music: 0.45 },
  masterVolume: 0.7,
  beatMode: 'binaural',
  orbitDnd: true,
  orbitDim: false,
  lastBoost: 'focused-calm',
};

const clamp01 = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
};

// Config reçue de l'extension (ou des appels précédents) — assainie : elle
// vient d'une page.
export function sanitizeHostConfig(raw, base = DEFAULT_CFG) {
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
    orbitDim: typeof src.orbitDim === 'boolean' ? src.orbitDim : base.orbitDim,
    lastBoost: typeof src.lastBoost === 'string' && /^[a-z0-9-]{1,40}$/.test(src.lastBoost) ? src.lastBoost : base.lastBoost,
  };
}

// Total d'une copie de statistiques : sert à choisir la plus fournie.
function statsWeight(stats) {
  if (!stats || typeof stats !== 'object') return 0;
  return (Number(stats.focusSeconds) || 0) + (Number(stats.boosts) || 0) * 60 + (Number(stats.breaks) || 0) * 60;
}

// Air Focus v1 laissait une copie de ses données dans chaque app (un
// chrome.storage par partition). Le panneau d'Orbit (airFocusPanel.js) en
// reprend UNE : celle qui a le plus servi. Les réglages étaient recopiés d'une
// app à l'autre (`sharedSettings`), les statistiques souvent aussi :
// additionner compterait deux fois les mêmes minutes.
export function pickLegacyCopy(copies) {
  let best = null;
  for (const copy of Array.isArray(copies) ? copies : []) {
    if (!copy || typeof copy !== 'object') continue;
    if (!best || statsWeight(copy['airFocus.stats']) > statsWeight(best['airFocus.stats'])) best = copy;
  }
  return best;
}
