// ---------------------------------------------------------------------------
// Essai de démarrage de l'app empaquetée.
//
//   npm run smoke -- dist-electron/linux-unpacked/orbit [options Electron]
//
// Contrôle le contenu du paquet, puis lance Orbit avec un profil neuf et jetable et vérifie par le port de
// débogage que l'interface s'affiche, que le pont vers le processus principal
// répond, qu'un <webview> se charge et que la CSP ne bloque rien.
// ---------------------------------------------------------------------------
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [binary, ...extra] = process.argv.slice(2);
if (!binary) {
  console.error('Usage : npm run smoke -- <binaire Orbit> [options]');
  process.exit(1);
}
const TIMEOUT_MS = 45_000;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const child = spawn(path.resolve(binary), [`--user-data-dir=${profile}`, '--remote-debugging-port=0', ...extra], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output += d; });

// Attend une valeur « vraie » ; s'arrête si l'app meurt entre-temps.
async function until(label, probe) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Orbit s'est arrêté (code ${child.exitCode}) : ${label}`);
    const value = await probe();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`Délai dépassé : ${label}`);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('port de débogage injoignable'));
  });
  let id = 0;
  const waiting = new Map();
  const problems = [];
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      problems.push(`exception : ${d.exception?.description || d.text}`);
    } else if (msg.method === 'Log.entryAdded' && /Content Security Policy/i.test(msg.params.entry.text)) {
      problems.push(`CSP : ${msg.params.entry.text}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || expression);
    return result?.result?.value;
  };
  return { send, evaluate, problems, close: () => socket.close() };
}

// Racine de l'archive livrée : tout intrus (profil de développement avec ses
// cookies, `.env`, sources…) serait publié avec l'app.
const PACKAGED = new Set(['THIRD_PARTY_NOTICES.md', 'build', 'dist', 'electron', 'node_modules', 'package.json', 'src']);
function checkArchive() {
  const resources = process.platform === 'darwin' ? '../Resources' : 'resources';
  const fd = fs.openSync(path.join(path.dirname(path.resolve(binary)), resources, 'app.asar'));
  try {
    // En-tête d'une archive asar : la taille du JSON, puis l'arborescence.
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const json = Buffer.alloc(head.readUInt32LE(12));
    fs.readSync(fd, json, 0, json.length, 16);
    const extra = Object.keys(JSON.parse(json).files).filter((name) => !PACKAGED.has(name));
    if (extra.length) throw new Error(`fichiers imprévus dans le paquet : ${extra.join(', ')}`);
  } finally {
    fs.closeSync(fd);
  }
}

let failed = false;
try {
  checkArchive();
  console.log('✓ le paquet ne contient que les fichiers prévus');
  const port = await until('ouverture du port de débogage', () =>
    /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(output)?.[1]);
  const target = await until("page de l'interface", async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    return list.find((t) => t.type === 'page' && t.url.includes('/dist/index.html'));
  });
  const page = await connect(target.webSocketDebuggerUrl);
  await page.send('Runtime.enable');
  await page.send('Log.enable');

  await until("affichage de l'interface", () =>
    page.evaluate("document.querySelector('#root')?.childElementCount > 0 && document.body.innerText.trim().length > 0"));
  console.log("✓ l'interface s'affiche");

  const lock = await page.evaluate('window.electronAPI.security.getState()');
  if (typeof lock?.appUnlocked !== 'boolean') throw new Error('le processus principal ne répond pas');
  console.log('✓ le processus principal répond');

  if (!(await page.evaluate("document.fonts.load('16px Inter').then((f) => f.length > 0)"))) {
    throw new Error('police Inter introuvable');
  }
  console.log('✓ les polices sont embarquées');

  await page.evaluate(`new Promise((resolve, reject) => {
    const view = document.createElement('webview');
    view.partition = 'smoke';
    view.src = 'data:text/html,<title>ok</title>';
    view.addEventListener('dom-ready', () => { view.remove(); resolve(true); });
    setTimeout(() => reject(new Error('webview muet')), 15000);
    document.body.append(view);
  })`);
  console.log('✓ un <webview> se charge');

  await page.evaluate("window.__smoke = 0; const s = document.createElement('script'); s.textContent = 'window.__smoke = 1'; document.head.append(s); s.remove()");
  if (await page.evaluate('window.__smoke')) throw new Error("un script injecté s'exécute : CSP absente");
  console.log('✓ un script injecté est bloqué');

  await sleep(2000); // erreurs tardives (modules à la demande, minuteries)
  // Le dernier contrôle provoque lui-même un refus : on l'écarte.
  const problems = page.problems.filter((p) => !/inline script/i.test(p));
  if (problems.length) throw new Error(problems.join('\n'));
  console.log('✓ aucune erreur dans la console');
  page.close();
} catch (error) {
  failed = true;
  console.error(`✗ ${error.message}\n--- journal d'Orbit ---\n${output.slice(-4000)}`);
} finally {
  const gone = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r));
  child.kill();
  await Promise.race([gone, sleep(5000).then(() => child.kill('SIGKILL'))]);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
