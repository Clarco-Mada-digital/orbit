// ---------------------------------------------------------------------------
// État volatile de la bibliothèque de notes (app de l'extension Notes).
//
// Comme le Téléphone : l'app n'est pas dans la barre latérale, elle s'ouvre
// depuis la palette, le bouton de l'extension ou la page d'accueil. Ce store
// ne porte que l'ouverture et la note à afficher — les notes elles-mêmes sont
// des fichiers, lus par le processus principal (electron/notes-library.js).
// ---------------------------------------------------------------------------
import { create } from 'zustand';

export const useNotesStore = create((set) => ({
  open: false,
  // Note à afficher dès que l'app est prête (palette, lien) ; consommée par
  // NotesApp. `{ create: 'markdown' }` demande une note neuve.
  request: null,
  setOpen: (open) => set({ open }),
  openNote: (id) => set({ open: true, request: { id } }),
  newNote: (kind = 'markdown') => set({ open: true, request: { create: kind } }),
  consumeRequest: () => set({ request: null }),
}));

// Appel au processus principal, toujours la même forme de réponse.
export async function notesCall(action, payload) {
  try {
    return (await window.electronAPI?.notes?.call(action, payload)) || { ok: false, reason: 'no-bridge' };
  } catch (err) {
    return { ok: false, reason: 'failed', detail: String(err?.message || err) };
  }
}
