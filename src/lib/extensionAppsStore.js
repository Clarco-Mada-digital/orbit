// ---------------------------------------------------------------------------
// Apps d'extension côté interface : la liste (renvoyée par le processus
// principal à chaque synchro des extensions), celle qui est affichée, les
// pages déjà montées, et ce que chaque app demande d'afficher quand elle est
// cachée (mini-lecteur, cartes). Voir electron/extension-apps.js.
// ---------------------------------------------------------------------------
import { create } from 'zustand';
import { clampZoom } from './pageZoom.js';

// Zoom de chaque app (0.5 → 3), retenu d'une session à l'autre.
const ZOOM_KEY = 'orbit-extapp-zoom';
function readZoom() {
  try {
    const raw = JSON.parse(localStorage.getItem(ZOOM_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    // 100 % était la valeur d'une remise à zéro, pas un choix : ces apps
    // suivent désormais le zoom par défaut des réglages.
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'number' && v !== 1));
  } catch {
    return {};
  }
}
function writeZoom(zoom) {
  try {
    localStorage.setItem(ZOOM_KEY, JSON.stringify(zoom));
  } catch {
    /* stockage plein ou indisponible */
  }
}

export const useExtensionApps = create((set) => ({
  apps: [], // [{ id, extId, title, color, icon, url, background, commands, tools }]
  open: null, // id de l'app affichée
  mounted: [], // ids des apps dont la page tourne
  status: {}, // id → { title, subtitle, playing, actions }
  prompts: {}, // id → [{ id, title, body, actions }]
  badges: {}, // id → nombre (pastille du bouton de l'app)
  revs: {}, // id → nombre de remontages demandés (extension en cours d'écriture)
  remount: (id) => set((s) => ({ revs: { ...s.revs, [id]: (s.revs[id] || 0) + 1 } })),
  feeds: {}, // id → { title, items, clear, more, empty } (cloche d'Orbit)
  setFeed: (id, feed) => set((s) => ({ feeds: { ...s.feeds, [id]: feed || null } })),
  setBadge: (id, count) => set((s) => ({ badges: { ...s.badges, [id]: count } })),
  zoom: typeof localStorage === 'undefined' ? {} : readZoom(), // id → facteur
  // `base` : zoom par défaut des réglages, point de départ d'une app qui n'a
  // pas encore son propre zoom (voir src/lib/pageZoom.js).
  adjustZoom: (id, delta, base = 1) =>
    set((s) => {
      const next = { ...s.zoom, [id]: clampZoom((s.zoom[id] ?? base) + delta) };
      writeZoom(next);
      return { zoom: next };
    }),
  // `null` : l'app revient au zoom par défaut.
  setZoom: (id, factor) =>
    set((s) => {
      const next = { ...s.zoom };
      if (factor === null || factor === undefined) delete next[id];
      else next[id] = clampZoom(factor);
      writeZoom(next);
      return { zoom: next };
    }),
  setApps: (apps) =>
    set((s) => {
      const list = Array.isArray(apps) ? apps : [];
      const ids = new Set(list.map((a) => a.id));
      const keep = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => ids.has(k)));
      return {
        apps: list,
        open: ids.has(s.open) ? s.open : null,
        // Les apps « de fond » tournent dès qu'elles sont installées.
        mounted: [...new Set([...s.mounted.filter((id) => ids.has(id)), ...list.filter((a) => a.background).map((a) => a.id)])],
        status: keep(s.status),
        prompts: keep(s.prompts),
        badges: keep(s.badges),
        feeds: keep(s.feeds),
      };
    }),
  mount: (id) => set((s) => (s.mounted.includes(id) ? {} : { mounted: [...s.mounted, id] })),
  setOpen: (id) => set((s) => ({ open: id, mounted: id && !s.mounted.includes(id) ? [...s.mounted, id] : s.mounted })),
  setStatus: (id, status) => set((s) => ({ status: { ...s.status, [id]: status || null } })),
  addPrompt: (id, prompt) =>
    set((s) => ({ prompts: { ...s.prompts, [id]: [...(s.prompts[id] || []).filter((p) => p.id !== prompt.id), prompt].slice(-3) } })),
  removePrompt: (id, promptId) =>
    set((s) => ({ prompts: { ...s.prompts, [id]: (s.prompts[id] || []).filter((p) => p.id !== promptId) } })),
}));

// Commande vers une app ; la réponse vient de sa page.
export async function runAppCommand(appId, command, { args = {}, origin = 'orbit', context = null } = {}) {
  try {
    return (await window.electronAPI?.extApps?.command(appId, command, { args, origin, context })) || { ok: false, error: 'no-bridge' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
