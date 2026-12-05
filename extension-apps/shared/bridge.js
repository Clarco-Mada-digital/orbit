// ---------------------------------------------------------------------------
// Pont commun des apps d'extension écrites en React (construites par
// scripts/build-extension-apps.mjs).
//
// Le code de ces apps vient d'Orbit et appelle `window.electronAPI.<…>`. Ici,
// ces appels passent par `window.orbit` (electron/extension-app-preload.cjs) :
// `ipc.invoke` vers le MÊME canal d'Orbit, que le processus principal
// n'accepte que si la permission de l'app l'autorise (IPC_PERMISSIONS).
// ---------------------------------------------------------------------------
const orbit = globalThis.orbit;
export const inOrbit = Boolean(orbit?.call);

export async function call(cap, action, payload = {}) {
  if (!inOrbit) return { ok: false, error: 'à ouvrir dans Orbit' };
  try {
    return (await orbit.call(cap, action, payload)) || { ok: false, error: 'pas de réponse' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

// Comme `ipcRenderer.invoke(channel, ...args)` dans Orbit.
export async function invoke(channel, ...args) {
  const res = await call('ipc', 'invoke', { channel, args });
  if (!res.ok) throw new Error(res.error || 'refusé');
  return res.value;
}

const listeners = new Map(); // canal → Set(fn)
const commandHandlers = new Map(); // commande → fn(args, ev)

export function onChannel(channel, fn) {
  if (!listeners.has(channel)) listeners.set(channel, new Set());
  listeners.get(channel).add(fn);
  return () => listeners.get(channel)?.delete(fn);
}

// Commande venue d'Orbit (palette, assistant…) : la valeur rendue est la réponse.
// Une commande arrivée avant que la page ait déclaré son gestionnaire (page
// en plein démarrage) attend quelques secondes au lieu d'être perdue.
const early = []; // { ev, at }
export function onCommand(name, fn) {
  commandHandlers.set(name, fn);
  for (let i = early.length - 1; i >= 0; i -= 1) {
    if (early[i].ev.command === name) runCommandEvent(early.splice(i, 1)[0].ev);
  }
  return () => commandHandlers.delete(name);
}

async function runCommandEvent(ev) {
  const fn = commandHandlers.get(ev.command);
  let result;
  try {
    result = await fn(ev.args || {}, ev);
  } catch (err) {
    result = { ok: false, error: String(err?.message || err) };
  }
  call('app', 'reply', { replyId: ev.replyId, result: result ?? { ok: true } });
}

const visibility = new Set();
export const onVisibility = (fn) => {
  visibility.add(fn);
  return () => visibility.delete(fn);
};

if (inOrbit) {
  orbit.on(async (ev) => {
    if (!ev) return;
    if (ev.type === 'theme') {
      // Les couleurs d'Orbit : mêmes variables que src/index.css.
      const root = document.documentElement;
      root.setAttribute('data-theme', ev.mode === 'light' ? 'light' : 'dark');
      for (const [name, value] of Object.entries(ev.vars || {})) {
        if (/^[a-z0-9-]{2,40}$/.test(name) && /^[\w\s.,%#()/-]{1,80}$/.test(String(value)) && !/url\(/i.test(value)) root.style.setProperty(`--${name}`, value);
      }
      // Taille de base d'Orbit (police + échelle de l'interface) : tout le
      // Tailwind de l'app (rem) se met à la même échelle qu'Orbit.
      if (/^\d{1,2}(\.\d+)?px$/.test(String(ev.fontSize || ''))) root.style.fontSize = ev.fontSize;
    } else if (ev.type === 'ipc') {
      for (const fn of listeners.get(ev.channel) || []) fn(ev.payload);
    } else if (ev.type === 'restored') {
      // Sauvegarde restaurée par Orbit : on relit les données.
      location.reload();
    } else if (ev.type === 'visibility') {
      for (const fn of visibility) fn(ev.visible);
    } else if (ev.type === 'command') {
      // Une app peut avoir deux pages (l'app et sa surface flottante) : seule
      // celle qui connaît la commande répond.
      if (commandHandlers.has(ev.command)) runCommandEvent(ev);
      else {
        early.push({ ev, at: Date.now() });
        setTimeout(() => {
          const i = early.findIndex((x) => x.ev === ev);
          if (i >= 0) early.splice(i, 1);
        }, 8000);
      }
    }
  });
  call('app', 'hello');
}

// `window.electronAPI` minimal : seulement ce que l'app déclare utiliser.
export function installElectronAPI(api) {
  window.electronAPI = { ...(window.electronAPI || {}), ...api };
}

export const closeApp = () => call('app', 'close');
export const openApp = () => call('app', 'open');

// Surface flottante : déclare à Orbit les zones occupées (éléments en
// position fixe visibles) et si la souris est dessus. Hors de ces zones, les
// clics traversent la page et vont à Orbit.
export function trackOverlayHits() {
  if (!inOrbit) return;
  let sent = '';
  let hover = false;
  let pressed = false;
  let hits = [];
  // Un élément fixe (le dock), et tout ce qui déborde de lui : le panneau
  // d'un dock est souvent positionné DANS la pastille, mais s'affiche bien
  // au-delà — sans lui, Orbit reprenait la souris et le panneau était inerte.
  const visible = (el) => {
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && Number(cs.opacity) !== 0;
  };
  const collect = () => {
    const out = [];
    const inside = (r, box) => r.left >= box.left - 1 && r.top >= box.top - 1 && r.right <= box.right + 1 && r.bottom <= box.bottom + 1;
    for (const el of document.querySelectorAll('#root *')) {
      if (getComputedStyle(el).position !== 'fixed' || !visible(el)) continue;
      const box = el.getBoundingClientRect();
      const add = (r) => r.width > 0 && r.height > 0 && out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      add(box);
      for (const child of el.querySelectorAll('*')) {
        const r = child.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && !inside(r, box) && visible(child) && !out.some((o) => r.left >= o.x - 1 && r.top >= o.y - 1 && r.right <= o.x + o.w + 1 && r.bottom <= o.y + o.h + 1)) add(r);
      }
    }
    return out;
  };
  const inside = (x, y) => hits.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  const send = () => {
    const sig = JSON.stringify([hover || pressed, hits.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)])]);
    if (sig === sent) return;
    sent = sig;
    call('app', 'overlayHits', { hits, hover: hover || pressed });
  };
  let queued = false;
  const refresh = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      hits = collect();
      send();
    });
  };
  new MutationObserver(refresh).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  window.addEventListener('resize', refresh);
  window.addEventListener('mousemove', (e) => {
    hover = inside(e.clientX, e.clientY);
    refresh();
  }, true);
  window.addEventListener('mousedown', () => {
    pressed = hover;
  }, true);
  window.addEventListener('mouseup', () => {
    pressed = false;
    refresh();
  }, true);
  document.addEventListener('mouseleave', () => {
    hover = false;
    refresh();
  });
  setInterval(refresh, 1000);
  refresh();
}
