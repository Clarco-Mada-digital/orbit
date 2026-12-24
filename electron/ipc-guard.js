// Garde IPC des pages embarquées.
//
// `ipcMain` écoute TOUS les webContents du processus, y compris les <webview>
// qui affichent des sites tiers. Leur preload (credentials-preload.cjs) est
// isolé, mais il possède `ipcRenderer` : un défaut d'isolation, ou un renderer
// compromis, donnerait alors accès aux ~180 canaux de l'interface (fichiers,
// réglages, coffre, téléchargements…). Ce garde réduit cette surface aux seuls
// canaux dont une page embarquée a réellement besoin.
//
// Les sites intégrés, détachés et leurs fenêtres de connexion partagent la
// même liste de canaux. Seul le cadre principal d'une fenêtre locale déclarée
// par le processus principal peut utiliser les autres canaux.

// Canaux utilisés par le preload des pages (credentials-preload.cjs) et par
// le preload du bloqueur de publicités (@ghostery/adblocker-electron).
const GUEST_CHANNELS = new Set([
  '@ghostery/adblocker/inject-cosmetic-filters',
  '@ghostery/adblocker/is-mutation-observer-enabled',
  'credentials:createAndSave',
  'credentials:generate',
  'credentials:getLogins',
  'credentials:ignore',
  'credentials:save',
  'credentials:shouldOffer',
  'credentials:stashPending',
  'credentials:takePending',
  'credentials:totp',
  'credentials:unlockAndSave',
  'guest:link',
  'guest:zoom',
  'guest:interact',
  'keepass:dbg',
  'orbit-dialog:open',
  'orbit-dialog:poll',
  'orbit-dialog:drop',
  // Réglage d'affichage du bouton de téléchargement posé sur les vidéos,
  // demandé par media-button-preload.cjs au début de chaque page. Sans cette
  // entrée, l'invoke était refusé : le preload retombait sur son défaut, et le
  // choix « jamais sur la vidéo » restait sans effet.
  'media:buttonSurface',
  'dataSaver:active',
  // Pastille de téléchargement posée sur les vidéos. Absente de cette liste,
  // chaque clic finissait en « Error: forbidden » : le bouton n'a jamais pu
  // télécharger quoi que ce soit. Le handler (main.js) n'utilise QUE la
  // session et l'adresse de l'expéditeur — jamais une partition fournie par
  // la page. `media:download` (barre d'Orbit, qui choisit la partition) reste
  // réservé à l'interface.
  'media:downloadFromPage',
  // État « pas encore demandé » d'une autorisation (caméra, micro,
  // notifications), lu en synchrone par credentials-preload.cjs. Refusé, la
  // page voyait « bloqué » et renonçait à demander. Lecture seule, et le
  // handler ne répond que pour l'origine de l'expéditeur.
  'permissions:state',
  // Données de test personnalisées, lues par credentials-preload.cjs pour
  // l'extension Fake Data. Même symptôme : refusé, donc le formulaire se
  // remplissait de valeurs génériques au lieu de celles de l'utilisateur.
  'fakedata:get',
  // Voix d'Orbit pour les sites (speechSynthesis), demandée par
  // tts-bridge-preload.cjs. Absents de cette liste, ils étaient refusés : le
  // pont ne se posait jamais et aucun site ne pouvait parler (bouton
  // « Lecture » muet, sans le moindre message).
  'tts:pageInfo',
  'tts:pageInfoAsync',
  'tts:page',
  // Pont des apps d'extension (Onda…), posé par extension-app-preload.cjs
  // dans LEUR page seulement. Le handler (extension-apps.js) vérifie lui-même
  // l'origine de chaque appel : le cadre principal d'une page
  // chrome-extension:// d'une app installée — un site tiers reçoit
  // « forbidden », et chaque outil exige sa permission dans le manifeste.
  'orbit-app:call',
]);

// Ces deux canaux sont en LECTURE SEULE et ne portent aucun secret : l'un
// renvoie un mot-clé d'affichage, l'autre les données de test que
// l'utilisateur a lui-même saisies pour les injecter dans des pages. Les
// ajouter n'élargit pas la surface sensible — c'est tout l'objet d'une liste
// blanche nominative plutôt que d'un préfixe `media:` ou `fakedata:`, qui
// aurait aussi ouvert les canaux voisins (`media:failures`…).

export function isGuestChannel(channel) {
  return GUEST_CHANNELS.has(channel);
}

const orbitPages = new WeakMap();

function documentUrl(value) {
  try {
    const url = new URL(value);
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

export function trustOrbitPage(contents, url, channels = null) {
  const pageUrl = documentUrl(url);
  if (!pageUrl) throw new TypeError('Invalid Orbit page URL');
  orbitPages.set(contents, { url: pageUrl, channels: channels && new Set(channels) });

  const preventLeaving = (event) => {
    if (documentUrl(event.url) !== pageUrl) event.preventDefault();
  };
  contents.on('will-navigate', preventLeaving);
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame) preventLeaving(event);
  });
}

function trustedPage(event) {
  const page = orbitPages.get(event.sender);
  const frame = event.senderFrame;
  if (!page || !frame || frame.parent !== null || documentUrl(frame.url) !== page.url) return null;
  return page;
}

export function isOrbitUiSender(event) {
  try {
    return trustedPage(event)?.channels === null;
  } catch {
    return false;
  }
}

export function isAllowedSender(event, channel) {
  try {
    const page = trustedPage(event);
    if (page && (!page.channels || page.channels.has(channel))) return true;
    const type = event.sender.getType();
    return !!event.senderFrame && (type === 'webview' || type === 'window') && isGuestChannel(channel);
  } catch {
    return false;
  }
}

// Enveloppe `handle` et `on` d'un ipcMain. À appeler AVANT d'enregistrer le
// moindre handler. Idempotent.
export function installWebviewIpcGuard(ipc, { log = console.warn } = {}) {
  if (!ipc || ipc.__orbitGuarded) return ipc;
  const rawHandle = ipc.handle.bind(ipc);
  const rawOn = ipc.on.bind(ipc);
  const deny = (channel) => log(`[orbit] IPC refusé : « ${channel} » depuis un émetteur non autorisé`);

  ipc.handle = (channel, listener) =>
    rawHandle(channel, (event, ...args) => {
      if (!isAllowedSender(event, channel)) {
        deny(channel);
        throw new Error('forbidden');
      }
      return listener(event, ...args);
    });

  // `on` sert aussi à `sendSync` : sans `returnValue`, l'émetteur resterait
  // bloqué. On répond donc `null` avant d'ignorer le message.
  const guardedOn = (channel, listener) =>
    rawOn(channel, (event, ...args) => {
      if (!isAllowedSender(event, channel)) {
        deny(channel);
        try { event.returnValue = null; } catch { /* message asynchrone */ }
        return undefined;
      }
      return listener(event, ...args);
    });
  ipc.on = guardedOn;
  ipc.addListener = guardedOn;

  Object.defineProperty(ipc, '__orbitGuarded', { value: true });
  return ipc;
}
