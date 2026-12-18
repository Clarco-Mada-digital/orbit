import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callPhase } from '../extension-apps/orbit-phone/callPhase.js';
import {
  ensurePhoneScreen, hasPortalNotice, isWireless, launchPhoneApp, openPhonePanel, usesPhoneScreen,
} from '../extension-apps/orbit-phone/phoneActions.js';

const dialer = { package: 'com.samsung.android.dialer' };
const sms = { package: 'com.google.android.apps.messaging' };
const maps = { package: 'com.google.android.apps.maps' };

function bridge() {
  const calls = [];
  let mirror = null;
  const api = { status: async () => ({ success: true, mirror }) };
  for (const name of ['startMirror', 'openSettings', 'openUrl', 'launch', 'startApp', 'expandShade']) {
    api[name] = async (args) => {
      calls.push([name, args]);
      if (name === 'startMirror') mirror = { running: true, serial: args.serial };
      return { success: true };
    };
  }
  return { api, calls };
}

test('Téléphone Samsung, SMS Google et Contacts partagent le miroir, les autres fenêtres restent indépendantes', async () => {
  const { api, calls } = bridge();
  for (const app of [dialer, sms, { package: 'com.android.contacts' }, maps]) {
    await launchPhoneApp(api, 'usb', app, null, 'auto');
  }
  assert.deepEqual(calls.map(([name]) => name), ['startMirror', 'launch', 'launch', 'launch', 'startApp']);
  assert.equal(calls[2][1].package, sms.package);
  assert.equal(usesPhoneScreen(dialer, 'separate'), false);
  assert.equal(usesPhoneScreen(maps, 'shared'), true);
});

test('un autre téléphone ne peut pas remplacer un miroir ouvert', async () => {
  const { api, calls } = bridge();
  await ensurePhoneScreen(api, 'a');
  await assert.rejects(openPhonePanel(api, 'b', 'internet'), /autre téléphone/);
  assert.equal(calls.length, 1);
});

test('connexion Android et portail sur demande, sans saisie de mot de passe dans Orbit', async () => {
  const { api, calls } = bridge();
  for (const panel of ['internet', 'bluetooth', 'portal', 'shade']) await openPhonePanel(api, 'usb', panel);
  assert.deepEqual(calls.slice(1), [
    ['openSettings', { serial: 'usb', panel: 'internet' }],
    ['openSettings', { serial: 'usb', panel: 'bluetooth' }],
    ['openUrl', { serial: 'usb', url: 'http://neverssl.com/' }],
    ['expandShade', { serial: 'usb' }],
  ]);
  assert.ok(hasPortalNotice([{ package: 'android', title: 'Se connecter au réseau Wi-Fi' }]));
  assert.ok(!hasPortalNotice([{ package: 'org.example', text: 'Sign in to Wi-Fi' }]));
  assert.ok(isWireless('192.0.2.1:5555'));
  assert.ok(!isWireless('USB123'));
});

test('si le miroir échoue, ne pas ouvrir un panneau invisible', async () => {
  const { api, calls } = bridge();
  api.startMirror = async () => ({ success: false, error: 'moteur absent' });
  await assert.rejects(openPhonePanel(api, 'a', 'bluetooth'), /moteur absent/);
  assert.deepEqual(calls, []);
});

test('le bandeau ne propose de décrocher que sur une indication entrante explicite', () => {
  for (const text of ['Calling…', 'Dialling', 'Appel vers Alice', 'Vous appelez Alice', 'Numérotation', 'Appel sortant']) {
    assert.equal(callPhase({ text, ticker: 'Appel entrant' }), 'outgoing', text);
    assert.equal(callPhase({ text, title: 'Appel entrant' }), 'outgoing', text);
  }
  for (const text of ['Incoming call', 'Appel entrant', 'Alice vous appelle', 'Calling you']) {
    assert.equal(callPhase({ text }), 'ringing', text);
  }
  assert.equal(callPhase({ text: 'Vous appelez Alice', title: 'Appel entrant' }), 'outgoing');
  assert.equal(callPhase({ text: 'Ringing' }), 'uncertain');
  assert.equal(callPhase({ text: 'Ringing' }, null, true), 'outgoing');
  assert.equal(callPhase({ text: 'Appel entrant' }, null, true), 'uncertain');
  assert.equal(callPhase({ text: 'Appel entrant' }, 'outgoing'), 'outgoing');
  assert.equal(callPhase({ text: 'Appel entrant' }, 'ongoing'), 'ongoing');
  assert.equal(callPhase({ text: '00:16', ticker: 'Appel entrant' }, 'outgoing'), 'ongoing');
  assert.equal(callPhase({ text: 'Appel manqué' }, 'ongoing'), 'ended');
});
