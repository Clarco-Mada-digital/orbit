// ---------------------------------------------------------------------------
// Pont vers Orbit : `window.orbit` est posé par Orbit dans la page de l'app
// (electron/extension-app-preload.cjs). Chaque outil n'est accordé que s'il
// figure dans `orbit.permissions` du manifeste.
// ---------------------------------------------------------------------------
const bridge = globalThis.orbit;

export const inOrbit = Boolean(bridge?.call);

export async function call(cap, action, payload = {}) {
  if (!inOrbit) return { ok: false, error: 'Onda doit être ouverte dans Orbit.' };
  try {
    return (await bridge.call(cap, action, payload)) || { ok: false, error: 'pas de réponse' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export function on(listener) {
  return inOrbit ? bridge.on(listener) : () => {};
}

// Couleurs d'Orbit → variables CSS de la page.
on((ev) => {
  if (ev?.type !== 'theme') return;
  const root = document.documentElement;
  root.dataset.theme = ev.mode === 'light' ? 'light' : 'dark';
  for (const [name, value] of Object.entries(ev.vars || {})) {
    if (/^[a-z-]{2,30}$/.test(name) && /^[\d\s.]{5,20}$/.test(value)) root.style.setProperty(`--${name}`, value);
  }
});
