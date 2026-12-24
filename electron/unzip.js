// ---------------------------------------------------------------------------
// Extraction d'une archive ZIP non fiable (extension, moteur téléchargé).
//
// Remplace `unzip` et `Expand-Archive`, lancés en SYNCHRONE : toute l'app se
// figeait le temps de l'extraction, et une machine sans `unzip` ne pouvait
// installer aucune extension.
//
// Refusés : chemins qui sortent du dossier cible, liens symboliques, archives
// qui gonflent au-delà des limites (« bombe » ZIP).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import yauzl from 'yauzl';

const open = promisify(yauzl.open);

export async function extractZip(file, destDir, { maxBytes = 1024 ** 3, maxEntries = 20_000 } = {}) {
  const root = path.resolve(destDir);
  await fs.promises.mkdir(root, { recursive: true });
  const zip = await open(file, { lazyEntries: true });
  const openEntry = promisify(zip.openReadStream.bind(zip));
  let bytes = 0;
  let entries = 0;

  const writeEntry = async (entry) => {
    entries += 1;
    if (entries > maxEntries) throw new Error('Archive refusée : trop de fichiers');
    const target = path.resolve(root, entry.fileName);
    const rel = path.relative(root, target);
    if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error(`Archive refusée : chemin suspect (${entry.fileName})`);
    }
    if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) {
      throw new Error(`Archive refusée : lien symbolique (${entry.fileName})`);
    }
    if (entry.fileName.endsWith('/')) {
      await fs.promises.mkdir(target, { recursive: true });
      return;
    }
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const source = await openEntry(entry);
    // À la main plutôt qu'avec `pipeline` : interrompu, un flux yauzl n'émet
    // jamais « close », et l'extraction restait bloquée au lieu d'échouer.
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(target);
      const fail = (error) => {
        reject(error); // d'abord : `destroy` émet aussitôt sa propre erreur
        source.unpipe(out);
        source.destroy();
        out.destroy();
      };
      // Compté sur les octets réellement écrits : la taille annoncée par
      // l'archive est choisie par celui qui l'a fabriquée.
      source.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) fail(new Error('Archive refusée : contenu trop volumineux'));
      });
      source.on('error', fail);
      out.on('error', fail);
      out.on('finish', resolve);
      source.pipe(out);
    });
  };

  try {
    await new Promise((resolve, reject) => {
      zip.on('error', reject);
      zip.on('end', resolve);
      zip.on('entry', (entry) => writeEntry(entry).then(() => zip.readEntry(), reject));
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}
