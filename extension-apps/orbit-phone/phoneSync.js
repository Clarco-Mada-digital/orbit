// ---------------------------------------------------------------------------
// Notifications du téléphone → store de la page (app ou surface flottante).
// Le processus principal sonde l'appareil et pousse la liste
// (`phone:notifications`) ; un appel se reconnaît à son ÉTAT, pas à sa seule
// catégorie (un appel manqué porte aussi `category=call`).
// ---------------------------------------------------------------------------
import { callPhase } from './callPhase.js';
import { usePhoneStore } from './phoneStore.js';

let dialed = null;

export function applyNotifications(payload) {
  const state = usePhoneStore.getState();
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const previous = state.activeCall;
  let phase;
  let same;
  const call = items.find((item) => {
    if (item.category !== 'call') return false;
    same = previous && previous.serial === payload.serial && previous.notification.key === item.key;
    const recent = dialed && dialed.serial === payload.serial && Date.now() - dialed.at < 30000;
    phase = callPhase(item, same ? previous.phase : null, recent);
    return phase !== 'ended' && phase !== 'unknown';
  });
  state.setNotifications(payload);
  if (call && call.key !== state.dismissedCallKey) {
    dialed = null;
    const answeredAt = same ? previous.answeredAt : null;
    state.setActiveCall({ serial: payload.serial, notification: call, phase, answeredAt });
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

phoneChannel?.addEventListener('message', ({ data }) => {
  if (data?.type === 'outgoing') dialed = { serial: data.serial, at: data.at };
  if (data?.type === 'pins' || data?.type === 'device') window.dispatchEvent(new Event('orbit:phone-pins-changed'));
});
