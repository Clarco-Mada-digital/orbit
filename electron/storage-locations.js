// ---------------------------------------------------------------------------
// Emplacements de stockage d'Orbit : où vivent les gros fichiers, et pouvoir
// les mettre ailleurs.
//
// Pourquoi : les voix Piper, les modèles d'IA ou les données d'une extension
// pèsent des centaines de mégaoctets. Un autre programme (un autre projet, une
// autre app) a souvent DÉJÀ les mêmes fichiers. Plutôt que de les
// retélécharger dans le dossier d'Orbit, l'utilisateur désigne un dossier
// commun : Orbit y lit ce qui s'y trouve, et y range ce qu'il télécharge.
//
// Chaque emplacement a un dossier PAR DÉFAUT (sous les données d'Orbit) et,
// éventuellement, un dossier choisi par l'utilisateur, retenu dans
// `storage-locations.json`. Les modules (piper.js, voices.js, assistant.js,
// extension-apps.js…) demandent leur dossier ici à CHAQUE usage : un
// changement prend effet tout de suite, sans redémarrer.
//
// Changer de dossier peut DÉPLACER le contenu actuel. Un fichier déjà présent
// à l'arrivée, de même nom et de même taille, n'est pas recopié : c'est un
// doublon, l'original est supprimé. Un fichier de même nom mais différent est
// laissé en place (jamais écrasé) et signalé.
//
// Module sans dépendance à Electron : testé sous `node --test` dans des
// dossiers temporaires.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';

// Emplacements connus. `sub` : chemin par défaut, relatif aux données d'Orbit.
// `movable` : l'utilisateur peut choisir un autre dossier.
export const LOCATIONS = [
  { id: 'piper-voices', group: 'voice', sub: 'piper/voices', movable: true },
  { id: 'piper-engine', group: 'voice', sub: 'piper/bin', movable: true },
  { id: 'mms-tts', group: 'voice', sub: 'mms-tts', movable: true },
  // Voix découvertes (MMS, MG-Voca, Piper communautaires) : un dossier par modèle.
  { id: 'tts-models', group: 'voice', sub: 'voices', movable: true },
  { id: 'assistant', group: 'ai', sub: 'orbit-assistant', movable: true },
  { id: 'grammar', group: 'ai', sub: 'orbit-grammar', movable: false },
  { id: 'tools', group: 'tools', sub: 'bin', movable: false },
  { id: 'extensions', group: 'extensions', sub: 'extensions', movable: false },
  { id: 'sessions', group: 'browsing', sub: 'Partitions', movable: false },
  { id: 'cache', group: 'browsing', sub: 'Cache', movable: false },
];

// Données d'une app d'extension : « extension:<id> ».
const EXTENSION_PREFIX = 'extension:';
const APP_ID = /^[a-z][a-z0-9-]{1,39}$/;

export function isExtensionLocation(id) {
  return String(id || '').startsWith(EXTENSION_PREFIX) && APP_ID.test(String(id).slice(EXTENSION_PREFIX.length));
}

export function extensionLocationId(appId) {
  return `${EXTENSION_PREFIX}${appId}`;
}

let state = null; // { userData, file, overrides }

// À appeler une fois, au démarrage, avec le dossier des données d'Orbit.
export function initStorage(userData, { file } = {}) {
  const target = file || path.join(userData, 'storage-locations.json');
  let overrides = {};
  try {
    const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
    if (raw && typeof raw.overrides === 'object') {
      for (const [id, dir] of Object.entries(raw.overrides)) {
        if (knownId(id) && typeof dir === 'string' && path.isAbsolute(dir)) overrides[id] = dir;
      }
    }
  } catch {
    overrides = {};
  }
  state = { userData, file: target, overrides };
  return state;
}

function ensureInit() {
  if (!state) throw new Error('storage-locations : initStorage() n’a pas été appelé');
  return state;
}

function knownId(id) {
  return LOCATIONS.some((l) => l.id === id) || isExtensionLocation(id);
}

function definition(id) {
  const known = LOCATIONS.find((l) => l.id === id);
  if (known) return known;
  if (isExtensionLocation(id)) {
    return { id, group: 'extension', sub: path.join('extension-data', id.slice(EXTENSION_PREFIX.length)), movable: true };
  }
  return null;
}

export function defaultDir(id) {
  const def = definition(id);
  if (!def) throw new Error(`emplacement inconnu : ${id}`);
  return path.join(ensureInit().userData, def.sub);
}

// Dossier EFFECTIF d'un emplacement : celui choisi par l'utilisateur, sinon
// celui par défaut.
export function storageDir(id) {
  const { overrides } = ensureInit();
  return overrides[id] || defaultDir(id);
}

export function isCustom(id) {
  return Boolean(ensureInit().overrides[id]);
}

function save() {
  const { file, overrides } = ensureInit();
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, overrides }, null, 2));
  fs.renameSync(tmp, file);
}

// --- Taille d'un dossier ------------------------------------------------------
// Parcours asynchrone, sans suivre les liens symboliques. `limit` borne le
// nombre d'entrées visitées : un profil de navigation peut en compter des
// centaines de milliers ; au-delà, la taille est marquée « au moins ».
export async function folderSize(dir, { limit = 200_000 } = {}) {
  let bytes = 0;
  let files = 0;
  let visited = 0;
  let partial = false;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited += 1;
      if (visited > limit) {
        partial = true;
        stack.length = 0;
        break;
      }
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        try {
          bytes += (await fs.promises.stat(full)).size;
          files += 1;
        } catch {
          /* disparu entre-temps */
        }
      }
    }
  }
  return { bytes, files, partial };
}

