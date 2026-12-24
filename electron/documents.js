import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sanitizeFilename } from './download/engine.js';
import { extractOpenables } from './open-links.js';
import { hasBinaryContent } from '../src/lib/documents.js';

// ---------------------------------------------------------------------------
// Documents : lecture des fichiers pour la visionneuse d'Orbit
// ---------------------------------------------------------------------------
//
// Chromium n'affiche PAS un .md, un .json ou un .csv : selon le Content-Type
// et le Content-Disposition du serveur, il affiche du texte brut — ou déclenche
// un TÉLÉCHARGEMENT silencieux, ce qui laissait un cadre BLANC dans la page
// volante. Orbit lit donc ces documents lui-même et les met en forme.
//
// DEUX GARDE-FOUS, parce que l'interface partage son processus avec du contenu
// web (webviews) :
//   1. `documents:read` ne lit QUE les chemins que l'utilisateur a ouverts
//      lui-même (arguments du système, « Ouvrir avec », double-clic). Sans
//      cette liste, le pont IPC serait une porte ouverte sur tout le disque.
//   2. `documents:fetch` n'accepte que http(s) et ne se sert QUE des partitions
//      de pages volantes (session jetable) : on ne va jamais chercher un
//      document avec les cookies d'un compte connecté.

// Au-delà, on tronque : afficher 100 Mo de journal ne rend service à personne,
// et la limite évite de faire transiter des mégaoctets par le pont IPC.
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
// Partitions autorisées pour un document distant : celles des pages volantes.
const FLY_PARTITION = /^(persist:)?(fly|priv):/;

// Chemin absolu normalisé d'un chemin venu de l'interface. On accepte aussi la
// forme qu'Electron donne dans `pathname` sous Windows (« /C:/dossier/f.md »).
function normalizeLocalPath(filePath) {
  try {
    let p = String(filePath || '');
    if (!p) return null;
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);
    return path.resolve(p);
  } catch {
    return null;
  }
}

