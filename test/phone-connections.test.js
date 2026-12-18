import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWifiConnection, parseBluetoothConnection } from '../src/lib/phoneConnections.js';

test('Wi-Fi connecté, non connecté, coupé ou inaccessible', () => {
  assert.deepEqual(parseWifiConnection('Wifi is enabled\nWifi is connected to "Café, salle 1"'), {
    name: 'Café, salle 1', enabled: true, connected: true,
  });
  assert.equal(parseWifiConnection('WifiInfo: SSID: "Maison", BSSID: 12, Supplicant state: COMPLETED').name, 'Maison');
  assert.equal(parseWifiConnection('Wifi is connected to "<unknown ssid>"').name, null);
  assert.deepEqual(parseWifiConnection('Wifi is not connected'), { enabled: true, connected: false });
  assert.equal(parseWifiConnection('Wifi is disabled').enabled, false);
  assert.equal(parseWifiConnection('Wifi is enabled').connected, null);
  assert.equal(parseWifiConnection('Permission denied').connected, null);
});

test('Bluetooth Android : seuls les périphériques actifs sont affichés', () => {
  const saved = 'AA:BB:CC:DD:EE:FF [BR/EDR] Casque (AudioSink,Handsfree)\n00:11:22:33:44:55 [ DUAL ] Bureau';
  assert.deepEqual(parseBluetoothConnection('enabled: false\nState: BLE_ON'), { enabled: false, connected: false });
  assert.deepEqual(parseBluetoothConnection('  ConnectionState: STATE_DISCONNECTED\n' + saved), { enabled: true, connected: false });
  assert.deepEqual(parseBluetoothConnection('  ConnectionState: STATE_CONNECTED\n' + saved), { enabled: true, connected: true, name: null });
  assert.equal(parseBluetoothConnection('mActiveDevice: AA:BB:CC:DD:EE:FF\n' + saved).name, 'Casque');
  assert.equal(parseBluetoothConnection('Active device: Écouteurs').name, 'Écouteurs');
  assert.equal(parseBluetoothConnection('enabled: true\n' + saved).connected, null);
  assert.equal(parseBluetoothConnection('mActiveDevice: XX:XX:XX:XX:EE:FF').name, null);
  assert.equal(parseBluetoothConnection('mActiveDevice: null').connected, null);
});
