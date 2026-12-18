// ---------------------------------------------------------------------------
// `window.electronAPI.phone` de l'app Téléphone : les MÊMES appels que
// l'interface d'Orbit (generé depuis electron/preload.cjs), passés par
// `window.orbit` — Orbit ne les accepte que pour la permission « phone ».
// ---------------------------------------------------------------------------
import { installElectronAPI, invoke, onChannel, call } from '../shared/bridge.js';

export function installPhoneAPI() {
  installElectronAPI({
    toggleFullscreen: () => call('app', 'toggleFullscreen'),
    phone: {
    status: () => invoke('phone:status'),
    refreshDevices: () => invoke('phone:refreshDevices'),
    connections: (connectionsFor) => invoke('phone:refreshDevices', { connectionsFor }),
    connect: (address, name) => invoke('phone:connect', { address, name }),
    pair: (payload) => invoke('phone:pair', payload),
    discoverWireless: () => invoke('phone:discoverWireless', {}),
    qrStart: () => invoke('phone:qrStart', {}),
    qrWait: () => invoke('phone:qrWait', {}),
    qrCancel: () => invoke('phone:qrCancel', {}),
    switchToWireless: (serial) => invoke('phone:switchToWireless', { serial }),
    forgetWireless: (payload) => invoke('phone:forgetWireless', payload),
    disconnect: (serial) => invoke('phone:disconnect', { serial }),
    listApps: (payload) => invoke('phone:listApps', payload),
    getIcon: (payload) => invoke('phone:getIcon', payload),
    clearCache: (serial) => invoke('phone:clearCache', { serial }),
    launch: (payload) => invoke('phone:launch', payload),
    // Paquet au premier plan (sert au bouton Retour : ne pas retomber sur
    // l'accueil du téléphone). Sans cette ligne, l'appel côté UI échouait
    // silencieusement.
    foreground: (payload) => invoke('phone:foreground', payload),
    openUrl: (payload) => invoke('phone:openUrl', payload),
    screen: (payload) => invoke('phone:screen', payload),
    tap: (payload) => invoke('phone:tap', payload),
    swipe: (payload) => invoke('phone:swipe', payload),
    key: (payload) => invoke('phone:key', payload),
    setRadio: (payload) => invoke('phone:setRadio', payload),
    // Sources des widgets du bureau : agenda, lecture en cours, stockage.
    calendar: (payload) => invoke('phone:calendar', payload),
    media: (payload) => invoke('phone:media', payload),
    mediaKey: (payload) => invoke('phone:mediaKey', payload),
    storage: (payload) => invoke('phone:storage', payload),
    // Sonnerie (`mode: 'normal' | 'vibrate'`) et Ne pas déranger.
    setRingerMode: (payload) => invoke('phone:setRingerMode', payload),
    setDnd: (payload) => invoke('phone:setDnd', payload),
    openSettings: (payload) => invoke('phone:openSettings', payload),
    text: (payload) => invoke('phone:text', payload),
    startMirror: (payload) => invoke('phone:startMirror', payload),
    stopMirror: () => invoke('phone:stopMirror'),
    // Chaque app Android s'ouvre dans sa propre fenêtre scrcpy native.
    startApp: (payload) => invoke('phone:startApp', payload),
    stopApp: (payload) => invoke('phone:stopApp', payload || {}),
    appSession: () => invoke('phone:appSession'),
    engineStatus: (checkUpdate) => invoke('phone:engineStatus', { checkUpdate }),
    installEngine: () => invoke('phone:installEngine'),
    getSettings: () => invoke('phone:getSettings'),
    setSettings: (settings) => invoke('phone:setSettings', settings),
    // Notifications du mobile (panneau de notifications d'Orbit)
    notifications: () => invoke('phone:notifications'),
    dismissNotification: (payload) => invoke('phone:dismissNotification', payload),
    dismissNotifications: (payload) => invoke('phone:dismissNotifications', payload),
    expandShade: (payload) => invoke('phone:expandShade', payload),
    // Journal d'appels et rappel (`mode: 'dial' | 'call'`).
    callLog: (payload) => invoke('phone:callLog', payload),
    placeCall: (payload) => invoke('phone:placeCall', payload),
    // Envoi de fichiers : le sélecteur est ouvert PAR le processus principal.
    // `folder: true` demande le sélecteur de dossiers (envoi récursif).
    sendFiles: (payload) => invoke('phone:sendFiles', payload),
    listDir: (payload) => invoke('phone:listDir', payload),
    // Glisser-déposer : chemins des fichiers lâchés (webUtils, Electron 32+).
    pushDropped: (files, payload) =>
      invoke('phone:pushDropped', {
        ...payload,
        // Chemins lus par le pont d'Orbit au moment du dépôt (webUtils).
        paths: (() => {
          const dropped = globalThis.orbit?.droppedPaths?.() || [];
          return [...(files || [])].map((f) => dropped.find((d) => d.name === f.name && d.size === f.size)?.path || '');
        })(),
      }),
    pullFiles: (payload) => invoke('phone:pullFiles', payload),
    showReceived: (file) => invoke('phone:showReceived', { file }),
    // Ouvrir / glisser vers l'ordinateur un fichier du téléphone (copie locale).
    openFile: (payload) => invoke('phone:openFile', payload),
    prefetch: (payload) => invoke('phone:prefetch', payload),
    startDrag: (payload) => invoke('phone:startDrag', payload),
    cancelDrag: (token) => invoke('phone:cancelDrag', { token }),
    onFileSynced: (callback) => onChannel('phone:file-synced', callback),
    onNotifications: (callback) => onChannel('phone:notifications', callback),
    onOpenRequest: (callback) => onChannel('phone:open-request', callback),
    onEngineProgress: (callback) => onChannel('phone:engine-progress', callback),
    onMirrorStopped: (callback) => onChannel('phone:mirror-stopped', callback),
  },
  });
}
