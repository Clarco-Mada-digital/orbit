const { contextBridge, ipcRenderer, webUtils } = require('electron');

// API exposée à l'interface React (fenêtre uniquement).
// La navigation des apps passe par les <webview> côté DOM.
// NB : pas de __dirname ici — les preloads sandboxés ne l'ont pas.
// Le preload des <webview> (KeePassXC) est injecté par le main process
// dans l'événement 'will-attach-webview' (il connaît, lui, son chemin).
contextBridge.exposeInMainWorld('electronAPI', {
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  // Plein écran (F11) : bascule + suivi d'état
  toggleFullscreen: () => ipcRenderer.invoke('window:toggleFullscreen'),
  getFullscreen: () => ipcRenderer.invoke('window:getFullscreen'),
  onFullScreenChange: (callback) => {
    const listener = (_event, fullscreen) => callback(fullscreen);
    ipcRenderer.on('window:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('window:fullscreen-changed', listener);
  },
  // Barre système (tray) + raccourci global d'invocation
  setCloseToTray: (enabled) => ipcRenderer.invoke('tray:setCloseToTray', enabled),
  setSummonHotkey: (accelerator) => ipcRenderer.invoke('tray:setSummonHotkey', accelerator),
  // Notifications système + badge de la fenêtre
  showNotification: (payload) => ipcRenderer.invoke('notifications:show', payload),
  setBadgeCount: (count) => ipcRenderer.invoke('notifications:setBadge', count),
  // Purge cookies/session d'un compte désinstallé (clé de session stable)
  clearAppSession: (payload) => ipcRenderer.invoke('sessions:clear', payload),
  // Purge les cookies d'un hôte précis (session zombie → boucle de redirection)
  clearHostSession: (payload) => ipcRenderer.invoke('sessions:clearHost', payload),
  // Extensions Chrome
  syncExtensions: (list) => ipcRenderer.invoke('extensions:sync', list),
  ensureExtensionsForPartition: (partition) =>
    ipcRenderer.invoke('extensions:ensureForPartition', partition),
  installWebStoreExtension: (idOrUrl) => ipcRenderer.invoke('extensions:installWebStore', { idOrUrl }),
  openExtensionOptions: (payload) => ipcRenderer.invoke('extensions:openOptions', payload),
  // Panneau d'action d'une extension (ce qui s'ouvre sous son icône dans un
  // navigateur). `activeTabId` = webContentsId du <webview> de l'app affichée :
  // sans lui, le panneau s'ouvre en annonçant qu'aucune page n'est ouverte.
  openExtensionPopup: (payload) => ipcRenderer.invoke('extensions:openPopup', payload),
  closeExtensionPopup: () => ipcRenderer.invoke('extensions:closePopup'),
  getExtensionInfo: (payload) => ipcRenderer.invoke('extensions:getInfo', payload),
  extensionDev: {
    create: (payload) => ipcRenderer.invoke('extensions:create', payload),
    check: (dir) => ipcRenderer.invoke('extensions:check', dir),
    watch: (items) => ipcRenderer.invoke('extensions:watch', items),
    reload: (payload) => ipcRenderer.invoke('extensions:reload', payload),
    openFolder: (id) => ipcRenderer.invoke('extensions:openFolder', id),
    onChanged: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on('extensions:changed', listener);
      return () => ipcRenderer.removeListener('extensions:changed', listener);
    },
  },
  pickExtensionFolder: () => ipcRenderer.invoke('extensions:pickFolder'),
  pickZipFile: () => ipcRenderer.invoke('extensions:pickZip'),
  installExtension: (payload) => ipcRenderer.invoke('extensions:install', payload),
  uninstallExtension: (payload) => ipcRenderer.invoke('extensions:uninstall', payload),
  exportFakeDataExtension: () => ipcRenderer.invoke('extensions:exportFakeData'),
  listBundledExtensions: () => ipcRenderer.invoke('extensions:listBundled'),
  // Magasin d'extensions : catalogue publié (lu en HTTPS, mis en cache) et
  // installation par téléchargement de l'archive.
  extensionCatalog: (payload) => ipcRenderer.invoke('extensions:catalog', payload || {}),
  installExtensionFromCatalog: (file, { background = false } = {}) =>
    ipcRenderer.invoke('extensions:installFromCatalog', { file, background }),
  // KeePassXC (auto-remplissage des identifiants)
  keepassStatus: () => ipcRenderer.invoke('keepass:status'),
  keepassAssociate: () => ipcRenderer.invoke('keepass:associate'),
  keepassSetEnabled: (enabled) => ipcRenderer.invoke('keepass:setEnabled', enabled),
  // Téléphone (adb + scrcpy) : tout passe par le processus principal.
  phone: {
    status: () => ipcRenderer.invoke('phone:status'),
    refreshDevices: () => ipcRenderer.invoke('phone:refreshDevices'),
    connect: (address, name) => ipcRenderer.invoke('phone:connect', { address, name }),
    pair: (payload) => ipcRenderer.invoke('phone:pair', payload),
    discoverWireless: () => ipcRenderer.invoke('phone:discoverWireless', {}),
    qrStart: () => ipcRenderer.invoke('phone:qrStart', {}),
    qrWait: () => ipcRenderer.invoke('phone:qrWait', {}),
    qrCancel: () => ipcRenderer.invoke('phone:qrCancel', {}),
    switchToWireless: (serial) => ipcRenderer.invoke('phone:switchToWireless', { serial }),
    forgetWireless: (payload) => ipcRenderer.invoke('phone:forgetWireless', payload),
    disconnect: (serial) => ipcRenderer.invoke('phone:disconnect', { serial }),
    listApps: (payload) => ipcRenderer.invoke('phone:listApps', payload),
    getIcon: (payload) => ipcRenderer.invoke('phone:getIcon', payload),
    clearCache: (serial) => ipcRenderer.invoke('phone:clearCache', { serial }),
    launch: (payload) => ipcRenderer.invoke('phone:launch', payload),
    // Paquet au premier plan (sert au bouton Retour : ne pas retomber sur
    // l'accueil du téléphone). Sans cette ligne, l'appel côté UI échouait
    // silencieusement.
    foreground: (payload) => ipcRenderer.invoke('phone:foreground', payload),
    openUrl: (payload) => ipcRenderer.invoke('phone:openUrl', payload),
    screen: (payload) => ipcRenderer.invoke('phone:screen', payload),
    tap: (payload) => ipcRenderer.invoke('phone:tap', payload),
    swipe: (payload) => ipcRenderer.invoke('phone:swipe', payload),
    key: (payload) => ipcRenderer.invoke('phone:key', payload),
    setRadio: (payload) => ipcRenderer.invoke('phone:setRadio', payload),
    // Sources des widgets du bureau : agenda, lecture en cours, stockage.
    calendar: (payload) => ipcRenderer.invoke('phone:calendar', payload),
    media: (payload) => ipcRenderer.invoke('phone:media', payload),
    mediaKey: (payload) => ipcRenderer.invoke('phone:mediaKey', payload),
    storage: (payload) => ipcRenderer.invoke('phone:storage', payload),
    // Sonnerie (`mode: 'normal' | 'vibrate'`) et Ne pas déranger.
    setRingerMode: (payload) => ipcRenderer.invoke('phone:setRingerMode', payload),
    setDnd: (payload) => ipcRenderer.invoke('phone:setDnd', payload),
    openSettings: (payload) => ipcRenderer.invoke('phone:openSettings', payload),
    text: (payload) => ipcRenderer.invoke('phone:text', payload),
    startMirror: (payload) => ipcRenderer.invoke('phone:startMirror', payload),
    stopMirror: () => ipcRenderer.invoke('phone:stopMirror'),
    // Chaque app Android s'ouvre dans sa propre fenêtre scrcpy native.
    startApp: (payload) => ipcRenderer.invoke('phone:startApp', payload),
    stopApp: (payload) => ipcRenderer.invoke('phone:stopApp', payload || {}),
    appSession: () => ipcRenderer.invoke('phone:appSession'),
    engineStatus: (checkUpdate) => ipcRenderer.invoke('phone:engineStatus', { checkUpdate }),
    installEngine: () => ipcRenderer.invoke('phone:installEngine'),
    getSettings: () => ipcRenderer.invoke('phone:getSettings'),
    setSettings: (settings) => ipcRenderer.invoke('phone:setSettings', settings),
    // Notifications du mobile (panneau de notifications d'Orbit)
    notifications: () => ipcRenderer.invoke('phone:notifications'),
    dismissNotification: (payload) => ipcRenderer.invoke('phone:dismissNotification', payload),
    dismissNotifications: (payload) => ipcRenderer.invoke('phone:dismissNotifications', payload),
    expandShade: (payload) => ipcRenderer.invoke('phone:expandShade', payload),
    // Journal d'appels et rappel (`mode: 'dial' | 'call'`).
    callLog: (payload) => ipcRenderer.invoke('phone:callLog', payload),
    placeCall: (payload) => ipcRenderer.invoke('phone:placeCall', payload),
    // Envoi de fichiers : le sélecteur est ouvert PAR le processus principal.
    // `folder: true` demande le sélecteur de dossiers (envoi récursif).
    sendFiles: (payload) => ipcRenderer.invoke('phone:sendFiles', payload),
    listDir: (payload) => ipcRenderer.invoke('phone:listDir', payload),
    // Glisser-déposer : chemins des fichiers lâchés (webUtils, Electron 32+).
    pushDropped: (files, payload) =>
      ipcRenderer.invoke('phone:pushDropped', {
        ...payload,
        paths: [...(files || [])].map((f) => {
          try {
            return webUtils.getPathForFile(f);
          } catch {
            return '';
          }
        }),
      }),
    pullFiles: (payload) => ipcRenderer.invoke('phone:pullFiles', payload),
    showReceived: (file) => ipcRenderer.invoke('phone:showReceived', { file }),
    // Ouvrir / glisser vers l'ordinateur un fichier du téléphone (copie locale).
    openFile: (payload) => ipcRenderer.invoke('phone:openFile', payload),
    prefetch: (payload) => ipcRenderer.invoke('phone:prefetch', payload),
    startDrag: (payload) => ipcRenderer.invoke('phone:startDrag', payload),
    cancelDrag: (token) => ipcRenderer.send('phone:cancelDrag', { token }),
    onFileSynced: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('phone:file-synced', listener);
      return () => ipcRenderer.removeListener('phone:file-synced', listener);
    },
    onNotifications: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('phone:notifications', listener);
      return () => ipcRenderer.removeListener('phone:notifications', listener);
    },
    onOpenRequest: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('phone:open-request', listener);
      return () => ipcRenderer.removeListener('phone:open-request', listener);
    },
    onEngineProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('phone:engine-progress', listener);
      return () => ipcRenderer.removeListener('phone:engine-progress', listener);
    },
    onMirrorStopped: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('phone:mirror-stopped', listener);
      return () => ipcRenderer.removeListener('phone:mirror-stopped', listener);
    },
  },
  // Source des identifiants proposés dans les pages : 'both' | 'keepass' | 'vault' | 'none'
  credentialsSetSource: (source) => ipcRenderer.invoke('credentials:setSource', source),
  // Bouton « code 2FA » proposé dans les pages après un remplissage
  credentialsSetTotpOffer: (enabled) => ipcRenderer.invoke('credentials:setTotpOffer', enabled),
  // Raccourcis globaux interceptés par le main process (même dans les apps)
  onShortcut: (callback) => {
    const listener = (_event, action, payload) => callback(action, payload);
    ipcRenderer.on('orbit:shortcut', listener);
    return () => ipcRenderer.removeListener('orbit:shortcut', listener);
  },
  // Clic sur une notification système → ouvrir l'app concernée
  onActivateApp: (callback) => {
    const listener = (_event, appId) => callback(appId);
    ipcRenderer.on('orbit:activate-app', listener);
    return () => ipcRenderer.removeListener('orbit:activate-app', listener);
  },
  // Téléchargements (progression + actions)
  onDownload: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('orbit:download', listener);
    return () => ipcRenderer.removeListener('orbit:download', listener);
  },
  openDownload: (id) => ipcRenderer.invoke('downloads:open', id),
  revealDownload: (id) => ipcRenderer.invoke('downloads:reveal', id),
  cancelDownload: (id) => ipcRenderer.invoke('downloads:cancel', id),
  pauseDownload: (id) => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('downloads:resume', id),
  listDownloads: () => ipcRenderer.invoke('downloads:list'),
  removeDownload: (id) => ipcRenderer.invoke('downloads:remove', id),
  clearDownloadHistory: () => ipcRenderer.invoke('downloads:clearHistory'),
  openDownloadsFolder: () => ipcRenderer.invoke('downloads:openFolder'),
  // Réglages de téléchargement : dossier d'enregistrement et « demander à
  // chaque fois ». `pickFolder` ouvre le sélecteur de dossiers du système.
  setDownloadPrefs: (prefs) => ipcRenderer.invoke('downloads:setPrefs', prefs),
  pickDownloadFolder: () => ipcRenderer.invoke('downloads:pickFolder'),
  homeBackground: {
    pickFolder: () => ipcRenderer.invoke('homeBackground:pickFolder'),
    getFolder: (profileId) => ipcRenderer.invoke('homeBackground:getFolder', { profileId }),
    setFolder: (profileId, folderPath) => ipcRenderer.invoke('homeBackground:setFolder', { profileId, folderPath }),
    folderImage: (payload) => ipcRenderer.invoke('homeBackground:folderImage', payload),
    onFolderChanged: (callback) => {
      const listener = (_event, profileId) => callback(profileId);
      ipcRenderer.on('homeBackground:folderChanged', listener);
      return () => ipcRenderer.removeListener('homeBackground:folderChanged', listener);
    },
    desktopImage: (previous) => ipcRenderer.invoke('homeBackground:desktopImage', previous || {}),
    dailyImage: (locale, previousDay) => ipcRenderer.invoke('homeBackground:dailyImage', { locale, previousDay }),
  },
  // Documents (visionneuse) : lire un fichier que l'utilisateur a ouvert, ou
  // récupérer un document distant via la session JETABLE d'une page volante
  // (jamais avec les cookies d'un compte connecté). Le processus principal
  // refuse tout ce qui n'entre pas dans ces deux cas.
  documents: {
    read: (payload) => ipcRenderer.invoke('documents:read', payload),
    fetch: (payload) => ipcRenderer.invoke('documents:fetch', payload),
    reveal: (payload) => ipcRenderer.invoke('documents:reveal', payload),
    // Image locale référencée par le document (data: URL), lien vers un autre
    // fichier local, réenregistrement du document ouvert.
    asset: (payload) => ipcRenderer.invoke('documents:asset', payload),
    openRelative: (payload) => ipcRenderer.invoke('documents:openRelative', payload),
    write: (payload) => ipcRenderer.invoke('documents:write', payload),
    // Éditeur : enregistrer sous (boîte du système), ouvrir, exporter, imprimer
    saveAs: (payload) => ipcRenderer.invoke('documents:saveAs', payload),
    openDialog: () => ipcRenderer.invoke('documents:openDialog'),
    exportPdf: (payload) => ipcRenderer.invoke('documents:exportPdf', payload),
    print: (payload) => ipcRenderer.invoke('documents:print', payload),
  },
  // JAMAIS SILENCIEUX : un document qu'Orbit ne sait pas afficher (bureautique,
  // archive…) est confié au navigateur du système, qui le téléchargera. Le
  // processus principal n'accepte que des adresses http(s).
  openOutside: (url) => ipcRenderer.invoke('document:openOutside', url),
  // Téléchargement vidéo/audio (yt-dlp) — mode: 'video' | 'audio'
  // `partition` : la session de l'app qui affiche la vidéo. Indispensable
  // depuis la barre d'Orbit, dont la session ne connaît aucun cookie du site
  // (voir le handler media:download).
  downloadMedia: (url, mode, partition) =>
    ipcRenderer.invoke('media:download', { url, mode, partition }),
  startDownloadUrl: (url, options) => ipcRenderer.invoke('downloads:startUrl', url, options),
  // Zoom par défaut des réglages, pour les fenêtres que le processus principal
  // ouvre lui-même (pop-ups, fenêtres ouvertes par une page).
  setDefaultZoom: (factor) => ipcRenderer.send('zoom:setDefault', factor),
  downloadDefaultTarget: (name) => ipcRenderer.invoke('downloads:defaultTarget', name),
  openTorrentLink: (url) => ipcRenderer.invoke('downloads:openTorrent', url),
  // Ouvrir une app dans une fenêtre détachée (même session)
  openDetached: (payload) => ipcRenderer.invoke('app:openDetached', payload),
  // Données de test (« Fake data ») : pousse les valeurs perso vers le main
  setFakeData: (cfg) => ipcRenderer.invoke('fakedata:set', cfg),
  setFakeDataEnabled: (enabled) => ipcRenderer.invoke('fakedata:setEnabled', enabled),
  installExtensionFromZip: (fileName) => ipcRenderer.invoke('extensions:installFromZip', fileName),
  // Mise à jour automatique
  loginStartup: (enabled) => ipcRenderer.invoke('startup:login', enabled),
  startMinimized: (enabled) => ipcRenderer.invoke('startup:minimized', enabled),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getEngineVersions: () => ipcRenderer.invoke('app:engineVersions'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  // Lance le téléchargement : il n'est plus automatique, pour qu'une centaine
  // de mégaoctets ne parte pas sans accord.
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  // Zoom appliqué dans une page (Ctrl + molette) : l'interface met à jour le
  // zoom mémorisé de l'app correspondante.
  onGuestZoom: (callback) => {
    const listener = (_e, payload) => callback(payload);
    ipcRenderer.on('orbit:guest-zoom', listener);
    return () => ipcRenderer.removeListener('orbit:guest-zoom', listener);
  },
  onUpdate: (callback) => {
    const channels = ['update:available', 'update:progress', 'update:downloaded', 'update:error'];
    const listeners = channels.map((ch) => {
      const l = (_e, payload) => callback(ch.replace('update:', ''), payload);
      ipcRenderer.on(ch, l);
      return [ch, l];
    });
    return () => listeners.forEach(([ch, l]) => ipcRenderer.removeListener(ch, l));
  },
  // Bloqueur de pub natif
  adblock: {
    setEnabled: (on) => ipcRenderer.invoke('adblock:setEnabled', on),
    getState: () => ipcRenderer.invoke('adblock:getState'),
    // Niveau de filtrage : 'standard' (pub + pistage) ou 'complet' (avec les
    // nuisances : bandeaux de cookies, widgets sociaux).
    setLevel: (level) => ipcRenderer.invoke('adblock:setLevel', level),
    // Réglage par app : 'on' | 'off' | null (suit le réglage global)
    setForContents: (webContentsId, mode) =>
      ipcRenderer.invoke('adblock:setForContents', { webContentsId, mode }),
  },
  dataSaver: {
    setEnabled: (on) => ipcRenderer.invoke('dataSaver:setEnabled', on),
    setPage: (page) => ipcRenderer.invoke('dataSaver:setPage', page),
    usage: () => ipcRenderer.invoke('dataSaver:usage'),
  },
  health: {
    engines: () => ipcRenderer.invoke('health:engines'),
    updateYtdlp: () => ipcRenderer.invoke('health:updateYtdlp'),
  },
  // Boucliers de sécurité et de confidentialité (Shields)
  shields: {
    getSiteSettings: (url) => ipcRenderer.invoke('shields:getSiteSettings', url),
    updateSiteSettings: (url, updates) =>
      ipcRenderer.invoke('shields:updateSiteSettings', url, updates),
    resetSiteSettings: (url) => ipcRenderer.invoke('shields:resetSiteSettings', url),
    getDefaults: () => ipcRenderer.invoke('shields:getDefaults'),
    updateDefaults: (updates) => ipcRenderer.invoke('shields:updateDefaults', updates),
    listSites: () => ipcRenderer.invoke('shields:listSites'),
    getBlockedStats: (webContentsId) =>
      ipcRenderer.invoke('shields:getBlockedStats', webContentsId),
    clearBlockedStats: (webContentsId) =>
      ipcRenderer.invoke('shields:clearBlockedStats', webContentsId),
    // Applique un réglage qui ne prend effet qu'au chargement suivant.
    reload: (webContentsId) => ipcRenderer.invoke('shields:reload', webContentsId),
    // La page affichée a-t-elle été réécrite en https par le bouclier ?
    // { from, to } ou null. L'interstitielle d'échec s'en sert pour ne proposer
    // « continuer en HTTP » que quand l'adresse demandée était bien en http.
    lastHttpUpgrade: (webContentsId) =>
      ipcRenderer.invoke('shields:lastHttpUpgrade', webContentsId),
    // L'utilisateur accepte une connexion en clair pour cette origine, le temps
    // de la session en cours.
    allowHttp: (url) => ipcRenderer.invoke('shields:allowHttp', url),
  },

  // Lecture vidéo : pourquoi une vidéo n'a pas démarré
  media: {
    // Requêtes de média en échec sur cette page (statut du CDN, segment bloqué
    // par le bloqueur, cookie retiré par le bouclier). Lu quand un <video>
    // tombe en panne, pour remplacer l'écran noir par une explication.
    failures: (webContentsId) => ipcRenderer.invoke('media:failures', webContentsId),
  },

  // Lecture vocale (moteur système / Piper hors ligne)
  // Réglages → Stockage : où Orbit range ses fichiers, et changer ces dossiers.
  storage: {
    list: () => ipcRenderer.invoke('storage:list'),
    size: (id) => ipcRenderer.invoke('storage:size', { id }),
    open: (id) => ipcRenderer.invoke('storage:open', { id }),
    pick: (id) => ipcRenderer.invoke('storage:pick', { id }),
    set: (id, dir, move) => ipcRenderer.invoke('storage:set', { id, dir, move }),
    reset: (id, move) => ipcRenderer.invoke('storage:reset', { id, move }),
  },
  tts: {
    state: () => ipcRenderer.invoke('tts:state'),
    setPrefs: (engine, voiceId, pages, rate, extra = {}) =>
      ipcRenderer.invoke('tts:setPrefs', { engine, voiceId, pages, rate, elevenVoiceId: extra.elevenVoiceId, elevenModelId: extra.elevenModelId }),
    elevenSetKey: (key) => ipcRenderer.invoke('tts:elevenSetKey', { key }),
    elevenClearKey: () => ipcRenderer.invoke('tts:elevenClearKey'),
    installEngine: () => ipcRenderer.invoke('tts:installEngine'),
    installVoice: (id) => ipcRenderer.invoke('tts:installVoice', { id }),
    removeVoice: (id) => ipcRenderer.invoke('tts:removeVoice', { id }),
    uninstall: () => ipcRenderer.invoke('tts:uninstall'),
    // Catalogue des voix (Hugging Face, en cache) et ses actions.
    catalog: () => ipcRenderer.invoke('tts:catalog'),
    refreshCatalog: (force = false) => ipcRenderer.invoke('tts:refreshCatalog', { force }),
    addRepo: (repo) => ipcRenderer.invoke('tts:addRepo', { repo }),
    sample: (id) => ipcRenderer.invoke('tts:sample', { id }),
    tryVoice: (ref, text) => ipcRenderer.invoke('tts:tryVoice', { ref, text }),
    preview: (text) => ipcRenderer.invoke('tts:preview', { text }),
    stop: () => ipcRenderer.invoke('tts:stop'),
    speak: (text) => ipcRenderer.invoke('tts:speak', { text }),
    // Une lecture commence ou finit (indicateur « Lecture en cours »).
    onSpeaking: (callback) => {
      const listener = (_e, info) => callback(Boolean(info?.speaking));
      ipcRenderer.on('orbit:tts-speaking', listener);
      return () => ipcRenderer.removeListener('orbit:tts-speaking', listener);
    },
    onProgress: (callback) => {
      const listener = (_e, payload) => callback(payload);
      ipcRenderer.on('orbit:tts-progress', listener);
      return () => ipcRenderer.removeListener('orbit:tts-progress', listener);
    },
    // Le dernier morceau a fini de sonner (fin RÉELLE de la phrase).
    played: (token) => ipcRenderer.send('tts:played', Number(token) || 0),
    // Flux audio brut de Piper, rejoué par l'interface (voir lib/ttsPlayer.js)
    onAudio: (handlers) => {
      const onStart = (_e, p) => handlers.start?.(p);
      const onChunk = (_e, chunk) => handlers.chunk?.(chunk);
      const onEnd = () => handlers.end?.();
      const onStop = () => handlers.stop?.();
      ipcRenderer.on('orbit:tts-start', onStart);
      ipcRenderer.on('orbit:tts-audio', onChunk);
      ipcRenderer.on('orbit:tts-end', onEnd);
      ipcRenderer.on('orbit:tts-stop', onStop);
      return () => {
        ipcRenderer.removeListener('orbit:tts-start', onStart);
        ipcRenderer.removeListener('orbit:tts-audio', onChunk);
        ipcRenderer.removeListener('orbit:tts-end', onEnd);
        ipcRenderer.removeListener('orbit:tts-stop', onStop);
      };
    },
  },
  // Un clic a eu lieu dans une app embarquée (pour refermer menus et panneaux)
  onGuestInteract: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('orbit:guest-interact', listener);
    return () => ipcRenderer.removeListener('orbit:guest-interact', listener);
  },
  // Menu contextuel des apps, dessiné par l'interface
  contextMenu: {
    setMode: (custom) => ipcRenderer.invoke('ctx:setMode', { custom }),
    run: (wcId, action, value) => ipcRenderer.invoke('ctx:action', { wcId, action, value }),
    onProofread: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:proofreader:open', listener);
      return () => ipcRenderer.removeListener('orbit:proofreader:open', listener);
    },
    onShow: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('orbit:context-menu', listener);
      return () => ipcRenderer.removeListener('orbit:context-menu', listener);
    },
  },
  screenshots: {
    capture: (wcId, mode, copyDirect, source) =>
      ipcRenderer.invoke('screenshot:capture', { wcId, mode, copyDirect, source }),
    // Fenêtres capturables (interface, fenêtres détachées, pop-up, captures épinglées)
    targets: () => ipcRenderer.invoke('screenshot:targets'),
    // `dataUrl` : la capture annotée dans l'aperçu. Absent = image d'origine.
    save: (id, dataUrl) => ipcRenderer.invoke('screenshot:save', { id, dataUrl }),
    copy: (id, dataUrl) => ipcRenderer.invoke('screenshot:copy', { id, dataUrl }),
    // Épingle la capture (annotée si elle l'est) en fenêtre flottante.
    pin: (id, dataUrl) => ipcRenderer.invoke('screenshot:pin', { id, dataUrl }),
    // Couche d'annotation plein écran (dessiner PAR-DESSUS tout l'écran).
    toggleAnnotate: () => ipcRenderer.invoke('annotate:toggle'),
    onAnnotateState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('orbit:annotate-state', listener);
      return () => ipcRenderer.removeListener('orbit:annotate-state', listener);
    },
    // Tracés de la couche d'annotation, composés par le studio dans la vidéo.
    onAnnotateDraw: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('orbit:annotate-draw', listener);
      return () => ipcRenderer.removeListener('orbit:annotate-draw', listener);
    },
    cancel: (id) => ipcRenderer.invoke('screenshot:cancel', { id }),
    // Image composée par l'interface → aperçu de capture habituel.
    adopt: (payload) => ipcRenderer.invoke('screenshot:adopt', payload),
    // Fait revenir les pop-ups écartées pendant le choix de capture.
    restoreWindows: () => ipcRenderer.invoke('screenshot:restoreWindows'),
    onPreview: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:screenshot-preview', listener);
      return () => ipcRenderer.removeListener('orbit:screenshot-preview', listener);
    },
  },
  assistant: {
    state: () => ipcRenderer.invoke('assistant:state'),
    refreshCatalog: () => ipcRenderer.invoke('assistant:refreshCatalog'),
    setChatShortcut: (key) => ipcRenderer.invoke('assistant:set-chat-shortcut', key),
    installModel: (modelKey) => ipcRenderer.invoke('assistant:installModel', { modelKey }),
    removeModel: (modelKey) => ipcRenderer.invoke('assistant:removeModel', { modelKey }),
    modelBaseUrl: (modelKey) => ipcRenderer.invoke('assistant:modelBaseUrl', { modelKey }),
    ortAssets: () => ipcRenderer.invoke('assistant:ortAssets'),
    getDocument: (wcId) => ipcRenderer.invoke('assistant:getDocument', { wcId }),
    copyText: (text) => ipcRenderer.invoke('assistant:copyText', text),
    onSelection: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:assistant:selection', listener);
      return () => ipcRenderer.removeListener('orbit:assistant:selection', listener);
    },
    onProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:assistant:progress', listener);
      return () => ipcRenderer.removeListener('orbit:assistant:progress', listener);
    },
  },
  grammar: {
    state: (options) => ipcRenderer.invoke('grammar:state', options),
    install: () => ipcRenderer.invoke('grammar:install'),
    remove: () => ipcRenderer.invoke('grammar:remove'),
    check: (text, language) => ipcRenderer.invoke('grammar:check', { text, language }),
    onProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:grammar:progress', listener);
      return () => ipcRenderer.removeListener('orbit:grammar:progress', listener);
    },
  },
  aiProviders: {
    state: () => ipcRenderer.invoke('ai-provider:state'),
    configure: (providerId, config) => ipcRenderer.invoke('ai-provider:configure', { providerId, config }),
    clearKey: (providerId) => ipcRenderer.invoke('ai-provider:clear-key', { providerId }),
    listModels: (providerId, config) => ipcRenderer.invoke('ai-provider:list-models', { providerId, config }),
    testKey: (providerId, config) => ipcRenderer.invoke('ai-provider:test-key', { providerId, config }),
    testModel: (providerId, model, config) => ipcRenderer.invoke('ai-provider:test-model', { providerId, model, config }),
    complete: (request) => ipcRenderer.invoke('ai-provider:complete', request),
    completeWithTools: (request) => ipcRenderer.invoke('ai-provider:complete-tools', request),
  },
  // Apps d'extension (electron/extension-apps.js) : leur code est dans leur
  // ZIP ; l'interface les affiche et leur transmet des commandes.
  extApps: {
    list: () => ipcRenderer.invoke('extapps:list'),
    // Position du curseur au-dessus des pages web (surfaces flottantes).
    trackCursor: (on) => ipcRenderer.invoke('extapps:trackCursor', on === true),
    onCursor: (callback) => {
      const listener = (_event, p) => callback(p);
      ipcRenderer.on('extapps:cursor', listener);
      return () => ipcRenderer.removeListener('extapps:cursor', listener);
    },
    command: (appId, command, { args, origin, context } = {}) =>
      ipcRenderer.invoke('extapps:command', { appId, command, args, origin, context }),
    onEvent: (callback) => {
      const channels = ['extapps:open', 'extapps:close', 'extapps:status', 'extapps:prompt', 'extapps:mount', 'extapps:badge', 'extapps:overlay', 'extapps:feed', 'extapps:dnd', 'extapps:dim'];
      const listeners = channels.map((channel) => {
        const listener = (_event, payload) => callback({ type: channel.slice(8), ...(payload || {}) });
        ipcRenderer.on(channel, listener);
        return [channel, listener];
      });
      return () => listeners.forEach(([channel, listener]) => ipcRenderer.removeListener(channel, listener));
    },
  },
  // Outils d'Orbit pilotés par une IA : relais vers l'interface principale
  // (fenêtres-panneaux, serveur MCP) et réponses de celle-ci.
  orbitTools: {
    call: (name, args) => ipcRenderer.invoke('tools:call', { name, args }),
    reply: (requestId, outcome) => ipcRenderer.invoke('tools:reply', { requestId, outcome }),
    onCall: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:tools:call', listener);
      return () => ipcRenderer.removeListener('orbit:tools:call', listener);
    },
  },
  mcp: {
    state: () => ipcRenderer.invoke('mcp:state'),
    configure: (config) => ipcRenderer.invoke('mcp:configure', config),
    createToken: (payload) => ipcRenderer.invoke('mcp:create-token', payload),
    revokeToken: (id) => ipcRenderer.invoke('mcp:revoke-token', { id }),
    clearLog: () => ipcRenderer.invoke('mcp:clear-log'),
    onActivity: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('orbit:mcp:activity', listener);
      return () => ipcRenderer.removeListener('orbit:mcp:activity', listener);
    },
  },
  clipboardHistory: {
    setEnabled: (on) => ipcRenderer.invoke('clipboard-history:set-enabled', on),
    list: () => ipcRenderer.invoke('clipboard-history:list'),
    copy: (id) => ipcRenderer.invoke('clipboard-history:copy', { id }),
    remove: (id) => ipcRenderer.invoke('clipboard-history:remove', { id }),
    clear: () => ipcRenderer.invoke('clipboard-history:clear'),
  },
  // Questions posées par le contenu des apps : dialogues JS
  // (alert/confirm/prompt) et demandes d'autorisation (caméra, micro…)
  webDialog: {
    onShow: (callback) => {
      const listener = (_event, info) => callback(info);
      ipcRenderer.on('orbit:web-dialog', listener);
      return () => ipcRenderer.removeListener('orbit:web-dialog', listener);
    },
    // Une demande expire ou disparaît : l'interface doit refermer sa modale.
    onClose: (callback) => {
      const listener = (_event, info) => callback(info);
      ipcRenderer.on('orbit:web-dialog-close', listener);
      return () => ipcRenderer.removeListener('orbit:web-dialog-close', listener);
    },
    // Accusé de réception : l'interface confirme qu'elle affiche bien la
    // demande (voir ACK_TIMEOUT_MS côté processus principal).
    ack: (id) => ipcRenderer.invoke('orbit-dialog:ack', { id }),
    answer: (payload) => ipcRenderer.invoke('orbit-dialog:answer', payload),
  },
  // Autorisations mémorisées par site (Paramètres → Confidentialité)
  sitePermissions: {
    list: () => ipcRenderer.invoke('permissions:list'),
    setMode: (mode) => ipcRenderer.invoke('permissions:setMode', mode),
    forget: (origin, permission) => ipcRenderer.invoke('permissions:forget', { origin, permission }),
    // Bouton « Autorisations » de la barre : un site, ce qu'il a demandé.
    forSite: (origin, wcId) => ipcRenderer.invoke('permissions:site', { origin, wcId }),
    set: (origin, permission, value) =>
      ipcRenderer.invoke('permissions:set', { origin, permission, value }),
    onActivity: (callback) => {
      const listener = (_e, data) => callback(data);
      ipcRenderer.on('orbit:permission-activity', listener);
      return () => ipcRenderer.removeListener('orbit:permission-activity', listener);
    },
  },
  // App native « Base de données » (extension Orbit Base de données)
  database: {
    list: () => ipcRenderer.invoke('db:list'),
    save: (conn) => ipcRenderer.invoke('db:save', conn),
    remove: (id) => ipcRenderer.invoke('db:remove', { id }),
    test: (conn) => ipcRenderer.invoke('db:test', conn),
    connect: (id) => ipcRenderer.invoke('db:connect', { id }),
    disconnect: (id) => ipcRenderer.invoke('db:disconnect', { id }),
    tables: (id) => ipcRenderer.invoke('db:tables', { id }),
    columns: (id, schema, table) => ipcRenderer.invoke('db:columns', { id, schema, table }),
    schema: (id) => ipcRenderer.invoke('db:schema', { id }),
    query: (id, sql, params) => ipcRenderer.invoke('db:query', { id, sql, params }),
    browse: (id, opts) => ipcRenderer.invoke('db:browse', { id, ...opts }),
    update: (id, args) => ipcRenderer.invoke('db:update', { id, ...args }),
    insert: (id, args) => ipcRenderer.invoke('db:insert', { id, ...args }),
    deleteRow: (id, args) => ipcRenderer.invoke('db:delete', { id, ...args }),
    analyze: (id, schema, table) => ipcRenderer.invoke('db:analyze', { id, schema, table }),
    pickSqlite: (create) => ipcRenderer.invoke('db:pickSqlite', { create }),
    driverStatus: (driver) => ipcRenderer.invoke('db:driverStatus', { driver }),
  },
  // App native « API » (extension Orbit API)
  apiClient: {
    send: (request) => ipcRenderer.invoke('api:send', request),
    cancel: (id) => ipcRenderer.invoke('api:cancel', { id }),
  },
  // Bibliothèque de notes (app native « notes », extension Notes)
  notes: {
    call: (action, payload) => ipcRenderer.invoke('notes:call', { action, payload }),
  },
  // Fichiers des outils développeur (.sql, .http, exports)
  devFiles: {
    open: (opts) => ipcRenderer.invoke('devfiles:open', opts || {}),
    pick: (opts) => ipcRenderer.invoke('devfiles:pick', opts || {}),
    save: (opts) => ipcRenderer.invoke('devfiles:save', opts || {}),
  },
  // Studio d'enregistrement (écran + caméra, composition et export)
  studio: {
    sources: () => ipcRenderer.invoke('studio:sources'),
    // Source de la fenêtre d'où vient la demande (fenêtre détachée, pop-up).
    sourceFor: (wcId) => ipcRenderer.invoke('studio:sourceFor', { wcId }),
    prepare: (id, options) =>
      ipcRenderer.invoke('studio:prepare', { id, ...(options || {}) }),
    cancelPrepare: () => ipcRenderer.invoke('studio:cancelPrepare'),
    // Linux : expose le son de la sortie par défaut comme une entrée audio.
    systemAudio: (enabled) => ipcRenderer.invoke('studio:systemAudio', { enabled }),
    // Appelé à la cadence de l'animation pendant le zoom suivi : volontairement
    // minimal, il ne fait que lire la position du pointeur.
    cursor: () => ipcRenderer.invoke('studio:cursor'),
    setThrottling: (enabled) => ipcRenderer.invoke('studio:throttling', { enabled }),
    // Raccourcis globaux, le temps de la prise : sans eux, les touches du
    // studio ne répondent pas depuis l'application qu'on filme.
    setGlobalKeys: (enabled) => ipcRenderer.invoke('studio:globalKeys', { enabled }),
    onKey: (cb) => {
      const h = (_e, action) => cb(action);
      ipcRenderer.on('orbit:studio:key', h);
      return () => ipcRenderer.removeListener('orbit:studio:key', h);
    },
    save: (data, name) => ipcRenderer.invoke('studio:save', { data, name }),
    saveAs: (path) => ipcRenderer.invoke('studio:saveAs', { path }),
    reveal: (path) => ipcRenderer.invoke('studio:reveal', { path }),
    hasFfmpeg: () => ipcRenderer.invoke('studio:hasFfmpeg'),
    toMp4: (path) => ipcRenderer.invoke('studio:toMp4', { path }),
    edit: (payload) => ipcRenderer.invoke('studio:edit', payload),
  },
  // Coffre-fort de mots de passe intégré (trousseaux chiffrés)
  vault: {
    state: () => ipcRenderer.invoke('vault:state'),
    create: (payload) => ipcRenderer.invoke('vault:create', payload),
    unlock: (id, password) => ipcRenderer.invoke('vault:unlock', { id, password }),
    // Déverrouillage sans saisie, si le mot de passe maître a été confié au
    // trousseau de l'OS pour cet appareil.
    unlockRemembered: (id) => ipcRenderer.invoke('vault:unlockRemembered', { id }),
    remember: (id, password) => ipcRenderer.invoke('vault:remember', { id, password }),
    forgetRemembered: (id) => ipcRenderer.invoke('vault:forgetRemembered', { id }),
    lock: (id) => ipcRenderer.invoke('vault:lock', { id }),
    update: (id, patch) => ipcRenderer.invoke('vault:update', { id, ...patch }),
    changeMaster: (id, current, next) =>
      ipcRenderer.invoke('vault:changeMaster', { id, current, next }),
    remove: (id, password) => ipcRenderer.invoke('vault:remove', { id, password }),
    removeForgotten: (id, confirmName, pin) => ipcRenderer.invoke('vault:removeForgotten', { id, confirmName, pin }),
    entries: (id) => ipcRenderer.invoke('vault:entries', { id }),
    saveEntry: (id, entry) => ipcRenderer.invoke('vault:saveEntry', { id, entry }),
    deleteEntry: (id, entryId) => ipcRenderer.invoke('vault:deleteEntry', { id, entryId }),
    setCategories: (id, categories) => ipcRenderer.invoke('vault:setCategories', { id, categories }),
    reveal: (id, entryId, field) => ipcRenderer.invoke('vault:reveal', { id, entryId, field }),
    copy: (id, entryId, field) => ipcRenderer.invoke('vault:copy', { id, entryId, field }),
    totp: (id, entryId) => ipcRenderer.invoke('vault:totp', { id, entryId }),
    audit: (id) => ipcRenderer.invoke('vault:audit', { id }),
    auditBreaches: (id) => ipcRenderer.invoke('vault:auditBreaches', { id }),
    strength: (password) => ipcRenderer.invoke('vault:strength', { password }),
    generate: (opts) => ipcRenderer.invoke('vault:generate', opts),
    importFile: (id) => ipcRenderer.invoke('vault:import', { id }),
    exportFile: (id, password, format, passphrase) =>
      ipcRenderer.invoke('vault:export', { id, password, format, passphrase }),
    // Rapatrie la base KeePassXC ouverte dans ce trousseau
    importKeepass: (id, urls) => ipcRenderer.invoke('vault:importKeepass', { id, urls }),
    // Ouvre un fichier .kdbx directement (sans KeePassXC). Le mot de passe de
    // la base part au processus principal et n'en revient jamais.
    importKdbx: (id, password, keyFile) =>
      ipcRenderer.invoke('vault:importKdbx', { id, password, keyFile }),
    onKeepassImportProgress: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('vault:importKeepassProgress', handler);
      return () => ipcRenderer.removeListener('vault:importKeepassProgress', handler);
    },
    // Restaure une archive chiffrée (.orbitvault)
    importArchive: (id, passphrase) =>
      ipcRenderer.invoke('vault:importArchive', { id, passphrase }),
    // Sauvegarde automatique chiffrée. `configure({ passphrase })` l'envoie au
    // trousseau de l'OS ; aucune lecture n'est possible dans l'autre sens.
    backupState: () => ipcRenderer.invoke('vaultBackup:state'),
    configureBackup: (payload) => ipcRenderer.invoke('vaultBackup:configure', payload),
    forgetBackupPassphrase: () => ipcRenderer.invoke('vaultBackup:forgetPassphrase'),
    runBackup: () => ipcRenderer.invoke('vaultBackup:run'),
    pickBackupDir: () => ipcRenderer.invoke('vaultBackup:pickDir'),
    revealBackupDir: () => ipcRenderer.invoke('vaultBackup:reveal'),
    ignored: () => ipcRenderer.invoke('vault:ignored'),
    unignore: (domain) => ipcRenderer.invoke('vault:unignore', { domain }),
  },
  // Traduction : configuration (langue cible + moteur Google/LibreTranslate)
  setTranslateConfig: (cfg) => ipcRenderer.invoke('translate:setConfig', cfg),
  // Thèmes de la communauté : catalogue (taille, empreinte) et texte du thème
  // vérifié — l'interface le passe ensuite au validateur d'import.
  themeCatalog: (refresh = false) => ipcRenderer.invoke('themes:catalog', { refresh }),
  themeDownload: (id) => ipcRenderer.invoke('themes:download', { id }),
  // Traduction de la page entière (electron/page-translate.js). `mode` :
  // 'on' | 'off' | absent (bascule).
  translatePage: (webContentsId, mode) => ipcRenderer.invoke('translate:page', { webContentsId, mode }),
  // Inspecteur intégré (voir electron/devtools-panel.js et DevToolsPanel.jsx).
  devtoolsShow: (payload) => ipcRenderer.invoke('devtools:show', payload),
  devtoolsHide: (webContentsId) => ipcRenderer.invoke('devtools:hide', { webContentsId }),
  devtoolsClose: (webContentsId) => ipcRenderer.invoke('devtools:close', { webContentsId }),
  devtoolsLighthouse: (webContentsId) => ipcRenderer.invoke('devtools:lighthouse', { webContentsId }),
  // Vue responsive : tactile et agent utilisateur mobile.
  devtoolsEmulate: (payload) => ipcRenderer.invoke('devtools:emulate', payload),
  devtoolsStopEmulation: (webContentsId) => ipcRenderer.invoke('devtools:stopEmulation', { webContentsId }),
  // Nettoyage du site inspecté : what = 'cache' | 'data'.
  devtoolsClearSite: (webContentsId, what) => ipcRenderer.invoke('devtools:clearSite', { webContentsId, what }),
  // Capture d'une zone de la fenêtre d'Orbit (capture d'appareil par tuiles).
  captureUiRect: (rect) => ipcRenderer.invoke('ui:captureRect', rect),
  // « Inspecter » du clic droit : { wcId, x, y }.
  onDevtoolsOpen: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('orbit:devtools-open', handler);
    return () => ipcRenderer.removeListener('orbit:devtools-open', handler);
  },
  translateState: (webContentsId) => ipcRenderer.invoke('translate:state', { webContentsId }),
  onTranslateState: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('orbit:translate-state', h);
    return () => ipcRenderer.removeListener('orbit:translate-state', h);
  },
  onTranslateOffer: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('orbit:translate-offer', h);
    return () => ipcRenderer.removeListener('orbit:translate-offer', h);
  },
  // Proxy / VPN par partition
  applyProxy: (payload) => ipcRenderer.invoke('proxy:apply', payload),
  // Sélecteur au clavier : tant qu'il est ouvert, le processus principal
  // relaie Entrée, Échap, les flèches et le relâchement d'Alt depuis les pages.
  switcher: {
    setOpen: (open) => ipcRenderer.send('switcher:setOpen', Boolean(open)),
  },
  // Mode panique : tout cacher, couper le son, verrouiller
  panic: {
    configure: (cfg) => ipcRenderer.invoke('panic:configure', cfg),
    trigger: () => ipcRenderer.invoke('panic:trigger'),
    onTriggered: (callback) => {
      const listener = (_e, info) => callback(info || {});
      ipcRenderer.on('panic:triggered', listener);
      return () => ipcRenderer.removeListener('panic:triggered', listener);
    },
  },
  // Réseau privé intégré (Tor / VPN WireGuard)
  privateNet: {
    state: () => ipcRenderer.invoke('privateNet:state'),
    install: (engine) => ipcRenderer.invoke('privateNet:install', { engine }),
    startTor: () => ipcRenderer.invoke('privateNet:startTor'),
    stopTor: () => ipcRenderer.invoke('privateNet:stopTor'),
    startVpn: () => ipcRenderer.invoke('privateNet:startVpn'),
    stopVpn: () => ipcRenderer.invoke('privateNet:stopVpn'),
    setBridges: (payload) => ipcRenderer.invoke('privateNet:setBridges', payload),
    setAutoStart: (on) => ipcRenderer.invoke('privateNet:setAutoStart', { on }),
    setWarnings: (on) => ipcRenderer.invoke('privateNet:setWarnings', { on }),
    importVpn: () => ipcRenderer.invoke('privateNet:importVpn'),
    removeVpn: () => ipcRenderer.invoke('privateNet:removeVpn'),
    check: (network) => ipcRenderer.invoke('privateNet:check', { network }),
    newIdentity: () => ipcRenderer.invoke('privateNet:newIdentity'),
    // VPN Orbit : `minutes` = arrêt automatique (0 = jusqu'à l'arrêt).
    startOrbitVpn: (minutes) => ipcRenderer.invoke('privateNet:startOrbitVpn', { minutes }),
    stopOrbitVpn: () => ipcRenderer.invoke('privateNet:stopOrbitVpn'),
    setOrbitVpnLocation: (location) => ipcRenderer.invoke('privateNet:setOrbitVpnLocation', { location }),
    onChanged: (callback) => {
      const listener = (_e, st) => callback(st);
      ipcRenderer.on('privateNet:changed', listener);
      return () => ipcRenderer.removeListener('privateNet:changed', listener);
    },
  },
  // Portail captif (Wi-Fi public)
  checkCaptivePortal: () => ipcRenderer.invoke('captive:check'),
  openCaptivePortal: () => ipcRenderer.invoke('captive:open'),
  onCaptivePortal: (callback) => {
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('orbit:captive', listener);
    return () => ipcRenderer.removeListener('orbit:captive', listener);
  },
  // Sauvegarde / restauration de la configuration
  backupExport: (payload) => ipcRenderer.invoke('backup:export', payload),
  backupImport: () => ipcRenderer.invoke('backup:import'),
  backupDecrypt: (payload) => ipcRenderer.invoke('backup:decrypt', payload),
  // Restauration complète : étage les fichiers de session, puis redémarre
  // (voir electron/backup-files.js pour le pourquoi).
  backupStageRestore: (payload) => ipcRenderer.invoke('backup:stage', payload),
  backupRestoreMain: (payload) => ipcRenderer.invoke('backup:restoreMain', payload),
  backupRelaunch: () => ipcRenderer.invoke('backup:relaunch'),

  // Barre de défilement des pages : couleur d'accent du thème (« r g b ») et
  // activation. Appliquée par le main à toutes les pages (electron/page-scrollbar.js).
  setPageScrollbar: (cfg) => ipcRenderer.invoke('ui:pageScrollbar', cfg),
  // Souris : défilement automatique (clic molette) et boutons précédent /
  // suivant, dans les pages et dans l'interface (electron/mouse-gestures.js).
  setMouseGestures: (cfg) => ipcRenderer.invoke('ui:mouseGestures', cfg),

  // Automatisations : le main garde une copie des règles de liens pour pouvoir
  // décider au clic (son gestionnaire de fenêtre est synchrone).
  setRules: (rules) => ipcRenderer.invoke('rules:set', rules),
  // Aperçu de lien (Ctrl+clic, target=_blank) : le main l'annonce, l'interface
  // l'affiche ; « fenêtre détachée » repasse par le main avec la session.
  onLinkPeek: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('link:peek', handler);
    return () => ipcRenderer.removeListener('link:peek', handler);
  },
  peekDetach: (payload) => ipcRenderer.invoke('peek:detach', payload),
  onLinkRouted: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('rules:linkRouted', handler);
    return () => ipcRenderer.removeListener('rules:linkRouted', handler);
  },

  // Liens ouverts depuis l'EXTÉRIEUR : le système nous a lancés (ou rappelés)
  // avec une URL, ou le chemin d'un fichier .html (double-clic, « Ouvrir avec »).
  // Le renderer les ouvre en page volante — un lien libre, pas une app connectée.
  onOpenLink: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('orbit:open-link', handler);
    return () => ipcRenderer.removeListener('orbit:open-link', handler);
  },
  // « J'écoute » : le main processus peut alors livrer les liens reçus pendant
  // le démarrage (fenêtre pas encore montée).
  linksReady: () => ipcRenderer.send('links:ready'),

  // « Ouvrir avec » : proposer Orbit, ou retirer la proposition.
  // On ne se désigne jamais gestionnaire par défaut.
  systemIntegration: {
    status: () => ipcRenderer.invoke('sysint:status'),
    propose: () => ipcRenderer.invoke('sysint:propose'),
    unpropose: () => ipcRenderer.invoke('sysint:unpropose'),
  },

  // Synchronisation entre machines par dossier partagé (voir main.js)
  sync: {
    identity: () => ipcRenderer.invoke('sync:identity'),
    chooseFolder: () => ipcRenderer.invoke('sync:chooseFolder'),
    savePassphrase: (p) => ipcRenderer.invoke('sync:savePassphrase', p),
    loadPassphrase: () => ipcRenderer.invoke('sync:loadPassphrase'),
    read: (payload) => ipcRenderer.invoke('sync:read', payload),
    write: (payload) => ipcRenderer.invoke('sync:write', payload),
  },
  // Touches média globales du clavier (⏯ ⏭ ⏮)
  setMediaKeysEnabled: (on) => ipcRenderer.invoke('mediakeys:setEnabled', on),
  onMediaKey: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('orbit:media-key', listener);
    return () => ipcRenderer.removeListener('orbit:media-key', listener);
  },
  // Mini-lecteur flottant (toujours au-dessus)
  miniPlayer: {
    open: () => ipcRenderer.invoke('miniplayer:open'),
    sendState: (state) => ipcRenderer.invoke('miniplayer:state', state),
    onRequestState: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('orbit:mp:request-state', listener);
      return () => ipcRenderer.removeListener('orbit:mp:request-state', listener);
    },
    onAction: (callback) => {
      const listener = (_event, action) => callback(action);
      ipcRenderer.on('orbit:mp:action', listener);
      return () => ipcRenderer.removeListener('orbit:mp:action', listener);
    },
  },
  // Verrouillage / sécurité
  security: {
    getState: () => ipcRenderer.invoke('security:getState'),
    setAppLock: (pin) => ipcRenderer.invoke('security:setAppLock', pin),
    removeAppLock: (pin) => ipcRenderer.invoke('security:removeAppLock', pin),
    unlockApp: (pin) => ipcRenderer.invoke('security:unlockApp', pin),
    lockApp: () => ipcRenderer.invoke('security:lockApp'),
    setProfileLock: (id, pin) => ipcRenderer.invoke('security:setProfileLock', { id, pin }),
    removeProfileLock: (id, pin) => ipcRenderer.invoke('security:removeProfileLock', { id, pin }),
    unlockProfile: (id, pin) => ipcRenderer.invoke('security:unlockProfile', { id, pin }),
    lockProfile: (id) => ipcRenderer.invoke('security:lockProfile', id),
    dropProfile: (id) => ipcRenderer.invoke('security:dropProfile', id),
    setAutoLock: (minutes) => ipcRenderer.invoke('security:setAutoLock', minutes),
    // Accepte un certificat TLS non valide pour cet hôte, jusqu'à la fermeture
    // d'Orbit (jamais persisté). Déclenché par le bouton « Continuer quand
    // même » de l'interstitielle d'échec de chargement.
    trustCertificate: (url) => ipcRenderer.invoke('security:trustCertificate', url),
    onRelock: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('orbit:relock', listener);
      return () => ipcRenderer.removeListener('orbit:relock', listener);
    },
  },
  // Style des fenêtres secondaires (habillage Orbit / système / navigateur)
  setPopupStyle: (payload) => ipcRenderer.invoke('popup:setStyle', payload),
  // Charge CPU / mémoire de la machine (widget « moniteur » de l'en-tête)
  getSystemStats: () => ipcRenderer.invoke('system:stats'),
  // Mémoire et CPU des apps affichées, pour la bulle de la barre latérale.
  getAppsMemory: (webContentsIds) => ipcRenderer.invoke('app:memory', { webContentsIds }),
  platform: process.platform,
});
