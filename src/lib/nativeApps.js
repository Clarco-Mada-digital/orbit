// ---------------------------------------------------------------------------
// Ouverture d'une app native fournie par une extension (`orbit.nativeApp`), ou
// d'une app portée par l'extension elle-même (`orbit.app`, voir
// lib/extensionAppsStore.js).
//
// Une extension native n'a ni panneau ni page : la « cliquer » doit ouvrir
// l'app qu'elle active. Un seul espace de travail à la fois — ouvrir la Base
// de données ferme le Téléphone, une app d'extension, et inversement.
// ---------------------------------------------------------------------------
import { useExtensionApps, runAppCommand } from './extensionAppsStore';
import { appForFile } from './extensionApps';

// Plus aucune app « interrupteur » : leur code est dans leurs extensions.
export const NATIVE_APP_KINDS = [];

function closeBuiltins() {}

export function openNativeApp(_kind) {
  useExtensionApps.getState().setOpen(null);
  return false;
}

// App d'extension (Onda…) : affichée dans la zone de contenu.
export function openExtensionApp(appId) {
  const st = useExtensionApps.getState();
  // Une app sans page (Air Focus : seulement une surface flottante) ne
  // s'« ouvre » pas : elle reçoit sa commande `launch`.
  const app = st.apps.find((a) => a.id === appId);
  if (!app) return false;
  if (!app.url) {
    runAppCommand(app.id, 'launch', { origin: 'orbit' });
    return true;
  }
  closeBuiltins();
  st.setOpen(appId);
  return true;
}

export function closeExtensionApp() {
  useExtensionApps.getState().setOpen(null);
}

// Fichier qu'une app d'extension sait ouvrir (`contributes.files` : .http →
// API, .sql / .sqlite → Base de données…) : { app, kind, text } ou null.
export const extensionAppForFile = (filePath) => appForFile(useExtensionApps.getState().apps, filePath);

export function openFileInExtensionApp(hit, { path = null, name = '', text } = {}) {
  if (!hit || !openExtensionApp(hit.app.id)) return false;
  runAppCommand(hit.app.id, 'openFile', { args: { kind: hit.kind, path, name, text }, origin: 'orbit' });
  return true;
}
