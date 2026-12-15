import fs from 'node:fs/promises';
import path from 'node:path';

const IMAGE_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.avif', 'image/avif'],
]);

function validProfile(profileId) {
  return typeof profileId === 'string' && profileId.length > 0 && profileId.length <= 128;
}

async function readableImage(file) {
  const mime = IMAGE_MIME.get(path.extname(file).toLowerCase());
  if (!mime) throw new Error('unsupported-image');
  const info = await fs.stat(file);
  if (!info.isFile() || info.size <= 0 || info.size > 20 * 1024 * 1024) {
    throw new Error('image-size-limit');
  }
  return mime;
}

export async function homeImageDataUrl(file) {
  const mime = await readableImage(file);
  const data = await fs.readFile(file);
  return `data:${mime};base64,${data.toString('base64')}`;
}

async function folderImages(folderPath) {
  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && IMAGE_MIME.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  if (!names.length) throw new Error('folder-empty');
  return names;
}

async function firstReadable(folderPath, names, read) {
  for (const name of names) {
    try {
      return { name, value: await read(path.join(folderPath, name)) };
    } catch {
      // Un fichier retiré ou illisible ne bloque pas les autres images.
    }
  }
  throw new Error('folder-read-failed');
}

function imageOrder(names, previous, order) {
  const index = names.indexOf(previous);
  if (order === 'sequence') return [...names.slice(index + 1), ...names.slice(0, index + 1)];

  const shuffled = names.filter((name) => name !== previous);
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const pick = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[pick]] = [shuffled[pick], shuffled[i]];
  }
  if (index >= 0) shuffled.push(previous);
  return shuffled;
}

export function createHomeFolderStore(directory, now = Date.now) {
  const file = path.join(directory, 'folders.json');
  let profiles;
  let queue = Promise.resolve();

  async function readProfiles() {
    if (profiles) return profiles;
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      profiles = new Map(Object.entries(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}));
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      profiles = new Map();
    }
    return profiles;
  }

  function update(task) {
    const operation = queue.then(task);
    queue = operation.catch(() => {});
    return operation;
  }

  async function saveEntry(profileId, entry) {
    const updated = new Map(await readProfiles());
    if (entry) updated.set(profileId, entry);
    else updated.delete(profileId);
    await fs.mkdir(directory, { recursive: true });
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(Object.fromEntries(updated)));
    await fs.rename(temporary, file);
    profiles = updated;
  }

  async function entryFor(profileId) {
    const saved = (await readProfiles()).get(profileId);
    // Les versions précédentes enregistraient directement le chemin.
    return typeof saved === 'string' ? { folderPath: saved } : saved;
  }

  return {
    getFolder(profileId) {
      return update(async () => {
        if (!validProfile(profileId)) return { success: false, error: 'invalid-profile' };
        const entry = await entryFor(profileId);
        return { success: true, folderPath: entry?.folderPath || '' };
      });
    },

    setFolder(profileId, folderPath) {
      return update(async () => {
        if (!validProfile(profileId) || typeof folderPath !== 'string' || folderPath.length > 4096 ||
            (folderPath && !path.isAbsolute(folderPath))) {
          return { success: false, error: 'invalid-folder' };
        }
        if (folderPath) await firstReadable(folderPath, await folderImages(folderPath), readableImage);
        const previous = await entryFor(profileId);
        if (previous?.folderPath !== folderPath) {
          await saveEntry(profileId, folderPath ? { folderPath } : null);
        }
        return { success: true };
      }).catch((error) => ({ success: false, error: String(error.message || 'folder-read-failed') }));
    },

    getImage(profileId, { order, rotateMinutes, rotateOnOpen } = {}) {
      return update(async () => {
        if (!validProfile(profileId)) return { success: false, error: 'invalid-profile' };
        const saved = await entryFor(profileId);
        if (!saved?.folderPath) return { success: true, imageUrl: '' };
        const { folderPath, fileName, shownAt } = saved;
        if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) throw new Error('invalid-folder');
        const minutes = Number.isFinite(rotateMinutes) ? Math.min(1440, Math.max(5, rotateMinutes)) : 30;
        const interval = minutes * 60_000;
        if (rotateOnOpen !== true && Number.isFinite(shownAt) && now() < shownAt + interval &&
            typeof fileName === 'string' && fileName === path.basename(fileName)) {
          const current = path.join(folderPath, fileName);
          try {
            if ((await fs.lstat(current)).isFile()) {
              return { success: true, imageUrl: await homeImageDataUrl(current), nextAt: shownAt + interval };
            }
          } catch {
            // L’image mémorisée a disparu ou est devenue illisible.
          }
        }
        const names = imageOrder(await folderImages(folderPath), fileName, order);
        const { name, value } = await firstReadable(folderPath, names, homeImageDataUrl);
        const displayedAt = now();
        await saveEntry(profileId, { folderPath, fileName: name, shownAt: displayedAt });
        return { success: true, imageUrl: value, nextAt: displayedAt + interval };
      }).catch((error) => ({ success: false, error: String(error.message || 'folder-read-failed') }));
    },
  };
}
