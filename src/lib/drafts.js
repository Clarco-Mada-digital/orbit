// ---------------------------------------------------------------------------
// Brouillons de l'éditeur : le filet de sécurité contre la perte de texte.
//
// Les pages volantes ne survivent pas à un redémarrage d'Orbit. Un document
// NOUVEAU (palette Alt+K) n'a pas encore de fichier, et un document modifié
// mais pas encore enregistré n'a que la mémoire de la fenêtre. Dans les deux
// cas, son texte est recopié ici (localStorage) quelques instants après chaque
// frappe, et retiré dès qu'il est enregistré. Après un plantage ou une
// fermeture distraite, la palette propose de rouvrir ce qui restait.
//
// Module SANS DÉPENDANCE : `storage` est injectable pour les tests
// (test/drafts.test.js).
// ---------------------------------------------------------------------------

export const DRAFTS_KEY = 'orbit.drafts';
// Au-delà, les plus anciens partent : on garde un filet, pas une archive.
export const MAX_DRAFTS = 20;
// Un brouillon ne doit pas saturer le stockage de la fenêtre (≈ 5 Mo en tout).
export const MAX_DRAFT_CHARS = 400 * 1024;

const store = (storage) => storage || globalThis.localStorage;

export function readDrafts(storage) {
  try {
    const list = JSON.parse(store(storage).getItem(DRAFTS_KEY) || '[]');
    return Array.isArray(list) ? list.filter((d) => d && typeof d.id === 'string' && typeof d.text === 'string') : [];
  } catch {
    return [];
  }
}

function writeDrafts(list, storage) {
  try {
    store(storage).setItem(DRAFTS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

// Enregistre (ou met à jour) un brouillon. Rend false si le stockage refuse.
export function saveDraft({ id, name, kind, text, filePath = null }, storage, now = Date.now()) {
  if (!id || typeof text !== 'string') return false;
  const entry = { id, name: name || 'Sans titre', kind: kind || 'markdown', text: text.slice(0, MAX_DRAFT_CHARS), filePath, updatedAt: now };
  const rest = readDrafts(storage).filter((d) => d.id !== id);
  return writeDrafts([entry, ...rest].slice(0, MAX_DRAFTS), storage);
}

export function getDraft(id, storage) {
  return readDrafts(storage).find((d) => d.id === id) || null;
}

export function removeDraft(id, storage) {
  const list = readDrafts(storage);
  const next = list.filter((d) => d.id !== id);
  if (next.length !== list.length) writeDrafts(next, storage);
}

// Identifiant de brouillon : celui d'un fichier est stable (son chemin), pour
// qu'une même modification ne crée pas un brouillon par ouverture.
export const draftIdForFile = (filePath) => `file:${filePath}`;
export const newDraftId = (now = Date.now()) => `new:${now}-${Math.random().toString(36).slice(2, 7)}`;
