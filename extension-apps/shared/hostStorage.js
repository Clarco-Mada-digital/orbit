// ---------------------------------------------------------------------------
// Stockage d'une app d'extension, pour `zustand/persist` : un objet de chaînes
// gardé dans data.json, le fichier de l'app (<userData>/extension-data/<id>/).
// Il part avec l'extension et entre dans la sauvegarde d'Orbit.
//
// `loadHostStorage(legacyKeys)` doit être attendu AVANT de créer les stores :
// la lecture est alors synchrone. Les clés absentes sont reprises une seule
// fois du stockage de l'interface d'Orbit, où l'app les gardait avant d'être
// une app d'extension (liste fermée côté Orbit : LEGACY_STORAGE).
// ---------------------------------------------------------------------------
import { call } from './bridge.js';

let cache = {};
let timer = null;

function flush() {
  clearTimeout(timer);
  timer = setTimeout(() => call('data', 'write', { data: { storage: cache } }), 400);
}

export async function loadHostStorage(legacyKeys = []) {
  const res = await call('data', 'read');
  cache = res?.ok && res.data?.storage && typeof res.data.storage === 'object' ? { ...res.data.storage } : {};
  const missing = legacyKeys.filter((k) => typeof cache[k] !== 'string');
  if (missing.length) {
    const legacy = await call('app', 'legacyStorage', { keys: missing });
    let found = false;
    for (const [k, v] of Object.entries(legacy?.values || {})) {
      if (typeof v === 'string') {
        cache[k] = v;
        found = true;
      }
    }
    if (found) flush();
  }
}

export const hostStorage = {
  getItem: (name) => (typeof cache[name] === 'string' ? cache[name] : null),
  setItem: (name, value) => {
    cache[name] = String(value);
    flush();
  },
  removeItem: (name) => {
    delete cache[name];
    flush();
  },
};
