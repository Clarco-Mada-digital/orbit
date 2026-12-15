import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  isGuestChannel, isAllowedSender, installWebviewIpcGuard, isOrbitUiSender, trustOrbitPage,
} from '../electron/ipc-guard.js';

function fakeEvent(type, url = 'https://example.com/') {
  const sender = new EventEmitter();
  sender.getType = () => type;
  return { sender, senderFrame: { url, parent: null } };
}

function uiEvent(url = 'file:///orbit/dist/index.html') {
  const event = fakeEvent('window', url);
  trustOrbitPage(event.sender, url);
  return event;
}

function fakeIpc() {
  const handlers = new Map();
  const listeners = new Map();
  return {
    handlers,
    listeners,
    handle(channel, fn) { handlers.set(channel, fn); },
    on(channel, fn) { listeners.set(channel, fn); return this; },
  };
}

test('canaux des pages embarquées', () => {
  assert.equal(isGuestChannel('credentials:getLogins'), true);
  assert.equal(isGuestChannel('@ghostery/adblocker/inject-cosmetic-filters'), true);
  assert.equal(isGuestChannel('orbit-dialog:open'), true);
  assert.equal(isGuestChannel('vault:list'), false);
  assert.equal(isGuestChannel('documents:read'), false);
  assert.equal(isGuestChannel(''), false);
});

test('les canaux appelés PAR les preloads de page sont autorisés', () => {
  // Régression constatée au démarrage : ces deux invoke venaient bien d'un
  // preload de page et étaient refusés (« Error: forbidden » à chaque
  // chargement). Conséquence silencieuse : le réglage d'affichage du bouton de
  // téléchargement était ignoré, et les données de test retombaient sur des
  // valeurs génériques.
  assert.equal(isGuestChannel('media:buttonSurface'), true);
  assert.equal(isGuestChannel('fakedata:get'), true);
  // Pont de lecture vocale des sites : refusé, aucun site ne pouvait parler.
  assert.equal(isGuestChannel('tts:pageInfo'), true);
  assert.equal(isGuestChannel('tts:pageInfoAsync'), true);
  assert.equal(isGuestChannel('tts:page'), true);
  assert.equal(isGuestChannel('tts:speak'), false);
});

test('autoriser ces canaux n’ouvre pas leurs voisins', () => {
  // La liste est NOMINATIVE, pas par préfixe : une page ne doit pas atteindre
  // le journal des échecs de média ni l'écriture des données de test.
  assert.equal(isGuestChannel('media:failures'), false);
  assert.equal(isGuestChannel('fakedata:set'), false);
  assert.equal(isGuestChannel('credentials:setSource'), false);
  assert.equal(isGuestChannel('credentials:setTotpOffer'), false);
});

test("seul le cadre principal de l'interface atteint les canaux privilégiés", () => {
  const ui = uiEvent();
  assert.equal(isAllowedSender(ui, 'documents:read'), true);
  assert.equal(isOrbitUiSender(ui), true);
  assert.equal(isAllowedSender(fakeEvent('window', ui.senderFrame.url), 'documents:read'), false);
  assert.equal(isAllowedSender(fakeEvent('webview'), 'documents:read'), false);
  assert.equal(isAllowedSender(fakeEvent('window'), 'documents:read'), false);
  assert.equal(isAllowedSender(fakeEvent('window'), 'credentials:totp'), true);
  assert.equal(isAllowedSender(fakeEvent('webview'), 'credentials:totp'), true);
  assert.equal(isAllowedSender({ ...ui, senderFrame: { ...ui.senderFrame, parent: ui.senderFrame } }, 'documents:read'), false);
  assert.equal(isAllowedSender({ ...ui, senderFrame: null }, 'documents:read'), false);
  ui.senderFrame.url = 'file:///tmp/document.html';
  assert.equal(isAllowedSender(ui, 'documents:read'), false);
  // webContents détruit : refus par prudence
  const broken = { sender: { getType: () => { throw new Error('destroyed'); } } };
  assert.equal(isAllowedSender(broken, 'documents:read'), false);
});

