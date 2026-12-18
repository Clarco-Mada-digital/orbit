// ---------------------------------------------------------------------------
// Surface flottante du Téléphone : le dock épinglé et le bandeau d'appel, au
// -dessus de toute la fenêtre d'Orbit. La page est transparente ; Orbit ne lui
// donne la souris que sur les zones qu'elle déclare (voir trackOverlayHits).
// ---------------------------------------------------------------------------
import { createRoot } from 'react-dom/client';
import '../shared/app.css';
import { trackOverlayHits } from './overlayHits.js';
import { call, onChannel, onCommand, openApp } from '../shared/bridge.js';
import { installPhoneAPI } from './phoneBridge.js';
import { startPhoneSync, phoneChannel } from './phoneSync.js';
import { usePhoneStore } from './phoneStore.js';
import PhoneFloatingAccess from './PhoneFloatingAccess.jsx';

document.documentElement.classList.add('orbit-overlay');
installPhoneAPI();
startPhoneSync();

// Ouvrir le téléphone (dock, alerte système, cloche) : c'est la page de l'app
// qui s'affiche. Elle peut ne pas être encore chargée : la demande reste en
// attente jusqu'à ce qu'elle la réclame (« pending? »).
let pending = null;
function openPhone(pkg) {
  pending = { pkg: pkg || null, at: Date.now() };
  phoneChannel?.postMessage({ type: 'open', pkg: pending.pkg });
  openApp();
}
phoneChannel?.addEventListener('message', (e) => {
  if (e.data?.type === 'pending?' && pending && Date.now() - pending.at < 30000) {
    phoneChannel.postMessage({ type: 'open', pkg: pending.pkg });
    pending = null;
  }
});
usePhoneStore.subscribe((s, prev) => {
  if (s.open && !prev.open) {
    openPhone(s.requestedPackage);
    usePhoneStore.setState({ open: false, requestedPackage: null });
  }
});
onChannel('phone:open-request', ({ package: pkg } = {}) => openPhone(pkg));

// Pastille du bouton Téléphone d'Orbit, et notifications dans sa cloche.
const FEED = { title: 'Téléphone', empty: 'Aucune notification sur le téléphone.', clear: true, more: 'Ouvrir le volet du téléphone' };
let lastSig = null;
usePhoneStore.subscribe((s) => {
  const sig = s.notifications.map((n) => n.key).join('|');
  if (sig === lastSig) return;
  lastSig = sig;
  call('app', 'setBadge', { count: s.notifications.length });
  call('app', 'setFeed', { feed: { ...FEED, items: s.notifications.map((n) => ({ id: n.key, title: n.title || n.package, body: n.text || '' })) } });
});
call('app', 'setFeed', { feed: { ...FEED, items: [] } });

const phone = () => window.electronAPI.phone;
onCommand('feedOpen', ({ id }) => {
  const item = usePhoneStore.getState().notifications.find((n) => n.key === id);
  openPhone(item?.package || null);
  return { ok: true };
});
onCommand('feedDismiss', async ({ id }) => {
  const { serial } = usePhoneStore.getState();
  usePhoneStore.getState().removeNotification(id);
  if (serial) await phone().dismissNotification({ serial, key: id }).catch(() => {});
  return { ok: true };
});
onCommand('feedClear', async () => {
  const { serial, notifications } = usePhoneStore.getState();
  const keys = notifications.map((n) => n.key);
  usePhoneStore.getState().setNotifications([]);
  if (serial && keys.length) await phone().dismissNotifications({ serial, keys }).catch(() => {});
  return { ok: true };
});
onCommand('feedMore', async () => {
  const { serial } = usePhoneStore.getState();
  if (serial) await phone().expandShade({ serial }).catch(() => {});
  return { ok: true };
});

createRoot(document.getElementById('root')).render(<PhoneFloatingAccess />);
trackOverlayHits((payload) => call('app', 'overlayHits', payload));