// --- Choisir un autre dossier -----------------------------------------------
const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Un dossier acceptable pour y ranger des données ? (absolu, pas la racine,
// pas à l'intérieur de l'ancien emplacement ni l'inverse).
// Chemin réel (liens symboliques résolus), même si la fin n'existe pas encore.
function realPath(p) {
  const rest = [];
  let cur = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

export function checkTarget(id, target) {
  const dir = path.resolve(String(target || ''));
  if (!target || !path.isAbsolute(String(target))) return { ok: false, error: 'not-absolute' };
  if (path.parse(dir).root === dir) return { ok: false, error: 'root' };
  const current = storageDir(id);
  if (path.resolve(current) === dir) return { ok: false, error: 'same' };
  if (inside(dir, current) || inside(current, dir)) return { ok: false, error: 'nested' };
  // Un lien symbolique peut cacher le même dossier : déplacer reviendrait à
  // prendre chaque fichier pour son propre doublon et à le supprimer.
  const [realDir, realCurrent] = [realPath(dir), realPath(current)];
  if (realDir === realCurrent) return { ok: false, error: 'same' };
  if (inside(realDir, realCurrent) || inside(realCurrent, realDir)) return { ok: false, error: 'nested' };
  return { ok: true, dir };
}

async function sameSize(a, b) {
  try {
    const [sa, sb] = await Promise.all([fs.promises.stat(a), fs.promises.stat(b)]);
    return sa.isFile() && sb.isFile() && sa.size === sb.size;
  } catch {
    return false;
  }
}

async function moveEntry(from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    // Autre disque : copie puis suppression.
    await fs.promises.cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    await fs.promises.rm(from, { recursive: true, force: true });
  }
}

// Fusionne `from` dans `to`, récursivement. Rend les compteurs.
async function mergeInto(from, to, report) {
  let entries = [];
  try {
    entries = await fs.promises.readdir(from, { withFileTypes: true });
  } catch {
    return;
  }
  await fs.promises.mkdir(to, { recursive: true });
  for (const entry of entries) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (!fs.existsSync(dst)) {
      await moveEntry(src, dst);
      report.moved += 1;
      continue;
    }
    if (entry.isDirectory() && fs.statSync(dst).isDirectory()) {
      await mergeInto(src, dst, report);
      continue;
    }
    if (await sameSize(src, dst)) {
      // Même nom, même taille : le fichier est déjà là.
      report.savedBytes += fs.statSync(src).size;
      await fs.promises.rm(src, { force: true });
      report.deduplicated += 1;
    } else {
      report.conflicts.push(path.relative(report.base, src));
    }
  }
  // Dossier vidé : on le retire (sauf s'il reste des conflits dedans).
  try {
    if ((await fs.promises.readdir(from)).length === 0) await fs.promises.rmdir(from);
  } catch {
    /* déjà parti */
  }
}

// Change le dossier d'un emplacement.
//   move: true  → le contenu actuel est déplacé (et dédoublonné) ;
//   move: false → on pointe simplement sur le nouveau dossier, tel quel (pour
//                 utiliser des fichiers qu'un autre programme a déjà).
export async function setLocation(id, target, { move = true } = {}) {
  const def = definition(id);
  if (!def) return { success: false, error: 'unknown-location' };
  if (!def.movable) return { success: false, error: 'not-movable' };
  const check = checkTarget(id, target);
  if (!check.ok) return { success: false, error: check.error };
  const from = storageDir(id);
  const report = { moved: 0, deduplicated: 0, savedBytes: 0, conflicts: [], base: from };
  try {
    await fs.promises.mkdir(check.dir, { recursive: true });
    if (move && fs.existsSync(from)) await mergeInto(from, check.dir, report);
  } catch (err) {
    return { success: false, error: String(err.message || err), ...publicReport(report) };
  }
  const { overrides } = ensureInit();
  if (path.resolve(check.dir) === path.resolve(defaultDir(id))) delete overrides[id];
  else overrides[id] = check.dir;
  save();
  return { success: true, dir: check.dir, ...publicReport(report) };
}

function publicReport(report) {
  return {
    moved: report.moved,
    deduplicated: report.deduplicated,
    savedBytes: report.savedBytes,
    conflicts: report.conflicts.slice(0, 20),
  };
}

// Revenir au dossier par défaut (en y ramenant le contenu si `move`).
export async function resetLocation(id, { move = true } = {}) {
  if (!isCustom(id)) return { success: true, dir: defaultDir(id), moved: 0, deduplicated: 0, savedBytes: 0, conflicts: [] };
  return setLocation(id, defaultDir(id), { move });
}

// Oublie l'emplacement d'une extension désinstallée.
export function forgetLocation(id) {
  const { overrides } = ensureInit();
  if (!overrides[id]) return;
  delete overrides[id];
  save();
}

// Inventaire pour l'écran Stockage (sans les tailles, calculées à part).
export function listLocations({ extensionIds = [] } = {}) {
  const ids = [...LOCATIONS.map((l) => l.id), ...extensionIds.filter((x) => APP_ID.test(x)).map(extensionLocationId)];
  return ids.map((id) => {
    const def = definition(id);
    return {
      id,
      group: def.group,
      movable: def.movable,
      dir: storageDir(id),
      defaultDir: defaultDir(id),
      custom: isCustom(id),
      exists: fs.existsSync(storageDir(id)),
    };
  });
}
