// ---------------------------------------------------------------------------
// Bibliothèque de notes (app native « Notes », activée par l'extension Notes).
//
// UNE NOTE EST UN VRAI FICHIER : `<profil>/notes/<dossier>/<titre>.md`. Pas de
// base de données : les notes se retrouvent dans l'explorateur, se
// sauvegardent avec le reste, s'ouvrent avec n'importe quel éditeur, et ne
// sont jamais prisonnières d'Orbit.
//
//   notes/
//     .orbit-notes.json        épinglées (liste d'identifiants)
//     .corbeille/<horodatage>__<chemin aplati>   notes supprimées
//     Idées.md
//     Travail/Réunion lundi.md
//
// L'IDENTIFIANT d'une note est son chemin RELATIF (« Travail/Réunion lundi.md »,
// séparateur « / » sur tous les systèmes). Tout chemin reçu de l'interface est
// résolu puis VÉRIFIÉ : il doit rester sous la racine, sans « .. », et ne viser
// qu'un .md ou un .txt. Le pont IPC ne peut donc pas servir à lire ou écrire
// autre chose que les notes.
//
// Module sans Electron (seulement node:fs/path), testé par
// test/notes-library.test.js sur un dossier temporaire.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';

export const NOTE_EXTENSIONS = ['.md', '.txt'];
const META = '.orbit-notes.json';
const TRASH = '.corbeille';
const MAX_NOTE_BYTES = 8 * 1024 * 1024;
const MAX_NAME = 120;
// Au-delà, la liste ne lit plus le début des fichiers pour l'aperçu : elle
// reste instantanée même avec des milliers de notes.
const EXCERPT_BYTES = 2048;

// Nom de fichier sûr sur Windows, macOS et Linux, sans changer ce qu'on lit.
export function safeName(raw) {
  const cleaned = String(raw ?? '')
    // Caractères de contrôle compris : interdits dans un nom de fichier.
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, MAX_NAME);
  // Noms réservés de Windows : « CON.md » ne s'enregistre pas là-bas.
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned)) return `${cleaned} (note)`;
  return cleaned;
}

const toId = (rel) => rel.split(path.sep).join('/');