test('une fenêtre auxiliaire ne reçoit que ses canaux', () => {
  const popup = fakeEvent('window', 'file:///orbit/electron/popup.html?url=https%3A%2F%2Fexample.com');
  trustOrbitPage(popup.sender, 'file:///orbit/electron/popup.html', ['popup:close']);
  assert.equal(isAllowedSender(popup, 'popup:close'), true);
  assert.equal(isAllowedSender(popup, 'documents:read'), false);
  assert.equal(isOrbitUiSender(popup), false);
});

test('la navigation et les redirections gardent le cadre principal sur la page déclarée', () => {
  const panel = uiEvent('http://localhost:5173/panel.html?panel=assistant');
  const blocked = (eventName, url, isMainFrame = true) => {
    let prevented = false;
    panel.sender.emit(eventName, { url, isMainFrame, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  assert.equal(blocked('will-navigate', 'http://localhost:5173/panel.html?panel=proofread#anchor'), false);
  assert.equal(blocked('will-navigate', 'http://localhost:5173/another.html'), true);
  assert.equal(blocked('will-redirect', 'https://example.com/'), true);
  assert.equal(blocked('will-redirect', 'https://example.com/', false), false);
});

test('handle : une page embarquée est refusée sur un canal de l’interface', async () => {
  const ipc = installWebviewIpcGuard(fakeIpc(), { log: () => {} });
  ipc.handle('documents:read', () => 'ok');
  const fn = ipc.handlers.get('documents:read');
  assert.equal(await fn(uiEvent()), 'ok');
  assert.throws(() => fn(fakeEvent('webview')), /forbidden/);
});

test('on : sendSync refusé reçoit une réponse au lieu de bloquer', () => {
  const ipc = installWebviewIpcGuard(fakeIpc(), { log: () => {} });
  let called = false;
  ipc.on('files:pick', (event) => { called = true; event.returnValue = 'x'; });
  const event = fakeEvent('webview');
  ipc.listeners.get('files:pick')(event);
  assert.equal(called, false);
  assert.equal(event.returnValue, null);
});

test('installation idempotente', () => {
  const ipc = fakeIpc();
  installWebviewIpcGuard(ipc, { log: () => {} });
  const wrapped = ipc.handle;
  installWebviewIpcGuard(ipc, { log: () => {} });
  assert.equal(ipc.handle, wrapped);
});

// Chaque canal qu'un preload DE PAGE appelle doit être dans la liste blanche :
// sinon l'appel finit en « Error: forbidden », sans autre signe. C'est
// exactement ce qui rendait muet le bouton de téléchargement posé sur les
// vidéos (`media:downloadFromPage`) et l'état des autorisations
// (`permissions:state`).
test('tout canal appelé par un preload de page est autorisé', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = path.join(import.meta.dirname, '..', 'electron');
  const pagePreloads = [
    'credentials-preload.cjs',
    'media-button-preload.cjs',
    'media-codecs-preload.cjs',
    'tts-bridge-preload.cjs',
    'extension-app-preload.cjs',
  ];
  const missing = [];
  for (const file of pagePreloads) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const m of text.matchAll(/ipcRenderer\s*\.\s*(?:invoke|send|sendSync)\(\s*['"]([^'"]+)['"]/g)) {
      if (!isGuestChannel(m[1])) missing.push(`${m[1]} (${file})`);
    }
  }
  assert.deepEqual(missing, []);
});

test('la barre d’Orbit garde son canal de téléchargement pour elle', () => {
  // `media:download` accepte une partition choisie par l'appelant : une page
  // ne doit pas pouvoir l'atteindre (elle utiliserait les cookies d'une autre
  // app). Sa porte à elle est `media:downloadFromPage`.
  assert.equal(isGuestChannel('media:download'), false);
  assert.equal(isGuestChannel('media:downloadFromPage'), true);
});
