// ---------------------------------------------------------------------------
// Notifications du téléphone → store de la page (app ou surface flottante).
// Le processus principal sonde l'appareil et pousse la liste
// (`phone:notifications`) ; un appel se reconnaît à son ÉTAT, pas à sa seule
// catégorie (un appel manqué porte aussi `category=call`).
// ---------------------------------------------------------------------------
import { describeCallState } from '../../src/lib/phone.js';
import { usePhoneStore } from './phoneStore.js';

export function applyNotifications(payload) {
  const state = usePhoneStore.getState();
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const call = items.find((item) => {
    if (item.category !== 'call') return false;
    const phase = describeCallState(item);
    return phase === 'ringing' || phase === 'ongoing' || phase === 'outgoing';
  }) || null;
  state.setNotifications(payload);
  const previous = state.activeCall;
  // Même appel, notification réécrite : on garde le décrochage local.
  const answeredAt = call && previous?.notification?.key === call.key ? previous.answeredAt : null;
  if (call && call.key !== state.dismissedCallKey) {
    state.setActiveCall({ serial: payload.serial, notification: call, answeredAt });
  } else if (!call) {
    if (previous) state.setActiveCall(null);
    if (state.dismissedCallKey) state.clearDismissedCall();
  }
}

export function startPhoneSync() {
  const api = window.electronAPI.phone;
  api.onNotifications(applyNotifications);
  api.notifications().then((res) => res?.success && applyNotifications(res)).catch(() => {});
}

// Les deux pages de l'app (l'app et la surface flottante) se parlent
// directement : même origine chrome-extension://.
export const phoneChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('orbit-phone') : null;
