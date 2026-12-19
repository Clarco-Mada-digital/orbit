import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopEntry, callbackProtocol } from '../electron/launch.js';

test('Démarrage Linux avec espaces, arguments et caractères réservés', () => {
  const entry = desktopEntry('/opt/Orbit 100%.AppImage', ['/home/me/Orbit dev']);
  assert.ok(entry.includes('Exec="/opt/Orbit 100%%.AppImage" "/home/me/Orbit dev"\n'));
  assert.throws(() => desktopEntry('orbit\nExec=other'));
});

test('Retour applicatif avec un ou deux slashs et paramètres encodés', () => {
  assert.equal(callbackProtocol('My-App://login?code=a%20b&state=1'), 'my-app');
  assert.equal(callbackProtocol('com.example.app:/oauth/cb'), 'com.example.app');
});

test('Refuse les schémas internes, liens web, fichiers et arguments ambigus', () => {
  for (const value of ['https://a', 'file:///tmp/a', 'ms-settings://a', 'shell://test',
    'javascript://x', 'data://x', 'app://a"b', 'app://a b', 'app://a\nb', null]) {
    assert.equal(callbackProtocol(value), null);
  }
});
