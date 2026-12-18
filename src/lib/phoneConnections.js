// Ne jamais exposer une adresse matérielle comme nom de connexion.
const address = /(?:[\da-fx*]{2}:){5}[\da-fx*]{2}/i;
function displayName(value) {
  const name = value?.trim().replace(/^"(.*)"$/, '$1').trim();
  return name && !/^(?:<unknown ssid>|unknown|0x|null|none)$/i.test(name) && !address.test(name)
    ? name.slice(0, 128) : null;
}

export function parseWifiConnection(output) {
  const text = String(output || '');
  if (/^Wifi is disabled/im.test(text)) return { enabled: false, connected: false };
  if (/^Wifi is (?:not connected|disconnected)/im.test(text)) return { enabled: true, connected: false };
  const link = /^Wifi is connected to (.+)$/im.exec(text);
  const info = /^WifiInfo: SSID: (.*?), BSSID:/im.exec(text);
  if (link || (info && /Supplicant state: COMPLETED/i.test(text))) {
    return { enabled: true, connected: true, name: displayName(link?.[1]) || displayName(info?.[1]) };
  }
  return { enabled: /^Wifi is enabled/im.test(text) ? true : null, connected: null };
}

export function parseBluetoothConnection(output) {
  const text = String(output || '');
  const enabled = /^\s*enabled:\s*(true|false)\s*$/im.exec(text)?.[1]?.toLowerCase();
  if (enabled === 'false') return { enabled: false, connected: false };
  const state = /^\s*(?:m?ConnectionState|Connection state):\s*STATE_(\w+)/im.exec(text)?.[1]?.toUpperCase();
  if (state === 'DISCONNECTED') return { enabled: true, connected: false };
  // Une association mémorisée ne prouve pas la connexion. Ne résoudre que
  // les adresses des appareils actifs, sans parcourir l'historique des événements.
  const aliases = new Map();
  const active = new Set();
  const names = new Set();
  for (const line of text.split('\n')) {
    const id = line.match(address)?.[0]?.toUpperCase();
    const paired = id && line.split(/\[(?:BR\/EDR|\s*DUAL\s*|\s*LE\s*)\]\s*/i)[1];
    if (paired) {
      const name = displayName(paired.replace(/\s+\([^)]*\)\s*$/, ''));
      if (name && !/[X*]/.test(id)) aliases.set(id, name);
    }
    const current = /^\s*(?:m?ActiveDevice|Active Device|mConnectedDevice|Connected device)\s*[:=]\s*(.+)$/i.exec(line);
    if (!current) continue;
    const name = displayName(current[1].replace(address, '').replace(/^[\s:,(]+|[\s)]+$/g, ''));
    if (id) active.add(id);
    if (name && !/^(?:\[\]|-+|N\/A)$/i.test(name)) names.add(name);
  }
  for (const id of active) if (aliases.has(id)) names.add(aliases.get(id));
  if (state === 'CONNECTED' || active.size || names.size) {
    return { enabled: true, connected: true, name: [...names].join(', ') || null };
  }
  return { enabled: enabled === 'true' ? true : null, connected: null };
}
