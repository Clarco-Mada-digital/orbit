// Les écrans virtuels indépendants ne suivent pas toujours une autre activité
// Android (choix de SIM, passage du composeur aux SMS, autorisations…).
export const WINDOW_MODE_KEY = 'orbit.phone.window-mode.v1';

export function windowMode() {
  const value = localStorage.getItem(WINDOW_MODE_KEY);
  return ['shared', 'separate'].includes(value) ? value : 'auto';
}

export function usesPhoneScreen(app, mode) {
  if (mode !== 'auto') return mode === 'shared';
  return /(?:^|\.)(?:dialer|incallui|contacts|messaging|messages|mms|phone|telecom|sms|googlemessaging)(?:\.|$)/i.test(app.package)
    || /^(?:téléphone|phone|contacts|messages|messagerie|sms|appel[s]?|composeur)$/i.test(app.name?.trim());
}

// Une seule session miroir existe dans Orbit. La réutiliser préserve aussi
// l'écran de choix de SIM et les saisies déjà en cours.
export async function ensurePhoneScreen(api, serial, onReady) {
  const ensure = async () => {
    const state = await api.status();
    const connected = state?.devices?.find((d) => d.serial === serial && d.state === 'device');
    if (!state?.success || !serial || (state.devices && !connected)) {
      throw new Error(state?.error || 'Téléphone indisponible.');
    }
    if (state.mirror?.running) {
      if (state.mirror.serial !== serial) throw new Error('Le miroir d’un autre téléphone est ouvert. Ferme-le avant de continuer.');
    } else {
      const result = await api.startMirror({ serial, title: connected?.model || 'Téléphone' });
      if (!result?.success) throw new Error(result?.error || 'Impossible d’ouvrir le miroir Android.');
    }
    onReady?.(true);
  };
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('orbit-phone-mirror', ensure) : ensure();
}

export async function launchPhoneApp(api, serial, app, onReady, mode = windowMode()) {
  if (!usesPhoneScreen(app, mode)) {
    const result = await api.startApp({ serial, package: app.package, name: app.name || app.package });
    if (!result?.fallback || mode === 'separate') return result;
  }
  await ensurePhoneScreen(api, serial, onReady);
  return api.launch({ serial, package: app.package });
}

export async function openPhonePanel(api, serial, panel, onReady) {
  await ensurePhoneScreen(api, serial, onReady);
  // Requête HTTP sans données personnelles, uniquement sur demande explicite.
  // Le réseau peut la rediriger vers son portail dans le navigateur Android.
  if (panel === 'portal') return api.openUrl({ serial, url: 'http://neverssl.com/' });
  if (panel === 'shade') return api.expandShade({ serial });
  return api.openSettings({ serial, panel });
}

export function allowRadioChange(serial, radio, enabled) {
  if (radio !== 'wifi' || enabled || !isWireless(serial)) return true;
  return window.confirm('Orbit utilise le Wi-Fi pour joindre ce téléphone. Le désactiver coupera la connexion. Continuer ?');
}

export function isWireless(serial) {
  return /:\d+$|\._adb-tls-connect\._tcp\.?$/.test(serial);
}

export function hasPortalNotice(items = []) {
  return items.some(({ package: pkg, title, text }) =>
    /^(?:android|com\.(?:android|google\.android)\.(?:systemui|networkstack(?:\..+)?|captiveportallogin|settings))$/i.test(pkg)
    && /sign in to (?:wi.?fi|network)|se connecter (?:au réseau|à .*wi.?fi)|connexion (?:au réseau|requise)|portail captif/i.test(`${title} ${text}`));
}
