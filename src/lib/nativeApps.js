// ---------------------------------------------------------------------------
// Ouverture d'une app native fournie par une extension (`orbit.nativeApp`).
//
// Une extension native n'a ni panneau ni page : la « cliquer » doit ouvrir
// l'app qu'elle active. Un seul espace de travail natif à la fois — ouvrir la
// Base de données ferme le Téléphone, et inversement.
// ---------------------------------------------------------------------------
import { usePhoneStore } from './phoneStore';
import { useDevToolsStore } from './devToolsStore';
import { useNotesStore } from './notesStore';
import { useOndaStore } from './ondaStore';

export const NATIVE_APP_KINDS = ['phone', 'database', 'api', 'notes', 'onda'];

export function openNativeApp(kind) {
  if (kind !== 'onda') useOndaStore.getState().setOpen(false);
  if (kind === 'phone') {
    useDevToolsStore.getState().setOpen(null);
    useNotesStore.getState().setOpen(false);
    usePhoneStore.getState().setOpen(true);
    return true;
  }
  if (kind === 'database' || kind === 'api') {
    usePhoneStore.getState().setOpen(false);
    useNotesStore.getState().setOpen(false);
    useDevToolsStore.getState().setOpen(kind);
    return true;
  }
  if (kind === 'notes') {
    usePhoneStore.getState().setOpen(false);
    useDevToolsStore.getState().setOpen(null);
    useNotesStore.getState().setOpen(true);
    return true;
  }
  if (kind === 'onda') {
    usePhoneStore.getState().setOpen(false);
    useDevToolsStore.getState().setOpen(null);
    useNotesStore.getState().setOpen(false);
    useOndaStore.getState().setOpen(true);
    return true;
  }
  return false;
}

