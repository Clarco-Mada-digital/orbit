// Extensions en cours d'écriture (installées depuis un dossier, `watch`) :
// Orbit suit leurs fichiers et recharge l'extension à chaque enregistrement.
import { create } from 'zustand';
import { useStore } from '../stores/useStore';
import { useExtensionApps } from './extensionAppsStore';
import { clearExtensionInfoCache } from './extensionInfo';
import { getRegisteredWebviews } from './webviewRegistry';
import { reloadUrlFor } from './urls';

// Dernier contrôle de chaque extension : id → { ok, errors, warnings, at }
export const useExtensionDev = create((set) => ({
  reports: {},
  setReport: (id, report) => set((s) => ({ reports: { ...s.reports, [id]: report } })),
}));

const report = (res) => ({ ok: res?.success === true, errors: res?.errors || [], warnings: res?.warnings || [], at: Date.now() });

// Recharge les apps ouvertes : les scripts d'une extension ne s'injectent qu'à
// la navigation SUIVANT son chargement (limite d'Electron).
export function reloadOpenApps(only = null) {
  const { apps } = useStore.getState();
  for (const [appId, wv] of getRegisteredWebviews()) {
    if (only && !only.includes(appId)) continue;
    try {
      // URL nettoyée de ses jetons éphémères (CSRF Roundcube…) si besoin
      const clean = reloadUrlFor(apps.find((a) => a.id === appId)?.url);
      if (clean) wv.loadURL(clean);
      else wv.reload();
    } catch {
      /* ignore */
    }
  }
}

export async function checkExtension(ext) {
  const res = await window.electronAPI?.extensionDev?.check(ext.path);
  useExtensionDev.getState().setReport(ext.id, report(res));
}

export async function reloadExtension(ext) {
  const res = await window.electronAPI?.extensionDev?.reload({ id: ext.id, path: ext.path });
  const result = report(res);
  if (res?.success) {
    const next = useStore.getState().extensions.map((e) => (e.id === ext.id ? { ...e, ...res.extension } : e));
    useStore.getState().updateExtensions(next);
    clearExtensionInfoCache();
    const synced = await window.electronAPI?.syncExtensions?.(next);
    if (synced?.nativeApps) useStore.getState().syncNativeApps(synced.nativeApps);
    if (Array.isArray(synced?.apps)) {
      useExtensionApps.getState().setApps(synced.apps);
      // Même version, même adresse : sans ça, la page de l'app resterait l'ancienne.
      synced.apps.filter((a) => a.extId === res.extension.id).forEach((a) => useExtensionApps.getState().remount(a.id));
    }
    // Seulement ce qui est à l'écran : recharger toutes les apps à chaque
    // enregistrement coûterait des données pour rien.
    const { activeApp, splitView } = useStore.getState();
    reloadOpenApps([activeApp, ...(splitView?.appIds || [])]);
  }
  useExtensionDev.getState().setReport(res?.extension?.id || ext.id, result);
  return result;
}

export function startExtensionDev() {
  const api = window.electronAPI?.extensionDev;
  if (!api) return () => {};
  let sent = '';
  const push = () => {
    const items = (useStore.getState().extensions || [])
      .filter((e) => e.source === 'folder' && e.watch && e.enabled)
      .map((e) => ({ id: e.id, path: e.path }));
    const key = JSON.stringify(items);
    if (key === sent) return;
    sent = key;
    api.watch(items);
  };
  push();
  const stopStore = useStore.subscribe(push);
  // Un rechargement à la fois, sans en perdre : le dernier état gagne.
  const running = new Set();
  const again = new Set();
  const run = async (id) => {
    if (running.has(id)) return void again.add(id);
    running.add(id);
    try {
      const ext = useStore.getState().extensions.find((e) => e.id === id);
      const res = ext && (await reloadExtension(ext));
      if (res && !res.ok) {
        new Notification(`${ext.name} : non rechargée`, { body: res.errors[0] || '', silent: true });
      }
    } catch (err) {
      console.warn('[orbit] rechargement de l’extension :', err?.message || err);
    } finally {
      running.delete(id);
      if (again.delete(id)) run(id);
    }
  };
  const stopEvents = api.onChanged(({ id }) => run(id));
  return () => {
    stopStore();
    stopEvents();
    api.watch([]);
  };
}
