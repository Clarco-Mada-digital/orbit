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
