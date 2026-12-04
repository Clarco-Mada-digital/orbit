// ---------------------------------------------------------------------------
// Mise à jour automatique des extensions du catalogue (voir
// planExtensionUpdates dans extensionCatalog.js).
//
// Le processus principal télécharge et vérifie (taille, SHA-256) exactement
// comme pour une installation manuelle ; ici on décide quoi mettre à jour et on
// remplace l'entrée dans la liste. Les pages ne sont PAS rechargées : un script
// de page prend effet à la navigation suivante, et une app d'extension est
// remontée d'elle-même (sa clé contient sa version).
// ---------------------------------------------------------------------------
import { useStore } from '../stores/useStore';
import { useExtensionApps } from './extensionAppsStore';
import { clearExtensionInfoCache } from './extensionInfo';
import { planExtensionUpdates, compareExtensionVersions, AUTO_UPDATE_EVERY_MS } from './extensionCatalog';

let running = false;

async function applyList(nextList) {
  useStore.getState().updateExtensions(nextList);
  // Le manifeste a changé (Onda 1 « interrupteur » → Onda 2 « app ») : sans
  // vider ce cache, la barre gardait les anciennes infos et le clic
  // reproposait la mise à jour au lieu d'ouvrir l'app.
  clearExtensionInfoCache();
  const res = await window.electronAPI?.syncExtensions?.(nextList);
  if (res?.nativeApps) useStore.getState().syncNativeApps(res.nativeApps);
  if (Array.isArray(res?.apps)) useExtensionApps.getState().setApps(res.apps);
}

export async function checkExtensionUpdates({ force = false } = {}) {
  const api = window.electronAPI;
  if (running || !api?.extensionCatalog || !api?.installExtensionFromCatalog) return [];
  if (!force && useStore.getState().settings?.extensionsAutoUpdate === false) return [];
  running = true;
  const done = [];
  try {
    const catalog = await api.extensionCatalog({ refresh: true });
    // En développement, Orbit a déjà le code de la prochaine version.
    const orbitVersion = import.meta.env?.DEV ? '9999.0.0' : await api.getVersion?.();
    // Une app d'extension qui joue en ce moment : on attend le prochain tour.
    const apps = useExtensionApps.getState();
    const busy = apps.apps.filter((a) => apps.status[a.id]?.playing).map((a) => a.title);
    const plan = planExtensionUpdates(catalog?.extensions, useStore.getState().extensions, orbitVersion, busy);
    // En développement, les archives locales (extensions-dist/, pas encore
    // publiées) comptent aussi : c'est là qu'est la version qu'on teste.
    if (import.meta.env?.DEV && api.listBundledExtensions) {
      const local = await api.listBundledExtensions().catch(() => null);
      for (const entry of planExtensionUpdates(local?.extensions || [], useStore.getState().extensions, orbitVersion, busy)) {
        if (!entry.zipPath) continue;
        const i = plan.findIndex((e) => e.name === entry.name);
        // La plus récente des deux gagne.
        if (i >= 0 && compareExtensionVersions(plan[i].version, entry.version) >= 0) continue;
        if (i >= 0) plan.splice(i, 1);
        plan.push({ ...entry, local: true });
      }
    }
    for (const entry of plan) {
      const res = entry.local ? await api.installExtensionFromZip(entry.zipPath) : await api.installExtensionFromCatalog(entry.file);
      if (!res?.success || !res.extension) {
        console.warn('[orbit] mise à jour de', entry.name, 'impossible :', res?.error);
        continue;
      }
      const ext = res.extension;
      const same = (a) => a.id === ext.id || (a.name && a.name === ext.name);
      const list = useStore.getState().extensions;
      await applyList(list.map((e) => (same(e) ? { ...e, ...ext, enabled: e.enabled !== false } : e)));
      done.push({ name: entry.name, version: entry.version });
    }
  } catch (err) {
    console.warn('[orbit] vérification des mises à jour d’extensions :', err?.message || err);
  } finally {
    running = false;
  }
  return done;
}

// Au démarrage (après un court délai), puis toutes les six heures.
export function startExtensionAutoUpdate({ firstDelayMs = 45_000, onUpdated = () => {} } = {}) {
  const tick = async () => {
    const done = await checkExtensionUpdates();
    if (done.length) onUpdated(done);
  };
  const first = setTimeout(tick, firstDelayMs);
  const every = setInterval(tick, AUTO_UPDATE_EVERY_MS);
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