// Lit un flux HTTP en s'arrêtant à la limite : on ne télécharge jamais un
// fichier entier pour n'en afficher que le début.
async function readCapped(res, max) {
  if (!res.body) {
    const whole = Buffer.from(await res.arrayBuffer());
    return { buf: whole.subarray(0, max), truncated: whole.length > max };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    if (total + chunk.length > max) {
      chunks.push(chunk.subarray(0, max - total));
      truncated = true;
      try {
        await reader.cancel();
      } catch {
        /* flux déjà terminé */
      }
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buf: Buffer.concat(chunks), truncated };
}

// Décodage texte : respecte le jeu de caractères annoncé (un vieux .txt en
// windows-1252 s'affiche correctement), avec repli UTF-8 tolérant.
function decodeText(buf, contentType) {
  let charset = (String(contentType || '').match(/charset=\s*"?([\w-]+)/i) || [])[1];
  if (!charset) charset = 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export function createDocuments({ handleFromUi, getMainWindow, deliverOpenLinks, openInSystemBrowser }) {
  const openedLocalFiles = new Set();

  function rememberOpenedFile(filePath) {
    try {
      openedLocalFiles.add(path.resolve(String(filePath)));
    } catch {
      /* chemin illisible : simplement pas retenu */
    }
  }

  ipcMain.handle('documents:read', async (_event, payload = {}) => {
    const resolved = normalizeLocalPath(payload.path);
    if (!resolved) return { ok: false, reason: 'bad-path' };
    if (!openedLocalFiles.has(resolved)) return { ok: false, reason: 'not-allowed' };

    let stat;
    try {
      stat = await fs.promises.stat(resolved);
    } catch {
      return { ok: false, reason: 'missing' };
    }
    if (!stat.isFile()) return { ok: false, reason: 'not-a-file' };

    let buf;
    try {
      // On lit au plus la limite + 1 octet : inutile de charger le fichier entier
      // en mémoire pour n'en montrer que le début.
      const handle = await fs.promises.open(resolved, 'r');
      try {
        const size = Math.min(stat.size, MAX_DOCUMENT_BYTES + 1);
        buf = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buf, 0, size, 0);
        buf = buf.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    } catch (err) {
      return { ok: false, reason: 'read-failed', detail: String(err?.message || err) };
    }

    const truncated = stat.size > MAX_DOCUMENT_BYTES;
    const text = stripBom(decodeText(buf.subarray(0, Math.min(buf.length, MAX_DOCUMENT_BYTES)), ''));
    if (hasBinaryContent(text)) {
      return { ok: false, reason: 'binary', bytes: stat.size };
    }
    return { ok: true, text, bytes: stat.size, truncated, name: path.basename(resolved) };
  });

  // --- Ressources d'un document local --------------------------------------
  //
  // Un README local montre ses captures (`docs/images/hero.png`) et renvoie vers
  // d'autres pages (`docs/guide.md`). Le document lui-même a été ouvert par
  // l'utilisateur (`openedLocalFiles`) ; ce qu'il référence est résolu PAR
  // RAPPORT À LUI.
  //
  // Images : seulement des images, en lecture seule, renvoyées en data: URL —
  // rien ne quitte la machine, et un chemin vers autre chose qu'une image est
  // refusé (un document ne peut pas se servir de ce canal pour lire un fichier
  // quelconque).
  const DOC_IMAGE_TYPES = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
  };
  const MAX_DOC_IMAGE_BYTES = 15 * 1024 * 1024;

  function resolveFromDocument(base, href) {
    const doc = normalizeLocalPath(base);
    if (!doc || !openedLocalFiles.has(doc)) return { error: 'not-allowed' };
    let rel = String(href || '').trim();
    if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith('//')) return { error: 'bad-path' };
    rel = rel.replace(/[?#].*$/, '');
    try {
      rel = decodeURIComponent(rel);
    } catch {
      /* chemin non encodé : tel quel */
    }
    return { doc, target: path.resolve(path.dirname(doc), rel) };
  }

  handleFromUi('documents:asset', async (_event, { base, src } = {}) => {
    const r = resolveFromDocument(base, src);
    if (r.error) return { ok: false, reason: r.error };
    const type = DOC_IMAGE_TYPES[path.extname(r.target).slice(1).toLowerCase()];
    if (!type) return { ok: false, reason: 'not-an-image' };
    try {
      const stat = await fs.promises.stat(r.target);
      if (!stat.isFile()) return { ok: false, reason: 'not-a-file' };
      if (stat.size > MAX_DOC_IMAGE_BYTES) return { ok: false, reason: 'too-big' };
      const buf = await fs.promises.readFile(r.target);
      return { ok: true, dataUrl: `data:${type};base64,${buf.toString('base64')}` };
    } catch {
      return { ok: false, reason: 'missing' };
    }
  });

  // Lien vers un autre fichier (« voir docs/guide.md ») : ouvert dans Orbit
  // comme s'il avait été ouvert depuis le système — même tri, mêmes règles.
  handleFromUi('documents:openRelative', async (_event, { base, href } = {}) => {
    const r = resolveFromDocument(base, href);
    if (r.error) return { ok: false, reason: r.error };
    try {
      const stat = await fs.promises.stat(r.target);
      if (stat.isDirectory()) {
        shell.openPath(r.target);
        return { ok: true, folder: true };
      }
    } catch {
      return { ok: false, reason: 'missing' };
    }
    const items = extractOpenables([r.target]);
    if (!items.length) {
      // Format qu'Orbit ne sait pas montrer : l'application du système.
      shell.openPath(r.target);
      return { ok: true, external: true };
    }
    deliverOpenLinks(items);
    return { ok: true };
  });

  // Réenregistrer un document ouvert (édition JSON). Seulement le fichier que
  // l'utilisateur a ouvert, et seulement du texte : jamais un autre chemin.
  handleFromUi('documents:write', async (_event, { path: filePath, text } = {}) => {
    const resolved = normalizeLocalPath(filePath);
    if (!resolved || !openedLocalFiles.has(resolved)) return { ok: false, reason: 'not-allowed' };
    if (typeof text !== 'string' || text.length > MAX_DOCUMENT_BYTES * 4) return { ok: false, reason: 'bad-content' };
    try {
      const tmp = `${resolved}.orbit-${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, text, 'utf8');
      await fs.promises.rename(tmp, resolved);
      return { ok: true, bytes: Buffer.byteLength(text) };
    } catch (err) {
      return { ok: false, reason: 'write-failed', detail: String(err?.message || err) };
    }
  });

  // --- Éditeur de documents : enregistrer sous, ouvrir, exporter ----------
  //
  // L'éditeur (src/components/editor/) écrit un document NOUVEAU, ou une copie
  // d'un document distant, là où l'utilisateur le décide. Le chemin vient
  // TOUJOURS d'une boîte de dialogue du système : l'interface ne peut pas en
  // inventer un. Le fichier enregistré rejoint ensuite `openedLocalFiles`, donc
  // la visionneuse peut le relire et le réenregistrer (Ctrl+S) sans redemander.
  const EDITOR_SAVE_FILTERS = {
    markdown: [{ name: 'Markdown', extensions: ['md', 'markdown'] }, { name: 'Texte', extensions: ['txt'] }],
    text: [{ name: 'Texte', extensions: ['txt'] }, { name: 'Markdown', extensions: ['md'] }],
    html: [{ name: 'Page web', extensions: ['html'] }],
  };

  handleFromUi('documents:saveAs', async (_event, { defaultName, text, kind } = {}) => {
    if (typeof text !== 'string' || text.length > MAX_DOCUMENT_BYTES * 4) return { ok: false, reason: 'bad-content' };
    const filters = EDITOR_SAVE_FILTERS[kind] || [{ name: 'Tous les fichiers', extensions: ['*'] }];
    const res = await dialog.showSaveDialog(getMainWindow(), {
      defaultPath: path.join(app.getPath('documents'), sanitizeFilename(String(defaultName || 'Sans titre.md'))),
      filters: [...filters, { name: 'Tous les fichiers', extensions: ['*'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      await fs.promises.writeFile(res.filePath, text, 'utf8');
      rememberOpenedFile(res.filePath);
      return { ok: true, path: res.filePath, name: path.basename(res.filePath), url: pathToFileURL(res.filePath).href };
    } catch (err) {
      return { ok: false, reason: 'write-failed', detail: String(err?.message || err) };
    }
  });

  // « Ouvrir un fichier… » (palette Alt+K) : même circuit qu'un fichier ouvert
  // depuis le système — il arrive dans une page volante, et devient lisible.
  handleFromUi('documents:openDialog', async () => {
    const res = await dialog.showOpenDialog(getMainWindow(), {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Documents', extensions: ['md', 'markdown', 'txt', 'json', 'csv', 'log', 'html', 'xml', 'yaml', 'yml', 'js', 'ts', 'css', 'py', 'sql'] },
        { name: 'Tous les fichiers', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };
    const items = extractOpenables(res.filePaths);
    deliverOpenLinks(items);
    return { ok: true, count: items.length };
  });

  // Export PDF et impression : le HTML déjà mis en forme par l'éditeur est
  // chargé dans une fenêtre CACHÉE, sans JavaScript ni accès à Node — il ne peut
  // rien exécuter, seulement être imprimé. Elle est détruite juste après.
  async function withPrintWindow(html, fn) {
    const tmp = path.join(os.tmpdir(), `orbit-print-${process.pid}-${Date.now()}.html`);
    await fs.promises.writeFile(tmp, String(html || ''), 'utf8');
    const win = new BrowserWindow({
      show: false,
      webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    try {
      await win.loadFile(tmp);
      return await fn(win);
    } finally {
      if (!win.isDestroyed()) win.destroy();
      fs.promises.rm(tmp, { force: true }).catch(() => {});
    }
  }

  handleFromUi('documents:exportPdf', async (_event, { html, defaultName } = {}) => {
    if (typeof html !== 'string' || html.length > MAX_DOCUMENT_BYTES * 8) return { ok: false, reason: 'bad-content' };
    const res = await dialog.showSaveDialog(getMainWindow(), {
      defaultPath: path.join(app.getPath('documents'), sanitizeFilename(String(defaultName || 'Document.pdf'))),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      const pdf = await withPrintWindow(html, (win) =>
        win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } })
      );
      await fs.promises.writeFile(res.filePath, pdf);
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, reason: 'export-failed', detail: String(err?.message || err) };
    }
  });

  handleFromUi('documents:print', async (_event, { html } = {}) => {
    if (typeof html !== 'string' || html.length > MAX_DOCUMENT_BYTES * 8) return { ok: false, reason: 'bad-content' };
    try {
      return await withPrintWindow(html, (win) =>
        new Promise((resolve) => {
          win.webContents.print({ printBackground: true }, (success, reason) =>
            resolve({ ok: success, reason: success ? undefined : reason })
          );
        })
      );
    } catch (err) {
      return { ok: false, reason: 'print-failed', detail: String(err?.message || err) };
    }
  });

  ipcMain.handle('documents:fetch', async (_event, payload = {}) => {
    const url = String(payload.url || '');
    const partition = String(payload.partition || '');
    if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'bad-url' };
    // On refuse toute partition qui n'est pas celle d'une page volante : un
    // document distant ne doit jamais être récupéré avec les cookies d'un compte.
    if (!FLY_PARTITION.test(partition)) return { ok: false, reason: 'bad-partition' };

    let res;
    try {
      const ses = session.fromPartition(partition);
      res = await ses.fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { accept: 'text/*, application/json;q=0.9, */*;q=0.5' },
      });
    } catch (err) {
      const aborted = /abort/i.test(String(err?.name || err?.message || ''));
      return { ok: false, reason: aborted ? 'timeout' : 'network' };
    }
    if (!res.ok) return { ok: false, reason: 'http', status: res.status };

    const contentType = res.headers.get('content-type') || '';
    const declared = Number(res.headers.get('content-length') || 0);
    let read;
    try {
      read = await readCapped(res, MAX_DOCUMENT_BYTES + 1);
    } catch {
      return { ok: false, reason: 'read-failed' };
    }

    const truncated = read.truncated || read.buf.length > MAX_DOCUMENT_BYTES;
    const text = stripBom(decodeText(read.buf.subarray(0, MAX_DOCUMENT_BYTES), contentType));
    if (hasBinaryContent(text)) {
      return { ok: false, reason: 'binary', contentType, bytes: declared || read.buf.length };
    }
    return {
      ok: true,
      text,
      bytes: declared || read.buf.length,
      truncated,
      contentType,
    };
  });

  // JAMAIS SILENCIEUX : quand Orbit refuse un document (.docx, .zip, .exe…
  // n'ont aucun rendu ici), on rend la main au navigateur du système plutôt que
  // de ne rien faire — sinon l'utilisateur croit à un lien mort.
  //
  // Garde-fou strict : http(s) SEULEMENT. Cet appel vient de l'interface, qui
  // partage son processus avec du contenu web ; y laisser passer un schéma
  // arbitraire reviendrait à donner à n'importe quelle page le moyen de lancer
  // un programme local via shell.openExternal. Seuls les liens HTTP(S) sont admis.
  ipcMain.handle('document:openOutside', (_event, url) => {
    const u = String(url || '').trim();
    try {
      const externalUrl = new URL(u);
      if (externalUrl.protocol !== 'https:' && externalUrl.protocol !== 'http:') {
        return { success: false, reason: 'bad-url' };
      }
      openInSystemBrowser(externalUrl.href);
      return { success: true };
    } catch (err) {
      return { success: false, reason: String(err?.message || err) };
    }
  });

  // Révèle un fichier local ouvert dans le gestionnaire de fichiers du système.
  ipcMain.handle('documents:reveal', (_event, payload = {}) => {
    const resolved = normalizeLocalPath(payload.path);
    if (!resolved || !openedLocalFiles.has(resolved)) return { success: false };
    shell.showItemInFolder(resolved);
    return { success: true };
  });

  return {
    remember: rememberOpenedFile,
    isOpened: (filePath) => openedLocalFiles.has(normalizeLocalPath(filePath)),
  };
}
