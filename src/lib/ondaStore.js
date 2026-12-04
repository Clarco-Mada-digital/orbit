// ---------------------------------------------------------------------------
// Onda côté interface : ouverture de l'app, données (miroir du processus
// principal) et état du lecteur. Voir electron/onda.js et lib/ondaPlayer.js.
// ---------------------------------------------------------------------------
import { create } from 'zustand';

export const useOndaStore = create((set) => ({
  open: false,
  tab: 'today',
  data: null, // vue renvoyée par onda:call('state')
  player: { playing: false, item: null, position: 0, duration: 0, queue: [], ask: null, sleepUntil: null, sleepAtEnd: false },
  // Rendez-vous en attente d'un clic (notification « C'est l'heure »).
  due: null,
  setOpen: (open) => set({ open }),
  setTab: (tab) => set({ tab }),
  openTab: (tab) => set({ open: true, tab }),
  setData: (data) => set({ data }),
  setPlayer: (patch) => set((s) => ({ player: { ...s.player, ...patch } })),
  setDue: (due) => set({ due }),
}));

export async function ondaCall(action, payload) {
  try {
    return (await window.electronAPI?.onda?.call(action, payload)) || { ok: false, reason: 'no-bridge' };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}

export async function refreshOnda() {
  const data = await ondaCall('state');
  // `now` : l'heure du relevé, pour un rendu sans Date.now().
  if (data && !data.reason) useOndaStore.getState().setData({ ...data, now: Date.now() });
  return data;
}
