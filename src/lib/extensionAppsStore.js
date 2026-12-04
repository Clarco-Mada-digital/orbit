// ---------------------------------------------------------------------------
// Apps d'extension côté interface : la liste (renvoyée par le processus
// principal à chaque synchro des extensions), celle qui est affichée, les
// pages déjà montées, et ce que chaque app demande d'afficher quand elle est
// cachée (mini-lecteur, cartes). Voir electron/extension-apps.js.
// ---------------------------------------------------------------------------
import { create } from 'zustand';

// Zoom de chaque app (0.5 → 3), retenu d'une session à l'autre.
const ZOOM_KEY = 'orbit-extapp-zoom';
function readZoom() {
  try {
    const raw = JSON.parse(localStorage.getItem(ZOOM_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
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
  feeds: {}, // id → { title, items, clear, more, empty } (cloche d'Orbit)
  setFeed: (id, feed) => set((s) => ({ feeds: { ...s.feeds, [id]: feed || null } })),
  setBadge: (id, count) => set((s) => ({ badges: { ...s.badges, [id]: count } })),
  zoom: typeof localStorage === 'undefined' ? {} : readZoom(), // id → facteur
  adjustZoom: (id, delta) =>
    set((s) => {
      const next = { ...s.zoom, [id]: Math.min(3, Math.max(0.5, Math.round(((s.zoom[id] || 1) + delta) * 100) / 100)) };
      writeZoom(next);
      return { zoom: next };
    }),
  setZoom: (id, factor) =>
    set((s) => {
      const next = { ...s.zoom, [id]: Math.min(3, Math.max(0.5, Math.round(Number(factor) * 100) / 100 || 1)) };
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

export const appById = (id) => useExtensionApps.getState().apps.find((a) => a.id === id) || null;

// Commande vers une app ; la réponse vient de sa page.
export async function runAppCommand(appId, command, { args = {}, origin = 'orbit', context = null } = {}) {
  try {
    return (await window.electronAPI?.extApps?.command(appId, command, { args, origin, context })) || { ok: false, error: 'no-bridge' };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
