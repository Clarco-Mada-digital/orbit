// ---------------------------------------------------------------------------
// Pont des apps d'extension : la page de l'app (chrome-extension://…) reçoit
// `window.orbit`, qui demande les outils génériques d'Orbit
// (electron/extension-apps.js).
//
//   orbit.call(cap, action, payload) → Promise<{ ok, … }>
//   orbit.on(listener)               → fonction de désabonnement
//
// Le processus principal vérifie l'origine de CHAQUE appel : si la page a
// navigué ailleurs, ou si un iframe tente sa chance, la réponse est
// « forbidden ». Ici, on n'expose même pas le pont hors d'une page d'extension.
// ---------------------------------------------------------------------------
const { contextBridge, ipcRenderer, webUtils } = require('electron');

if (location.protocol === 'chrome-extension:' && window.top === window.self) {
  const listeners = new Set();
  ipcRenderer.on('orbit-app:event', (_e, ev) => {
    for (const fn of listeners) {
      try {
        fn(ev);
      } catch (err) {
        console.error('[orbit-app] écouteur en erreur :', err);
      }
    }
  });

  // Ctrl + molette : le zoom est celui d'Orbit (retenu par app), pas celui
  // de Chromium — l'interface d'Orbit l'applique et l'affiche.
  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      ipcRenderer.sendToHost('orbit-app:zoom', e.deltaY < 0 ? 1 : -1);
    },
    { passive: false, capture: true },
  );

  // Fichiers lâchés dans la page : leur chemin sur le disque n'est lisible
  // qu'ici (webUtils). On garde ceux du DERNIER dépôt — un geste de
  // l'utilisateur —, que la page demande juste après (`droppedPaths`).
  let lastDrop = [];
  window.addEventListener(
    'drop',
    (e) => {
      lastDrop = [...(e.dataTransfer?.files || [])].slice(0, 500).map((f) => {
        try {
          return { name: f.name, size: f.size, path: webUtils.getPathForFile(f) || '' };
        } catch {
          return { name: f.name, size: f.size, path: '' };
        }
      });
    },
    true,
  );

  contextBridge.exposeInMainWorld('orbit', {
    droppedPaths: () => lastDrop.map((f) => ({ ...f })),
    call: (cap, action, payload) =>
      ipcRenderer.invoke('orbit-app:call', { cap: String(cap || ''), action: String(action || ''), payload: payload ?? {} }),
    on: (fn) => {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });
}
