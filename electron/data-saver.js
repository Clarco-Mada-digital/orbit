// Économie de données : ce qu'on refuse de télécharger, et combien chaque app
// a consommé depuis le démarrage d'Orbit. Aucune dépendance à Electron, pour
// être testé tel quel ; main.js le branche sur les requêtes.

// Une image de page dépasse rarement 300 Ko ; au-delà, c'est presque toujours
// une photo servie sans réduction.
export const HEAVY_IMAGE_BYTES = 400 * 1024;

export function headerValue(headers, name) {
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

export function bodyBytes(details) {
  const n = Number(headerValue(details?.responseHeaders, 'content-length'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isHeavyImage(details) {
  return details?.resourceType === 'image' && bodyBytes(details) > HEAVY_IMAGE_BYTES;
}

export function createDataSaver() {
  let enabled = false;
  const pages = new Map(); // id du webContents → { appId, mode }
  const usage = new Map(); // appId → { received, avoided, images }

  const usageOf = (id) => {
    const appId = pages.get(id)?.appId;
    if (!appId) return null;
    if (!usage.has(appId)) usage.set(appId, { received: 0, avoided: 0, images: 0 });
    return usage.get(appId);
  };

  return {
    setEnabled: (on) => {
      enabled = on === true;
    },
    // Rend `true` la première fois qu'on voit cette page.
    setPage(id, { appId, mode } = {}) {
      const isNew = !pages.has(id);
      pages.set(id, { appId: String(appId || ''), mode: mode === 'on' || mode === 'off' ? mode : null });
      return isNew;
    },
    forgetPage: (id) => pages.delete(id),
    // Le choix de l'app l'emporte sur le réglage général.
    activeFor(id) {
      const mode = pages.get(id)?.mode;
      return mode ? mode === 'on' : enabled;
    },
    // Réponse annoncée : `true` = ne pas la télécharger.
    refuse(details) {
      if (!this.activeFor(details.webContentsId) || !isHeavyImage(details)) return false;
      const u = usageOf(details.webContentsId);
      if (u) {
        u.avoided += bodyBytes(details);
        u.images += 1;
      }
      return true;
    },
    completed(details) {
      if (details.fromCache) return;
      const u = usageOf(details.webContentsId);
      if (u) u.received += bodyBytes(details);
    },
    usage: () => Object.fromEntries([...usage].map(([id, u]) => [id, { ...u }])),
  };
}