export function createNotesLibrary(root) {
  const resolveInside = (id, { folder = false } = {}) => {
    const rel = String(id ?? '').replace(/\\/g, '/');
    if (rel.split('/').some((part) => part === '..')) return null;
    const full = path.resolve(root, rel);
    if (full !== root && !full.startsWith(root + path.sep)) return null;
    const relative = path.relative(root, full);
    // Ni la corbeille ni les fichiers techniques ne sont des notes.
    if (relative.split(path.sep)[0] === TRASH || path.basename(full) === META) return null;
    if (!folder && !NOTE_EXTENSIONS.includes(path.extname(full).toLowerCase())) return null;
    return full;
  };

  const ensureRoot = () => fs.mkdirSync(root, { recursive: true });

  const readMeta = () => {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(root, META), 'utf8'));
      return { pinned: Array.isArray(raw.pinned) ? raw.pinned.filter((p) => typeof p === 'string') : [] };
    } catch {
      return { pinned: [] };
    }
  };
  const writeMeta = (meta) => {
    ensureRoot();
    fs.writeFileSync(path.join(root, META), JSON.stringify(meta, null, 2));
  };

  // Titre affiché : le premier titre markdown s'il y en a un, sinon le nom
  // du fichier. Une note « Sans titre.md » qui commence par « # Courses »
  // s'appelle Courses dans la liste.
  const describe = (full, stat, head) => {
    const id = toId(path.relative(root, full));
    const ext = path.extname(full);
    const base = path.basename(full, ext);
    const heading = /^\s*#\s+(.+)$/m.exec(head)?.[1]?.trim();
    const body = head
      .replace(/^\s*#{1,6}\s+.*$/m, '')
      .replace(/[#>*_`~[\]()!-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      id,
      name: base,
      title: heading || base,
      folder: toId(path.dirname(path.relative(root, full))).replace(/^\.$/, ''),
      kind: ext.toLowerCase() === '.txt' ? 'text' : 'markdown',
      modified: stat.mtimeMs,
      created: stat.birthtimeMs || stat.mtimeMs,
      size: stat.size,
      excerpt: body.slice(0, 160),
    };
  };

  const readHead = (full) => {
    let fd;
    try {
      fd = fs.openSync(full, 'r');
      const buf = Buffer.alloc(EXCERPT_BYTES);
      const n = fs.readSync(fd, buf, 0, EXCERPT_BYTES, 0);
      return buf.subarray(0, n).toString('utf8');
    } catch {
      return '';
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  };

  const walk = (dir, out, folders) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        folders.push(toId(path.relative(root, full)));
        walk(full, out, folders);
      } else if (entry.isFile() && NOTE_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) {
        try {
          out.push(describe(full, fs.statSync(full), readHead(full)));
        } catch {
          /* fichier disparu pendant la lecture */
        }
      }
    }
  };

  // Un nom libre dans un dossier : « Idée.md », puis « Idée 2.md »…
  const uniquePath = (dir, base, ext, except = null) => {
    let candidate = path.join(dir, `${base}${ext}`);
    let n = 2;
    while (fs.existsSync(candidate) && candidate !== except) {
      candidate = path.join(dir, `${base} ${n}${ext}`);
      n += 1;
    }
    return candidate;
  };

  const api = {
    root,

    list() {
      ensureRoot();
      const notes = [];
      const folders = [];
      walk(root, notes, folders);
      const { pinned } = readMeta();
      const pinnedSet = new Set(pinned);
      for (const note of notes) note.pinned = pinnedSet.has(note.id);
      notes.sort((a, b) => b.modified - a.modified);
      return { notes, folders: folders.sort((a, b) => a.localeCompare(b)) };
    },

    read(id) {
      const full = resolveInside(id);
      if (!full) return { ok: false, reason: 'bad-id' };
      try {
        const stat = fs.statSync(full);
        if (stat.size > MAX_NOTE_BYTES) return { ok: false, reason: 'too-big' };
        return { ok: true, id: toId(path.relative(root, full)), text: fs.readFileSync(full, 'utf8'), modified: stat.mtimeMs };
      } catch {
        return { ok: false, reason: 'missing' };
      }
    },

    // Écriture atomique : un fichier temporaire puis un renommage. Une coupure
    // de courant au milieu laisse l'ancienne version, jamais une note coupée.
    write(id, text) {
      const full = resolveInside(id);
      if (!full) return { ok: false, reason: 'bad-id' };
      if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_NOTE_BYTES) return { ok: false, reason: 'too-big' };
      try {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        const tmp = `${full}.orbit-tmp`;
        fs.writeFileSync(tmp, text, 'utf8');
        fs.renameSync(tmp, full);
        return { ok: true, id: toId(path.relative(root, full)), modified: fs.statSync(full).mtimeMs };
      } catch (err) {
        return { ok: false, reason: 'write-failed', detail: String(err?.message || err) };
      }
    },

    create({ folder = '', title = '', kind = 'markdown', text } = {}) {
      const dir = resolveInside(folder, { folder: true });
      if (!dir) return { ok: false, reason: 'bad-folder' };
      const ext = kind === 'text' ? '.txt' : '.md';
      const base = safeName(title) || 'Sans titre';
      fs.mkdirSync(dir, { recursive: true });
      const full = uniquePath(dir, base, ext);
      const body = typeof text === 'string' ? text : kind === 'text' ? '' : `# ${title || base}\n\n`;
      return api.write(toId(path.relative(root, full)), body);
    },

    // Renommer (et/ou déplacer vers un autre dossier). L'extension est gardée :
    // une note markdown reste une note markdown.
    rename(id, { name, folder } = {}) {
      const full = resolveInside(id);
      if (!full || !fs.existsSync(full)) return { ok: false, reason: 'bad-id' };
      const ext = path.extname(full);
      const targetDir = folder === undefined ? path.dirname(full) : resolveInside(folder, { folder: true });
      if (!targetDir) return { ok: false, reason: 'bad-folder' };
      const base = name === undefined ? path.basename(full, ext) : safeName(name);
      if (!base) return { ok: false, reason: 'bad-name' };
      fs.mkdirSync(targetDir, { recursive: true });
      const target = uniquePath(targetDir, base, ext, full);
      if (target !== full) fs.renameSync(full, target);
      const nextId = toId(path.relative(root, target));
      const meta = readMeta();
      if (meta.pinned.includes(id)) {
        meta.pinned = meta.pinned.map((p) => (p === id ? nextId : p));
        writeMeta(meta);
      }
      return { ok: true, id: nextId };
    },

    setPinned(id, pinned) {
      if (!resolveInside(id)) return { ok: false, reason: 'bad-id' };
      const meta = readMeta();
      const set = new Set(meta.pinned);
      if (pinned) set.add(id);
      else set.delete(id);
      writeMeta({ ...meta, pinned: [...set] });
      return { ok: true };
    },

    // Supprimer = mettre à la corbeille. Le nom garde le chemin d'origine
    // (« Travail__Réunion.md ») pour pouvoir restaurer au bon endroit.
    remove(id) {
      const full = resolveInside(id);
      if (!full || !fs.existsSync(full)) return { ok: false, reason: 'bad-id' };
      const trashDir = path.join(root, TRASH);
      fs.mkdirSync(trashDir, { recursive: true });
      const flat = toId(path.relative(root, full)).split('/').join('__');
      fs.renameSync(full, path.join(trashDir, `${Date.now()}__${flat}`));
      api.setPinned(id, false);
      return { ok: true };
    },

    // Note créée puis abandonnée sans un mot : supprimée pour de bon, sans
    // passer par la corbeille. Vérifié ICI sur le contenu réel du fichier —
    // l'interface ne peut pas faire disparaître une note qui contient du texte.
    discardIfEmpty(id) {
      const res = api.read(id);
      if (!res.ok) return { ok: false, reason: res.reason };
      if (res.text.replace(/^\s*#*\s*$/gm, '').trim()) return { ok: false, reason: 'not-empty' };
      fs.rmSync(resolveInside(id), { force: true });
      api.setPinned(id, false);
      return { ok: true };
    },

    listTrash() {
      const trashDir = path.join(root, TRASH);
      let entries = [];
      try {
        entries = fs.readdirSync(trashDir);
      } catch {
        return [];
      }
      return entries
        .map((file) => {
          const m = /^(\d+)__(.+)$/.exec(file);
          if (!m) return null;
          const original = m[2].split('__').join('/');
          return {
            trashId: file,
            deleted: Number(m[1]),
            original,
            title: path.basename(original, path.extname(original)),
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.deleted - a.deleted);
    },

    restore(trashId) {
      if (!/^\d+__[^/\\]+$/.test(String(trashId)) || String(trashId).includes('..')) return { ok: false, reason: 'bad-id' };
      const from = path.join(root, TRASH, trashId);
      if (!fs.existsSync(from)) return { ok: false, reason: 'missing' };
      const original = trashId.replace(/^\d+__/, '').split('__').join('/');
      const target = resolveInside(original);
      if (!target) return { ok: false, reason: 'bad-id' };
      const ext = path.extname(target);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const free = uniquePath(path.dirname(target), path.basename(target, ext), ext);
      fs.renameSync(from, free);
      return { ok: true, id: toId(path.relative(root, free)) };
    },

    purge(trashId) {
      if (!/^\d+__[^/\\]+$/.test(String(trashId)) || String(trashId).includes('..')) return { ok: false, reason: 'bad-id' };
      try {
        fs.rmSync(path.join(root, TRASH, trashId), { force: true });
        return { ok: true };
      } catch {
        return { ok: false, reason: 'missing' };
      }
    },

    emptyTrash() {
      fs.rmSync(path.join(root, TRASH), { recursive: true, force: true });
      return { ok: true };
    },

    createFolder(name, parent = '') {
      const base = safeName(name);
      const dir = resolveInside(parent ? `${parent}/${base}` : base, { folder: true });
      if (!base || !dir) return { ok: false, reason: 'bad-name' };
      fs.mkdirSync(dir, { recursive: true });
      return { ok: true, folder: toId(path.relative(root, dir)) };
    },

    // Un dossier ne se supprime que vide : ses notes doivent passer par la
    // corbeille une à une, on ne fait pas disparaître un dossier plein.
    removeFolder(folder) {
      const dir = resolveInside(folder, { folder: true });
      if (!dir || dir === root) return { ok: false, reason: 'bad-folder' };
      try {
        fs.rmdirSync(dir);
        return { ok: true };
      } catch {
        return { ok: false, reason: 'not-empty' };
      }
    },

    // Recherche plein texte, insensible à la casse et aux accents. Rend les
    // notes trouvées avec un extrait autour de la première occurrence.
    search(query, limit = 50) {
      const needle = fold(String(query || '').trim());
      if (!needle) return [];
      const { notes } = api.list();
      const hits = [];
      for (const note of notes) {
        const res = api.read(note.id);
        if (!res.ok) continue;
        const hay = fold(res.text);
        const inTitle = fold(note.title).includes(needle);
        const at = hay.indexOf(needle);
        if (!inTitle && at === -1) continue;
        const start = Math.max(0, at - 50);
        const snippet =
          at === -1
            ? note.excerpt
            : res.text
                .slice(start, at + needle.length + 70)
                .replace(/[#>*_`~]/g, '')
                .replace(/\s+/g, ' ')
                .trim();
        hits.push({ ...note, snippet, score: inTitle ? 2 : 1 });
        if (hits.length >= limit) break;
      }
      return hits.sort((a, b) => b.score - a.score || b.modified - a.modified);
    },
  };
  return api;
}

// Sans accents ni majuscules : « reunion » trouve « Réunion ».
export function fold(text) {
  return String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
