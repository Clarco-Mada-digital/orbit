// ---------------------------------------------------------------------------
// Ouverture d'une app native fournie par une extension (`orbit.nativeApp`), ou
// d'une app portée par l'extension elle-même (`orbit.app`, voir
// lib/extensionAppsStore.js).
//
// Une extension native n'a ni panneau ni page : la « cliquer » doit ouvrir
// l'app qu'elle active. Un seul espace de travail à la fois — ouvrir la Base
// de données ferme le Téléphone, une app d'extension, et inversement.
// ---------------------------------------------------------------------------
import { usePhoneStore } from './phoneStore';
import { useDevToolsStore } from './devToolsStore';
import { useNotesStore } from './notesStore';
import { useExtensionApps } from './extensionAppsStore';

export const NATIVE_APP_KINDS = ['phone', 'database', 'api', 'notes'];

function closeBuiltins() {
  usePhoneStore.getState().setOpen(false);
  useDevToolsStore.getState().setOpen(null);
  useNotesStore.getState().setOpen(false);
}

export function openNativeApp(kind) {
  useExtensionApps.getState().setOpen(null);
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
  return false;
}

// App d'extension (Onda…) : affichée dans la zone de contenu.
export function openExtensionApp(appId) {
  const st = useExtensionApps.getState();
  if (!st.apps.some((a) => a.id === appId)) return false;
  closeBuiltins();
  st.setOpen(appId);
  return true;
}

export function closeExtensionApp() {
  useExtensionApps.getState().setOpen(null);
}
