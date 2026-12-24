// Kit pour créateurs d'extensions : modèle de départ, vérification, et suivi
// des fichiers modifiés. Sert à Orbit (Réglages → Extensions) et à la commande
// `npm run extension`. Aucune dépendance.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { APP_PERMISSIONS, parseAppManifest } from '../src/lib/extensionApps.js';
import { extensionWarnings } from './extension-warnings.js';

export const KINDS = ['page', 'app'];

export function slugOf(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

// Icône de départ : un disque uni, en PNG (Chromium refuse le SVG ici).
export function iconPng(size = 128, [r, g, b] = [99, 102, 241]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8 bits, RVBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const alpha = Math.min(1, Math.max(0, size / 2 - Math.hypot(x - c, y - c)));
      rows.set([r, g, b, Math.round(alpha * 255)], y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', zlib.deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function templateFiles({ name, kind }) {
  const id = slugOf(name);
  const base = {
    manifest_version: 3,
    name,
    version: '0.1.0',
    description: 'Ce que fait mon extension, en une phrase.',
    icons: { 128: 'icons/icon128.png' },
  };
  const icon = { 'icons/icon128.png': iconPng() };
  if (kind === 'app') {
    return {
      ...icon,
      'manifest.json': json({
        ...base,
        orbit: {
          app: { id, page: 'app.html', title: name, color: '#6366f1' },
          permissions: ['notify'],
          contributes: { commands: [{ id: 'hello', title: `${name} — dire bonjour`, palette: true }] },
        },
      }),
      'app.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>Mon app</title>
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <h1 id="title"></h1>
    <p>Ouverte <strong id="count">0</strong> fois.</p>
    <button id="hello" type="button">Dire bonjour</button>
    <script src="app.js"></script>
  </body>
</html>
`,
      'app.css': `:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }
button { font: inherit; padding: 0.5rem 1rem; cursor: pointer; }
`,
      'app.js': `// window.orbit : le pont vers Orbit. Outils disponibles : guide, §5.
const title = ${JSON.stringify(name)};
document.getElementById('title').textContent = title;

const hello = () => orbit.call('notify', 'show', { title, body: 'Bonjour !' });
document.getElementById('hello').addEventListener('click', hello);

// Commande déclarée dans le manifeste (palette Alt+K).
orbit.on((event) => {
  if (event.type !== 'command') return;
  if (event.command === 'hello') hello();
  if (event.replyId) orbit.call('app', 'reply', { replyId: event.replyId, result: { ok: true } });
});

// Données de l'app : un JSON gardé d'une ouverture à l'autre.
(async () => {
  const saved = await orbit.call('data', 'read');
  const count = (saved?.data?.count || 0) + 1;
  document.getElementById('count').textContent = count;
  await orbit.call('data', 'write', { data: { count } });
})();
`,
    };
  }
  return {
    ...icon,
    'manifest.json': json({
      ...base,
      permissions: ['storage'],
      content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'], run_at: 'document_idle' }],
      options_ui: { page: 'options.html', open_in_tab: true },
    }),
    'content.js': `// Exécuté dans chaque page ouverte dans Orbit.
(async () => {
  const { message = 'Bonjour !' } = await chrome.storage.local.get('message');
  const badge = document.createElement('div');
  badge.textContent = message;
  badge.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:8px 14px;border-radius:999px;' +
    'background:#6366f1;color:#fff;font:14px system-ui,sans-serif;cursor:pointer';
  badge.title = 'Cliquer pour fermer';
  badge.addEventListener('click', () => badge.remove());
  document.body.append(badge);
})();
`,
    'options.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <title>Options</title>
  </head>
  <body>
    <label>Message : <input id="message" /></label>
    <script src="options.js"></script>
  </body>
</html>
`,
    'options.js': `const input = document.getElementById('message');
chrome.storage.local.get('message').then(({ message = 'Bonjour !' }) => {
  input.value = message;
});
input.addEventListener('change', () => chrome.storage.local.set({ message: input.value }));
`,
  };
}

// Écrit le modèle dans <parent>/<nom> et rend ce dossier.
export function createExtension(parent, { name, kind = 'page' } = {}) {
  const title = String(name || '').trim().slice(0, 45);
  const slug = slugOf(title);
  if (!/^[a-z][a-z0-9-]/.test(slug)) throw new Error('Donnez un nom d’au moins deux caractères, qui commence par une lettre.');
  if (!KINDS.includes(kind)) throw new Error(`Type inconnu : ${kind} (${KINDS.join(' ou ')}).`);
  const dir = path.join(parent, slug);
  if (fs.existsSync(dir)) throw new Error(`Le dossier existe déjà : ${dir}`);
  for (const [rel, content] of Object.entries(templateFiles({ name: title, kind }))) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return dir;
}

const list = (value) => (Array.isArray(value) ? value : []);

// Fichiers nommés par le manifeste : [chemin, où il est cité].
function referencedFiles(m) {
  const files = Object.values(m.icons || {}).map((f) => [f, 'icons']);
  for (const cs of list(m.content_scripts)) {
    for (const f of [...list(cs?.js), ...list(cs?.css)]) files.push([f, 'content_scripts']);
  }
  files.push(
    [m.background?.service_worker, 'background.service_worker'],
    [m.options_ui?.page, 'options_ui.page'],
    [m.options_page, 'options_page'],
    [m.action?.default_popup, 'action.default_popup'],
    [m.orbit?.app?.page, 'orbit.app.page'],
    [m.orbit?.app?.overlay, 'orbit.app.overlay'],
  );
  return files.filter(([f]) => typeof f === 'string' && f);
}

// `errors` : l'extension ne marchera pas. `warnings` : à savoir.
export function checkExtension(dir) {
  const errors = [];
  const warnings = [];
  const done = (manifest = null) => ({ ok: !errors.length, errors, warnings, manifest });

  let m;
  try {
    m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    errors.push(err.code === 'ENOENT' ? 'manifest.json est absent de ce dossier.' : `manifest.json est illisible : ${err.message}`);
    return done();
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    errors.push('manifest.json doit contenir un objet.');
    return done();
  }

  if (m.manifest_version !== 3 && m.manifest_version !== 2) errors.push('« manifest_version » doit valoir 3.');
  if (typeof m.name !== 'string' || !m.name.trim()) errors.push('« name » est obligatoire.');
  if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(String(m.version || ''))) errors.push('« version » doit être faite de nombres, comme 1.0.0.');
  if (!m.description) warnings.push('Pas de « description » : la carte du magasin sera vide.');
  if (!Object.keys(m.icons || {}).length) warnings.push('Pas d’icône : Orbit affichera un pictogramme générique.');

  const root = path.resolve(dir);
  const pages = new Set();
  const scripts = new Set();
  for (const [rel, where] of referencedFiles(m)) {
    const file = path.resolve(root, rel.replace(/^\/+/, '').replace(/[?#].*$/, ''));
    if (!file.startsWith(root + path.sep)) errors.push(`${where} : « ${rel} » sort du dossier de l’extension.`);
    else if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) errors.push(`${where} : le fichier « ${rel} » n’existe pas.`);
    else if (/\.html?$/i.test(file)) pages.add(file);
    else if (where === 'content_scripts' && /\.js$/i.test(file)) scripts.add(file);
  }

  // Compilation seule : rien n'est exécuté.
  for (const file of scripts) {
    try {
      new vm.Script(fs.readFileSync(file, 'utf8'), { filename: path.relative(root, file) });
    } catch (err) {
      const line = String(err.stack || '').split('\n', 1)[0];
      errors.push(`Erreur dans ${line} : ${err.message}`);
    }
  }

  // Dans une page d'extension, Chromium refuse ces scripts sans rien afficher.
  for (const file of pages) {
    const html = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const rel = path.relative(root, file);
    for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const src = attrs.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i)?.[1];
      if (src && /^(https?:)?\/\//i.test(src)) errors.push(`${rel} : le script distant « ${src} » sera bloqué. Placez-le dans l’extension.`);
      else if (!src && body.trim() && !/type\s*=\s*["']?application\/(ld\+)?json/i.test(attrs)) {
        errors.push(`${rel} : un script écrit dans la page sera bloqué. Placez-le dans un fichier .js.`);
      }
    }
    if (/<[^>]+\son(click|load|change|input|submit)\s*=/i.test(html)) {
      warnings.push(`${rel} : les attributs « onclick », « onload »… sont bloqués. Utilisez addEventListener.`);
    }
  }

  if (m.orbit?.app && !parseAppManifest(m)) {
    errors.push('« orbit.app » est refusé : il faut un « id » (minuscules, chiffres, tirets) et une « page » (ou un « overlay » avec sa permission).');
  }
  for (const p of list(m.orbit?.permissions)) {
    if (!APP_PERMISSIONS.includes(p)) errors.push(`orbit.permissions : « ${p} » n’existe pas (${APP_PERMISSIONS.join(', ')}).`);
  }
  warnings.push(...extensionWarnings(m));
  return done(m);
}

const IGNORED = /^(\.|node_modules$)|(~|\.sw[a-z]|\.tmp)$/;
const MAX_WATCHED = 400;

// Suit des dossiers d'extension : `onChange(id)` peu après une modification.
export function createExtensionWatcher(onChange, { delay = 350 } = {}) {
  const watched = new Map(); // id → { dir, stop }

  function watchTree(id, dir) {
    let handles = [];
    let timer = null;
    const closeAll = () => {
      handles.forEach((h) => h.close());
      handles = [];
    };
    const open = () => {
      closeAll();
      const queue = [dir];
      while (queue.length && handles.length < MAX_WATCHED) {
        const current = queue.shift();
        try {
          const handle = fs.watch(current, (_type, file) => {
            if (file && IGNORED.test(String(file))) return;
            clearTimeout(timer);
            timer = setTimeout(() => {
              open(); // un sous-dossier a pu apparaître
              onChange(id);
            }, delay);
          });
          handle.on('error', () => handle.close());
          handles.push(handle);
          for (const e of fs.readdirSync(current, { withFileTypes: true })) {
            if (e.isDirectory() && !IGNORED.test(e.name)) queue.push(path.join(current, e.name));
          }
        } catch {
          /* dossier disparu entre-temps */
        }
      }
    };
    open();
    return () => {
      clearTimeout(timer);
      closeAll();
    };
  }

  return {
    // Remplace la liste suivie : [{ id, path }].
    set(items) {
      const wanted = new Map(items.map((i) => [i.id, i.path]));
      for (const [id, entry] of watched) {
        if (wanted.get(id) === entry.dir) continue;
        entry.stop();
        watched.delete(id);
      }
      for (const [id, dir] of wanted) {
        if (!watched.has(id)) watched.set(id, { dir, stop: watchTree(id, dir) });
      }
    },
  };
}
