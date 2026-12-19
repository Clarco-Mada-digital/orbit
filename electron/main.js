import { app, BrowserWindow, session, ipcMain, shell, Notification, dialog, net, screen, Menu, globalShortcut, Tray, nativeImage, powerMonitor, powerSaveBlocker, webContents, desktopCapturer, protocol } from 'electron';
import { desktopEntry, callbackProtocol } from './launch.js';
import path from 'path';
import fs from 'fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { extractOpenables, isWebLink } from './open-links.js';
import * as defaultApp from './default-app.js';
import * as storage from './storage-locations.js';

const execFileAsync = promisify(execFile);
import {
  stageRestore,
  applyPendingRestore,
  applyPendingStreamRestore,
  isStreamBackup,
  pendingStreamRestorePath,
  readStreamBackup,
  writeStreamBackup,
} from './backup-files.js';
import { unpackCrx } from './crx.js';
import {
  copyExtensionStorage,
  discardDirectory,
  extensionDirSlug,
  findMissingExtensions,
  pruneStaleInstallDirs,
  replaceExtensionDir,
} from './extension-files.js';
import { createSharedSettingsStore, readOrbitManifestFlags } from './extension-shared-settings.js';
import { init as initKeepass, setEnabled as keepassSetEnabled, getLogins as keepassGetLogins, associate as keepassAssociate, checkStatus as keepassCheckStatus, collectAllCredentials as keepassCollectAll } from './keepass.js';
import * as security from './security.js';
import {
  permissionCheckAllowed,
  permissionPageState,
  permissionRequestDecision,
} from './permission-rules.js';
import * as adblock from './adblock.js';
import * as shields from './shields.js';
import * as shieldRules from './shields-rules.js';
import * as mediaFailures from './media-failures.js';
import { extensionWarnings } from './extension-warnings.js';
import * as vault from './vault.js';
import * as secureStore from './secure-store.js';
import * as privateNet from './private-network.js';
import { networkOfRule, isOnionUrl, NETWORK_NAMES } from '../src/lib/privateNetwork.js';
import * as vaultBackup from './vault-backup.js';
import { readDatabase as readKdbx } from './kdbx.js';
import * as studio from './studio.js';
import * as devtoolsPanel from './devtools-panel.js';
import * as stitch from './screenshot-stitch.js';
import * as pageScrollbar from './page-scrollbar.js';
import * as mouseGestures from './mouse-gestures.js';
import * as pageTranslate from './page-translate.js';
import * as themeStore from './theme-store.js';
import { createNotesLibrary } from './notes-library.js';
import { createHomeFolderStore, homeImageDataUrl } from './home-folders.js';
import { createExtensionApps, APP_FILE_SCHEME } from './extension-apps.js';
import { extensionIdFromUrl } from '../src/lib/extensionApps.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { baseLang, guessTextLang } from './voice-pick.js';
import * as sitePermissions from './site-permissions.js';
import * as tts from './tts.js';
import * as downloader from './downloader.js';
import { DownloadManager } from './download/manager.js';
import { sanitizeFilename } from './download/engine.js';
import electronUpdater from 'electron-updater';
import { matchShortcutInput } from '../src/lib/shortcuts.js';
import { matchLinkRule } from '../src/lib/rules.js';
import { popupNeedsOpener } from '../src/lib/popupOpener.js';
import { hasBinaryContent } from '../src/lib/documents.js';
import { isCompatibleWithOrbit } from '../src/lib/extensionCatalog.js';
import { MAIN_FILE_NAMES, mergeDbConnections, mergePermissions, portableDbConnections } from '../src/lib/backupCategories.js';
import {
  canFallBackToHttp,
  describeLoadFailure,
  hostLabel,
  isCertificateFailure,
  isDisplayableFailure,
} from '../src/lib/loadFailure.js';
import { parsePngDataUrl, pinnedWindowBounds } from '../src/lib/annotate.js';
import { pageMenuScript, serializeMenuTemplate } from './page-menu.js';
import {
  SENSITIVE_PATTERNS,
  scaleSensitiveRects,
  sensitiveMatchIsValid,
} from '../src/lib/sensitive.js';
import { savePlan, pageReferrer, categorizedDir } from '../src/lib/downloadPath.js';
import { downloadCategory } from '../src/lib/downloadCategories.js';
import { mediaFormatOptions, parseDownloadUrl } from '../src/lib/downloadOptions.js';
import { mediaDownloadPlan } from '../src/lib/mediaDetect.js';
import { selectCookiesForUrl } from '../src/lib/mediaCookies.js';
import { getDomain } from 'tldts-experimental';
import { installWebviewIpcGuard, isOrbitUiSender, trustOrbitPage } from './ipc-guard.js';
import {
  clear as clearClipboardText,
  copyImage as copyImageToClipboard,
  copyText as copyTextToClipboard,
} from './clipboard-compat.js';

// Avant tout `ipcMain.handle/on` : les pages embarquées n'atteignent que
// leurs propres canaux (voir ipc-guard.js).
installWebviewIpcGuard(ipcMain);

// Registre des handlers de l'interface, réutilisés par les apps d'extension
// (`ipc.invoke`, canal par canal selon leurs permissions — voir
// src/lib/extensionApps.js). Le handler BRUT est gardé (sans le contrôle
// « émis par l'interface », que l'app ne passerait pas) : c'est
// extension-apps.js qui vérifie l'app et la permission.
const uiHandlers = new Map();
{
  const rawHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (!uiHandlers.has(channel)) uiHandlers.set(channel, listener);
    return rawHandle(channel, listener);
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadOrbitFile(win, relativePath, channels = null, options) {
  const file = path.join(__dirname, relativePath);
  trustOrbitPage(win.webContents, pathToFileURL(file), channels);
  return win.loadFile(file, options);
}

function loadOrbitDevPage(win, url) {
  trustOrbitPage(win.webContents, url);
  return win.loadURL(url);
}

function isOrbitUiContents(contents) {
  return !!contents && !contents.isDestroyed() &&
    isOrbitUiSender({ sender: contents, senderFrame: contents.mainFrame });
}

let mainWindow;
let assistantChatShortcutKey = 'a';

// Résout un chemin de ressource vers le VRAI fichier sur disque. En packagé,
// les ressources sont dans app.asar (illisible par nativeImage / la couche
// X11-GTK) : on privilégie leur copie dé-packagée (app.asar.unpacked), rendue
// disponible par "asarUnpack" dans package.json.
function resourcePath(rel) {
  if (app.isPackaged) {
    const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', rel);
    if (fs.existsSync(unpacked)) return unpacked;
    return path.join(process.resourcesPath, 'app.asar', rel);
  }
  return path.join(__dirname, '..', rel);
}

// --- Barre système (tray) + fenêtre ----------------------------------------
let tray = null;
let isQuitting = false;
let closeToTray = false; // synchronisé depuis les réglages du renderer (opt-in)
// L'utilisateur a confirmé vouloir quitter malgré des téléchargements en cours
let downloadQuitConfirmed = false;
// Une seule écriture de l'état des transferts accélérés à la fermeture.
let engineFlushed = false;
let trayInfoShown = false;
let summonAccel = null;

// Notifications VIVANTES : tant qu'une notification est à l'écran, on garde une
// référence forte sur l'objet Electron. Sinon le ramasse-miettes peut le
// collecter dès la fin du handler qui l'a créée, et ses événements ('click',
// 'action') ne sont plus jamais délivrés.
const liveNotifications = new Set();
function keepNotificationAlive(notif) {
  liveNotifications.add(notif);
  const drop = () => liveNotifications.delete(notif);
  notif.on('close', drop);
  notif.on('click', drop);
  notif.on('failed', drop);
  // Filet : certains serveurs de notification Linux n'émettent jamais 'close'.
  setTimeout(drop, 5 * 60 * 1000).unref?.();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  endPanic();
}

// --- Mode panique ------------------------------------------------------------
// Un raccourci GLOBAL (il marche même quand Orbit n'a pas le focus) qui, en
// un instant :
//   • cache toutes les fenêtres d'Orbit (barre des tâches comprise), et les
//     fenêtres d'apps du téléphone (scrcpy, hors d'Orbit) sont fermées ;
//   • met en pause vidéos et sons, et ferme les vidéos en incrustation
//     (picture-in-picture : une fenêtre de Chromium, pas d'Orbit, que cacher
//     les fenêtres ne touchait pas) ;
//   • coupe micro, caméra et partage d'écran : couper le SON ne coupe que ce
//     qu'on entend, pas ce qu'on transmet ;
//   • bloque les notifications tant qu'elle dure (aperçu d'un message, nom
//     d'un appelant…) ;
//   • ferme les coffres, verrouille Orbit ET tous les profils protégés par un
//     code (leurs pages sont démontées) ;
//   • ferme la navigation privée (option, active par défaut).
// En option : arrête Tor et les VPN, efface les données des apps passées par
// Tor, vide le presse-papiers.
//
// On revient par le raccourci d'invocation ou l'icône de la zone de
// notification — derrière l'écran de verrouillage. Les fenêtres secondaires
// ne réapparaissent qu'une fois le verrou concerné levé : une app détachée
// d'un profil verrouillé reste cachée tant que ce profil l'est.
const PANIC_DEFAULTS = {
  enabled: true,
  accelerator: 'CommandOrControl+Alt+H',
  lock: true,
  stopNetworks: false,
  clearTor: false,
  closePrivate: true,
  clearClipboard: false,
};
const PANIC_FLAGS = ['enabled', 'lock', 'stopNetworks', 'clearTor', 'closePrivate', 'clearClipboard'];
let panicConfig = { ...PANIC_DEFAULTS };
let panicAccel = null;
let panicActive = false;
const panicMuted = new Set(); // webContents coupés PAR la panique (à rétablir)
const panicHidden = new Set(); // fenêtres secondaires cachées par la panique
// Pages auxquelles micro, caméra ou capture d'écran ont été accordés : la
// panique les recharge, ce qui coupe net toute capture en cours (on ne peut
// pas atteindre les flux d'une page depuis l'extérieur).
const captureContents = new Set();
// Fenêtres détachées : profil et nature (privée ou non), pour savoir quoi
// fermer et quand ré-afficher.
const detachedInfo = new Map(); // id de fenêtre → { profileId, private }

// Exécuté dans chaque cadre de chaque page : pause des médias, sortie du
// picture-in-picture (vidéo et « document » PiP).
const PANIC_PAGE_SCRIPT = `(() => {
  try { document.querySelectorAll('video, audio').forEach((m) => { try { m.pause(); } catch {} }); } catch {}
  try { if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {}); } catch {}
  try { window.documentPictureInPicture && window.documentPictureInPicture.window && window.documentPictureInPicture.window.close(); } catch {}
})()`;

function quietPage(wc) {
  try {
    for (const frame of wc.mainFrame.framesInSubtree) {
      frame.executeJavaScript(PANIC_PAGE_SCRIPT).catch(() => {});
    }
  } catch {
    /* page en cours de fermeture */
  }
}

// Une fenêtre secondaire peut-elle revenir ? Seulement si Orbit n'est plus
// verrouillé et, pour une app détachée, si son profil est accessible.
function panicWindowMayReturn(win) {
  const st = security.getState();
  if (st.appLockEnabled && !st.appUnlocked) return false;
  const info = detachedInfo.get(win.id);
  if (info?.profileId) {
    const locked = st.lockedProfileIds.includes(info.profileId);
    if (locked && !st.unlockedProfileIds.includes(info.profileId)) return false;
  } else if (!info) {
    // Autre fenêtre (mini-lecteur, capture épinglée…) : on ne sait pas de
    // quel profil elle montre le contenu, elle attend qu'aucun verrou ne
    // soit en attente.
    if (security.hasPendingLock()) return false;
  }
  return true;
}

function restorePanicWindows() {
  for (const id of [...panicHidden]) {
    const win = BrowserWindow.fromId(id);
    if (!win || win.isDestroyed()) {
      panicHidden.delete(id);
      continue;
    }
    if (!panicWindowMayReturn(win)) continue;
    panicHidden.delete(id);
    try {
      win.showInactive();
    } catch {
      /* fenêtre fermée depuis */
    }
  }
}

async function triggerPanic() {
  panicActive = true;
  // 1. Tout disparaît de l'écran, d'abord : le reste peut prendre quelques
  //    millisecondes, l'écran non.
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (win.isDestroyed() || !win.isVisible()) continue;
      if (win !== mainWindow) panicHidden.add(win.id);
      win.hide();
    } catch {
      /* fenêtre en cours de fermeture */
    }
  }
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (wc.isDestroyed()) continue;
      if (!wc.isAudioMuted()) {
        wc.setAudioMuted(true);
        panicMuted.add(wc.id);
      }
      quietPage(wc);
    } catch {
      /* ignore */
    }
  }
  try {
    phoneRuntime?.stopAppSession?.({});
    phoneRuntime?.stopMirror?.();
  } catch {
    /* téléphone absent */
  }

  // 2. Micro, caméra, partage d'écran : rechargement des pages concernées.
  for (const id of [...captureContents]) {
    captureContents.delete(id);
    const wc = webContents.fromId(id);
    try {
      if (wc && !wc.isDestroyed() && !isOrbitUiContents(wc)) wc.reload();
    } catch {
      /* page fermée */
    }
  }

  // 3. Navigation privée : les fenêtres détachées privées sont fermées (la
  //    fenêtre principale ferme ses pages privées à la réception du signal).
  if (panicConfig.closePrivate) {
    for (const [id, info] of detachedInfo) {
      if (!info.private) continue;
      const win = BrowserWindow.fromId(id);
      panicHidden.delete(id);
      try {
        win?.destroy();
      } catch {
        /* déjà fermée */
      }
    }
  }

  // 4. Verrous : coffres, Orbit, profils protégés.
  try {
    vault.lockAll();
  } catch {
    /* aucun coffre ouvert */
  }
  if (panicConfig.lock) {
    security.lockApp();
    security.lockAllProfiles();
  }
  if (panicConfig.clearClipboard) await clearClipboardText().catch(() => {});

  if (panicConfig.stopNetworks) {
    privateNet.stopTor({ byUser: true });
    privateNet.stopVpn({ byUser: true });
    privateNet.stopOrbitVpn({ byUser: true });
  }
  if (panicConfig.clearTor) {
    for (const ses of torSessions) {
      await ses.clearStorageData().catch(() => {});
      await ses.clearCache().catch(() => {});
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    // Le renderer relit l'état des verrous (démonte les pages des profils
    // refermés) et ferme ses pages privées.
    mainWindow.webContents.send('orbit:relock');
    mainWindow.webContents.send('panic:triggered', { closePrivate: panicConfig.closePrivate });
  }
}

function endPanic() {
  if (!panicActive) return;
  panicActive = false;
  for (const id of panicMuted) {
    try {
      webContents.fromId(id)?.setAudioMuted(false);
    } catch {
      /* page fermée depuis */
    }
  }
  panicMuted.clear();
  restorePanicWindows();
}

function configurePanic(cfg = {}) {
  const next = { ...PANIC_DEFAULTS, ...panicConfig };
  for (const k of PANIC_FLAGS) if (typeof cfg[k] === 'boolean') next[k] = cfg[k];
  if (typeof cfg.accelerator === 'string' && cfg.accelerator.length < 60) next.accelerator = cfg.accelerator;
  panicConfig = next;
  try {
    if (panicAccel) globalShortcut.unregister(panicAccel);
  } catch {
    /* ignore */
  }
  panicAccel = null;
  if (!next.enabled || !next.accelerator) return { success: true, registered: false };
  try {
    const ok = globalShortcut.register(next.accelerator, () => {
      triggerPanic().catch((err) => console.error('[orbit] panique :', err));
    });
    if (ok) panicAccel = next.accelerator;
    // Raccourci déjà pris par une autre application : on le dit.
    return { success: ok, registered: ok, error: ok ? undefined : 'Raccourci déjà utilisé par une autre application.' };
  } catch (err) {
    return { success: false, registered: false, error: String(err.message || err) };
  }
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide();
  else showMainWindow();
}

// --- Liens ouverts depuis l'extérieur ---------------------------------------
// L'OS nous lance avec une URL (clic sur un lien dont Orbit est le gestionnaire
// choisi) ou le chemin d'un .html (double-clic, « Ouvrir avec »). Au lancement,
// l'interface n'est pas encore montée : on met en file d'attente, et on livre
// dès que le renderer signale qu'il écoute (`links:ready`). Les liens arrivent
// ensuite dans une PAGE VOLANTE (un « lien libre »), pas dans une app connectée.
let pendingOpenLinks = [];
let rendererLinksReady = false;

function deliverOpenLinks(items) {
  if (!items || items.length === 0) return;
  if (!rendererLinksReady || !mainWindow || mainWindow.isDestroyed()) {
    pendingOpenLinks.push(...items);
    return;
  }
  for (const item of items) {
    // On retient les fichiers ouverts PAR L'UTILISATEUR : la visionneuse ne
    // pourra lire que ceux-là (voir documents:read).
    if (item.kind === 'file' && item.path) rememberOpenedFile(item.path);
    try {
      mainWindow.webContents.send('orbit:open-link', item);
    } catch {
      pendingOpenLinks.push(item);
    }
  }

}

// --- « Ouvrir dans le navigateur » quand le navigateur, c'est Orbit ---------
// Si l'utilisateur a choisi Orbit comme navigateur par défaut, confier un lien
// au système le fait revenir… dans Orbit, après un détour par xdg-open et le
// lancement d'une seconde instance. On court-circuite : page volante directe.
// La réponse du bureau est gardée 30 s (xdg-mime coûte un processus).
let orbitDefaultProbe = { at: 0, value: false };

async function orbitIsDefaultBrowser() {
  if (Date.now() - orbitDefaultProbe.at < 30_000) return orbitDefaultProbe.value;
  let value = false;
  try {
    if (process.platform === 'linux') {
      const { stdout } = await execFileAsync('xdg-mime', ['query', 'default', 'x-scheme-handler/https'], {
        encoding: 'utf8',
        timeout: 4000,
      });
      value = defaultApp.isOrbitDesktopId(stdout);
    } else {
      value = app.isDefaultProtocolClient('https');
    }
  } catch {
    value = false;
  }
  orbitDefaultProbe = { at: Date.now(), value };
  return value;
}

// À utiliser à la place de shell.openExternal pour un lien http(s).
async function openInSystemBrowser(url) {
  if (!isWebLink(url)) return;
  let target;
  try {
    target = new URL(String(url).trim());
  } catch {
    return;
  }
  // Schéma revérifié sur l'URL analysée : seul http(s) part vers le système.
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return;
  if (app.isPackaged && (await orbitIsDefaultBrowser()) && mainWindow && !mainWindow.isDestroyed()) {
    showMainWindow();
    deliverOpenLinks([{ kind: 'url', url: target.href }]);
    return;
  }
  shell.openExternal(target.href);
}

// ---------------------------------------------------------------------------
// Documents : lecture des fichiers pour la visionneuse d'Orbit
// ---------------------------------------------------------------------------
//
// Chromium n'affiche PAS un .md, un .json ou un .csv : selon le Content-Type
// et le Content-Disposition du serveur, il affiche du texte brut — ou déclenche
// un TÉLÉCHARGEMENT silencieux, ce qui laissait un cadre BLANC dans la page
// volante. Orbit lit donc ces documents lui-même et les met en forme.
//
// DEUX GARDE-FOUS, parce que l'interface partage son processus avec du contenu
// web (webviews) :
//   1. `documents:read` ne lit QUE les chemins que l'utilisateur a ouverts
//      lui-même (arguments du système, « Ouvrir avec », double-clic). Sans
//      cette liste, le pont IPC serait une porte ouverte sur tout le disque.
//   2. `documents:fetch` n'accepte que http(s) et ne se sert QUE des partitions
//      de pages volantes (session jetable) : on ne va jamais chercher un
//      document avec les cookies d'un compte connecté.
const openedLocalFiles = new Set();
// Au-delà, on tronque : afficher 100 Mo de journal ne rend service à personne,
// et la limite évite de faire transiter des mégaoctets par le pont IPC.
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20000;
// Partitions autorisées pour un document distant : celles des pages volantes.
const FLY_PARTITION = /^(persist:)?(fly|priv):/;

function rememberOpenedFile(filePath) {
  try {
    openedLocalFiles.add(path.resolve(String(filePath)));
  } catch {
    /* chemin illisible : simplement pas retenu */
  }
}

// Chemin absolu normalisé d'un chemin venu de l'interface. On accepte aussi la
// forme qu'Electron donne dans `pathname` sous Windows (« /C:/dossier/f.md »).
function normalizeLocalPath(filePath) {
  try {
    let p = String(filePath || '');
    if (!p) return null;
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);
    return path.resolve(p);
  } catch {
    return null;
  }
}

// Lit un flux HTTP en s'arrêtant à la limite : on ne télécharge jamais un
// fichier entier pour n'en afficher que le début.
async function readCapped(res, max) {
  if (!res.body) {
    const whole = Buffer.from(await res.arrayBuffer());
    return { buf: whole.subarray(0, max), truncated: whole.length > max };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    if (total + chunk.length > max) {
      chunks.push(chunk.subarray(0, max - total));
      truncated = true;
      try {
        await reader.cancel();
      } catch {
        /* flux déjà terminé */
      }
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buf: Buffer.concat(chunks), truncated };
}

// Décodage texte : respecte le jeu de caractères annoncé (un vieux .txt en
// windows-1252 s'affiche correctement), avec repli UTF-8 tolérant.
function decodeText(buf, contentType) {
  let charset = (String(contentType || '').match(/charset=\s*"?([\w-]+)/i) || [])[1];
  if (!charset) charset = 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

ipcMain.handle('documents:read', async (_event, payload = {}) => {
  const resolved = normalizeLocalPath(payload.path);
  if (!resolved) return { ok: false, reason: 'bad-path' };
  if (!openedLocalFiles.has(resolved)) return { ok: false, reason: 'not-allowed' };

  let stat;
  try {
    stat = await fs.promises.stat(resolved);
  } catch {
    return { ok: false, reason: 'missing' };
  }
  if (!stat.isFile()) return { ok: false, reason: 'not-a-file' };

  let buf;
  try {
    // On lit au plus la limite + 1 octet : inutile de charger le fichier entier
    // en mémoire pour n'en montrer que le début.
    const handle = await fs.promises.open(resolved, 'r');
    try {
      const size = Math.min(stat.size, MAX_DOCUMENT_BYTES + 1);
      buf = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buf, 0, size, 0);
      buf = buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (err) {
    return { ok: false, reason: 'read-failed', detail: String(err?.message || err) };
  }

  const truncated = stat.size > MAX_DOCUMENT_BYTES;
  const text = stripBom(decodeText(buf.subarray(0, Math.min(buf.length, MAX_DOCUMENT_BYTES)), ''));
  if (hasBinaryContent(text)) {
    return { ok: false, reason: 'binary', bytes: stat.size };
  }
  return { ok: true, text, bytes: stat.size, truncated, name: path.basename(resolved) };
});

// --- Ressources d'un document local --------------------------------------
//
// Un README local montre ses captures (`docs/images/hero.png`) et renvoie vers
// d'autres pages (`docs/guide.md`). Le document lui-même a été ouvert par
// l'utilisateur (`openedLocalFiles`) ; ce qu'il référence est résolu PAR
// RAPPORT À LUI.
//
// Images : seulement des images, en lecture seule, renvoyées en data: URL —
// rien ne quitte la machine, et un chemin vers autre chose qu'une image est
// refusé (un document ne peut pas se servir de ce canal pour lire un fichier
// quelconque).
const DOC_IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};
const MAX_DOC_IMAGE_BYTES = 15 * 1024 * 1024;

function resolveFromDocument(base, href) {
  const doc = normalizeLocalPath(base);
  if (!doc || !openedLocalFiles.has(doc)) return { error: 'not-allowed' };
  let rel = String(href || '').trim();
  if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith('//')) return { error: 'bad-path' };
  rel = rel.replace(/[?#].*$/, '');
  try {
    rel = decodeURIComponent(rel);
  } catch {
    /* chemin non encodé : tel quel */
  }
  return { doc, target: path.resolve(path.dirname(doc), rel) };
}

handleFromUi('documents:asset', async (_event, { base, src } = {}) => {
  const r = resolveFromDocument(base, src);
  if (r.error) return { ok: false, reason: r.error };
  const type = DOC_IMAGE_TYPES[path.extname(r.target).slice(1).toLowerCase()];
  if (!type) return { ok: false, reason: 'not-an-image' };
  try {
    const stat = await fs.promises.stat(r.target);
    if (!stat.isFile()) return { ok: false, reason: 'not-a-file' };
    if (stat.size > MAX_DOC_IMAGE_BYTES) return { ok: false, reason: 'too-big' };
    const buf = await fs.promises.readFile(r.target);
    return { ok: true, dataUrl: `data:${type};base64,${buf.toString('base64')}` };
  } catch {
    return { ok: false, reason: 'missing' };
  }
});

// Lien vers un autre fichier (« voir docs/guide.md ») : ouvert dans Orbit
// comme s'il avait été ouvert depuis le système — même tri, mêmes règles.
handleFromUi('documents:openRelative', async (_event, { base, href } = {}) => {
  const r = resolveFromDocument(base, href);
  if (r.error) return { ok: false, reason: r.error };
  try {
    const stat = await fs.promises.stat(r.target);
    if (stat.isDirectory()) {
      shell.openPath(r.target);
      return { ok: true, folder: true };
    }
  } catch {
    return { ok: false, reason: 'missing' };
  }
  const items = extractOpenables([r.target]);
  if (!items.length) {
    // Format qu'Orbit ne sait pas montrer : l'application du système.
    shell.openPath(r.target);
    return { ok: true, external: true };
  }
  deliverOpenLinks(items);
  return { ok: true };
});

// Réenregistrer un document ouvert (édition JSON). Seulement le fichier que
// l'utilisateur a ouvert, et seulement du texte : jamais un autre chemin.
handleFromUi('documents:write', async (_event, { path: filePath, text } = {}) => {
  const resolved = normalizeLocalPath(filePath);
  if (!resolved || !openedLocalFiles.has(resolved)) return { ok: false, reason: 'not-allowed' };
  if (typeof text !== 'string' || text.length > MAX_DOCUMENT_BYTES * 4) return { ok: false, reason: 'bad-content' };
  try {
    const tmp = `${resolved}.orbit-${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, text, 'utf8');
    await fs.promises.rename(tmp, resolved);
    return { ok: true, bytes: Buffer.byteLength(text) };
  } catch (err) {
    return { ok: false, reason: 'write-failed', detail: String(err?.message || err) };
  }
});

// --- Éditeur de documents : enregistrer sous, ouvrir, exporter ----------
//
// L'éditeur (src/components/editor/) écrit un document NOUVEAU, ou une copie
// d'un document distant, là où l'utilisateur le décide. Le chemin vient
// TOUJOURS d'une boîte de dialogue du système : l'interface ne peut pas en
// inventer un. Le fichier enregistré rejoint ensuite `openedLocalFiles`, donc
// la visionneuse peut le relire et le réenregistrer (Ctrl+S) sans redemander.
const EDITOR_SAVE_FILTERS = {
  markdown: [{ name: 'Markdown', extensions: ['md', 'markdown'] }, { name: 'Texte', extensions: ['txt'] }],
  text: [{ name: 'Texte', extensions: ['txt'] }, { name: 'Markdown', extensions: ['md'] }],
  html: [{ name: 'Page web', extensions: ['html'] }],
};

handleFromUi('documents:saveAs', async (_event, { defaultName, text, kind } = {}) => {
  if (typeof text !== 'string' || text.length > MAX_DOCUMENT_BYTES * 4) return { ok: false, reason: 'bad-content' };
  const filters = EDITOR_SAVE_FILTERS[kind] || [{ name: 'Tous les fichiers', extensions: ['*'] }];
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(app.getPath('documents'), sanitizeFilename(String(defaultName || 'Sans titre.md'))),
    filters: [...filters, { name: 'Tous les fichiers', extensions: ['*'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    await fs.promises.writeFile(res.filePath, text, 'utf8');
    rememberOpenedFile(res.filePath);
    return { ok: true, path: res.filePath, name: path.basename(res.filePath), url: pathToFileURL(res.filePath).href };
  } catch (err) {
    return { ok: false, reason: 'write-failed', detail: String(err?.message || err) };
  }
});

// « Ouvrir un fichier… » (palette Alt+K) : même circuit qu'un fichier ouvert
// depuis le système — il arrive dans une page volante, et devient lisible.
handleFromUi('documents:openDialog', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Documents', extensions: ['md', 'markdown', 'txt', 'json', 'csv', 'log', 'html', 'xml', 'yaml', 'yml', 'js', 'ts', 'css', 'py', 'sql'] },
      { name: 'Tous les fichiers', extensions: ['*'] },
    ],
  });
  if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };
  const items = extractOpenables(res.filePaths);
  deliverOpenLinks(items);
  return { ok: true, count: items.length };
});

// Export PDF et impression : le HTML déjà mis en forme par l'éditeur est
// chargé dans une fenêtre CACHÉE, sans JavaScript ni accès à Node — il ne peut
// rien exécuter, seulement être imprimé. Elle est détruite juste après.
async function withPrintWindow(html, fn) {
  const tmp = path.join(os.tmpdir(), `orbit-print-${process.pid}-${Date.now()}.html`);
  await fs.promises.writeFile(tmp, String(html || ''), 'utf8');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  try {
    await win.loadFile(tmp);
    return await fn(win);
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

handleFromUi('documents:exportPdf', async (_event, { html, defaultName } = {}) => {
  if (typeof html !== 'string' || html.length > MAX_DOCUMENT_BYTES * 8) return { ok: false, reason: 'bad-content' };
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(app.getPath('documents'), sanitizeFilename(String(defaultName || 'Document.pdf'))),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    const pdf = await withPrintWindow(html, (win) =>
      win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'default' } })
    );
    await fs.promises.writeFile(res.filePath, pdf);
    return { ok: true, path: res.filePath };
  } catch (err) {
    return { ok: false, reason: 'export-failed', detail: String(err?.message || err) };
  }
});

handleFromUi('documents:print', async (_event, { html } = {}) => {
  if (typeof html !== 'string' || html.length > MAX_DOCUMENT_BYTES * 8) return { ok: false, reason: 'bad-content' };
  try {
    return await withPrintWindow(html, (win) =>
      new Promise((resolve) => {
        win.webContents.print({ printBackground: true }, (success, reason) =>
          resolve({ ok: success, reason: success ? undefined : reason })
        );
      })
    );
  } catch (err) {
    return { ok: false, reason: 'print-failed', detail: String(err?.message || err) };
  }
});

// --- Bibliothèque de notes (app native « notes ») --------------------------
//
// Active seulement quand l'extension Notes l'est (`orbit.nativeApp: "notes"`),
// comme le pont du Téléphone : sans elle, aucune commande n'est acceptée. Le
// module est créé au premier appel — rien ne tourne sur une installation qui
// n'utilise pas la bibliothèque.
let notesLibrary = null;
const notesLib = () => {
  if (!notesLibrary) notesLibrary = createNotesLibrary(path.join(app.getPath('userData'), 'notes'));
  return notesLibrary;
};
// Bibliothèque ouverte à l'app d'extension Notes (permission « notes »).
const notesAllowed = () => extensionApps.has('notes');

// ---------------------------------------------------------------------------
// Apps d'extension (electron/extension-apps.js) : une extension porte TOUT le
// code de son app (Onda…) ; Orbit ne lui prête que des outils génériques,
// selon `orbit.permissions`. Ses fichiers sont lus par la page via
// orbit-app-file://<jeton>.
// ---------------------------------------------------------------------------
protocol.registerSchemesAsPrivileged([
  { scheme: APP_FILE_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

// Emplacements de stockage (Réglages → Stockage) : AVANT tout module qui y
// range des fichiers (extensions, Piper, modèles).
storage.initStorage(app.getPath('userData'));

const extensionApps = createExtensionApps({
  userData: app.getPath('userData'),
  dataDirFor: (appId) => storage.storageDir(storage.extensionLocationId(appId)),
  isCustomDataDir: (appId) => storage.isCustom(storage.extensionLocationId(appId)),
  forgetDataDir: (appId) => storage.forgetLocation(storage.extensionLocationId(appId)),
  openFolder: (dir) => shell.openPath(dir),
  folderSize: (dir) => storage.folderSize(dir),
  version: app.getVersion(),
  net,
  dialog,
  Notification,
  downloader,
  getMediaCookies: (url) => mediaCookiesFor(session.defaultSession, url),
  getMainWindow: () => mainWindow,
  sendToUi,
  keepNotificationAlive: (n) => keepNotificationAlive(n),
  speak: (text, { lang = '', voice = '' } = {}) => speakText(null, text, lang || null, voice),
  renderSpeech: (text, file, lang = '', voice = '') => renderSpeechFile(text, file, lang, voice),
  listVoices: () => voicesForExtensions(),
  isSpeaking: () => speakingNow(),
  stopSpeaking: () => stopSpeaking(),
  focusState: () => ({ ...airFocusState }),
  onFocusState: (state) => {
    airFocusState = {
      playing: state.playing === true,
      name: String(state.name || '').slice(0, 120),
      hz: Number(state.hz) || 0,
      startedAt: Number(state.startedAt) || 0,
      endAt: Number(state.endAt) || 0,
    };
    extensionApps.emitAll('focus', { type: 'focus', state: { ...airFocusState } });
  },
  getDnd: async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    return mainWindow.webContents
      .executeJavaScript("(() => { try { return JSON.parse(localStorage.getItem('orbit-storage')).state.settings.dnd === true; } catch { return false; } })()", false)
      .catch(() => false);
  },
  idleSeconds: () => {
    try {
      return powerMonitor.getSystemIdleTime();
    } catch {
      return 0;
    }
  },
  locale: () => app.getLocale(),
  uiHandlers,
  toggleFullscreen: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(!mainWindow.isFullScreen());
  },
  readUiStorage: async (key) => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    return mainWindow.webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(String(key))})`, false).catch(() => null);
  },
  log: (...args) => console.warn(...args),
});

// Onda 1 vivait dans Orbit (<userData>/onda). Ses données rejoignent, une
// seule fois, le dossier de l'app d'extension — le format est relu par Onda 2.
// À retirer quand plus personne n'aura de version 1.24.
try {
  const oldDir = path.join(app.getPath('userData'), 'onda');
  const newDir = path.join(app.getPath('userData'), 'extension-data', 'onda');
  if (fs.existsSync(path.join(oldDir, 'onda.json')) && !fs.existsSync(newDir)) {
    fs.mkdirSync(newDir, { recursive: true });
    fs.renameSync(path.join(oldDir, 'onda.json'), path.join(newDir, 'data.json'));
    if (fs.existsSync(path.join(oldDir, 'episodes'))) fs.renameSync(path.join(oldDir, 'episodes'), path.join(newDir, 'files'));
    fs.rmSync(oldDir, { recursive: true, force: true });
  }
} catch (err) {
  console.warn('[orbit] reprise des données d’Onda 1 :', err.message);
}

// Appels de la page d'une app : l'origine est vérifiée dans extension-apps.js.
ipcMain.handle('orbit-app:call', (event, req) => extensionApps.handle(event, req));

// Commandes venues de l'interface d'Orbit (palette, automatisations,
// assistant, mini-lecteur) vers une app.
handleFromUi('extapps:command', (_e, { appId, command, args, origin, context } = {}) =>
  extensionApps.runCommand(String(appId || ''), {
    command,
    args: args && typeof args === 'object' ? args : {},
    origin: ['palette', 'automation', 'assistant', 'status', 'prompt', 'orbit'].includes(origin) ? origin : 'orbit',
    context: context && typeof context === 'object' ? { url: String(context.url || '').slice(0, 4000), title: String(context.title || '').slice(0, 300) } : null,
  }),
);
handleFromUi('extapps:list', () => extensionApps.list());

// Surfaces flottantes (dock du Téléphone, carte d'Air Focus…) : quand le
// curseur est au-dessus d'une page web, l'interface d'Orbit ne reçoit AUCUN
// mouvement (ils vont au processus de la page) et ne peut donc pas savoir
// qu'il entre dans une zone cliquable — le clic tombait sur la page derrière.
// Tant qu'une surface déclare des zones, on lit le curseur ici (25 fois par
// seconde, seulement s'il a bougé ou si l'interface le redemande).
let overlayCursorTimer = null;
let overlayCursorLast = '';
function stopOverlayCursor() {
  clearInterval(overlayCursorTimer);
  overlayCursorTimer = null;
  overlayCursorLast = '';
}
handleFromUi('extapps:trackCursor', (_e, on) => {
  stopOverlayCursor();
  if (on !== true) return true;
  overlayCursorTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return stopOverlayCursor();
    if (!mainWindow.isVisible() || mainWindow.isMinimized()) return;
    const p = screen.getCursorScreenPoint();
    const b = mainWindow.getContentBounds();
    if (p.x < b.x || p.y < b.y || p.x >= b.x + b.width || p.y >= b.y + b.height) return;
    const zoom = mainWindow.webContents.getZoomFactor() || 1;
    const x = Math.round((p.x - b.x) / zoom);
    const y = Math.round((p.y - b.y) / zoom);
    const key = `${x},${y}`;
    if (key === overlayCursorLast) return;
    overlayCursorLast = key;
    mainWindow.webContents.send('extapps:cursor', { x, y });
  }, 16);
  return true;
});

// Clic droit : entrée déclarée par une app (« Onda — écouter plus tard »…).
function runAppContextItem(item, params, wc) {
  const url = item.kind === 'link' ? params.linkURL : wc?.getURL?.() || params.pageURL;
  const title = item.kind === 'page' ? wc?.getTitle?.() || '' : params.linkText || '';
  extensionApps.runCommand(item.appId, { command: item.command, origin: 'orbit', context: { url, title } }).catch(() => {});
}

const NOTES_ACTIONS = {
  list: (lib) => ({ ok: true, ...lib.list() }),
  read: (lib, p) => lib.read(p.id),
  write: (lib, p) => lib.write(p.id, p.text),
  create: (lib, p) => lib.create(p),
  rename: (lib, p) => lib.rename(p.id, p),
  pin: (lib, p) => lib.setPinned(p.id, Boolean(p.pinned)),
  remove: (lib, p) => lib.remove(p.id),
  discardIfEmpty: (lib, p) => lib.discardIfEmpty(p.id),
  trash: (lib) => ({ ok: true, items: lib.listTrash() }),
  restore: (lib, p) => lib.restore(p.trashId),
  purge: (lib, p) => lib.purge(p.trashId),
  emptyTrash: (lib) => lib.emptyTrash(),
  createFolder: (lib, p) => lib.createFolder(p.name, p.parent),
  removeFolder: (lib, p) => lib.removeFolder(p.folder),
  search: (lib, p) => ({ ok: true, hits: lib.search(p.query, p.limit) }),
  reveal: (lib, p) => {
    const target = path.resolve(p.id ? path.join(lib.root, String(p.id)) : lib.root);
    if (target !== lib.root && !target.startsWith(lib.root + path.sep)) return { ok: false };
    fs.mkdirSync(lib.root, { recursive: true });
    if (p.id) shell.showItemInFolder(target);
    else shell.openPath(lib.root);
    return { ok: true };
  },
};
handleFromUi('notes:call', async (_event, { action, payload } = {}) => {
  if (!notesAllowed()) return { ok: false, reason: 'extension-missing' };
  const fn = NOTES_ACTIONS[action];
  if (!fn) return { ok: false, reason: 'unknown-action' };
  try {
    return fn(notesLib(), payload || {});
  } catch (err) {
    return { ok: false, reason: 'failed', detail: String(err?.message || err) };
  }
});

ipcMain.handle('documents:fetch', async (_event, payload = {}) => {
  const url = String(payload.url || '');
  const partition = String(payload.partition || '');
  if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'bad-url' };
  // On refuse toute partition qui n'est pas celle d'une page volante : un
  // document distant ne doit jamais être récupéré avec les cookies d'un compte.
  if (!FLY_PARTITION.test(partition)) return { ok: false, reason: 'bad-partition' };

  let res;
  try {
    const ses = session.fromPartition(partition);
    res = await ses.fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: 'text/*, application/json;q=0.9, */*;q=0.5' },
    });
  } catch (err) {
    const aborted = /abort/i.test(String(err?.name || err?.message || ''));
    return { ok: false, reason: aborted ? 'timeout' : 'network' };
  }
  if (!res.ok) return { ok: false, reason: 'http', status: res.status };

  const contentType = res.headers.get('content-type') || '';
  const declared = Number(res.headers.get('content-length') || 0);
  let read;
  try {
    read = await readCapped(res, MAX_DOCUMENT_BYTES + 1);
  } catch {
    return { ok: false, reason: 'read-failed' };
  }

  const truncated = read.truncated || read.buf.length > MAX_DOCUMENT_BYTES;
  const text = stripBom(decodeText(read.buf.subarray(0, MAX_DOCUMENT_BYTES), contentType));
  if (hasBinaryContent(text)) {
    return { ok: false, reason: 'binary', contentType, bytes: declared || read.buf.length };
  }
  return {
    ok: true,
    text,
    bytes: declared || read.buf.length,
    truncated,
    contentType,
  };
});

// JAMAIS SILENCIEUX : quand Orbit refuse un document (.docx, .zip, .exe…
// n'ont aucun rendu ici), on rend la main au navigateur du système plutôt que
// de ne rien faire — sinon l'utilisateur croit à un lien mort.
//
// Garde-fou strict : http(s) SEULEMENT. Cet appel vient de l'interface, qui
// partage son processus avec du contenu web ; y laisser passer un schéma
// arbitraire reviendrait à donner à n'importe quelle page le moyen de lancer
// un programme local via shell.openExternal. Seuls les liens HTTP(S) sont admis.
ipcMain.handle('document:openOutside', (_event, url) => {
  const u = String(url || '').trim();
  try {
    const externalUrl = new URL(u);
    if (externalUrl.protocol !== 'https:' && externalUrl.protocol !== 'http:') {
      return { success: false, reason: 'bad-url' };
    }
    openInSystemBrowser(externalUrl.href);
    return { success: true };
  } catch (err) {
    return { success: false, reason: String(err?.message || err) };
  }
});

// Révèle un fichier local ouvert dans le gestionnaire de fichiers du système.
ipcMain.handle('documents:reveal', (_event, payload = {}) => {
  const resolved = normalizeLocalPath(payload.path);
  if (!resolved || !openedLocalFiles.has(resolved)) return { success: false };
  shell.showItemInFolder(resolved);
  return { success: true };
});

// Le serveur de dev ne doit jamais être ouvert comme une page volante : en
// développement, il est déjà l'interface elle-même.
function openLinksFromArgv(argv) {
  return extractOpenables(argv || [], {
    ignore: VITE_DEV_SERVER_URL ? [VITE_DEV_SERVER_URL, `${VITE_DEV_SERVER_URL}/`] : [],
  });
}

// Choisit une icône de tray existante et de taille raisonnable. Sous Linux
// (AppIndicator), on passe le CHEMIN d'une petite PNG (l'applet la met à
// l'échelle lui-même) — redimensionner un 1024px en 18px rendait une icône vide.
function trayIconPath() {
  const candidates = [
    resourcePath('dist/icons/icon-32.png'), // 32px net, dé-packagé sur disque
    resourcePath('build/icon.png'), // repli 1024px
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* suivant */
    }
  }
  return candidates[candidates.length - 1];
}

function createTray() {
  if (tray) return;
  try {
    // Linux (AppIndicator / StatusNotifier) : on passe le CHEMIN du fichier sur
    // le VRAI disque (app.asar.unpacked, garanti par asarUnpack) directement à
    // `new Tray()`. C'est la méthode documentée par Electron, et la plus fiable
    // ici : passer une nativeImage oblige Electron à écrire un fichier temporaire
    // que certains hôtes SNI (XApp/Cinnamon) ne savent pas toujours lire → icône
    // manquante ou cassée. Surtout, PAS de resize : l'hôte met l'icône à
    // l'échelle lui-même, et un redimensionnement préalable (surtout avec un
    // facteur d'écran > 1) produit parfois une icône vide/déformée.
    //
    // Une régression SNI signalée sur Electron 43.3 a été corrigée en amont ;
    // conserver ce chemin Linux avec l'icône lue directement depuis le disque.
    if (process.platform === 'linux') {
      tray = new Tray(trayIconPath());
    } else {
      let image = nativeImage.createFromPath(trayIconPath());
      if (image.isEmpty()) {
        image = nativeImage.createFromPath(resourcePath('build/icon.png'));
      }
      tray = new Tray(image);
    }
    tray.setToolTip('Orbit');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Afficher Orbit', click: showMainWindow },
        { type: 'separator' },
        {
          label: 'Quitter',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
    // IMPORTANT : sur Linux le clic gauche est peu fiable et on ne veut JAMAIS
    // masquer depuis le tray (risque de rester bloqué) → clic = TOUJOURS
    // afficher. Le masquage se fait uniquement via le bouton fermer.
    tray.on('click', showMainWindow);
    tray.on('double-click', showMainWindow);
  } catch (err) {
    console.error('[orbit] tray échoué:', err.message, '| icône:', trayIconPath());
  }
}

// Raccourci global d'invocation (afficher/masquer). accelerator null = désactivé.
function setSummonHotkey(accelerator) {
  try {
    if (summonAccel) {
      globalShortcut.unregister(summonAccel);
      summonAccel = null;
    }
    if (accelerator) {
      const ok = globalShortcut.register(accelerator, toggleMainWindow);
      if (ok) summonAccel = accelerator;
      return { success: ok };
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
}

// Chromium met en sommeil les fenêtres qu'il croit invisibles : il cesse de
// les peindre et aligne leurs minuteries sur environ six battements par
// seconde. C'est une excellente idée pour une app qu'on a réduite… et
// exactement le contraire de ce qu'il faut au studio d'enregistrement : on
// filme son écran POUR montrer autre chose, donc Orbit passe derrière dès la
// première seconde. Sans ces deux commutateurs, la vidéo sortait à deux ou
// trois images par seconde — saccadée au point d'être inutilisable.
//
// Le coût est modeste : Orbit continue de rafraîchir son interface quand elle
// est cachée. Le réglage par fenêtre (`setBackgroundThrottling`) ne suffit
// pas, il ne couvre pas l'occultation.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// Chaque app a sa propre session, donc son propre cache HTTP, que Chromium
// laisse grimper jusqu'à ~1,2 Go. Avec quelques dizaines d'apps installées,
// cela faisait près de 10 Go de cache. 256 Mo par app gardent les ressources
// courantes (scripts, polices, images de l'interface) sans ce gaspillage.
app.commandLine.appendSwitch('disk-cache-size', String(256 * 1024 * 1024));

// Wayland : sans le portail GlobalShortcuts, Chromium IGNORE `globalShortcut`
// — aucun message, aucun raccourci. C'est ce qui rendait les touches du studio
// muettes dès que la fenêtre perdait le focus sur une session Wayland. Le
// portail passe par le compositeur, qui seul peut prendre une combinaison
// globale. Inoffensif sous X11.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal');
}

// Instance unique : relancer Orbit ne crée pas une 2e fenêtre mais RAMÈNE
// l'existante au premier plan (filet de sécurité si la fenêtre est masquée).
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
}
app.on('second-instance', (_event, argv) => {
  showMainWindow();
  // Une 2e instance n'est lancée QUE pour nous transmettre un lien (ou parce
  // que l'utilisateur a relancé l'app) : l'argument porte l'URL ou le fichier.
  deliverOpenLinks(openLinksFromArgv(argv));
});

// macOS ne passe PAS les liens en argument de commande : le système émet
// `open-url` pour un lien, et `open-file` pour un document associé (un .html
// double-cliqué — c'est exactement ce que déclarent `mac.fileAssociations` et
// `mac.protocols` dans package.json). Sans ce second écouteur, l'association
// cochérait sans jamais rien ouvrir. Les deux sont déclarés TÔT : un lien reçu
// pendant le démarrage serait sinon perdu.
app.on('open-url', (event, url) => {
  event.preventDefault();
  showMainWindow();
  deliverOpenLinks(extractOpenables([url]));
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  showMainWindow();
  // Le filtre d'extension de open-links.js s'applique ici aussi : Orbit n'est
  // pas une visionneuse, seules les pages sont retenues.
  deliverOpenLinks(extractOpenables([filePath]));
});

const isDev = !app.isPackaged;
const VITE_DEV_SERVER_URL = 'http://localhost:5173';

// ---------------------------------------------------------------------------
// Identité navigateur : Chrome pur pour les pages, client identifié pour Google
// ---------------------------------------------------------------------------
// WhatsApp et Google veulent des identités CONTRADICTOIRES — c'est la raison
// pour laquelle corriger l'un cassait l'autre. Constaté en comparant les
// configurations côte à côte, sur les vraies pages :
//
//  - WhatsApp refuse tout jeton produit dans l'UA (« WhatsApp fonctionne avec
//    Google Chrome 100 ou version ultérieure »). Electron en ajoute un
//    automatiquement d'après package.json : « … Orbit/1.0.0 Chrome/130.0.6723.191
//    Electron/33.4.11 Safari/537.36 ». Retirer « Electron » ne suffisait pas :
//    « Orbit/1.0.0 » bloquait tout autant. Il lui faut une UA Chrome PURE.
//
//  - Google fait exactement l'inverse : une UA Chrome pure est refusée
//    (« Ce navigateur ou cette application ne sont peut-être pas sécurisés »),
//    alors qu'une UA portant un jeton produit — un client identifié, ici
//    « Orbit/1.0.0 » — est acceptée.
//
// D'où la séparation PAR DOMAINE :
//   • partout (pages, requêtes, navigator.userAgent) : CHROME_UA, l'UA du
//     vrai Chrome, sans aucun jeton (version réduite Chrome/130.0.0.0 comme
//     le vrai Chrome depuis la v101) ;
//   • en-tête User-Agent des requêtes vers les domaines Google uniquement :
//     GOOGLE_UA. Seul l'EN-TÊTE compte pour Google : la page peut continuer à
//     voir l'UA Chrome pure (vérifié), donc rien à retoucher côté page.
//
// Et on ne touche à rien d'autre : réécrire les en-têtes Sec-CH-UA ou
// navigator.userAgentData pour y annoncer « Google Chrome » fait au contraire
// refuser la connexion Google (mesuré).
const CHROME_MAJOR = (process.versions.chrome || '130.0.0.0').split('.')[0];
const UA_PLATFORM =
  process.platform === 'win32'
    ? 'Windows NT 10.0; Win64; x64'
    : process.platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : 'X11; Linux x86_64';
const CHROME_UA = `Mozilla/5.0 (${UA_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;

// UA envoyée AUX SEULS domaines Google : même base, plus le jeton produit qui
// identifie Orbit comme un client à part entière (et surtout PAS « Electron »,
// que Google traite comme un navigateur embarqué).
const GOOGLE_UA = `Mozilla/5.0 (${UA_PLATFORM}) AppleWebKit/537.36 (KHTML, like Gecko) Orbit/${app.getVersion()} Chrome/${process.versions.chrome} Safari/537.36`;

// UA par défaut de TOUT le process (fenêtre, requêtes, webviews)
app.userAgentFallback = CHROME_UA;

app.on('web-contents-created', (event, contents) => {
  // WebRTC dans le tunnel dès la création, si la session passe par un proxy.
  try {
    contents.setWebRTCIPHandlingPolicy(webRtcPolicyFor(contents.session));
  } catch (_) {
    /* ignore */
  }
  const contentsType = contents.getType();
  // Fenêtres SANS <webview> : fenêtres détachées et pop-ups d'applications.
  // Elles doivent avoir les mêmes boucliers que les apps embarquées — sans
  // origine connue, tout réglage par site (bloqueur coupé, cookies, HTTPS)
  // restait sans effet, et leurs compteurs de blocage ne repartaient jamais
  // de zéro.
  if (contentsType === 'window') {
    const trackWindowOrigin = () => {
      try {
        if (!contents.isDestroyed()) shields.setContentsOrigin(contents.id, contents.getURL());
      } catch {
        /* fenêtre en cours de destruction */
      }
    };
    trackWindowOrigin();
    contents.on('did-start-loading', () => {
      adblock.clearBlockedStats(contents.id);
      mediaFailures.clear(contents.id);
    });
    contents.on('did-navigate', trackWindowOrigin);
    contents.on('did-navigate-in-page', trackWindowOrigin);
    attachWindowLoadFailure(contents);
    contents.once('destroyed', () => {
    shields.clearContentsOrigin(contents.id);
    // Trace de mise à niveau HTTPS : sans ce ménage, la Map garderait une
    // entrée par webview détruit (apps mises en veille, pop-ups fermées).
    lastHttpUpgrade.delete(contents.id);
  });
    return;
  }
  if (contentsType !== 'webview') return;
  // Barre de défilement fine aux couleurs du thème (sauf si le site a la sienne).
  pageScrollbar.attach(contents);
  // Proposition de traduction (réglage, désactivé par défaut) : seulement la
  // langue DÉCLARÉE par la page (<html lang>), lue localement — rien ne part
  // sur le réseau tant que l'utilisateur n'a pas cliqué.
  contents.on('did-finish-load', () => {
    const { offer, always = [] } = translateConfig;
    if ((!offer && !always.length) || pageTranslations.has(contents.id) || translationBlockedReason(contents)) return;
    contents
      .executeJavaScript('document.documentElement.lang || ""', false)
      .then((lang) => {
        if (contents.isDestroyed() || pageTranslations.has(contents.id)) return;
        const site = pageTranslate.siteOf(contents.getURL());
        const decision = pageTranslate.pageDecision({ lang, site, ...translateConfig });
        const base = String(lang || '').slice(0, 2).toLowerCase();
        const target = String(translateConfig.target || 'fr').slice(0, 2).toLowerCase();
        if (decision === 'auto') startTranslation(contents);
        else if (decision === 'offer') {
          pipeAudioToUi('orbit:translate-offer', { webContentsId: contents.id, lang: base, langName: langName(base), targetName: langName(target), site });
        }
      })
      .catch(() => {});
  });
  try {
    // Fixée AVANT toute navigation : l'attribut `useragent` du <webview>
    // pourrait arriver après le début du chargement (ordre des attributs
    // posés par React) — ici, c'est garanti.
    contents.setUserAgent(CHROME_UA);
  } catch (err) {
    console.error('[orbit] guest UA failed:', err);
  }
  // Origine du site affichée, pour les Boucliers : c'est elle qui donne accès
  // aux réglages réseau (HTTPS, scripts, cookies, empreinte). Posée ICI plutôt
  // que dans did-attach-webview pour couvrir aussi les webviews des fenêtres
  // secondaires (popups), qui n'attachent pas au did-attach de la fenêtre principale.
  const trackOrigin = () => {
    try {
      if (!contents.isDestroyed()) shields.setContentsOrigin(contents.id, contents.getURL());
    } catch {
      /* ignore */
    }
  };
  trackOrigin();
  contents.on('did-start-loading', trackOrigin);
  contents.on('did-navigate', trackOrigin);
  contents.on('did-frame-navigate', trackOrigin);
  contents.once('destroyed', () => {
    shields.clearContentsOrigin(contents.id);
    // Trace de mise à niveau HTTPS : sans ce ménage, la Map garderait une
    // entrée par webview détruit (apps mises en veille, pop-ups fermées).
    lastHttpUpgrade.delete(contents.id);
  });
  // À chaque chargement de page : republier la config Fake Data personnalisée
  // (email, nom, ville…) dans le DOM. Le content script de l'extension Fake
  // Data lit l'attribut data-orbit-fake-data — sans ce push, une page fraîche
  // ne connaissait que les valeurs aléatoires. did-finish-load = DOM prêt,
  // le content script a déjà relu l'attribut à son tour d'injection.
  contents.on('did-finish-load', () => {
    if (!fakeDataConfig || Object.keys(fakeDataConfig).length === 0) return;
    try {
      contents.executeJavaScript(
        `try{document.documentElement.setAttribute('data-orbit-fake-data',${JSON.stringify(
          JSON.stringify(fakeDataConfig)
        )});window.dispatchEvent(new CustomEvent('orbit:fake-data',{detail:${JSON.stringify(
          fakeDataConfig
        )}}))}catch(e){}`
      ).catch(() => {});
    } catch {
      /* ignore */
    }
  });
});

// ---------------------------------------------------------------------------
// État de la fenêtre (taille, position, maximisé) — persisté au redimensionner
// ---------------------------------------------------------------------------
const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    return JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
  } catch {
    return null;
  }
}

function saveWindowState(state) {
  try {
    fs.writeFileSync(windowStateFile(), JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

// La fenêtre restaurée doit rester visible sur au moins un écran
// (au cas où un moniteur a été débranché depuis la dernière session).
function isBoundsVisible(bounds) {
  try {
    return screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return (
        bounds.x < a.x + a.width &&
        bounds.x + bounds.width > a.x &&
        bounds.y < a.y + a.height &&
        bounds.y + bounds.height > a.y
      );
    });
  } catch {
    return true;
  }
}

// Sauvegarde différée (debounce) : pas d'écriture disque à chaque pixel de
// redimensionnement.
let boundsSaveTimer = null;
function persistWindowState() {
  clearTimeout(boundsSaveTimer);
  boundsSaveTimer = setTimeout(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    saveWindowState({ ...bounds, maximized });
  }, 400);
}

// ---------------------------------------------------------------------------
// Embarquement des apps web dans les <webview> : on lève UNIQUEMENT ce qui
// empêche l'affichage encadré, sans désarmer les autres protections.
//
// AVANT : on supprimait toute la CSP (Content-Security-Policy) → on retirait
// aussi les protections anti-XSS (script-src, object-src…) des apps embarquées.
// MAINTENANT : on retire seulement ce qui bloque l'encadrement —
//   • X-Frame-Options (entièrement, il n'a pas d'autre rôle) ;
//   • la SEULE directive `frame-ancestors` de la CSP,
// et on CONSERVE le reste de la CSP (script-src, etc.). C'est le comportement
// d'un vrai navigateur : la page garde ses propres défenses.
// ---------------------------------------------------------------------------

// Retire la directive `frame-ancestors` d'une valeur de CSP, garde le reste.
// Renvoie null si, une fois retirée, il ne reste plus rien d'utile.
function stripFrameAncestors(cspValue) {
  const kept = String(cspValue)
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d));
  return kept.length ? kept.join('; ') : null;
}

// Réécrit une clé de header CSP (valeur = tableau de chaînes chez Electron).
function rewriteCspHeader(headers, key) {
  const value = headers[key];
  if (!value) return;
  const list = Array.isArray(value) ? value : [value];
  const next = list.map(stripFrameAncestors).filter(Boolean);
  if (next.length) headers[key] = next;
  else delete headers[key];
}

// Retire X-Frame-Options + frame-ancestors d'un jeu de headers (mutation en place)
function stripFramingHeaders(headers) {
  delete headers['x-frame-options'];
  delete headers['X-Frame-Options'];
  for (const key of Object.keys(headers)) {
    if (/^content-security-policy(-report-only)?$/i.test(key)) {
      rewriteCspHeader(headers, key);
    }
  }
}

// Écouteur UNIQUE par session pour onHeadersReceived ET onBeforeRequest.
// Electron n'autorise qu'un écouteur par événement : on compose donc nous-mêmes
// le bloqueur de pub (adblock.js) AVEC notre contournement d'encadrement.
// Réglage du bloqueur PAR APP : 'on' (toujours), 'off' (jamais) ou absent
// (suit le réglage global). Clé = id du webContents du <webview>, poussé par le
// renderer à chaque chargement — c'est le seul identifiant fiable : plusieurs
// apps peuvent partager une session (profil en mode partagé, conteneurs), donc
// la session ne suffit pas à savoir de quelle app vient une requête.
const adblockOverrides = new Map();

// Ordre de priorité pour le blocage de pub/traceurs :
//   1. boucliers DU SITE : `enabled: false` coupe TOUT, `adblock: 'off'`
//      coupe le blocage de pubs/traceurs en gardant les autres protections
//      (HTTPS, cookies, empreinte) ;
//   2. réglage par APP ('off'/'on') ;
//   3. réglage global.
//
// `enabled: false` sur un site est un refus explicite de l'utilisateur : il doit
// l'emporter sur les valeurs par défaut, sinon « couper » ne couperait rien
// pour les sites jamais personnalisés.
function adblockActiveFor(webContentsId) {
  const site = webContentsId != null ? shields.getSettingsForContents(webContentsId) : null;
  if (site) {
    if (site.enabled === false) return false;
    if (site.adblock === 'off') return false;
  }
  const mode = webContentsId != null ? adblockOverrides.get(webContentsId) : undefined;
  if (mode === 'off') return false;
  if (mode === 'on') return true;
  return adblock.getState().enabled;
}

// ---------------------------------------------------------------------------
// Boucliers avancés : appliqués requête par requête, à partir des réglages de
// l'ORIGINE DU SITE (pas de l'URL de la requête). Un réglage posé sur
// news.example.com vaut pour tous ses CDN et scripts tiers, comme dans Brave.
//
// Les DÉCISIONS vivent dans shields-rules.js (logique pure, testée sans
// Electron). Ici on ne fait que les traduire en appels réseau.
// ---------------------------------------------------------------------------
function shieldSettingsFor(webContentsId) {
  if (webContentsId == null) return null;
  // webContents inconnu de la Map (webview tout juste créé) : on retombe sur
  // les valeurs par défaut — mieux vaut une protection que pas de protection.
  return shields.getSettingsForContents(webContentsId);
}

// Domaines enregistrables du site affiché et de la requête. `details.frame`
// pointe la frame qui émet : pour un mainFrame c'est le site lui-même, pour
// une sous-frame ou une ressource, `.top` remonte à la page hôte.
// Le calcul vit dans shields-rules.js (testé) : ici on ne fait que lui donner
// la page hôte et l'URL demandée. Un hôte sans domaine enregistrable
// (localhost, IP littérale) y est comparé à l'aide de son HÔTE, sinon `null`
// le ferait passer pour un tiers vis-à-vis de lui-même et le blocage des
// cookies tiers supprimerait sa propre session — d'où l'impossibilité de se
// connecter à une app servie en local.
function shieldDomains(details) {
  // Page hôte : la frame du dessus. Pour une navigation de premier niveau,
  // c'est la page elle-même (details.frame.top n'y est pas toujours renseigné).
  let pageUrl = details.url;
  if (details.resourceType !== 'mainFrame') {
    try {
      pageUrl = (details.frame && details.frame.top && details.frame.top.url) || '';
    } catch {
      pageUrl = '';
    }
  }
  return shieldRules.comparisonDomains(pageUrl, details.url, getDomain);
}

// ---------------------------------------------------------------------------
// « Continuer sans chiffrement » — dérogations au bouclier HTTPS
// ---------------------------------------------------------------------------
// Le bouclier met à niveau toute navigation http → https. Quand le serveur ne
// parle pas TLS, la page échoue et Orbit affiche désormais une interstitielle
// (voir src/components/LoadFailure.jsx) qui propose de continuer en http.
//
// Ces dérogations vivent EN MÉMOIRE, pas dans shields.json : accepter une
// connexion en clair est une décision du moment, pour une page précise. La
// rendre durable à l'insu de l'utilisateur transformerait un « oui, cette
// fois » en « oui, pour toujours » — et le bouclier mentirait au prochain
// lancement. Pour un choix permanent, le panneau des boucliers permet de
// couper « Mettre à niveau vers HTTPS » sur le site, explicitement.
const httpAllowedOrigins = new Set(); // 'http://exemple.com'

// Dernière mise à niveau HTTPS par webview : le renderer s'en sert pour savoir
// si l'échec qu'il vient de constater vient du bouclier (et peut donc proposer
// le retour en http) ou d'autre chose. Sans cette trace, il ne voit qu'une URL
// https qui échoue, sans savoir que l'utilisateur, lui, avait demandé du http.
const lastHttpUpgrade = new Map(); // webContentsId -> { from, to, at }

// Fenêtre de validité de la trace. Au-delà, l'échec vient d'une autre
// navigation : proposer « revenir en http » renverrait vers une page que
// l'utilisateur a quittée depuis longtemps.
const UPGRADE_TRACE_MS = 60_000;

function originOfHttp(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

// Échec de chargement dans une fenêtre SANS interface Orbit (fenêtre détachée,
// pop-up d'app) : l'interstitielle de LoadFailure.jsx n'existe pas là, et la
// page d'erreur brute de Chromium laissait l'utilisateur sans issue quand le
// bouclier avait mis un site http à niveau vers un https qu'il ne gère pas.
// On pose donc la même question, avec les mêmes règles (src/lib/loadFailure.js),
// dans une boîte native rattachée à la fenêtre.
function attachWindowLoadFailure(contents) {
  let asking = false;
  contents.on('did-fail-load', async (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame || asking || !isDisplayableFailure(code)) return;
    // La fenêtre principale et les panneaux d'Orbit ont leur propre interface.
    if (mainWindow && !mainWindow.isDestroyed() && contents.id === mainWindow.webContents.id) return;
    if (isOrbitPanel(contents)) return;
    const trace = lastHttpUpgrade.get(contents.id);
    const upgrade = trace && trace.to === url && Date.now() - trace.at <= UPGRADE_TRACE_MS ? trace : null;
    const offerHttp = canFallBackToHttp(code, { upgraded: !!upgrade });
    const offerTrust = isCertificateFailure(code);
    if (!offerHttp && !offerTrust) return; // rien à proposer : la page d'erreur suffit
    const win = BrowserWindow.fromWebContents(contents);
    if (!win || win.isDestroyed()) return;
    const info = describeLoadFailure(code, description, { upgraded: !!upgrade });
    const host = hostLabel(upgrade?.from) || hostLabel(url);
    const buttons = [];
    // Certificat refusé d'abord : beaucoup de serveurs renvoient http vers
    // https, et l'offre HTTP n'y ferait que reproduire l'erreur.
    if (offerTrust) buttons.push('Continuer quand même');
    if (offerHttp) buttons.push('Continuer en HTTP (non sécurisé)');
    buttons.push('Réessayer', 'Fermer');
    asking = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        title: info.title,
        message: `${host} — ${info.title}`,
        detail: `${info.detail}\n\n${[
          offerTrust
            ? '« Continuer quand même » accepte un certificat qui ne prouve pas l’identité du serveur, pour cet hôte et jusqu’à la fermeture d’Orbit.'
            : '',
          offerHttp
            ? '« Continuer en HTTP » fait circuler ce que vous envoyez et recevez en clair, pour ce site et jusqu’à la fermeture d’Orbit.'
            : '',
        ]
          .filter(Boolean)
          .join('\n')}\n\n(${info.name})`,
        buttons,
        defaultId: buttons.indexOf('Fermer'),
        cancelId: buttons.indexOf('Fermer'),
        noLink: true,
      });
      if (contents.isDestroyed()) return;
      const choice = buttons[response];
      if (choice === 'Continuer en HTTP (non sécurisé)') {
        const origin = originOfHttp(upgrade.from);
        if (origin) {
          httpAllowedOrigins.add(origin);
          console.warn('[orbit] connexion NON CHIFFRÉE acceptée par l’utilisateur :', origin);
          contents.loadURL(upgrade.from);
        }
      } else if (choice === 'Continuer quand même') {
        const certHost = hostLabel(url);
        if (certHost) {
          trustedCertHosts.add(certHost);
          console.warn('[orbit] certificat accepté par l’utilisateur pour la session :', certHost);
          contents.loadURL(url);
        }
      } else if (choice === 'Réessayer') {
        contents.loadURL(upgrade?.to || url);
      }
    } finally {
      asking = false;
    }
  });
}

// Etape 1 — onBeforeRequest : mise à niveau HTTPS + blocage des scripts.
// Renvoie true si la requête a été traitée (et `done` a été appelé).
function shieldsBeforeRequest(details, done) {
  const site = shieldSettingsFor(details.webContentsId);
  const httpOrigin = originOfHttp(details.url);
  const allowHttp = !!httpOrigin && httpAllowedOrigins.has(httpOrigin);
  const decision = shieldRules.decideRequest(site, details, allowHttp);
  if (!decision) return false;
  if (decision.action === 'redirect') {
    adblock.recordBlock(details.webContentsId, hostOfUrl(decision.url), 'mainFrame', 'https');
    if (details.webContentsId != null) {
      lastHttpUpgrade.set(details.webContentsId, {
        from: details.url,
        to: decision.url,
        at: Date.now(),
      });
    }
    done({ redirectURL: decision.url });
    return true;
  }
  if (decision.action === 'cancel') {
    adblock.recordBlock(
      details.webContentsId,
      decision.domain || hostOfUrl(details.url),
      decision.resourceType || 'other',
      decision.reason
    );
    done({ cancel: true });
    return true;
  }
  return false;
}

function hostOfUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// Une pop-up peut être une publicité — et `window.open` ne passe JAMAIS par
// webRequest : les listes ne peuvent donc pas l'arrêter au niveau réseau.
// On demande au moteur si l'URL visée est filtrée. Un lien qu'on a choisi
// (OAuth, « ouvrir dans un nouvel onglet », un pop-up de connexion) n'y figure
// pas ; une fenêtre ouverte par une régie, si. C'est un signal plus fiable que
// l'heuristique « ça sent le chargement automatique ».
function denyAdPopup(contents, url) {
  if (!contents || contents.isDestroyed()) return false;
  if (!adblockActiveFor(contents.id)) return false;
  if (!adblock.matchesFilter(url, contents.getURL())) return false;
  const domain = hostOfUrl(url);
  adblock.recordBlock(contents.id, domain, 'mainFrame', 'popup');
  permLog(`fenêtre publicitaire refusée : ${domain} (bloqueur)`);
  return true;
}

ipcMain.handle('adblock:setForContents', (_event, { webContentsId, mode } = {}) => {
  const id = Number(webContentsId);
  if (!Number.isInteger(id)) return { success: false };
  if (mode === 'on' || mode === 'off') {
    adblockOverrides.set(id, mode);
    // Le moteur n'est chargé que si le réglage global est actif : une app qui
    // force le blocage doit pouvoir le déclencher elle-même.
    if (mode === 'on') adblock.ensureEngine();
  } else {
    adblockOverrides.delete(id);
  }
  // Nettoyage : sans ça la Map grossirait à chaque rechargement d'app.
  try {
    webContents.fromId(id)?.once('destroyed', () => adblockOverrides.delete(id));
  } catch {
    /* le webContents peut déjà être parti */
  }
  return { success: true };
});

// Surface d'affichage du bouton média : 'both' | 'overlay' | 'topbar' | 'none'.
// Poussée par l'interface avec les autres réglages de téléchargement, lue par
// le preload posé dans chaque page.
let mediaButtonSurface = 'both';

const mediaButtonSessions = new WeakSet();

// Pose media-button-preload.cjs sur une session. Idempotent : main.js appelle
// ceci pour chaque partition, et une session déjà équipée est ignorée.
function attachMediaButton(ses) {
  if (!ses || mediaButtonSessions.has(ses)) return;
  const filePath = path.join(__dirname, 'media-button-preload.cjs');
  try {
    if (typeof ses.registerPreloadScript === 'function') {
      ses.registerPreloadScript({ type: 'frame', filePath });
    } else {
      const existing = ses.getPreloads?.() || [];
      if (!existing.includes(filePath)) ses.setPreloads([...existing, filePath]);
    }
    mediaButtonSessions.add(ses);
  } catch (err) {
    // Session privée, déjà détruite, API absente : le clic droit « Télécharger
    // la vidéo » reste disponible, seul le bouton posé sur la vidéo manquerait.
    console.error('[orbit] preload du bouton média non posé :', err.message);
  }
}

// Le preload demande le réglage au démarrage de chaque page.
ipcMain.handle('media:buttonSurface', () => mediaButtonSurface);

// Requêtes de média qui ont échoué sur cette page. Lu par l'interface quand une
// vidéo tombe en panne, pour dire POURQUOI (statut du CDN, segment bloqué par
// le bloqueur, cookie retiré par le bouclier) au lieu de laisser un lecteur
// noir sans explication. Voir electron/media-failures.js.
ipcMain.handle('media:failures', (_e, webContentsId) => mediaFailures.list(webContentsId));

function setupHeaderBypass(ses) {
  if (!ses || !ses.webRequest) return;
  // Preload cosmétique + scriptlets de l'adblock (une fois par session) : c'est
  // lui qui masque les emplacements construits par JavaScript et neutralise
  // les scripts d'anti-blocage, sur TOUTES les fenêtres de la session.
  adblock.attachSession(ses, adblockActiveFor);
  // Bouton de téléchargement posé sur les vidéos (preload SUPPLÉMENTAIRE, il
  // ne remplace pas celui des identifiants). Même session, même mécanisme.
  attachMediaButton(ses);
  // speechSynthesis des pages → voix d'Orbit (Réglages → Lecture vocale).
  attachTtsBridge(ses);
  // Linux : pas d'AV1 annoncé aux pages (décodage matériel défaillant).
  attachMediaCodecs(ses);
  try {
    // Blocage réseau des pubs/traceurs (no-op si l'adblock est désactivé)
    ses.webRequest.onBeforeRequest((details, callback) => {
      // .onion hors de Tor : la résolution DNS normale révélerait l'adresse
      // au fournisseur d'accès — et n'aboutirait de toute façon pas.
      if (isOnionUrl(details.url) && sessionNetwork.get(ses) !== 'tor') {
        callback({ cancel: true });
        return;
      }
      // Boucliers avancés d'abord : une redirection HTTPS ou un script bloqué
      // n'a pas à passer par le moteur de listes.
      if (shieldsBeforeRequest(details, callback)) return;
      // Une requête de média annulée par le moteur de listes est consignée :
      // c'est l'une des quatre causes d'écran noir, et la seule qu'on ne
      // pouvait pas distinguer des autres sans trace (le lecteur, lui, ne voit
      // qu'un segment manquant).
      adblock.beforeRequest(
        ses,
        details,
        (response) => {
          if (
            response &&
            response.cancel &&
            mediaFailures.looksLikeMedia(details.url, details.resourceType)
          ) {
            mediaFailures.record(details.webContentsId, {
              url: details.url,
              reason: 'blocked',
              requestId: details.id,
            });
          }
          callback(response);
        },
        adblockActiveFor(details.webContentsId)
      );
    });

    ses.webRequest.onHeadersReceived((details, callback) => {
      // Réponse d'erreur sur un segment vidéo : le lecteur n'en dira rien, il
      // se contentera de ne pas démarrer. On garde le statut pour que
      // l'interface puisse l'afficher.
      if (
        Number(details.statusCode) >= 400 &&
        mediaFailures.looksLikeMedia(details.url, details.resourceType)
      ) {
        mediaFailures.record(details.webContentsId, {
          url: details.url,
          status: details.statusCode,
          reason: 'status',
          requestId: details.id,
        });
      }
      // 1) L'adblocker peut modifier les headers ($csp) ou annuler la requête
      adblock.headersReceived(ses, details, (adResp) => {
        adResp = adResp || {};
        if (adResp.cancel) {
          callback(adResp);
          return;
        }
        // 2) On repart des headers renvoyés par l'adblock (ou ceux d'origine)
        const headers = { ...(adResp.responseHeaders || details.responseHeaders) };
        // 3) Puis on lève X-Frame-Options / frame-ancestors pour l'embarquement
        stripFramingHeaders(headers);
        // 4) Enfin, les boucliers : un Set-Cookie tiers refusé ici (le Cookie
        //    correspondant a été retiré en onBeforeSendHeaders).
        if (shieldsHeadersReceived(details)) {
          stripResponseHeader(headers, 'set-cookie');
        }
        callback({ ...adResp, responseHeaders: headers });
      }, adblockActiveFor(details.webContentsId));
    });
  } catch (err) {
    console.error('[orbit] header bypass failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Permissions des apps embarquées : sans politique explicite, Electron accorde
// tout par défaut. On applique une politique « navigateur pro » :
//   • AUTORISÉ : ce qu'attendent les apps de travail — notifications, micro /
//     caméra (appels Slack, Meet, WhatsApp), plein écran, presse-papiers,
//     verrouillage du pointeur, MediaKeys (DRM lecture vidéo) ;
//   • REFUSÉ par défaut : accès matériel/sensible peu courant — géoloc, USB,
//     HID, série, MIDI, capteurs, détection d'inactivité…
// ---------------------------------------------------------------------------
// Sessions passant par un proxy : le WebRTC doit alors rester dans le tunnel.
const proxiedSessions = new WeakSet();
// `setupPermissions` est rejoué à chaque attachement de webview : les
// `setXHandler` se remplacent, mais un `on(...)` s'empilerait et rappellerait
// le callback plusieurs fois.
const fsRestrictedSessions = new WeakSet();

// La politique WebRTC se règle par PAGE (webContents), pas par session :
// l'ancien appel `ses.setWebRTCIPHandlingPolicy` n'existait pas et échouait en
// silence — une page derrière un proxy pouvait révéler la vraie adresse IP
// par WebRTC. On l'applique aux pages ouvertes de la session, et chaque
// nouvelle page la reçoit à sa création (voir 'web-contents-created').
function webRtcPolicyFor(ses) {
  return proxiedSessions.has(ses) ? 'disable_non_proxied_udp' : 'default';
}
function applyWebRtcPolicy(ses, viaProxy) {
  if (viaProxy) proxiedSessions.add(ses);
  for (const wc of webContents.getAllWebContents()) {
    try {
      if (!wc.isDestroyed() && wc.session === ses) wc.setWebRTCIPHandlingPolicy(webRtcPolicyFor(ses));
    } catch (_) {
      /* page en cours de fermeture */
    }
  }
}

function setupPermissions(ses) {
  if (!ses) return;
  try {
    // Signature Electron 12+ : (webContents, permission, callback, details).
    // Les versions anciennes plaçaient le callback en dernier — on accepte les
    // deux plutôt que de dépendre du numéro de version.
    ses.setPermissionRequestHandler((wc, permission, a, b, c) => {
      const rawCb = typeof a === 'function' ? a : typeof c === 'function' ? c : null;
      if (!rawCb) return;
      const details = b || {};
      if (permission === 'openExternal') {
        confirmExternalApp(wc, details.externalURL, details.requestingUrl).then(rawCb, () => rawCb(false));
        return;
      }
      const capture = permission === 'media' || permission === 'display-capture';
      // Mode panique : ni notification ni capture tant qu'il dure.
      if (panicActive && (capture || permission === 'notifications')) {
        rawCb(false);
        return;
      }
      // Une page qui reçoit micro, caméra ou écran est notée : la panique la
      // rechargera pour couper la capture.
      const cb = (granted) => {
        if (granted && capture && wc && !wc.isDestroyed?.() && !captureContents.has(wc.id)) {
          const id = wc.id;
          captureContents.add(id);
          wc.once('destroyed', () => captureContents.delete(id));
        }
        rawCb(granted);
      };

      // Capture d'écran et périphériques du STUDIO d'Orbit, et eux seuls.
      //
      // Le critère est l'ÉMETTEUR : la fenêtre d'Orbit elle-même, jamais une
      // page embarquée, et uniquement pour la permission `media`.
      //
      // C'est indispensable pour deux chemins distincts du studio :
      //   • la capture d'écran, où l'utilisateur vient de désigner sa source
      //     en cliquant sa vignette (le jeton ci-dessus évite qu'on lui
      //     repose la question) ;
      //   • la caméra et le micro, réclamés quand il clique « Activer la
      //     caméra et le micro ».
      //
      // Pour ce second chemin, la politique par site ci-dessous ne pouvait
      // PAS fonctionner : l'interface d'Orbit est chargée en `file://`, donc
      // sans origine, et `!origin` mène droit à « refusé » — la question
      // n'était jamais posée. C'est ce qui faisait échouer toute webcam,
      // DroidCam comprise, avant même le premier clic sur la liste des
      // périphériques. Les pages embarquées gardent intégralement le circuit
      // normal ci-dessous.
      // Depuis Electron 45, la capture d'écran (getDisplayMedia) arrive ici
      // sous `display-capture` et non plus `media` : le studio a besoin des
      // deux, sinon l'enregistrement d'écran est refusé en silence.
      if ((permission === 'media' || permission === 'display-capture') && isOrbitUiContents(wc)) {
        permLog(
          studio.hasPendingSource()
            ? 'media — studio Orbit, source déjà choisie par l’utilisateur : accordé'
            : 'media — studio Orbit (caméra/micro) : accordé'
        );
        return cb(true);
      }

      // De quel site vient la demande ? On préfère l'URL portée par la demande
      // (une iframe peut demander pour son propre compte) et on retombe sur
      // l'adresse de la page.
      let pageUrl = '';
      try {
        pageUrl = wc && !wc.isDestroyed() ? wc.getURL() : '';
      } catch { /* contents déjà parti */ }
      const origin = sitePermissions.originOf(
        details.requestingUrl || details.securityOrigin || pageUrl
      );

      const mode = sitePermissions.getMode();
      const decision = permissionRequestDecision(
        permission,
        mode,
        origin,
        sitePermissions.decisionFor(origin, permission)
      );
      if (decision !== 'ask') {
        permLog(`${permission} pour ${origin || 'origine illisible'} — décision : ${decision}`);
        notePermissionRequest(wc, origin, permission, decision === 'allow');
        return cb(decision === 'allow');
      }

      permLog(`${permission} demandé par ${origin} — question posée`);
      askPermission(wc, permission, origin, {
        // Pour un dossier ou un fichier, la question n'a de sens qu'avec son
        // nom : « lire le dossier argus », pas « accéder à vos fichiers ».
        target: details.filePath ? path.basename(details.filePath) : '',
        isDirectory: !!details.isDirectory,
        writable: details.fileAccessType === 'writable',
      }).then((answer) => {
        // `null` = aucune interface pour poser la question (pop-up) : on
        // refuse plutôt que d'accorder silencieusement une permission sensible.
        if (answer === null) {
          permLog(`${permission} pour ${origin} — aucune interface, demande refusée`);
          notePermissionRequest(wc, origin, permission, false);
          return cb(false);
        }
        notePermissionRequest(wc, origin, permission, !!answer);
        cb(answer);
      });
    });

    // Vérifications synchrones (navigator.permissions.query, Notification.permission…)
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
      // Pendant la panique, aucune page ne peut afficher de notification.
      if (panicActive && permission === 'notifications') return false;
      // Même raison que pour les demandes : sans origine (`file://`),
      // l'interface d'Orbit passait pour un site non identifiable, donc non
      // autorisé. Résultat : `enumerateDevices` ne livrait que des entrées
      // anonymes — aucune webcam nommable, DroidCam incluse.
      if ((permission === 'media' || permission === 'display-capture') && isOrbitUiContents(wc)) return true;
      const origin = sitePermissions.originOf(requestingOrigin || '');
      return permissionCheckAllowed(
        permission,
        sitePermissions.getMode(),
        sitePermissions.decisionFor(origin, permission),
        origin
      );
    });

    // Partage d'écran (« Partager l'écran » dans un appel).
    // Le sélecteur natif est utilisé quand il existe. Sinon, demander
    // explicitement à l'utilisateur quel écran partager plutôt que de choisir
    // automatiquement le premier écran disponible.
    try {
      ses.setDisplayMediaRequestHandler(
        async (request, callback) => {
          try {
            if (!request.videoRequested) {
              callback({});
              return;
            }

            // Studio d'enregistrement : l'utilisateur vient de choisir sa
            // source en cliquant sa vignette. Le jeton déposé juste avant
            // (electron/studio.js) évite de reposer la même question. Il est à
            // usage unique et expire vite : une page embarquée qui demanderait
            // l'écran ensuite repasse par le choix explicite ci-dessous.
            const chosen = await studio.takePendingSource();
            if (chosen?.source) {
              permLog(`partage d'écran — source choisie dans le studio : ${chosen.source.name}`);
              // Son du système : Electron ne sait demander une boucle audio que
              // sous Windows. Ailleurs, on rend la vidéo seule — le studio
              // explique déjà que le micro reste alors la seule source fiable.
              callback({
                video: chosen.source,
                ...(chosen.audio && process.platform === 'win32'
                  ? { audio: 'loopback' }
                  : {}),
              });
              return;
            }

            const sources = await desktopCapturer.getSources({ types: ['screen'] });
            if (sources.length === 0 || !mainWindow || mainWindow.isDestroyed()) {
              callback({});
              return;
            }

            const cancelLabel = 'Annuler';
            const { response } = await dialog.showMessageBox(mainWindow, {
              type: 'question',
              title: 'Partager un écran',
              message: 'Choisissez l’écran à partager.',
              buttons: [
                ...sources.map((source, index) => source.name || `Écran ${index + 1}`),
                cancelLabel,
              ],
              cancelId: sources.length,
              defaultId: sources.length,
            });
            callback(response < sources.length ? { video: sources[response] } : {});
          } catch (error) {
            console.error('[orbit] screen sharing source selection failed:', error);
            callback({}); // un objet vide = refus, jamais un plantage
          }
        },
        { useSystemPicker: true }
      );
    } catch (_) { /* Electron < 30 */ }

    // Chromium refuse certains chemins sensibles (racine, dossiers système).
    // Sans écoute, la page échoue sans un mot : on journalise et on renvoie
    // l'utilisateur au sélecteur pour qu'il choisisse ailleurs.
    try {
      if (!fsRestrictedSessions.has(ses)) {
        fsRestrictedSessions.add(ses);
        ses.on('file-system-access-restricted', (_e, details, callback) => {
          permLog(
            `chemin protégé refusé à ${hostOf(details.origin || '')} ` +
              `(${details.isDirectory ? 'dossier' : 'fichier'}) — nouveau choix proposé`
          );
          callback('tryAgain');
        });
      }
    } catch (_) { /* Electron < 35 */ }

    // WebRTC : laisser passer l'UDP direct, sans quoi les appels n'aboutissent
    // pas. `disable_non_proxied_udp` fait exactement l'INVERSE de ce que
    // l'ancien commentaire annonçait : c'est le réglage le plus restrictif de
    // Chromium (« UDP uniquement à travers le proxy »). Sans proxy configuré,
    // il ne restait plus aucun candidat ICE direct — Messenger, WhatsApp et
    // Telegram sonnaient dans le vide. On ne le remet que si un proxy est
    // réellement en place, pour ne pas contourner le tunnel de l'utilisateur.
    applyWebRtcPolicy(ses, proxiedSessions.has(ses));
  } catch (err) {
    console.error('[orbit] permission handler failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Gestion des téléchargements (comme un navigateur)
// ---------------------------------------------------------------------------
// Chaque fichier téléchargé (clic droit « Enregistrer l'image », lien de
// téléchargement d'une app…) est enregistré dans le dossier Téléchargements de
// l'OS avec un nom unique, et sa progression est diffusée à l'interface (badge
// + panneau : ouvrir, afficher dans le dossier, annuler).
const downloads = new Map(); // id -> { item, savePath, url, filename }
const downloadSessions = new WeakSet();
const pendingSavePrompts = new Set();
let downloadSeq = 0;
let downloadHistory;

function getDownloadHistory() {
  if (downloadHistory) return downloadHistory;
  const historyFile = path.join(app.getPath('userData'), 'download-history.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    downloadHistory = Array.isArray(parsed)
      ? parsed.filter((entry) => entry && typeof entry.id === 'string').slice(0, 500)
      : [];
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('[orbit] historique des téléchargements illisible:', error);
    }
    downloadHistory = [];
  }
  let changed = false;
  downloadHistory = downloadHistory.map((entry) => {
    if (entry.state !== 'progressing' && entry.state !== 'selecting') return entry;
    changed = true;
    return { ...entry, state: 'interrupted', error: 'Orbit a été fermé avant la fin du téléchargement.' };
  });
  if (changed) saveDownloadHistory();
  return downloadHistory;
}

function saveDownloadHistory() {
  if (!downloadHistory) return;
  try {
    const historyFile = path.join(app.getPath('userData'), 'download-history.json');
    const temporary = `${historyFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(downloadHistory), { mode: 0o600 });
    fs.renameSync(temporary, historyFile);
  } catch (error) {
    console.error('[orbit] sauvegarde de l’historique des téléchargements échouée:', error);
  }
}

function rememberDownload(payload) {
  if (!payload?.id || typeof payload.id !== 'string') return;
  const history = getDownloadHistory();
  const current = history.find((entry) => entry.id === payload.id);
  const entry = {
    id: payload.id,
    filename: String(payload.filename || current?.filename || 'Téléchargement'),
    savePath: String(payload.savePath || current?.savePath || ''),
    url: String(payload.url || current?.url || ''),
    kind: payload.kind || current?.kind || 'file',
    mode: payload.mode || current?.mode || '',
    state: payload.state || current?.state || 'progressing',
    totalBytes: Number.isFinite(payload.totalBytes) ? payload.totalBytes : current?.totalBytes || 0,
    receivedBytes: Number.isFinite(payload.receivedBytes)
      ? payload.receivedBytes
      : current?.receivedBytes || 0,
    speedBytesPerSecond: Number.isFinite(payload.speedBytesPerSecond)
      ? payload.speedBytesPerSecond
      : current?.speedBytesPerSecond || 0,
    etaSeconds: Number.isFinite(payload.etaSeconds) ? payload.etaSeconds : current?.etaSeconds || 0,
    error: String(payload.error || current?.error || ''),
    description: String(payload.description ?? current?.description ?? '').slice(0, 200),
    priority: Number.isFinite(payload.priority) ? payload.priority : current?.priority || 0,
    createdAt: current?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  downloadHistory = [entry, ...history.filter((item) => item.id !== entry.id)].slice(0, 500);
  saveDownloadHistory();
}

function broadcastDownload(payload) {
  rememberDownload(payload);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orbit:download', payload);
  }
}

// Chemin libre : « photo.png » → « photo (1).png » si déjà présent.
function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const dir = path.dirname(p);
  const ext = path.extname(p);
  const base = path.basename(p, ext);
  let i = 1;
  let candidate;
  do {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
  } while (fs.existsSync(candidate));
  return candidate;
}

// Un téléchargement se poursuit quand Orbit passe en arrière-plan : il est
// piloté par le processus PRINCIPAL (DownloadItem), pas par la page, et
// `backgroundThrottling` est déjà désactivé pour les webviews. Deux choses
// pouvaient tout de même l'interrompre, et sont traitées ici :
//   • la MISE EN VEILLE de la machine (rien ne l'empêchait) → powerSaveBlocker
//     tant qu'au moins un transfert est en cours ;
//   • la FERMETURE d'Orbit (le X quitte l'app quand « réduire dans la barre
//     système » est désactivé) → confirmation avant de quitter (voir before-quit).
let downloadBlockerId = null;

function activeDownloadCount() {
  let n = 0;
  for (const rec of downloads.values()) {
    if (rec.active) n += 1;
  }
  return n;
}

function refreshDownloadPowerBlocker() {
  const busy = activeDownloadCount() > 0;
  try {
    if (busy && downloadBlockerId === null) {
      // 'prevent-app-suspension' : l'écran peut s'éteindre, la machine ne se
      // met pas en veille. C'est exactement le cas « je laisse télécharger ».
      downloadBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!busy && downloadBlockerId !== null) {
      powerSaveBlocker.stop(downloadBlockerId);
      downloadBlockerId = null;
    }
  } catch {
    downloadBlockerId = null;
  }
}

// Réglages de téléchargement, poussés par l'interface (voir App.jsx).
// `dir` : '' = dossier Téléchargements du système. `ask` : ouvrir la boîte
// d'enregistrement du système à chaque fois.
let downloadPrefs = {
  dir: '',
  ask: false,
  videoQuality: 'best',
  audioFormat: 'm4a',
  // Moteur accéléré (voir electron/download/) : nombre de connexions par
  // fichier, transferts simultanés, plafonds de débit (octets/s, 0 = aucune
  // limite), réessais automatiques, classement par type.
  connections: 8,
  maxConcurrent: 3,
  globalRate: 0,
  perFileRate: 0,
  retries: 3,
  categorize: false,
  // Transmettre les cookies de la session à yt-dlp. C'est ce qui débloque
  // Facebook et les vidéos réservées aux comptes connectés : sans eux, yt-dlp
  // frappe à la porte en inconnu alors qu'Orbit est déjà entré.
  //
  // Les cookies transmis sont STRICTEMENT ceux du domaine visé (voir
  // src/lib/mediaCookies.js) : télécharger une vidéo Facebook n'expose pas la
  // session d'un autre site.
  useCookies: true,
};

// Le dossier de l'utilisateur a pu être supprimé depuis le dernier lancement :
// on le recrée plutôt que d'échouer sur le premier téléchargement.
function ensureDownloadDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    // Dossier inaccessible (disque détaché, droits…) : on se replie sur le
    // dossier système — mieux vaut enregistrer quelque part que d'échouer.
    return app.getPath('downloads');
  }
}

function systemDownloadsDir() {
  try {
    return app.getPath('downloads');
  } catch {
    return app.getPath('home');
  }
}

function setupDownloads(ses) {
  if (!ses || downloadSessions.has(ses)) return;
  downloadSessions.add(ses);
  ses.on('will-download', (_event, item) => {
    const url = item.getURL();
    const id = `dl-${Date.now()}-${(downloadSeq += 1)}`;
    // Même rangement que le moteur accéléré : avec « classer par type », un
    // fichier lancé par la page va dans le même sous-dossier que s'il avait
    // été ajouté dans Téléchargements. La question « où enregistrer ? », elle,
    // part toujours du dossier de base.
    const baseDir = downloadPrefs.dir || systemDownloadsDir();
    const configuredDir = downloadPrefs.ask
      ? downloadPrefs.dir
      : categorizedDir(baseDir, item.getFilename(), { categorize: downloadPrefs.categorize, category: downloadCategory, sep: path.sep });
    const initialPlan = savePlan({
      configuredDir,
      systemDir: systemDownloadsDir(),
      filename: item.getFilename(),
      ask: downloadPrefs.ask,
      exists: fs.existsSync,
      sep: path.sep,
    });
    const dir = ensureDownloadDir(initialPlan.dir);
    const plan = dir === initialPlan.dir
      ? initialPlan
      : savePlan({
        configuredDir: dir,
        systemDir: dir,
        filename: item.getFilename(),
        ask: downloadPrefs.ask,
        exists: fs.existsSync,
        sep: path.sep,
      });

    if (
      plan.mustAsk &&
      (pendingSavePrompts.has(url) ||
        [...downloads.values()].some((record) => record.active && record.url === url))
    ) {
      console.warn('[orbit] demande de destination en double ignorée');
      item.cancel();
      return;
    }

    if (plan.mustAsk) {
      pendingSavePrompts.add(url);
      item.setSaveDialogOptions({
        title: 'Enregistrer le téléchargement',
        defaultPath: plan.savePath,
        buttonLabel: 'Enregistrer',
      });
    } else {
      item.setSavePath(plan.savePath);
    }

    const snapshot = (state) => {
      const savePath = item.getSavePath() || (plan.mustAsk ? '' : plan.savePath);
      const filename = savePath ? path.basename(savePath) : plan.filename;
      const record = downloads.get(id) || {};
      Object.assign(record, {
        item,
        savePath,
        url,
        filename,
        kind: 'file',
        canPause: true,
        active: state === 'progressing',
      });
      downloads.set(id, record);
      return {
        id,
        filename,
        savePath,
        url,
        kind: 'file',
        canPause: true,
        totalBytes: item.getTotalBytes(),
        receivedBytes: item.getReceivedBytes(),
        state,
      };
    };

    if (plan.mustAsk) {
      const initial = snapshot('selecting');
      downloads.get(id).active = false;
      broadcastDownload({ ...initial, event: 'started' });
    } else {
      broadcastDownload({ ...snapshot('progressing'), event: 'started' });
    }
    refreshDownloadPowerBlocker();
    item.on('updated', (_event, state) => {
      const currentState = item.isPaused() ? 'paused' : state;
      broadcastDownload({ ...snapshot(currentState), event: 'updated' });
      refreshDownloadPowerBlocker();
    });
    item.once('done', (_event, state) => {
      const finalSnapshot = snapshot(state);
      const record = downloads.get(id);
      if (record) {
        record.active = false;
        record.item = null;
      }
      pendingSavePrompts.delete(url);
      broadcastDownload({ ...finalSnapshot, event: 'done' });
      refreshDownloadPowerBlocker();
    });
  });
}

// ---------------------------------------------------------------------------
// Téléchargements ACCÉLÉRÉS (moteur maison, voir electron/download/)
// ---------------------------------------------------------------------------
// Le moteur du navigateur télécharge sur UNE connexion, sans limite de débit
// ni reprise après un redémarrage. Pour les liens ajoutés à la main (et les
// reprises), on prend donc le relais : plusieurs connexions Range, coupure
// dynamique des parts, reprise exacte, plafonds de débit, réessais.
//
// Les téléchargements déclenchés PAR UNE PAGE restent au moteur du navigateur :
// lui seul rejoue correctement un POST de formulaire, le cookie du site et un
// Referer exotique. C'est un choix assumé, pas un oubli.
let downloadEngine = null;

function getDownloadEngine() {
  if (downloadEngine) return downloadEngine;
  downloadEngine = new DownloadManager({
    // `session.fetch` envoie les cookies et le proxy de la session par défaut,
    // exactement comme le navigateur : un lien authentifié fonctionne.
    fetchImpl: (url, init) => session.defaultSession.fetch(url, init),
    resolveTarget: pickEngineTarget,
    onEvent: handleEngineEvent,
  });
  downloadEngine.setSettings(downloadPrefs);
  return downloadEngine;
}

// Où écrire le fichier : reprise d'un téléchargement interrompu de la même
// adresse si son fichier partiel est encore là, sinon dossier choisi (avec
// classement par type si demandé) et nom unique.
async function pickEngineTarget({ url, filename, id, directory = '', name = '' }) {
  const resumable = getDownloadHistory().find(
    (entry) =>
      entry.url === url &&
      entry.savePath &&
      (entry.state === 'interrupted' || entry.state === 'paused') &&
      fs.existsSync(`${entry.savePath}.orbitdl`)
  );
  if (resumable) return { filePath: resumable.savePath };

  const baseDir = ensureDownloadDir(downloadPrefs.dir || systemDownloadsDir());
  // Nom choisi dans le dialogue d'abord, puis celui annoncé par le serveur.
  const safeName = sanitizeFilename(name) || sanitizeFilename(filename) || `telechargement-${id}`;
  // Dossier choisi explicitement : il fait foi, même si « demander où
  // enregistrer » est coché — la question vient d'être posée.
  if (directory) {
    return { filePath: uniquePath(path.join(ensureDownloadDir(directory), safeName)) };
  }
  if (downloadPrefs.ask) {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Enregistrer le téléchargement',
      defaultPath: path.join(baseDir, safeName),
      buttonLabel: 'Enregistrer',
    });
    if (canceled || !filePath) {
      const error = new Error('Enregistrement annulé.');
      error.code = 'CANCELLED';
      throw error;
    }
    return { filePath };
  }
  const dir = downloadPrefs.categorize
    ? ensureDownloadDir(path.join(baseDir, downloadCategory(safeName)))
    : baseDir;
  return { filePath: uniquePath(path.join(dir, safeName)) };
}

// Clic droit « Télécharger le lien… » / « Enregistrer l'image… » : MÊME
// moteur que la section Téléchargements. Avant, ce chemin passait par le
// navigateur (une connexion, ni reprise, ni plafond, ni classement par type),
// et le même lien ne se comportait pas pareil selon la porte d'entrée.
//
// Ce qui faisait l'intérêt du navigateur est conservé : la session de l'app
// (ses cookies, donc les liens réservés aux comptes connectés) et le Referer
// de la page, selon la règle des navigateurs. Si le serveur refuse le moteur
// accéléré dès la première requête, on rend la main au navigateur.
// blob: et data: (fichiers fabriqués par la page) restent au navigateur.
const pageFallbacks = new Map(); // id du moteur → relance par le navigateur

function downloadFromPage(wc, url) {
  if (!wc || wc.isDestroyed() || !isDownloadableUrl(url)) return;
  const parsed = isWebUrl(url) ? parseDownloadUrl(url) : null;
  if (!parsed?.success || parsed.type !== 'file') {
    wc.downloadURL(url);
    return;
  }
  const ses = wc.session;
  const referrer = pageReferrer(wc.getURL(), parsed.url);
  const viaBrowser = () => {
    if (!wc.isDestroyed()) wc.downloadURL(parsed.url);
    else ses.downloadURL(parsed.url);
  };
  try {
    const res = getDownloadEngine().add({
      url: parsed.url,
      headers: referrer ? { Referer: referrer } : {},
      fetchImpl: (target, init) => ses.fetch(target, init),
    });
    if (res?.success && res.id) pageFallbacks.set(res.id, viaBrowser);
    else viaBrowser();
  } catch (error) {
    console.error('[orbit] moteur accéléré indisponible pour le clic droit:', error);
    viaBrowser();
  }
}

// --- Téléchargement d'une VIDÉO, quelle que soit la porte ------------------
// Pastille posée sur la vidéo, clic droit (« Télécharger la vidéo / l'audio »)
// et barre d'Orbit arrivent ici. La décision du moteur est commune
// (mediaDownloadPlan, src/lib/mediaDetect.js) :
//   • page de vidéo / publication → yt-dlp (startMediaDownload) ;
//   • fichier vidéo direct → moteur accéléré, comme « Télécharger le lien… »
//     (downloadFromPage : cookies et Referer de la page) ;
//   • vidéo fabriquée par la page (blob:) → navigateur, seul à pouvoir la lire.

// Une source blob: est-elle un fichier entier (lisible) ? Un flux MediaSource
// (lecteurs YouTube & co) refuse la lecture : seul yt-dlp, par la page, peut
// alors récupérer la vidéo.
async function blobIsReadable(wc, url) {
  if (!/^blob:/i.test(String(url || '')) || !wc || wc.isDestroyed()) return false;
  try {
    // L'URL vient de la page : JSON.stringify l'enferme dans une chaîne, elle
    // ne peut pas devenir du code.
    return Boolean(
      await wc.executeJavaScript(
        `fetch(${JSON.stringify(String(url))}).then((r) => { try { r.body && r.body.cancel(); } catch (e) {} return r.ok; }).catch(() => false)`,
        true,
      ),
    );
  } catch {
    return false;
  }
}

async function downloadVideoRequest(wc, { mode = 'video', links = [], src = '', pageUrl = '' } = {}, ses = null) {
  if (!['video', 'audio'].includes(mode)) return { success: false, error: 'invalid-mode' };
  const page = pageUrl || (wc && !wc.isDestroyed() ? wc.getURL() : '');
  const blobReadable = mode === 'video' ? await blobIsReadable(wc, src) : false;
  const plan = mediaDownloadPlan({
    mode,
    pageUrl: page,
    links: Array.isArray(links) ? links.slice(0, 80).map(String) : [],
    src: String(src || ''),
    blobReadable,
  });
  permLog(`téléchargement ${mode} ${hostOf(plan.url)} → ${plan.engine} (${plan.reason})`);
  if (plan.engine === 'file' && wc && !wc.isDestroyed()) {
    downloadFromPage(wc, plan.url);
    return { success: true, engine: 'file' };
  }
  if (plan.engine === 'browser' && wc && !wc.isDestroyed()) {
    wc.downloadURL(plan.url);
    return { success: true, engine: 'browser' };
  }
  return { ...startMediaDownload(plan.url, mode, ses || wc?.session || null), engine: 'media' };
}

// Le moteur parle la même langue que le téléchargement natif : l'interface
// n'a qu'un seul format d'événement à connaître.
function handleEngineEvent(payload) {
  const id = payload?.id;
  if (!id) return;
  const fallback = pageFallbacks.get(id);
  if (fallback) {
    // Refus à la toute première requête (aucun fichier encore choisi) : on
    // efface cette tentative et le navigateur prend le relais, sans doublon
    // dans la liste.
    if (payload.state === 'interrupted' && !payload.savePath) {
      pageFallbacks.delete(id);
      console.warn(`[orbit] moteur accéléré refusé (${payload.error || 'sans détail'}) : relais par le navigateur`);
      setImmediate(() => {
        try {
          getDownloadEngine().remove(id);
        } catch {
          /* déjà sorti du moteur */
        }
      });
      downloads.delete(id);
      downloadHistory = getDownloadHistory().filter((entry) => entry.id !== id);
      saveDownloadHistory();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('orbit:download', { id, event: 'removed' });
      fallback();
      return;
    }
    if (payload.savePath || ['completed', 'cancelled', 'interrupted'].includes(payload.state)) pageFallbacks.delete(id);
  }
  const previous = downloads.get(id) || {};
  downloads.set(id, {
    ...previous,
    url: payload.url || previous.url || '',
    filename: payload.filename || previous.filename || 'Téléchargement',
    savePath: payload.savePath || previous.savePath || '',
    kind: 'file',
    engine: true,
    canPause: true,
    item: null,
    active: payload.state === 'progressing',
  });
  broadcastDownload({ ...payload, kind: 'file', canPause: true });
  refreshDownloadPowerBlocker();
}

// ---------------------------------------------------------------------------
// Traduction + lecture vocale natives (remplacent les extensions capricieuses)
// ---------------------------------------------------------------------------
// Config de traduction (synchronisée depuis les réglages du renderer).
//   engine : 'google' (endpoint public gtx) | 'libretranslate' (privé / auto-hébergé)
//   url/apiKey : serveur LibreTranslate (ex. http://localhost:5000) + clé éventuelle
let translateConfig = { target: 'fr', engine: 'google', url: '', apiKey: '' };

// Lecture à voix haute. Deux moteurs possibles :
//   • « système » (tts.js) — spd-say / say / SAPI : instantané, robotique ;
//   • « piper » — voix neuronales hors ligne, nettement plus naturelles.
//
// Piper n'est chargé QUE si l'utilisateur l'a choisi : `import()` dynamique, à
// l'usage. Tant qu'on ne s'en sert pas, son code n'est pas lu, aucun processus
// n'est lancé et rien n'est téléchargé.
let ttsPrefs = { engine: 'system', voiceId: '', pages: true, rate: 1, elevenVoiceId: '', elevenModelId: '' };
let piperMod = null; // module chargé paresseusement
let voicesMod = null; // voix neuronales locales (Piper, MMS, MG-Voca), chargées à la demande
// Voix locale choisie : nom et langue, pour la voix annoncée aux sites.
let localVoiceInfo = { name: '', lang: '' };
let elevenMod = null; // module ElevenLabs chargé paresseusement

async function loadEleven() {
  if (!elevenMod) elevenMod = await import('./elevenlabs-tts.js');
  return elevenMod;
}

// Réglages ElevenLabs de la lecture en cours.
const elevenOptions = (rate) => ({ voiceId: ttsPrefs.elevenVoiceId, modelId: ttsPrefs.elevenModelId, rate });

const ELEVEN_TOASTS = {
  'no-key': 'ElevenLabs : aucune clé d’API — Réglages → Lecture vocale.',
  'no-voice': 'ElevenLabs : choisissez une voix — Réglages → Lecture vocale.',
  'invalid-key': 'ElevenLabs : clé d’API refusée — Réglages → Lecture vocale.',
  quota: 'ElevenLabs : quota de caractères épuisé. Lecture avec la voix du système.',
};

async function loadPiper() {
  if (!piperMod) piperMod = await import('./piper.js');
  return piperMod;
}

async function loadVoices() {
  if (!voicesMod) voicesMod = await import('./voices.js');
  return voicesMod;
}

// « piper » et « mms-tts » (réglages d'avant) : des voix locales comme les autres.
const LOCAL_ENGINES = ['local', 'piper', 'mms-tts'];
const isLocalVoice = () => LOCAL_ENGINES.includes(ttsPrefs.engine) && Boolean(ttsPrefs.voiceId);

// Voix locale pour ce texte : celle choisie, ou une voix installée qui parle la
// langue du texte.
async function localVoiceFor(textLang) {
  const voices = await loadVoices();
  const { parseVoiceRef, pickVoiceFor: pickLocal } = await import('../src/lib/voiceCatalog.js');
  const chosen = ttsPrefs.voiceId;
  const base = parseVoiceRef(chosen)?.model || chosen;
  const picked = pickLocal(textLang, base, voices.installedVoiceLangs());
  return { voices, ref: picked === base ? chosen : picked };
}

// Le PCM produit par Piper est rejoué par l'interface (Web Audio) : c'est le
// seul chemin identique sur les trois systèmes, et il respecte le volume réglé
// dans Orbit sans dépendre d'un lecteur externe (aplay, afplay…).
function pipeAudioToUi(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

// Lecture d'un texte par Orbit (sélection, page, mode lecture, aperçu).
// `wc` : la page à prévenir d'un moteur manquant (toast), ou null.
// `lang` : langue du texte quand on la connaît vraiment.
//
// La voix choisie dans les réglages est TOUJOURS celle qui lit, sauf si l'on
// sait de façon sûre que le texte est dans une autre langue : `lang` donné, ou
// page traduite par Orbit. La langue que la page DÉCLARE (<html lang>) ne
// change pas de voix : elle est souvent fausse (gabarit en « en » pour un site
// français, site malgache déclaré « fr »…) et ne dit rien de la sélection —
// une voix malgache choisie était remplacée par une voix française. Elle sert
// seulement à choisir la langue de la voix du système, en dernier recours.
//
// `voice` : une voix locale installée précise (extensions) ; ignorée si elle
// n'est pas installée.
async function speakText(wc, text, lang = null, voice = '') {
  // Avant de prendre la parole : une lecture lancée entre-temps resterait sinon
  // coupée par celle-ci sans que l'on sache laquelle a gagné.
  const ref = await installedVoiceRef(voice);
  lang = lang === 'auto' ? guessTextLang(text) || null : lang;
  const entry = beginSpeech({ frame: null, id: 0, timer: null });
  const voiceLang = lang || translatedLangOf(wc);
  const systemLang = voiceLang || (wc ? await pageLangOf(wc) : '');
  return runSpeech(entry, text, ttsPrefs.rate, wc, voiceLang, systemLang, ref);
}

// Une voix locale demandée par son identifiant (« modèle » ou « modèle#n ») :
// l'identifiant si elle est installée, sinon ''. Ne charge le module des voix
// que si l'on en demande une.
async function installedVoiceRef(voice) {
  const ref = String(voice || '').slice(0, 130);
  if (!ref) return '';
  try {
    const found = (await loadVoices()).modelOf(ref);
    if (!found) return '';
    // Un locuteur qui n'existe pas dans ce modèle : le premier.
    return /#\d+$/.test(ref) && found.speaker >= (Number(found.model.speakers) || 1) ? found.model.id : ref;
  } catch {
    return '';
  }
}

// Voix offertes aux extensions (outil `tts.voices`) : les voix locales
// installées, sans leurs chemins, et la voix par défaut d'Orbit.
async function voicesForExtensions() {
  let installed = [];
  try {
    installed = (await loadVoices()).installedModels();
  } catch (err) {
    console.error('[orbit] voix locales indisponibles:', err.message);
  }
  const info = pageVoiceInfo();
  return {
    voices: installed.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      lang: m.lang || '',
      langName: m.langNative || m.langName || '',
      country: m.country || '',
      quality: m.quality || '',
      engine: m.engine,
      speakers: Number(m.speakers) || 1,
      // Noms des locuteurs d'une voix à plusieurs (« jessica », « pierre »…),
      // dans l'ordre de leur numéro (`id#n`). Vide : « Locuteur n ».
      speakerNames: Array.isArray(m.speakerNames) ? m.speakerNames.slice(0, 256).map((n) => String(n).slice(0, 60)) : [],
    })),
    default: {
      engine: isLocalVoice() ? 'local' : ttsPrefs.engine,
      voice: isLocalVoice() ? ttsPrefs.voiceId : '',
      name: info.name,
      lang: baseLang(info.lang) || '',
    },
  };
}

// Un texte → un fichier WAV, avec le moteur et la voix choisis dans Réglages →
// Lecture vocale ; sans couper ce qui est en train d'être lu. Pour les
// extensions (jingles, messages…). → { success, error?, hint? }
async function renderSpeechFile(text, file, lang = '', voice = '') {
  const { pcmToWav } = tts;
  if (lang === 'auto') lang = guessTextLang(text);
  const forcedRef = await installedVoiceRef(voice);
  if (forcedRef || isLocalVoice()) {
    try {
      const { voices, ref } = forcedRef ? { voices: await loadVoices(), ref: forcedRef } : await localVoiceFor(lang);
      const { pcm, sampleRate } = await voices.synthesizeToPcm(text, { ref, rate: ttsPrefs.rate });
      fs.writeFileSync(file, pcmToWav(pcm, sampleRate));
      return { success: true, engine: voices.modelOf(ref)?.model.engine || 'piper' };
    } catch (err) {
      console.error('[orbit] voix locale (fichier) :', err.message);
    }
  } else if (ttsPrefs.engine === 'elevenlabs') {
    try {
      const { pcm, sampleRate } = await (await loadEleven()).synthesizeToPcm(text, elevenOptions(ttsPrefs.rate));
      if (pcm.length) {
        fs.writeFileSync(file, pcmToWav(pcm, sampleRate));
        return { success: true, engine: 'elevenlabs' };
      }
    } catch (err) {
      console.error('[orbit] elevenlabs (fichier) :', err.message);
    }
  }
  const res = await tts.renderToFile(text, file, { lang: baseLang(lang) || 'fr', rate: ttsPrefs.rate });
  return res.success ? { ...res, engine: 'system' } : res;
}

// Langue cible si Orbit a traduit la page (sûre), sinon ''.
function translatedLangOf(wc) {
  if (!wc || wc.isDestroyed()) return '';
  return pageTranslations.get(wc.id)?.target || '';
}

// Langue de ce que la page AFFICHE : la langue cible si on l'a traduite,
// sinon celle qu'elle déclare (<html lang>).
async function pageLangOf(wc) {
  try {
    if (!wc || wc.isDestroyed()) return '';
    const st = pageTranslations.get(wc.id);
    if (st) return st.target;
    return String(await wc.executeJavaScript('document.documentElement.lang || ""', false) || '');
  } catch {
    return '';
  }
}

function stopSpeaking() {
  endSpeech('end');
  tts.stop();
  if (piperMod) piperMod.stop();
  if (voicesMod) voicesMod.stop();
  if (elevenMod) elevenMod.stop();
  // Un VRAI arrêt pour le lecteur de l'interface. Avant, on lui envoyait
  // « tts-end » — qui veut dire « la synthèse est finie, laisse jouer ce qui
  // reste ». Piper synthétise plus vite qu'il ne parle : plusieurs secondes
  // d'audio attendaient encore, et continuaient de sonner alors que le bouton
  // « Arrêter » avait déjà disparu.
  pipeAudioToUi('orbit:tts-stop', {});
}

// « Ça parle » tant qu'une lecture est en cours, y compris quand Piper a fini
// de calculer mais que l'interface joue encore la fin : sinon « Arrêter la
// lecture » disparaissait du clic droit alors que la voix continuait.
function speakingNow() {
  return Boolean(speech) || tts.isSpeaking() || Boolean(piperMod && piperMod.isSpeaking()) || Boolean(voicesMod && voicesMod.isSpeaking()) || Boolean(elevenMod && elevenMod.isSpeaking());
}

// Lit tout le texte visible de la page. Le texte est extrait dans la page, la
// lecture se fait dans le processus principal.
// --- Voix d'Orbit pour les sites (speechSynthesis) -------------------------
// Voir electron/tts-bridge-preload.cjs : une page qui appelle
// speechSynthesis.speak() est lue avec le moteur et la voix choisis dans
// Réglages → Lecture vocale. Une seule lecture à la fois, pour tout Orbit :
// une nouvelle phrase (d'une page ou d'Orbit) coupe la précédente.
// La lecture EN COURS, quelle qu'en soit la source (Orbit ou une page) :
// une seule à la fois pour tout Orbit. `frame`/`id` : la page qui l'a
// demandée (speechSynthesis), à prévenir du début et de la fin.
let speech = null; // { frame, id, timer }

// L'interface affiche « Lecture en cours · Arrêter » tant que ça parle.
function emitSpeaking() {
  pipeAudioToUi('orbit:tts-speaking', { speaking: Boolean(speech) });
}

function beginSpeech(entry) {
  stopSpeaking();
  speech = entry;
  emitSpeaking();
  return entry;
}

function endSpeech(type = 'end', only = null) {
  const cur = speech;
  if (!cur || (only && only !== cur)) return;
  speech = null;
  clearTimeout(cur.timer);
  if (cur.frame) {
    try {
      if (!cur.frame.isDestroyed?.()) cur.frame.send('orbit:tts-page', { id: cur.id, type });
    } catch {
      /* cadre parti */
    }
  }
  emitSpeaking();
}

function pageVoiceInfo() {
  const target = (translateConfig.target || 'fr').slice(0, 2);
  if (isLocalVoice()) {
    const m = /^([a-z]{2,3})_([A-Z]{2})/.exec(ttsPrefs.voiceId);
    return {
      name: `Orbit — ${localVoiceInfo.name || ttsPrefs.voiceId}`,
      lang: m ? `${m[1]}-${m[2]}` : localVoiceInfo.lang || target,
    };
  }
  if (ttsPrefs.engine === 'elevenlabs') return { name: 'Orbit — ElevenLabs', lang: target };
  return { name: 'Orbit — voix du système', lang: target };
}

// Fin de lecture des moteurs dont l'audio est joué par l'interface (Piper,
// MMS) : la synthèse finit AVANT la lecture. C'est le lecteur de l'interface
// qui annonce la fin RÉELLE (« tts:played », quand le dernier morceau a fini
// de sonner). Avant, on l'estimait depuis le lancement du moteur : le
// chargement de la voix et les petits retards d'IPC n'étaient pas comptés, la
// page croyait la phrase finie trop tôt, lançait la suivante… et le dernier
// mot était coupé. L'estimation ne reste qu'en filet, avec une marge large,
// au cas où l'interface ne répondrait pas.
let playbackSeq = 0;
function playbackTracker(entry) {
  let rate = 22050;
  let samples = 0;
  let firstAudioAt = 0;
  const token = ++playbackSeq;
  entry.playbackToken = token;
  return {
    onStart: ({ sampleRate } = {}) => {
      rate = sampleRate || rate;
      pipeAudioToUi('orbit:tts-start', { sampleRate: rate, token });
    },
    onAudio: (chunk) => {
      if (!firstAudioAt) firstAudioAt = Date.now();
      samples += (chunk?.length || 0) / 2;
      pipeAudioToUi('orbit:tts-audio', chunk);
    },
    onEnd: () => {
      pipeAudioToUi('orbit:tts-end', {});
      // Rien produit (moteur en échec) : c'est le repli qui conclura.
      if (speech !== entry || !samples) return;
      const left = firstAudioAt + (samples / rate) * 1000 - Date.now();
      entry.timer = setTimeout(() => endSpeech('end', entry), Math.max(0, left) + 3000);
    },
    onProgress: (p) => mainWindow?.webContents?.send('orbit:tts-progress', p),
  };
}

// Choix du moteur : Piper ou MMS si choisis et disponibles, sinon le moteur
// du système (repli).
// `textLang` choisit la voix locale (voir speakText) ; `systemLang`, la
// langue de la voix du système si l'on doit s'y replier.
// `forcedRef` : une voix locale installée précise, demandée par une extension
// (outil `tts`, paramètre `voice`) ; elle passe avant le moteur des réglages.
async function runSpeech(entry, text, rate, wc = null, textLang = '', systemLang = textLang, forcedRef = '') {
  if (forcedRef || isLocalVoice()) {
    try {
      // La voix demandée, sinon une voix installée dans la langue du texte,
      // sinon celle des réglages.
      const { voices, ref } = forcedRef ? { voices: await loadVoices(), ref: forcedRef } : await localVoiceFor(textLang);
      const res = await voices.speak(text, { ref, rate, ...playbackTracker(entry) });
      if (res?.success) return res;
      if (wc) {
        showPageToast(
          wc,
          res?.error === 'voice-missing'
            ? 'Voix introuvable — réinstallez-la dans Réglages → Lecture vocale.'
            : res?.error === 'not-installed'
              ? 'Moteur Piper non installé — Réglages → Lecture vocale.'
              : `Voix indisponible (${res?.error || 'erreur'}) — voix du système.`
        );
      }
    } catch (err) {
      console.error('[orbit] voix locale indisponible:', err.message);
    }
  } else if (ttsPrefs.engine === 'elevenlabs') {
    try {
      const res = await (await loadEleven()).speak(text, { ...elevenOptions(rate), ...playbackTracker(entry) });
      if (res?.success) return res;
      console.warn('[orbit] elevenlabs :', res?.error);
      if (wc) showPageToast(wc, ELEVEN_TOASTS[res?.error] || `ElevenLabs indisponible (${res?.error || 'erreur'}) — voix du système.`);
    } catch (err) {
      console.error('[orbit] elevenlabs indisponible:', err.message);
    }
  }
  if (speech !== entry) return { success: false, error: 'interrupted' };
  const res = tts.speak(text, {
    rate,
    lang: baseLang(systemLang) || pageVoiceInfo().lang.slice(0, 2),
    onEnd: () => endSpeech('end', entry),
  });
  if (!res.success) {
    if (wc && res.error === 'no-engine') showPageToast(wc, res.hint || tts.missingEngineHint());
    endSpeech('error', entry);
  }
  return res;
}

// `pageRate` : la vitesse demandée par la page (utterance.rate), appliquée
// en plus de celle choisie dans Orbit.
async function speakForPage(frame, id, text, pageRate = 1, lang = '') {
  const rate = Math.min(2.5, Math.max(0.5, ttsPrefs.rate * Math.min(2, Math.max(0.5, Number(pageRate) || 1))));
  const entry = beginSpeech({ frame, id, timer: null });
  try {
    frame.send('orbit:tts-page', { id, type: 'start' });
  } catch {
    /* cadre parti */
  }
  await runSpeech(entry, text, rate, null, lang);
}

// Le preload demande, au chargement de chaque page, s'il doit se poser.
function pageInfoFor(event) {
  return fromOrbitUi(event) || !ttsPrefs.pages ? { enabled: false } : { enabled: true, ...pageVoiceInfo() };
}
ipcMain.on('tts:pageInfo', (event) => {
  event.returnValue = pageInfoFor(event);
});
// Variante asynchrone pour les IFRAMES : une page peut en compter des dizaines
// (publicités, widgets), un aller-retour synchrone chacune ralentirait tout.
// Or des applications entières vivent dans un cadre (ex. les apps partagées de
// Meta AI, servies depuis un autre domaine) : sans pont, elles restaient muettes.
ipcMain.handle('tts:pageInfoAsync', (event) => pageInfoFor(event));

// Le lecteur de l'interface a joué le dernier morceau : fin réelle.
ipcMain.on('tts:played', (event, token) => {
  if (!fromOrbitUi(event)) return;
  if (speech && speech.playbackToken && speech.playbackToken === Number(token)) endSpeech('end', speech);
});

ipcMain.on('tts:page', (event, msg = {}) => {
  // Pages embarquées seulement, et seulement si le réglage est actif.
  if (fromOrbitUi(event) || !ttsPrefs.pages || panicActive) return;
  const frame = event.senderFrame;
  if (!frame) return;
  if (msg?.op === 'cancel') {
    if (speech && speech.frame === frame) stopSpeaking();
    return;
  }
  if (msg?.op !== 'speak') return;
  const text = String(msg.text || '').slice(0, 4000).trim();
  const id = Number(msg.id) || 0;
  if (!text || !id) return;
  speakForPage(frame, id, text, msg.rate, baseLang(msg.lang)).catch(() => {});
});

// État de concentration publié par une app d'extension (Air Focus : un Boost
// joue). Les autres apps l'attendent (outil `focus`), le mini-lecteur le montre.
let airFocusState = { playing: false };

// Sous Linux seulement : les pages apprennent qu'Orbit ne lit pas l'AV1 et
// choisissent VP9 / H.264 (pilotes VA-API dont le décodage AV1 plante, voir
// electron/media-codecs-preload.cjs).
const mediaCodecsSessions = new WeakSet();
function attachMediaCodecs(ses) {
  if (process.platform !== 'linux' || !ses || mediaCodecsSessions.has(ses)) return;
  const filePath = path.join(__dirname, 'media-codecs-preload.cjs');
  try {
    if (typeof ses.registerPreloadScript === 'function') {
      ses.registerPreloadScript({ type: 'frame', filePath });
    } else {
      const existing = ses.getPreloads?.() || [];
      if (!existing.includes(filePath)) ses.setPreloads([...existing, filePath]);
    }
    mediaCodecsSessions.add(ses);
  } catch (err) {
    console.error('[orbit] preload des codecs non posé :', err.message);
  }
}

const ttsBridgeSessions = new WeakSet();
function attachTtsBridge(ses) {
  if (!ses || ttsBridgeSessions.has(ses)) return;
  const filePath = path.join(__dirname, 'tts-bridge-preload.cjs');
  try {
    if (typeof ses.registerPreloadScript === 'function') {
      ses.registerPreloadScript({ type: 'frame', filePath });
    } else {
      const existing = ses.getPreloads?.() || [];
      if (!existing.includes(filePath)) ses.setPreloads([...existing, filePath]);
    }
    ttsBridgeSessions.add(ses);
  } catch (err) {
    console.error('[orbit] pont de lecture vocale non posé :', err.message);
  }
}

async function speakPage(wc) {
  try {
    const text = await wc.executeJavaScript(
      '(() => { try { return document.body ? document.body.innerText : ""; } catch (e) { return ""; } })()'
    );
    if (!text || !text.trim()) {
      showPageToast(wc, 'Rien à lire sur cette page.');
      return;
    }
    speakText(wc, text);
  } catch {
    showPageToast(wc, 'Lecture impossible sur cette page.');
  }
}

// Traduction via l'endpoint public Google (gtx) — pas de clé requise.
async function translateGoogle(q, target) {
  const url =
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' +
    encodeURIComponent(target) +
    '&dt=t&q=' +
    encodeURIComponent(q);
  const res = await net.fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  const translated = (data[0] || []).map((seg) => (seg && seg[0]) || '').join('');
  return { translated, detected: data[2] || '' };
}

// Traduction via un serveur LibreTranslate (privé / auto-hébergeable) — les
// textes ne sortent PAS vers un service tiers si le serveur est local.
async function translateLibre(q, target, baseUrl, apiKey) {
  const base = String(baseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('URL du serveur LibreTranslate manquante (Réglages → Confidentialité)');
  const res = await net.fetch(base + '/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      q,
      source: 'auto',
      target,
      format: 'text',
      ...(apiKey ? { api_key: apiKey } : {}),
    }),
  });
  if (!res.ok) throw new Error('LibreTranslate HTTP ' + res.status);
  const data = await res.json();
  return {
    translated: data.translatedText || '',
    detected: (data.detectedLanguage && data.detectedLanguage.language) || '',
  };
}

async function translateText(text) {
  const q = String(text || '').slice(0, 5000);
  const { target, engine, url, apiKey } = translateConfig;
  if (engine === 'libretranslate') return translateLibre(q, target, url, apiKey);
  return translateGoogle(q, target);
}

// --- Traduction de la page entière -------------------------------------------
// Le script de page et les règles de sécurité sont décrits dans
// electron/page-translate.js. Ici : le pilotage. Le principal DEMANDE des lots
// au script (texte visible d'abord), les traduit (cache, puis service) et les
// renvoie. La page n'a aucun moyen de s'adresser au traducteur elle-même.
const translateCache = pageTranslate.makeCache();
const pageTranslations = new Map(); // wc.id → état de la traduction de l'onglet
const LANG_NAMES = { fr: 'français', en: 'anglais', es: 'espagnol', de: 'allemand', it: 'italien', pt: 'portugais', mg: 'malgache', ar: 'arabe', zh: 'chinois', ja: 'japonais', ru: 'russe', nl: 'néerlandais' };
const langName = (code) => LANG_NAMES[String(code || '').slice(0, 2).toLowerCase()] || String(code || '?');

async function translateBatch(texts, target) {
  const { engine, url, apiKey } = translateConfig;
  if (engine === 'libretranslate') {
    const base = String(url || '').replace(/\/$/, '');
    if (!base) throw new Error('URL du serveur LibreTranslate manquante (Réglages → Confidentialité)');
    const res = await net.fetch(base + '/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: texts, source: 'auto', target, format: 'text', ...(apiKey ? { api_key: apiKey } : {}) }),
    });
    if (!res.ok) throw new Error('LibreTranslate HTTP ' + res.status);
    return pageTranslate.parseLibreBatch(await res.json(), texts.length);
  }
  // Google : plusieurs textes en UNE requête, en POST (pas de limite d'URL).
  const body = new URLSearchParams();
  for (const t of texts) body.append('q', t);
  const res = await net.fetch(
    'https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=' + encodeURIComponent(target),
    { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: body.toString() }
  );
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return pageTranslate.parseGoogleBatch(await res.json(), texts.length);
}

// Traduction en ligne interdite ici ? (page privée, ou trafic en tunnel : le
// texte sortirait du tunnel vers le service). Un serveur LibreTranslate local
// reste permis.
function translationBlockedReason(wc) {
  const privatePage = isPrivatePartition(guestPartitions.get(wc.id));
  const tunnel = tunnelOf(wc);
  if (!privatePage && !tunnel) return null;
  if (translateConfig.engine === 'libretranslate' && pageTranslate.isLocalServer(translateConfig.url)) return null;
  return privatePage
    ? 'Traduction désactivée sur une page privée : le texte partirait vers un service en ligne. (Possible avec un serveur LibreTranslate local.)'
    : `Traduction désactivée via ${NETWORK_NAMES[tunnel] || 'le tunnel'} : le texte sortirait du tunnel. (Possible avec un serveur LibreTranslate local.)`;
}

function runInTranslateWorld(wc, code) {
  return wc.executeJavaScriptInIsolatedWorld(pageTranslate.TRANSLATE_WORLD_ID, [{ code }], false);
}

async function pumpTranslation(wc, st) {
  if (st.busy || st.stopped || wc.isDestroyed()) return;
  st.busy = true;
  try {
    for (let round = 0; round < 12 && !st.stopped; round++) {
      const items = await runInTranslateWorld(
        wc,
        `window.__orbitTr ? window.__orbitTr.collect(${pageTranslate.BATCH_CHARS}, ${pageTranslate.BATCH_ITEMS}) : null`
      );
      if (!Array.isArray(items) || !items.length) break;
      const results = new Array(items.length);
      const missing = [];
      items.forEach((it, i) => {
        const hit = translateCache.get(st.target, it.t);
        if (hit !== undefined) results[i] = { t: hit, lang: '' };
        else missing.push(i);
      });
      if (missing.length) {
        let done;
        try {
          done = await translateBatch(missing.map((i) => items[i].t), st.target);
        } catch (err) {
          await runInTranslateWorld(wc, 'window.__orbitTr && window.__orbitTr.release()').catch(() => {});
          throw err;
        }
        missing.forEach((i, k) => {
          results[i] = done[k];
          if (done[k].t) translateCache.set(st.target, items[i].t, done[k].t);
        });
        // Premier lot : la page est déjà dans la bonne langue → on n'insiste pas.
        if (!st.checkedLang) {
          st.checkedLang = true;
          if (pageTranslate.mostlyIn(done, st.target)) {
            await stopTranslation(wc, { silent: true });
            showPageToast(wc, `Cette page est déjà en ${langName(st.target)}.`);
            return;
          }
          const detected = done.find((r) => r.lang)?.lang;
          if (detected) st.from = detected;
        }
      }
      if (st.stopped || wc.isDestroyed()) return;
      await runInTranslateWorld(
        wc,
        `window.__orbitTr && window.__orbitTr.apply(${JSON.stringify(items.map((it, i) => ({ id: it.id, t: results[i]?.t || '' })))})`
      );
      if (!st.announced) {
        st.announced = true;
        const key = process.platform === 'darwin' ? '⌘⇧R' : 'Alt+Maj+R';
        showPageToast(wc, `Page traduite en ${langName(st.target)}${st.from ? ` (d’origine : ${langName(st.from)})` : ''} · ${key} pour l’original`);
      }
    }
  } catch (err) {
    if (!st.errorShown && !wc.isDestroyed()) {
      st.errorShown = true;
      showPageToast(wc, 'Traduction impossible : ' + (err?.message || 'service injoignable'));
    }
  } finally {
    st.busy = false;
  }
}

async function injectTranslation(wc, st, { manual = false } = {}) {
  // La traduction suit l'onglet… sauf vers un site marqué « jamais ». Une
  // demande EXPLICITE (clic, raccourci) passe toujours.
  const site = pageTranslate.siteOf(wc.getURL());
  if (!manual && site && (translateConfig.never || []).includes(site)) {
    stopTranslation(wc, { silent: true });
    return;
  }
  try {
    await runInTranslateWorld(wc, pageTranslate.pageScript);
    st.checkedLang = false;
    st.announced = false;
    st.errorShown = false;
    pumpTranslation(wc, st);
  } catch {
    /* page en cours de navigation : le prochain dom-ready reprendra */
  }
}

async function startTranslation(wc) {
  if (!wc || wc.isDestroyed()) return;
  const blocked = translationBlockedReason(wc);
  if (blocked) {
    showPageToast(wc, blocked);
    return;
  }
  const st = { target: (translateConfig.target || 'fr').slice(0, 8), busy: false, stopped: false, timer: null, from: '' };
  pageTranslations.set(wc.id, st);
  // La traduction suit l'onglet, comme dans Chrome : la page suivante est
  // traduite aussi, jusqu'à « Voir l'original ».
  st.onReady = () => injectTranslation(wc, st);
  wc.on('dom-ready', st.onReady);
  st.onGone = () => stopTranslation(wc, { silent: true, gone: true });
  wc.once('destroyed', st.onGone);
  st.timer = setInterval(() => pumpTranslation(wc, st), 1200);
  await injectTranslation(wc, st, { manual: true });
  emitTranslationState(wc);
}

async function stopTranslation(wc, { silent = false, gone = false } = {}) {
  const st = pageTranslations.get(wc.id);
  if (!st) return;
  st.stopped = true;
  clearInterval(st.timer);
  pageTranslations.delete(wc.id);
  if (gone || wc.isDestroyed()) return;
  wc.removeListener('dom-ready', st.onReady);
  wc.removeListener('destroyed', st.onGone);
  await runInTranslateWorld(wc, 'window.__orbitTr ? window.__orbitTr.restore() : 0').catch(() => {});
  if (!silent) showPageToast(wc, 'Page affichée dans sa langue d’origine.');
  emitTranslationState(wc);
}

function toggleTranslation(wc) {
  if (!wc || wc.isDestroyed()) return;
  if (pageTranslations.has(wc.id)) return stopTranslation(wc);
  return startTranslation(wc);
}

function emitTranslationState(wc) {
  pipeAudioToUi('orbit:translate-state', { webContentsId: wc.id, active: pageTranslations.has(wc.id) });
}

// Petit bandeau d'information DANS la page invitée. Sert aux actions du menu
// contextuel qui peuvent échouer pour une raison que l'utilisateur ne peut pas
// deviner (aucune voix installée, page sans texte) : sans lui, un clic sur
// « Lire la page » ne produit rien du tout et rien ne l'explique.
function showPageToast(wc, message) {
  const payload = JSON.stringify(String(message || ''));
  wc
    .executeJavaScript(
      `(() => {
        try {
          document.getElementById('__orbit_toast__')?.remove();
          const box = document.createElement('div');
          box.id = '__orbit_toast__';
          box.textContent = ${payload};
          box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);bottom:24px;max-width:min(560px,90vw);background:#111827;color:#f3f4f6;border:1px solid #374151;border-radius:10px;padding:10px 14px;font-family:system-ui,sans-serif;font-size:13px;line-height:1.45;box-shadow:0 10px 30px rgba(0,0,0,.5)';
          document.body.appendChild(box);
          setTimeout(() => box.remove(), 6000);
        } catch (e) {}
      })();`
    )
    .catch(() => {});
}

// Affiche le résultat de traduction en surimpression DANS la page (petit encart
// flottant, fermable), à la manière d'une extension de traduction.
function showTranslationOverlay(wc, original, translated, detected, target) {
  const payload = JSON.stringify({ original, translated, detected, target });
  wc.executeJavaScript(
    `(() => {
      try {
        const d = ${payload};
        document.getElementById('__orbit_tr__')?.remove();
        const box = document.createElement('div');
        box.id = '__orbit_tr__';
        box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:380px;background:#111827;color:#f3f4f6;border:1px solid #374151;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.5);font-family:system-ui,sans-serif;font-size:13px;line-height:1.5;overflow:hidden';
        const head = document.createElement('div');
        head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:#0b1220;border-bottom:1px solid #1f2937';
        // textContent et non innerHTML : « detected » vient de la réponse du
        // service de traduction. Concaténé dans du HTML, un service compromis
        // (ou un serveur LibreTranslate hostile) injectait du script dans la
        // page de l'app.
        const label = document.createElement('span');
        label.style.cssText = 'font-weight:600;color:#9ca3af';
        label.textContent = '🌐 Traduction (' + (d.detected||'auto') + ' → ' + d.target + ')';
        head.appendChild(label);
        const close = document.createElement('button');
        close.textContent = '✕';
        close.style.cssText = 'background:none;border:none;color:#9ca3af;cursor:pointer;font-size:14px';
        close.onclick = () => box.remove();
        head.appendChild(close);
        const body = document.createElement('div');
        body.style.cssText = 'padding:10px 12px';
        const tr = document.createElement('div');
        tr.textContent = d.translated;
        const or = document.createElement('div');
        or.textContent = d.original;
        or.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid #1f2937;color:#9ca3af;font-size:12px';
        body.appendChild(tr); body.appendChild(or);
        box.appendChild(head); box.appendChild(body);
        document.body.appendChild(box);
        clearTimeout(window.__orbit_tr_timer__);
        window.__orbit_tr_timer__ = setTimeout(() => box.remove(), 15000);
      } catch (e) {}
    })();`
  ).catch(() => {});
}

async function translateSelection(wc, text) {
  try {
    const { translated, detected } = await translateText(text);
    if (translated) {
      showTranslationOverlay(wc, text, translated, detected, translateConfig.target);
    }
  } catch (err) {
    console.error('[orbit] traduction échouée:', err.message);
    // Retour visible dans la page plutôt qu'un échec silencieux
    showTranslationOverlay(wc, text, '⚠️ ' + err.message, '', translateConfig.target);
  }
}

// ---------------------------------------------------------------------------
// Captures d'écran d'une page (clic droit → Capture d'écran)
// ---------------------------------------------------------------------------
// Trois modes : la zone VISIBLE (ce qu'on voit), la PAGE ENTIÈRE (au-delà du
// défilement, via le protocole DevTools) et une SÉLECTION dessinée à la souris.
// L'image est prévisualisée avant d'être copiée ou enregistrée.

// Sélecteur de zone injecté DANS la page : superposition + rectangle tiré à la
// souris. Résout {x,y,width,height} en pixels CSS, ou null si annulé (Échap,
// clic simple). La superposition est retirée AVANT de résoudre — sinon elle se
// retrouverait sur la capture.
const PICK_REGION_JS = `(() => new Promise((resolve) => {
  try {
    if (typeof window.__orbitPickCancel__ === 'function') window.__orbitPickCancel__();
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(15,23,42,.28)';
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;display:none;border:1.5px solid #6366f1;background:rgba(99,102,241,.18);pointer-events:none';
    const hint = document.createElement('div');
    hint.textContent = 'Glissez pour choisir la zone — Échap pour annuler';
    hint.style.cssText = 'position:fixed;top:18px;left:50%;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:#111827;color:#f3f4f6;font:13px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.4);pointer-events:none';
    ov.appendChild(box);
    ov.appendChild(hint);

    let sx = 0, sy = 0, dragging = false, rect = null, modifierHeld = false;
    const cleanup = () => {
      window.__orbitPickCancel__ = null;
      ov.remove();
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onKeyUp, true);
    };
    // Deux rendus d'attente : la page doit être REPEINTE sans la superposition
    // avant que le processus principal ne déclenche la capture.
    const done = (r) => {
      cleanup();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(r)));
    };
    const draw = (e) => {
      const x = Math.min(sx, e.clientX), y = Math.min(sy, e.clientY);
      const w = Math.abs(e.clientX - sx), h = Math.abs(e.clientY - sy);
      box.style.left = x + 'px'; box.style.top = y + 'px';
      box.style.width = w + 'px'; box.style.height = h + 'px';
      rect = { x: x, y: y, width: w, height: h };
    };
    const onKey = (e) => {
      if (e.key === 'Control' || e.key === 'Meta') modifierHeld = true;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
    };
    const onKeyUp = (e) => {
      if (e.key === 'Control' || e.key === 'Meta') modifierHeld = false;
    };
    ov.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true; sx = e.clientX; sy = e.clientY;
      hint.style.display = 'none';
      box.style.display = 'block';
      draw(e);
    });
    ov.addEventListener('mousemove', (e) => { if (dragging) draw(e); });
    ov.addEventListener('mouseup', (e) => {
      if (!dragging) return;
      dragging = false;
      draw(e);
      done(rect && rect.width > 4 && rect.height > 4
        ? { rect, copyDirect: modifierHeld || e.ctrlKey || e.metaKey }
        : null);
    });
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onKeyUp, true);
    window.__orbitPickCancel__ = () => done(null);
    (document.body || document.documentElement).appendChild(ov);
  } catch (e) { resolve(null); }
}))()`;

// Repérage des données sensibles DANS LA PAGE, avant la capture.
//
// C'est le seul endroit où l'information existe encore : une fois l'image
// produite, un e-mail n'est plus qu'un ensemble de pixels (il faudrait de la
// reconnaissance de caractères). Ici, chaque nœud de texte visible est
// confronté aux motifs de `src/lib/sensitive.js`, et l'occurrence trouvée est
// mesurée au `Range` près — pas le bloc entier, juste les mots concernés.
//
// La page rapporte aussi SES dimensions : le facteur d'échelle vers l'image est
// ensuite mesuré, pas déduit du zoom et de la densité d'écran.
const SCAN_SENSITIVE_JS = (patterns, fullPage) => `(function(){
  try {
    const PATTERNS = ${JSON.stringify(patterns)};
    const scrollX = ${fullPage ? 'window.scrollX' : '0'};
    const scrollY = ${fullPage ? 'window.scrollY' : '0'};
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const pageWidth = ${fullPage}
      ? Math.max(document.documentElement.scrollWidth, viewportWidth)
      : viewportWidth;
    const rects = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let node;
    let scanned = 0;
    while ((node = walker.nextNode()) && rects.length < 200 && scanned < 20000) {
      const text = node.nodeValue;
      if (!text || text.length < 6 || !/\\S/.test(text)) continue;
      scanned += 1;
      const parent = node.parentElement;
      if (!parent) continue;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TITLE') continue;
      let matches = null;
      for (const pattern of PATTERNS) {
        const regex = new RegExp(pattern.source, pattern.flags);
        let found;
        while ((found = regex.exec(text)) !== null) {
          if (!found[0]) { regex.lastIndex += 1; continue; }
          (matches || (matches = [])).push({ kind: pattern.kind, start: found.index, end: found.index + found[0].length, value: found[0] });
        }
      }
      if (!matches) continue;
      // Style lu seulement quand il y a quelque chose à masquer : getComputedStyle
      // sur chaque nœud de texte d'une grande page coûte cher.
      const style = window.getComputedStyle(parent);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
      for (const match of matches) {
        const range = document.createRange();
        try {
          range.setStart(node, match.start);
          range.setEnd(node, match.end);
        } catch (e) { continue; }
        for (const box of range.getClientRects()) {
          if (box.width < 2 || box.height < 2) continue;
          // Hors de la zone capturée : rien à masquer.
          if (!${fullPage} && (box.bottom < 0 || box.top > viewportHeight || box.right < 0 || box.left > viewportWidth)) continue;
          rects.push({
            kind: match.kind,
            value: match.value,
            x: box.left + scrollX,
            y: box.top + scrollY,
            width: box.width,
            height: box.height,
          });
        }
      }
    }
    return { pageWidth: pageWidth, rects: rects };
  } catch (e) {
    return null;
  }
})()`;

// Zones sensibles d'une page, en pixels de l'image capturée. Toute erreur est
// silencieuse : la capture doit aboutir même si le repérage échoue (page
// protégée, document vide, cadre distant).
async function scanSensitiveRegions(wc, mode, image) {
  if (mode !== 'visible' && mode !== 'full') return [];
  try {
    const report = await wc.executeJavaScript(
      SCAN_SENSITIVE_JS(SENSITIVE_PATTERNS, mode === 'full'),
      true
    );
    if (!report?.rects?.length) return [];
    const valid = report.rects.filter((rect) => sensitiveMatchIsValid(rect.kind, rect.value));
    return scaleSensitiveRects(valid, report.pageWidth, image.getSize().width);
  } catch (err) {
    console.error('[orbit] repérage des données sensibles indisponible:', err.message);
    return [];
  }
}

// Dossier des captures : « Images/Orbit », repli sur les téléchargements si le
// système n'expose pas de dossier Images (certains Linux minimalistes).
function screenshotDir() {
  let base;
  try {
    base = app.getPath('pictures');
  } catch {
    base = app.getPath('downloads');
  }
  const dir = path.join(base, 'Orbit');
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return base;
  }
}

function screenshotName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `Orbit ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}s.png`;
}

// ---------------------------------------------------------------------------
// Captures NETTES.
//
// `capturePage()` rend un pixel par pixel d'écran. Sur un écran de densité 1
// (la plupart des portables 1366×768 / 1920×1080 sous Linux et Windows), la
// capture a donc la définition exacte de l'affichage : correcte à 100 %, mais
// floue dès qu'on l'agrandit, qu'on la colle dans un document ou qu'on la
// montre sur un écran plus dense.
//
// Le protocole DevTools sait faire mieux : `Page.captureScreenshot` avec
// `clip.scale` REDESSINE la page à l'échelle demandée (texte, SVG et bordures
// rasterisés à nouveau, pas une image agrandie). On capture donc à 2× au
// moins — davantage si l'écran est déjà plus dense.
//
// Piège mesuré (Electron 45) : quand la page est zoomée (zoom Orbit d'une
// app), le rectangle `clip` s'exprime en pixels INDÉPENDANTS DU PÉRIPHÉRIQUE,
// pas en pixels CSS. Il faut donc multiplier les coordonnées CSS par le zoom,
// sinon la capture tombe à côté (image blanche) ou se retrouve tronquée.
//
// Seconde limite mesurée : sur une page de <webview> (les apps), toute
// capture au-delà de 1× sort en MOSAÏQUE — la page répétée 2×2 au lieu d'être
// redessinée, quelle que soit la méthode (clip.scale, émulation de densité,
// avec ou sans attente). Les apps restent donc capturées à la densité de
// l'écran (`capturePage`). Le 2× ne vaut que pour la zone visible et la
// sélection des fenêtres ordinaires : fenêtres détachées, pop-ups, interface
// d'Orbit. La page entière, elle, passe partout par défilement et
// assemblage (captureFullPageStitched).
// ---------------------------------------------------------------------------
const CAPTURE_MIN_SCALE = 2;
const CAPTURE_MAX_SIDE = 16384; // plafond de surface de Chromium

function captureScaleFor(wc) {
  let dsf = 1;
  try {
    const host = wc.hostWebContents || wc;
    const win = BrowserWindow.fromWebContents(host);
    const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
    dsf = Number(display?.scaleFactor) || 1;
  } catch {
    /* écran inconnu : densité 1 */
  }
  return Math.min(4, Math.max(CAPTURE_MIN_SCALE, dsf));
}

// Capture NETTE (2×) d'une fenêtre ordinaire via le protocole DevTools.
// `region` : 'visible', ou { x, y, width, height } — une sélection en pixels
// CSS relatifs à la zone affichée (ce que rend PICK_REGION_JS).
// Rend `{ image, scale }` (image en pixels réels, `scale` = pixels par point),
// ou null : page d'app (<webview>, voir plus haut), ou débogueur indisponible
// — DevTools déjà ouverts, typiquement. L'appelant se replie sur capturePage().
async function captureSharp(wc, region) {
  if (wc.getType() === 'webview') return null;
  const dbg = wc.debugger;
  let attached = false;
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attached = true;
    }
    const zoom = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() || 1 : 1;
    const metrics = await dbg.sendCommand('Page.getLayoutMetrics');
    const vv = metrics.cssVisualViewport || metrics.visualViewport || {};
    const r = region === 'visible' ? { x: 0, y: 0, width: vv.clientWidth, height: vv.clientHeight } : region;
    const clip = {
      x: ((vv.pageX || 0) + (r.x || 0)) * zoom,
      y: ((vv.pageY || 0) + (r.y || 0)) * zoom,
      width: (r.width || 0) * zoom,
      height: (r.height || 0) * zoom,
    };
    clip.width = Math.min(Math.ceil(clip.width), CAPTURE_MAX_SIDE);
    clip.height = Math.min(Math.ceil(clip.height), CAPTURE_MAX_SIDE);
    if (!clip.width || !clip.height) throw new Error('taille de page inconnue');
    const scale = Math.max(1, Math.min(captureScaleFor(wc), CAPTURE_MAX_SIDE / clip.width, CAPTURE_MAX_SIDE / clip.height));
    const shot = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      clip: { ...clip, scale },
    });
    const image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'));
    return image.isEmpty() ? null : { image, scale };
  } catch (err) {
    console.error('[orbit] capture nette indisponible, repli sur la capture d’écran:', err.message);
    return null;
  } finally {
    if (attached) {
      try {
        dbg.detach();
      } catch {
        /* déjà détaché */
      }
    }
  }
}

// Page ENTIÈRE : défilement et assemblage (voir screenshot-stitch.js). Rend
// `{ image, truncated, element }`, ou null si la page ne s'y prête pas (aucun
// contenu qui défile : la zone visible EST la page entière).
async function captureFullPageStitched(wc) {
  const zoom = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() || 1 : 1;
  const info = await wc.executeJavaScript(stitch.STITCH_SETUP_JS, true);
  if (!info || info.kind === 'none') return null;
  const pt = (v) => (Number(v) || 0) * zoom;
  const rect = { x: pt(info.rect.x), y: pt(info.rect.y), w: pt(info.rect.w), h: pt(info.rect.h) };
  const viewW = pt(info.viewW);
  const viewH = pt(info.viewH);
  try {
    await wc.executeJavaScript('window.__orbitShot.go(0)', true);
    const firstImage = await wc.capturePage();
    const scale = firstImage.getSize().width / Math.max(1, viewW);
    // Plafond : l'image finale doit rester affichable dans l'éditeur, et
    // tenir en mémoire (surface bornée, voir screenshot-stitch.js).
    const maxPixelsHigh = Math.min(stitch.STITCH_MAX_HEIGHT, stitch.STITCH_MAX_PIXELS / Math.max(1, firstImage.getSize().width));
    const maxContent = maxPixelsHigh / scale - (viewH - rect.h);
    const positions = stitch.scrollPositions({
      scrollHeight: pt(info.scrollHeight),
      clientHeight: rect.h,
      maxContent,
    });
    await wc.executeJavaScript('window.__orbitShot.afterFirst()', true);
    const captureRect = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.w),
      height: Math.round(rect.h),
    };
    const segments = [];
    let reached = rect.h;
    for (const top of positions.slice(1)) {
      // La page peut s'arrêter avant la position demandée : on se fie à la
      // position RÉELLE pour savoir quoi recoller.
      const actual = pt(await wc.executeJavaScript(`window.__orbitShot.go(${Math.round(top / zoom)})`, true));
      if (actual + rect.h <= reached) break;
      const img = await wc.capturePage(captureRect);
      const size = img.getSize();
      segments.push({ data: img.toBitmap(), width: size.width, height: size.height, top: actual });
      reached = actual + rect.h;
    }
    const first = { data: firstImage.toBitmap(), ...firstImage.getSize() };
    const out = stitch.composeStitched({
      first,
      segments,
      layout: { viewW, viewH, rect, content: reached },
      background: stitch.backgroundBytes(info.bg),
    });
    // Page qui défile d'un bloc : on retire les barres de défilement
    // (colonne de droite, bande du bas), qui ne figureraient que sur le
    // premier écran.
    let image = nativeImage.createFromBitmap(out.data, { width: out.width, height: out.height });
    if (info.kind === 'document') {
      const contentWidth = Math.min(out.width, Math.round(rect.w * scale));
      const contentHeight = Math.min(out.height, Math.round((rect.y + reached) * scale));
      if (contentWidth > 0 && contentHeight > 0 && (contentWidth < out.width || contentHeight < out.height)) {
        image = image.crop({ x: 0, y: 0, width: contentWidth, height: contentHeight });
      }
    }
    return { image, scale, truncated: out.truncated, element: info.kind === 'element' };
  } finally {
    await wc.executeJavaScript('window.__orbitShot && window.__orbitShot.restore()', true).catch(() => {});
  }
}

// Sélection : rend le rectangle en pixels CSS (pour la capture nette) ET en
// points indépendants du périphérique (ce qu'attend capturePage, le repli).
async function pickRegion(wc) {
  const selection = await wc.executeJavaScript(PICK_REGION_JS, true);
  if (!selection?.rect) return null;
  const r = selection.rect;
  const zoom = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() : 1;
  const rect = {
    x: Math.round(r.x * zoom),
    y: Math.round(r.y * zoom),
    width: Math.round(r.width * zoom),
    height: Math.round(r.height * zoom),
  };
  return rect.width > 2 && rect.height > 2
    ? { rect, cssRect: { x: r.x, y: r.y, width: r.width, height: r.height }, copyDirect: selection.copyDirect === true }
    : null;
}

const pendingScreenshots = new Map();
// Pop-ups masquées le temps de l'aperçu de capture (voir captureGuestPage).
// On ne la MASQUE pas : une fenêtre masquée disparaît de la liste des
// sources du studio, on ne pourrait plus la filmer. On la détache de la
// fenêtre principale — elle passe alors derrière, comme une fenêtre
// détachée — puis on la rattache.
const popupsHiddenForPreview = new Set();
function setPopupAside(win) {
  if (!win || win.isDestroyed()) return;
  try {
    win.setParentWindow(null);
  } catch {
    win.hide();
  }
  popupsHiddenForPreview.add(win);
}
function restorePopupsAfterPreview() {
  for (const win of popupsHiddenForPreview) {
    if (win.isDestroyed()) continue;
    if (mainWindow && !mainWindow.isDestroyed()) win.setParentWindow(mainWindow);
    win.show();
  }
  popupsHiddenForPreview.clear();
}
let activeScreenshotId = null;

function announceSavedScreenshot(savePath, url, bytes) {
  broadcastDownload({
    id: `shot-${Date.now()}`,
    filename: path.basename(savePath),
    savePath,
    url,
    totalBytes: bytes,
    receivedBytes: bytes,
    state: 'completed',
    event: 'done',
  });

  if (Notification.isSupported()) {
    const notif = new Notification({
      title: 'Capture enregistrée',
      body: path.basename(savePath),
      silent: true,
    });
    notif.on('click', () => shell.showItemInFolder(savePath));
    keepNotificationAlive(notif);
    notif.show();
  }
}

async function captureGuestPage(wc, mode, copyDirect = false) {
  try {
    let sharp;
    let fallbackRect;
    let stitched = null;
    // L'interface d'Orbit ne défile pas comme une page : « page entière » y
    // déroulerait n'importe quel bloc (la liste des apps…). Elle est
    // capturée telle qu'affichée.
    if (mode === 'full' && mainWindow && !mainWindow.isDestroyed() && wc === mainWindow.webContents) mode = 'visible';
    if (mode === 'full') {
      try {
        stitched = await captureFullPageStitched(wc);
      } catch (err) {
        console.error('[orbit] capture page entière par défilement échouée:', err.message);
      }
      // Rien qui défile : la zone visible est la page entière.
      if (stitched) sharp = { image: stitched.image, scale: stitched.scale };
    } else if (mode === 'selection') {
      const selection = await pickRegion(wc);
      if (!selection) return { success: false, cancelled: true };
      copyDirect ||= selection.copyDirect;
      // Le cadre de sélection vient d'être retiré de la page : on laisse une
      // image s'afficher sans lui avant de capturer.
      await wc
        .executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))', true)
        .catch(() => {});
      sharp = await captureSharp(wc, selection.cssRect);
      fallbackRect = selection.rect;
    } else {
      sharp = await captureSharp(wc, 'visible');
    }
    // Repli : la capture à la définition de l'écran vaut mieux que rien.
    const image = sharp?.image || (await (fallbackRect ? wc.capturePage(fallbackRect) : wc.capturePage()));
    const pixelRatio = sharp?.scale || 1;
    if (!image || image.isEmpty()) throw new Error('image vide');
    if (stitched?.truncated && Notification.isSupported()) {
      const notif = new Notification({
        title: 'Capture raccourcie',
        body: 'La page est trop haute pour une seule image : la capture s’arrête avant la fin.',
        silent: true,
      });
      keepNotificationAlive(notif);
      notif.show();
    }

    if (copyDirect) {
      copyImageToClipboard(image);
      if (Notification.isSupported()) {
        const notif = new Notification({
          title: 'Capture copiée',
          body: 'L’image est disponible dans le presse-papiers.',
          silent: true,
        });
        keepNotificationAlive(notif);
        notif.show();
      }
      return { success: true };
    }

    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('fenêtre Orbit indisponible');
    if (activeScreenshotId) pendingScreenshots.delete(activeScreenshotId);
    const id = crypto.randomUUID();
    pendingScreenshots.set(id, { image, url: wc.getURL(), pixelRatio });
    activeScreenshotId = id;
    // Capture d'une pop-up (vue d'URL) : fenêtre ENFANT de la principale,
    // donc toujours au-dessus d'elle — elle cacherait l'aperçu. On l'écarte
    // le temps de l'aperçu ; elle revient à sa fermeture.
    const popup = orbitPopupForGuest(wc);
    if (popup) {
      setPopupAside(popup);
    }
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('orbit:screenshot-preview', {
      id,
      filename: screenshotName(),
      dataUrl: image.toDataURL(),
      // Pixels par point : l'éditeur s'en sert pour garder des traits et un
      // texte d'annotation de la même taille APPARENTE qu'avant la capture 2×.
      pixelRatio,
      // Zones repérées dans la page : l'aperçu propose de les masquer, il ne
      // le fait jamais tout seul (un faux positif masquerait l'essentiel).
      // Contenu déroulé depuis un CONTENEUR : les positions relevées dans la
      // page ne correspondent plus à l'image assemblée — mieux vaut ne rien
      // proposer que masquer à côté.
      sensitive: stitched?.element ? [] : await scanSensitiveRegions(wc, mode, image),
    });
    return { success: true };
  } catch (err) {
    console.error('[orbit] capture échouée:', err);
    if (Notification.isSupported()) {
      new Notification({ title: 'Capture impossible', body: err.message }).show();
    }
    return { success: false, error: 'capture-failed' };
  }
}

// Capture annotée dans l'aperçu : l'image à écrire ou à copier vient alors du
// renderer. On n'accepte qu'un PNG en data URL, de taille plausible — rien
// d'autre ne doit pouvoir devenir un fichier sur le disque. Toute donnée
// douteuse est ignorée au profit de l'image d'origine, jamais écrite à l'aveugle.
function screenshotImageFor(pending, dataUrl) {
  const base64 = parsePngDataUrl(dataUrl);
  if (!base64) return pending.image;
  try {
    const edited = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
    return edited.isEmpty() ? pending.image : edited;
  } catch (err) {
    console.error('[orbit] capture annotée illisible, image d’origine conservée:', err);
    return pending.image;
  }
}

handleFromUi('screenshot:copy', (_event, { id, dataUrl } = {}) => {
  restorePopupsAfterPreview();
  const pending = pendingScreenshots.get(id);
  if (!pending) return { success: false, error: 'capture-expired' };
  copyImageToClipboard(screenshotImageFor(pending, dataUrl));
  pendingScreenshots.delete(id);
  if (activeScreenshotId === id) activeScreenshotId = null;
  return { success: true };
});

// Fenêtres proposées dans le sélecteur de capture. Les onglets embarqués ne
// sont pas des fenêtres : l'interface les propose à part (« page de l'app
// active »). Tout le reste est listé ici, y compris la fenêtre détachée, les
// pop-up/modales et les captures épinglées.
handleFromUi('screenshot:targets', () => {
  const targets = [];
  const mainWcId = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : null;
  if (mainWcId !== null) {
    targets.push({ wcId: mainWcId, title: 'Orbit', kind: 'orbit' });
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue;
    if (win.webContents.id === mainWcId) continue;
    const wc = win.webContents;
    // Seules les fenêtres qui montrent une page : les surfaces internes
    // (couche d'annotation, studio, mini-lecteur) n'ont rien à capturer et
    // donneraient une image vide ou transparente.
    const url = wc.getURL();
    if (!/^https?:/i.test(url) && url !== 'about:blank') continue;
    targets.push({
      wcId: wc.id,
      title: win.getTitle() || wc.getURL() || 'Orbit',
      kind: detachedAppIdForWc(wc.id) ? 'detached' : 'window',
    });
  }
  // Pop-ups (vues d'URL) : leur fenêtre affiche un fichier local, écartée
  // ci-dessus ; on propose la PAGE qu'elle contient.
  for (const win of orbitPopups) {
    if (win.isDestroyed()) continue;
    const guest = popupGuestOf(win);
    if (!guest) continue;
    targets.push({ wcId: guest.id, title: guest.getTitle() || guest.getURL() || 'Orbit', kind: 'popup' });
  }
  return { success: true, targets };
});

handleFromUi('screenshot:capture', async (_event, { wcId, mode, copyDirect, source } = {}) => {
  const captureOrbitUi = source === 'orbit';
  const wc = captureOrbitUi
    ? mainWindow?.webContents
    : webContents.fromId(Number(wcId));
  const isEmbeddedPage = wc && !wc.isDestroyed() && wc.getType() === 'webview' && orbitUiFor(wc);
  // Toute fenêtre d'Orbit est capturable : fenêtre détachée, pop-up modale,
  // capture épinglée… (une page embarquée, elle, reste un <webview>). Pour
  // une pop-up (vue d'URL), c'est la page qu'elle contient qui est visée :
  // on ramène la pop-up devant, et on capture son <webview>.
  const targetWindow = orbitWindowFor(wc) || orbitPopupForGuest(wc);
  const isOrbitUiPage = captureOrbitUi && mainWindow && !mainWindow.isDestroyed()
    && wc === mainWindow.webContents;
  if (!isEmbeddedPage && !targetWindow && !isOrbitUiPage) {
    return { success: false, error: 'invalid-page' };
  }
  if (!['visible', 'full', 'selection'].includes(mode)) {
    return { success: false, error: 'invalid-capture-mode' };
  }
  if (targetWindow) {
    // Une fenêtre réduite ne peint rien : capturePage() rendrait une image
    // vide. On la restaure, on la met devant, puis on capture.
    if (targetWindow.isMinimized()) targetWindow.restore();
    targetWindow.show();
    targetWindow.focus();
  } else {
    mainWindow?.show();
    mainWindow?.focus();
  }
  wc.focus();
  // Interface d'Orbit (par la source « orbit » ou choisie dans la liste) :
  // on laisse le sélecteur de capture disparaître avant de photographier.
  if (captureOrbitUi || (mainWindow && !mainWindow.isDestroyed() && wc === mainWindow.webContents)) {
    await wc.executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true
    );
  }
  return captureGuestPage(wc, mode, copyDirect === true);
});

// ---------------------------------------------------------------------------
// Captures ÉPINGLÉES — une capture qui flotte au-dessus de tout.
//
// Le geste qui manquait après une capture : la garder sous les yeux pour la
// comparer à autre chose. Chaque épinglage est sa propre fenêtre (on peut en
// poser plusieurs côte à côte) ; l'image reste du côté du processus principal,
// la fenêtre n'en a qu'une data URL pour l'afficher.
// ---------------------------------------------------------------------------
const pinnedShots = new Map(); // webContents.id → { win, image, filename }

function pinnedShotFor(event) {
  const entry = pinnedShots.get(event?.sender?.id);
  return entry && !entry.win.isDestroyed() ? entry : null;
}

function openPinnedShot(image, filename, pixelRatio = 1) {
  // La fenêtre se dimensionne sur la taille AFFICHÉE de la page, pas sur ses
  // pixels : une capture nette (2×) ne doit pas s'épingler deux fois trop grande.
  const raw = image.getSize();
  const ratio = Math.max(1, Number(pixelRatio) || 1);
  const size = { width: Math.round(raw.width / ratio), height: Math.round(raw.height / ratio) };
  const workArea = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const bounds = pinnedWindowBounds(size, workArea, pinnedShots.size);
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    minWidth: 160,
    minHeight: 120,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'pinned-shot-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // « floating » : au-dessus des fenêtres ordinaires, mais pas des alertes
  // système — une capture épinglée ne doit pas masquer un dialogue.
  win.setAlwaysOnTop(true, 'floating');
  win.setAspectRatio(size.width / size.height);
  loadOrbitFile(win, 'pinned-shot.html', ['pin:copy', 'pin:save', 'pin:close']);
  // L'identifiant est retenu MAINTENANT : dans `closed`, la fenêtre est déjà
  // détruite et lire `win.webContents` lève « Object has been destroyed » —
  // une exception non rattrapée dans le processus principal, donc une boîte
  // d'erreur à chaque fermeture d'une capture épinglée.
  const wcId = win.webContents.id;
  pinnedShots.set(wcId, { win, image, filename });
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    win.webContents.send('orbit:pin:image', { dataUrl: image.toDataURL(), filename });
    win.show();
  });
  win.on('closed', () => {
    pinnedShots.delete(wcId);
  });
  return win;
}

// ---------------------------------------------------------------------------
// Annotation de l'écran — couche plein écran, au-dessus de tout.
//
// Elle n'est PAS composée par le studio : c'est une vraie fenêtre, donc une
// capture d'écran ou un enregistrement la reprennent naturellement, et elle
// sert aussi bien à commenter une démonstration en direct qu'à filmer.
//
// Tout l'équilibre tient au pointeur : avec un outil de dessin, la fenêtre
// capte la souris ; en mode pointeur, elle devient TRAVERSANTE pour qu'on
// continue de travailler dans les applications, la palette restant cliquable.
// ---------------------------------------------------------------------------
let annotateWindow = null;
let annotateMode = 'pointer';
let annotateHover = false;

function applyAnnotatePointer() {
  if (!annotateWindow || annotateWindow.isDestroyed()) return;
  const capture = annotateMode === 'draw' || annotateHover;
  // `forward: true` : même traversante, la fenêtre continue de recevoir les
  // mouvements de souris — sans quoi elle ne saurait jamais que le pointeur
  // est entré dans la palette, et celle-ci deviendrait incliquable.
  annotateWindow.setIgnoreMouseEvents(!capture, { forward: true });
}

function createAnnotateOverlay() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.bounds;
  annotateMode = 'pointer';
  annotateHover = false;
  annotateWindow = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'annotate-overlay-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // « screen-saver » : au-dessus des fenêtres plein écran, sinon l'application
  // qu'on est en train de montrer passerait devant les annotations.
  annotateWindow.setAlwaysOnTop(true, 'screen-saver');
  annotateWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  loadOrbitFile(annotateWindow, 'annotate-overlay.html', [
    'annotate:mode', 'annotate:hover', 'annotate:close', 'annotate:state',
  ]);
  annotateWindow.once('ready-to-show', () => {
    if (annotateWindow?.isDestroyed()) return;
    annotateWindow.show();
    applyAnnotatePointer();
  });
  annotateWindow.on('closed', () => {
    annotateWindow = null;
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (!win.isDestroyed()) win.webContents.send('orbit:annotate-state', { open: false });
      } catch {
        /* fenêtre en cours de fermeture */
      }
    }
  });
  return annotateWindow;
}

handleFromUi('annotate:toggle', () => {
  if (annotateWindow && !annotateWindow.isDestroyed()) {
    annotateWindow.close();
    return { success: true, open: false };
  }
  createAnnotateOverlay();
  return { success: true, open: true };
});

ipcMain.handle('annotate:mode', (event, mode) => {
  if (!annotateWindow || event.sender !== annotateWindow.webContents) return { success: false };
  annotateMode = mode === 'draw' ? 'draw' : 'pointer';
  applyAnnotatePointer();
  return { success: true, mode: annotateMode };
});

ipcMain.handle('annotate:hover', (event, hovering) => {
  if (!annotateWindow || event.sender !== annotateWindow.webContents) return { success: false };
  annotateHover = hovering === true;
  applyAnnotatePointer();
  return { success: true };
});

// Tracés de la couche, relayés vers le studio. Sur Linux (X11 comme Wayland),
// une fenêtre transparente au-dessus de tout n'est pas toujours reprise par la
// capture d'écran : les annotations s'affichaient à l'écran mais manquaient à
// la vidéo. Le studio les dessine donc LUI-MÊME dans son canvas, à partir de
// ces données — avec les bornes de la couche, pour les replacer sur l'écran
// filmé.
//
// Uniquement sous Wayland : ailleurs (X11, Windows, macOS), la capture filme
// déjà la couche elle-même, et redessiner les tracés les doublerait (surligneur
// plus foncé, laser fantôme).
const ANNOTATIONS_NEED_COMPOSITING =
  process.platform === 'linux' && String(process.env.XDG_SESSION_TYPE).toLowerCase() === 'wayland';

ipcMain.on('annotate:state', (event, state) => {
  if (!ANNOTATIONS_NEED_COMPOSITING) return;
  if (!annotateWindow || event.sender !== annotateWindow.webContents) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('orbit:annotate-draw', { ...state, bounds: annotateWindow.getBounds() });
  } catch {
    /* fenêtre principale en cours de fermeture */
  }
});

ipcMain.handle('annotate:close', (event) => {
  if (annotateWindow && event.sender === annotateWindow.webContents) annotateWindow.close();
  return { success: true };
});

handleFromUi('screenshot:pin', (_event, { id, dataUrl } = {}) => {
  restorePopupsAfterPreview();
  const pending = pendingScreenshots.get(id);
  if (!pending) return { success: false, error: 'capture-expired' };
  try {
    const image = screenshotImageFor(pending, dataUrl);
    if (!image || image.isEmpty()) return { success: false, error: 'image vide' };
    openPinnedShot(image, screenshotName(), pending.pixelRatio);
    pendingScreenshots.delete(id);
    if (activeScreenshotId === id) activeScreenshotId = null;
    return { success: true };
  } catch (error) {
    console.error('[orbit] épinglage de la capture échoué:', error);
    return { success: false, error: String(error.message || error) };
  }
});

ipcMain.handle('pin:copy', (event) => {
  const entry = pinnedShotFor(event);
  if (!entry) return { success: false, error: 'fenêtre inconnue' };
  copyImageToClipboard(entry.image);
  return { success: true };
});

ipcMain.handle('pin:save', async (event) => {
  const entry = pinnedShotFor(event);
  if (!entry) return { success: false, error: 'fenêtre inconnue' };
  try {
    const defaultPath = uniquePath(path.join(screenshotDir(), entry.filename || screenshotName()));
    const result = await dialog.showSaveDialog(entry.win, {
      title: 'Enregistrer la capture',
      defaultPath,
      filters: [{ name: 'Image PNG', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, cancelled: true };
    const savePath = path.extname(result.filePath) ? result.filePath : `${result.filePath}.png`;
    const png = entry.image.toPNG();
    fs.writeFileSync(savePath, png);
    announceSavedScreenshot(savePath, null, png.length);
    return { success: true, savePath };
  } catch (error) {
    console.error('[orbit] enregistrement de la capture épinglée échoué:', error);
    return { success: false, error: String(error.message || error) };
  }
});

// L'opacité d'une capture épinglée est réglée DANS la fenêtre, en CSS (voir
// pinned-shot.html) : `BrowserWindow.setOpacity` n'existe que sous Windows et
// macOS, et ne faisait rien sous Linux.

ipcMain.handle('pin:close', (event) => {
  const entry = pinnedShotFor(event);
  if (entry) entry.win.close();
  return { success: true };
});

// Sélecteur de capture fermé sans capture, ou enregistrement lancé / studio
// fermé : les pop-ups écartées reviennent.
handleFromUi('screenshot:restoreWindows', () => {
  restorePopupsAfterPreview();
  return { success: true };
});

handleFromUi('screenshot:cancel', (_event, { id } = {}) => {
  restorePopupsAfterPreview();
  pendingScreenshots.delete(id);
  if (activeScreenshotId === id) activeScreenshotId = null;
  return { success: true };
});

handleFromUi('screenshot:save', async (_event, { id, dataUrl } = {}) => {
  restorePopupsAfterPreview();
  const pending = pendingScreenshots.get(id);
  if (!pending) return { success: false, error: 'capture-expired' };
  try {
    const defaultPath = uniquePath(path.join(screenshotDir(), screenshotName()));
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Enregistrer la capture',
      defaultPath,
      filters: [{ name: 'Image PNG', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, cancelled: true };
    const savePath = path.extname(result.filePath) ? result.filePath : `${result.filePath}.png`;
    const png = screenshotImageFor(pending, dataUrl).toPNG();
    fs.writeFileSync(savePath, png);
    pendingScreenshots.delete(id);
    if (activeScreenshotId === id) activeScreenshotId = null;
    announceSavedScreenshot(savePath, pending.url, png.length);
    return { success: true, savePath };
  } catch (error) {
    console.error('[orbit] enregistrement de la capture échoué:', error);
    return { success: false, error: String(error.message || error) };
  }
});

// ---------------------------------------------------------------------------
// Menu contextuel des pages (clic droit) — absent par défaut dans un <webview>
// ---------------------------------------------------------------------------
// Construit un menu natif adapté à ce qui est sous le curseur : image (copier /
// enregistrer), lien (ouvrir / copier / télécharger), sélection (copier /
// rechercher), champ éditable (couper/copier/coller + suggestions du
// correcteur), et navigation (précédent / suivant / recharger).
// Une URL venue de la PAGE EMBARQUÉE (params.linkURL, params.srcURL) n'est pas
// digne de confiance : la page choisit ce qu'elle met dans un href. La confier
// telle quelle à shell.openExternal revient à laisser un site déclencher le
// gestionnaire de protocole de l'OS — `file://` pour ouvrir un exécutable
// local, ou n'importe quel schéma applicatif enregistré sur la machine. Les
// autres points d'entrée (openExternalHandler, popup:openExternal) filtraient
// déjà ; le menu contextuel avait été oublié.
const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
// Le téléchargement accepte en plus blob:/data:, que les pages utilisent pour
// proposer un fichier généré côté client — mais jamais file:// ni un schéma
// arbitraire.
const isDownloadableUrl = (u) =>
  typeof u === 'string' && /^(https?|blob|data):/i.test(u);

// Description du menu contextuel d'une page (voir aussi page-menu.js, qui la
// rend en HTML dans les fenêtres sans interface Orbit).
// « Intégrer dans Orbit » : le lien s'ouvre en PAGE VOLANTE dans la fenêtre
// principale, au lieu de partir dans le navigateur système. Même chemin que
// l'ouverture d'un lien venu de l'extérieur (voir deliverOpenLinks).
function openUrlInOrbitWindow(url) {
  if (!url || !mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  deliverOpenLinks([{ kind: 'url', url }]);
}

function buildGuestContextMenu(wc, params) {
  const t = [];
  const can = (flag) => Boolean(params.editFlags && params.editFlags[flag]);

  if (params.linkURL) {
    if (isWebUrl(params.linkURL)) {
      t.push({
        label: 'Ouvrir le lien dans Orbit',
        click: () => (tunnelOf(wc) ? createOrbitPopup(params.linkURL, guestPartitions.get(wc.id)) : openUrlInOrbitWindow(params.linkURL)),
      });
      t.push({
        label: 'Ouvrir le lien dans le navigateur',
        click: () => openOutsideGuarded(wc, params.linkURL, 'Ouvrir le lien dans le navigateur'),
      });
    }
    t.push({ label: "Copier l'adresse du lien", click: () => copyTextToClipboard(params.linkURL) });
    for (const item of extensionApps.contextItems({ linkURL: params.linkURL })) {
      t.push({ label: item.label, click: () => runAppContextItem(item, params, wc) });
    }
    if (isDownloadableUrl(params.linkURL)) {
      t.push({ label: 'Télécharger le lien…', click: () => downloadFromPage(wc, params.linkURL) });
    }
    t.push({ type: 'separator' });
  }

  if (params.mediaType === 'video') {
    t.push({
      label: 'Image dans l’image (mini-fenêtre)',
      click: () =>
        wc
          .executeJavaScript(
            `(() => { try { const v=document.querySelector('video'); if(v && v.requestPictureInPicture && !document.pictureInPictureElement) v.requestPictureInPicture().catch(()=>{}); } catch(e){} })()`,
            true
          )
          .catch(() => {}),
    });
    t.push({ type: 'separator' });
  }

  if (params.hasImageContents) {
    t.push({
      label: "Copier l'image",
      click: async () => {
        if (await focusGuestContents(wc) && !wc.isDestroyed()) wc.copyImageAt(params.x, params.y);
      },
    });
    t.push({ label: "Copier l'adresse de l'image", click: () => copyTextToClipboard(params.srcURL) });
    if (isDownloadableUrl(params.srcURL)) {
      t.push({ label: "Enregistrer l'image…", click: () => downloadFromPage(wc, params.srcURL) });
    }
    if (isWebUrl(params.srcURL)) {
      t.push({
        label: "Ouvrir l'image dans le navigateur",
        click: () => openOutsideGuarded(wc, params.srcURL, 'Ouvrir l’image dans le navigateur'),
      });
    }
    t.push({ type: 'separator' });
  }

  if (params.misspelledWord) {
    for (const s of (params.dictionarySuggestions || []).slice(0, 5)) {
      t.push({ label: s, click: () => wc.replaceMisspelling(s) });
    }
    if ((params.dictionarySuggestions || []).length) t.push({ type: 'separator' });
  }

  if (params.isEditable) {
    if (params.selectionText && params.selectionText.trim() && params.inputFieldType !== 'password') {
      t.push({
        label: 'Relire la sélection avec Orbit',
        click: () => requestProofread(wc, params),
      });
      t.push({
        label: 'Demander à l’assistant Orbit',
        click: () => requestAssistantSelection(wc, params),
      });
      t.push({ type: 'separator' });
    }
    t.push({ label: 'Annuler', enabled: can('canUndo'), click: () => wc.undo() });
    t.push({ label: 'Rétablir', enabled: can('canRedo'), click: () => wc.redo() });
    t.push({ type: 'separator' });
    t.push({ label: 'Couper', enabled: can('canCut'), click: () => wc.cut() });
    t.push({
      label: 'Copier',
      enabled: can('canCopy'),
      click: async () => {
        if (await focusGuestContents(wc) && !wc.isDestroyed()) wc.copy();
      },
    });
    t.push({ label: 'Coller', enabled: can('canPaste'), click: () => wc.paste() });
    t.push({ label: 'Tout sélectionner', click: () => wc.selectAll() });
    if (params.inputFieldType === 'password') {
      t.push({ type: 'separator' });
      t.push({ label: 'Générer un mot de passe', click: () => {
        const res = vault.generatePassword({ length: 20, symbols: true });
        if (res && res.password) {
          const escaped = JSON.stringify(res.password);
          wc.executeJavaScript(
            `(() => {
              const el = document.elementFromPoint(${params.x}, ${params.y});
              let input = null;
              if (el) {
                if (el.matches('input[type=password]')) input = el;
                else if (el.closest) input = el.closest('input[type=password]');
                if (!input) {
                  let node = el;
                  for (let i = 0; i < 10 && node && !input; i++) {
                    const root = node.getRootNode ? node.getRootNode() : null;
                    if (root && root !== document && root.host) {
                      const h = root.host;
                      if (h.matches && h.matches('input[type=password]')) input = h;
                      else if (h.shadowRoot) input = h.shadowRoot.querySelector('input[type=password]');
                      node = root.host;
                    } else break;
                  }
                }
              }
              if (!input) return;
              const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${escaped});
              input.dispatchEvent(new Event('input', { bubbles: true }));
              input.dispatchEvent(new Event('change', { bubbles: true }));
              input.focus();
              input.style.outline = '2px solid #10b981';
              input.style.outlineOffset = '1px';
              setTimeout(() => { input.style.outline = ''; }, 1800);
            })()`,
            true
          ).catch(() => {});
        }
      }});
    }
  } else if (params.selectionText && params.selectionText.trim()) {
    const sel = params.selectionText.trim();
    t.push({
      label: 'Demander à l’assistant Orbit',
      click: () => requestAssistantSelection(wc, params),
    });
    t.push({ type: 'separator' });
    t.push({
      label: 'Copier',
      click: async () => {
        if (await focusGuestContents(wc) && !wc.isDestroyed()) wc.copy();
      },
    });
    t.push({
      label: `Traduire la sélection (→ ${translateConfig.target})`,
      click: () => translateSelection(wc, sel),
    });
    t.push({ label: 'Lire à voix haute', click: () => speakText(wc, sel) });
    // Proposé uniquement s'il y a effectivement quelque chose à arrêter.
    if (speakingNow()) {
      t.push({ label: 'Arrêter la lecture', click: () => stopSpeaking() });
    }
    t.push({
      label: `Rechercher « ${sel.length > 40 ? sel.slice(0, 40) + '…' : sel} »`,
      click: () => openOutsideGuarded(wc, 'https://www.google.com/search?q=' + encodeURIComponent(sel), 'Rechercher sur Google'),
    });
  }

  // Historique : compatible avec l'ancienne API (wc.canGoBack) ET la nouvelle
  // (wc.navigationHistory) selon la version d'Electron.
  const nav = wc.navigationHistory;
  const canBack = nav?.canGoBack ? nav.canGoBack() : wc.canGoBack?.() || false;
  const canFwd = nav?.canGoForward ? nav.canGoForward() : wc.canGoForward?.() || false;
  const goBack = () => (nav?.goBack ? nav.goBack() : wc.goBack?.());
  const goForward = () => (nav?.goForward ? nav.goForward() : wc.goForward?.());

  if (t.length) t.push({ type: 'separator' });
  // Téléchargement de la vidéo sous le curseur, sinon de la page : même
  // décision que la pastille posée sur la vidéo (downloadVideoRequest).
  if (!params.isEditable) {
    t.push({ label: 'Télécharger la vidéo', click: () => downloadVideoRequest(wc, videoRequestFromMenu(params, 'video'), wc.session) });
    t.push({ label: 'Télécharger l’audio', click: () => downloadVideoRequest(wc, videoRequestFromMenu(params, 'audio'), wc.session) });
    t.push({ type: 'separator' });
    // Lecture vocale / traduction de la page entière (utile sans sélection)
    t.push({ label: 'Lire la page à voix haute', click: () => speakPage(wc) });
    t.push({
      label: pageTranslations.has(wc.id)
        ? 'Afficher la page d’origine'
        : `Traduire la page en ${langName(translateConfig.target || 'fr')}`,
      click: () => toggleTranslation(wc),
    });
    if (speakingNow()) {
      t.push({ label: 'Arrêter la lecture', click: () => stopSpeaking() });
    }
    t.push({ type: 'separator' });
  }
  // Capture d'écran : toujours proposée (même dans un champ de saisie)
  t.push({
    label: "Capture d'écran",
    submenu: [
      { label: 'Zone visible', click: () => captureGuestPage(wc, 'visible') },
      { label: 'Page entière', click: () => captureGuestPage(wc, 'full') },
      { label: 'Sélection…', click: () => captureGuestPage(wc, 'selection') },
    ],
  });
  t.push({ type: 'separator' });
  t.push({ label: 'Précédent', enabled: canBack, click: goBack });
  t.push({ label: 'Suivant', enabled: canFwd, click: goForward });
  t.push({ label: 'Recharger', click: () => wc.reload() });
  // Zoom : la barre du haut ne s'applique qu'aux apps embarquées. Dans une
  // fenêtre secondaire (détachée, pop-up), c'est ici — ou au clavier — qu'on
  // règle la taille du texte.
  t.push({
    label: 'Zoom',
    submenu: [
      {
        label: 'Agrandir (Ctrl +)',
        click: () => applyWindowZoom(wc, wc.getZoomFactor() + 0.1),
      },
      {
        label: 'Réduire (Ctrl -)',
        click: () => applyWindowZoom(wc, wc.getZoomFactor() - 0.1),
      },
      {
        label: `Taille normale — ${Math.round(wc.getZoomFactor() * 100)} %`,
        click: () => applyWindowZoom(wc, 1),
      },
    ],
  });
  t.push({ label: "Copier l'adresse de la page", click: () => copyTextToClipboard(wc.getURL()) });
  const pageUrl = params.pageURL || wc.getURL();
  if (isWebUrl(pageUrl)) {
    t.push({ label: 'Ouvrir la page dans Orbit', click: () => (tunnelOf(wc) ? createOrbitPopup(pageUrl, guestPartitions.get(wc.id)) : openUrlInOrbitWindow(pageUrl)) });
    t.push({
      label: 'Ouvrir la page dans le navigateur',
      click: () => openOutsideGuarded(wc, pageUrl, 'Ouvrir la page dans le navigateur'),
    });
  }
  t.push({ type: 'separator' });
  t.push({ label: 'Inspecter', click: () => inspectPage(wc, params.x, params.y) });

  return t;
}

// Menu natif : la seule voie dans une fenêtre sans interface Orbit si l'on a
// désactivé le menu maison, ou si la page refuse l'injection.
function popupNativeGuestContextMenu(wc, params, ownerWindow) {
  try {
    Menu.buildFromTemplate(buildGuestContextMenu(wc, params)).popup({ window: ownerWindow });
    return true;
  } catch (err) {
    console.error('[orbit] menu contextuel natif échoué:', err);
    return false;
  }
}

// Menu HTML injecté dans la page (fenêtre détachée, pop-up). Renvoie true si le
// menu a bien été affiché — le choix de l'utilisateur, lui, déclenche l'action
// de la même entrée que le menu natif.
async function showPageContextMenu(guestContents, params, template) {
  if (!guestContents || guestContents.isDestroyed()) return false;
  const { model, byId, bar } = serializeMenuTemplate(template);
  if (!model.length) return false;
  let zoom = 1;
  try {
    zoom = guestContents.getZoomFactor() || 1;
  } catch {
    zoom = 1;
  }
  // `params.x/y` sont en pixels indépendants du périphérique (donc déjà
  // multipliés par le zoom) ; la superposition, elle, vit en pixels CSS.
  const point = { x: params.x / zoom, y: params.y / zoom };
  // L'adresse du lien survolé, affichée discrètement en tête du menu : on voit
  // où mène le clic avant de le faire.
  const hint = params.linkURL && isWebUrl(params.linkURL) ? params.linkURL : '';
  let chosen = null;
  try {
    chosen = await guestContents.executeJavaScript(pageMenuScript({ model, bar, hint }, point), true);
  } catch (err) {
    console.error('[orbit] menu contextuel dans la page échoué:', err);
    return false;
  }
  // La page n'a pas pu afficher le menu : à l'appelant de reprendre la main
  // avec le menu natif.
  if (chosen === '__orbit-menu-error__') return false;
  if (!chosen) return true;
  const item = byId.get(String(chosen));
  if (item && typeof item.click === 'function') {
    try {
      await item.click();
    } catch (err) {
      console.error('[orbit] action du menu contextuel échouée:', err);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Connexion Google : UA « client identifié » en en-tête, sur les seuls
// domaines Google (voir le bloc « Identité navigateur » en haut du fichier).
// Le reste du web — WhatsApp en tête — continue de voir CHROME_UA.
// ---------------------------------------------------------------------------
const googleUASessions = new WeakSet();

// Retire un en-tête des EN-TÊTES DE RÉPONSE (Set-Cookie). Renvoie true s'il a
// été supprimé : permet d'éviter de réécrire la réponse si de rien n'a bougé.
function stripResponseHeader(headers, target) {
  const lower = target.toLowerCase();
  let removed = false;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== lower) continue;
    delete headers[key];
    removed = true;
  }
  return removed;
}

function setupGoogleUA(ses) {
  if (!ses || !ses.webRequest || googleUASessions.has(ses)) return;
  googleUASessions.add(ses);
  try {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = { ...details.requestHeaders };
      const host = ((details.url || '').match(/^https?:\/\/([^/]+)/) || [])[1] || '';
      const isGoogle =
        /(^|\.)google\.\w+$/.test(host) ||
        /(^|\.)(gstatic|googleusercontent|googleapis|ggpht|googlevideo)\.com$/.test(host);
      if (isGoogle) headers['User-Agent'] = GOOGLE_UA;
      shieldsBeforeSendHeaders(details, headers);
      callback({ requestHeaders: headers });
      return;
    });
  } catch (err) {
    console.error('[orbit] google UA rewrite failed:', err);
  }
}

// Etape 2 — onBeforeSendHeaders : cookies tiers + réduction d'empreinte.
// Les règles sont dans shields-rules.js ; on ne fait qu'appliquer les verdicts
// à l'objet d'en-têtes.
function shieldsBeforeSendHeaders(details, headers) {
  const site = shieldSettingsFor(details.webContentsId);
  if (!site || site.enabled === false) return;

  const { siteDomain, reqDomain } = shieldDomains(details);
  if (shieldRules.shouldStripCookieHeader(site, siteDomain, reqDomain)) {
    stripResponseHeader(headers, 'cookie');
    // Si cette requête transporte de la vidéo et qu'elle échoue ensuite, on
    // veut pouvoir dire que le cookie venait de NOUS — c'est la différence
    // entre « le CDN refuse » et « nous avons retiré de quoi l'autoriser ».
    if (mediaFailures.looksLikeMedia(details.url, details.resourceType)) {
      mediaFailures.noteCookieStrip(details.id);
    }
  }
  for (const key of shieldRules.headersToStrip(site, headers)) {
    delete headers[key];
  }
  Object.assign(headers, shieldRules.headersToAdd(site));
}

// Etape 3 — onHeadersReceived : refus du Set-Cookie quand le Cookie de la
// requête a été retiré (voir shieldsBeforeSendHeaders). Sans cela, Chromium
// garderait le cookie et le renverrait à la requête suivante — le blocage
// « tiers » ne tiendrait pas.
function shieldsHeadersReceived(details) {
  const site = shieldSettingsFor(details.webContentsId);
  if (!site || site.enabled === false) return false;
  const { siteDomain, reqDomain } = shieldDomains(details);
  return shieldRules.shouldStripSetCookie(site, siteDomain, reqDomain);
}

// ---------------------------------------------------------------------------
// Sessions durables : les cookies de SESSION (sans expiration) sont perdus à
// chaque fermeture de l'app (comportement Chromium). Beaucoup de sites les
// utilisent (cPanel, messageries…) → « il faut se reconnecter à chaque fois ».
// On les « élève » en cookies persistants (expiration +1 an, côté client
// uniquement — le serveur ne voit pas la différence) pour rester connecté
// comme dans un navigateur classique. La déconnexion manuelle (logout du
// site) fonctionne toujours : le site supprime lui-même le cookie.
// ---------------------------------------------------------------------------
// Timers de debounce par COOKIE (partition + nom + domaine + chemin) : si on
// avait un seul timer par partition, deux cookies de session qui changent en
// même temps s'annuleraient mutuellement et ne seraient jamais persistés.
const sessionKeepers = new Map(); // "partition|name|domain|path" -> timer

const FAR_FUTURE = () => Math.floor(Date.now() / 1000) + 365 * 24 * 3600;

function cookieSetUrl(c) {
  return `${c.secure ? 'https' : 'http'}://${(c.domain || '').replace(/^\./, '')}${c.path || '/'}`;
}

// Persiste un cookie de session en cookie persistant (+1 an, côté client
// uniquement — le serveur ne voit pas la différence).
//
// Anti-écrasement : on RELIT le cookie juste avant d'écrire et on persiste
// l'état le PLUS RÉCENT (valeur courante), jamais une valeur périmée. Pendant
// un flux de connexion (ex. la 2FA de GitHub), le site met à jour son cookie
// de session plusieurs fois en quelques secondes ; si on réécrivait la valeur
// capturée (ancienne) par-dessus la nouvelle, la session deviendrait
// incohérente → le site nous déconnecterait (boucle login → 2FA → login).
async function persistOneCookie(ses, c) {
  try {
    const fresh = await ses.cookies.get({
      url: cookieSetUrl(c),
      name: c.name,
      domain: c.domain,
    });
    const current = fresh && fresh.length > 0 ? fresh[0] : null;
    // Cookie supprimé entre-temps (logout, expiration) → rien à faire
    if (!current) return;
    // Déjà persistant → rien à faire (évite une écriture inutile)
    if (!current.session) return;

    // Cookies à PRÉFIXE (__Host- / __Secure-) : le navigateur impose des
    // règles strictes, et les VIOLER fait REJETER le cookie à la réécriture
    // → session détruite (c'était la vraie cause du « GitHub → 404 après
    // connexion » : __Host-user_session_same_site réécrit avec un attribut
    // Domain → rejeté → déconnexion). Beaucoup de sites modernes utilisent
    // ces préfixes pour leur cookie de session.
    //   • __Host- : DOIT être host-only (AUCUN attribut Domain), Path=/, Secure
    //   • __Secure- : DOIT être Secure
    const name = current.name || '';
    const isHostPrefix = name.startsWith('__Host-');
    const isSecurePrefix = name.startsWith('__Secure-');

    const setParams = {
      url: cookieSetUrl(current),
      name,
      // Valeur COURANTE (la plus récente), jamais la valeur capturée
      value: current.value,
      path: isHostPrefix ? '/' : current.path || '/',
      secure: isHostPrefix || isSecurePrefix ? true : current.secure,
      httpOnly: current.httpOnly,
      sameSite: current.sameSite,
      expirationDate: FAR_FUTURE(),
    };

    // On ne pose l'attribut Domain QUE pour les cookies non-__Host-.
    // SANS le point initial : Electron normalise déjà le domaine en lui
    // ajoutant le point (sinon '.github.com' → '..github.com' → invalide
    // → le cookie existant est SUPPRIMÉ et le nouveau n'est pas posé →
    // session perdue pendant la 2FA → boucle login !)
    // Cookie HOST-ONLY (posé sans attribut Domain) : Electron le renvoie avec
    // un domaine SANS point initial. Lui remettre un `domain` le transforme en
    // cookie de domaine (.exemple.com), qui ne remplace donc PAS l'original :
    // le navigateur se retrouve avec DEUX cookies de même nom et en envoie
    // deux dans l'en-tête Cookie. Beaucoup de serveurs prennent alors le
    // mauvais (ou rejettent la requête) → déconnexion apparemment aléatoire,
    // typiquement quand l'app repasse au premier plan et rejoue ses requêtes.
    // On ne pose donc `domain` que pour un VRAI cookie de domaine (point
    // initial), et sans ce point (Electron le rajoute lui-même ; '.github.com'
    // deviendrait '..github.com' → invalide → cookie existant supprimé et
    // nouveau rejeté → session perdue pendant la 2FA → boucle login).
    const rawDomain = current.domain || '';
    if (!isHostPrefix && rawDomain.startsWith('.')) {
      setParams.domain = rawDomain.slice(1);
    }

    await ses.cookies.set(setParams);
  } catch {
    /* ignore */
  }
}

// Active la persistance des cookies de session pour une partition (webview d'app)
function setupSessionCookiePersistence(partition) {
  try {
    const ses = getSessionForPartition(partition);
    if (sessionKeepers.has(partition + '|*')) return;
    sessionKeepers.set(partition + '|*', true);

    // Migration immédiate des cookies de session déjà présents au démarrage
    (async () => {
      try {
        const cookies = await ses.cookies.get({});
        for (const c of cookies) {
          if (c.session) await persistOneCookie(ses, c);
        }
      } catch { /* ignore */ }
    })();

    // + chaque cookie de session posé/rafraîchi en cours d'utilisation
    ses.cookies.on('changed', (_e, cookie, _cause, removed) => {
      if (removed || !cookie || !cookie.session) return;
      const key = `${partition}|${cookie.name}|${cookie.domain}|${cookie.path || '/'}`;
      clearTimeout(sessionKeepers.get(key));
      sessionKeepers.set(
        key,
        setTimeout(() => {
          sessionKeepers.delete(key);
          persistOneCookie(ses, cookie);
        }, 1500)
      );
    });
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Extensions Chrome — support natif Electron (session.loadExtension)
// ---------------------------------------------------------------------------

// Sessions où les extensions sont injectées (par défaut + profils)
const EXT_PARTITIONS = ['default', 'persist:work', 'persist:personal'];
const knownPartitions = new Set(EXT_PARTITIONS);

// Extensions actives (source de vérité = store React, synchronisé ici)
let enabledExtensions = []; // [{ id, name, version, path, managed }]
const loadedPerPartition = new Map(); // partition -> Set(extensionId)
const pendingExtensionLoads = new Map(); // partition -> Promise<boolean>
let markExtensionSyncReady;
let extensionSyncStarted = false;
const extensionSyncReady = new Promise((resolve) => {
  markExtensionSyncReady = resolve;
});

// Apps natives demandées par les extensions ACTIVES (`orbit.nativeApp`).
// C'est la seule source de vérité pour savoir si le pont Téléphone doit
// exister : sans l'extension, aucune commande adb/scrcpy n'est acceptée et le
// module natif n'est même pas chargé en mémoire.
let nativeAppKinds = new Set();
// `false` tant que le renderer n'a pas envoyé sa liste d'extensions. Au tout
// premier appel (app Téléphone restaurée avant la synchro), on ne peut pas
// encore savoir : on laisse passer plutôt que de casser l'app au démarrage.
let nativeAppsKnown = false;
// Module natif (adb/scrcpy), importé à la première commande — jamais au
// démarrage sur une installation sans l'extension.
let phoneRuntime = null;

// Notifications du téléphone : sondage des clés (léger) et publication vers
// l'interface. Le détail (dump > 1 Mo) n'est demandé que si l'ensemble change.
let phoneNotifTimer = null;
let phoneNotifKnown = new Set();
let phoneNotifPrimed = false;
let phoneNotifSerial = null;
let phoneNotifCache = { serial: null, items: [] };
// API des extensions d'une session. Electron 45 a déplacé `loadExtension`,
// `removeExtension`… sous `session.extensions` (l'ancien emplacement est
// déprécié) : on prend le nouveau quand il existe.
function sesExtensions(ses) {
  return ses.extensions && typeof ses.extensions.loadExtension === 'function' ? ses.extensions : ses;
}

function readNativeAppKind(extPath) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'));
    return manifest.orbit?.nativeApp || null;
  } catch {
    return null;
  }
}

async function computeNativeAppKinds(list) {
  const kinds = new Set();
  for (const ext of list) {
    const kind = ext?.path ? readNativeAppKind(ext.path) : null;
    if (kind) kinds.add(kind);
  }
  return kinds;
}

function getSessionForPartition(partition) {
  return partition === 'default'
    ? session.defaultSession
    : session.fromPartition(partition);
}

// Extrait l'ID d'une extension depuis une URL du Chrome Web Store ou un ID brut
// (les IDs Chrome font exactement 32 caractères, lettres a-p)
function extractExtensionId(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const urlMatch = s.match(/\/([a-p]{32})[/?#]?$/i);
  if (urlMatch) return urlMatch[1];
  if (/^[a-p]{32}$/i.test(s)) return s;
  return null;
}

// Télécharge le .crx officiel depuis le Chrome Web Store (endpoint update2)
async function downloadCrxFromWebStore(extensionId, destPath) {
  const candidates = [
    `https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3&prodversion=126.0.0.0&x=id%3D${extensionId}%26uc`,
    `https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3&prodversion=126.0.0.0&x=id%3D${extensionId}`,
  ];
  for (const url of candidates) {
    try {
      const res = await net.fetch(url, { redirect: 'follow' });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      // Vérifie que c'est bien un .crx (et pas une page d'erreur HTML)
      if (buf.length < 100 || buf.toString('utf8', 0, 4) !== 'Cr24') continue;
      fs.writeFileSync(destPath, buf);
      return true;
    } catch (err) {
      console.error('[orbit] téléchargement crx échoué:', err.message);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Réglages d'extension partagés (voir extension-shared-settings.js)
// ---------------------------------------------------------------------------
// Une extension `orbit.sharedSettings` garde les mêmes réglages dans toutes les
// sessions : apps, liens libres, fenêtres détachées. La copie de
// référence est celle enregistrée en dernier depuis sa page d'options ; elle
// est écrite dans chaque session au chargement de l'extension, et aussitôt
// dans les sessions déjà ouvertes quand elle change.
let sharedSettingsStore = null;
function sharedStore() {
  if (!sharedSettingsStore) {
    sharedSettingsStore = createSharedSettingsStore(
      path.join(app.getPath('userData'), 'extension-shared-settings.json')
    );
  }
  return sharedSettingsStore;
}

// `chrome.storage` n'est accessible que depuis une page de l'extension, dans
// la session visée : on y ouvre sa page d'options, invisible, le temps
// d'écrire. Une écriture à la fois, pour ne pas ouvrir des dizaines de
// fenêtres cachées au démarrage.
let sharedWriteChain = Promise.resolve();
function writeExtensionStorage(ses, id, page, data) {
  const job = sharedWriteChain.then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    try {
      await win.loadURL(`chrome-extension://${id}/${page}`);
      await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const data = ${JSON.stringify(data)};
        chrome.storage.local.get(null, (current) => {
          const stale = Object.keys(current || {}).filter((k) => !(k in data));
          const set = () => chrome.storage.local.set(data, () =>
            chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(true));
          if (stale.length) chrome.storage.local.remove(stale, set);
          else set();
        });
      })`);
    } finally {
      // `close()` et non `destroy()` : détruire brutalement une page
      // d'extension faisait échouer (ERR_FAILED) le chargement suivant dans la
      // même session — constaté sous Electron 45.
      if (!win.isDestroyed()) {
        await new Promise((resolve) => {
          win.once('closed', resolve);
          win.close();
        });
      }
    }
  });
  sharedWriteChain = job.catch(() => {});
  return job;
}

async function syncSharedSettings(partition, ext) {
  try {
    const flags = readOrbitManifestFlags(ext.path);
    if (!flags.sharedSettings || !flags.optionsPage) return;
    const entry = sharedStore().pending(partition, flags.name);
    if (!entry) return;
    await writeExtensionStorage(getSessionForPartition(partition), ext.id, flags.optionsPage, entry.data);
    sharedStore().markPushed(partition, flags.name, entry.rev);
  } catch (err) {
    console.error('[orbit] réglages partagés non appliqués à', partition, ':', err.message);
  }
}

// Après un enregistrement : toutes les sessions ouvertes où l'extension tourne.
async function propagateSharedSettings(name) {
  const targets = enabledExtensions.filter((e) => readOrbitManifestFlags(e.path).name === name);
  for (const [partition, loaded] of loadedPerPartition) {
    for (const ext of targets) {
      if (loaded.has(ext.id)) await syncSharedSettings(partition, ext);
    }
  }
}

// Page d'options ouverte : chaque enregistrement devient la copie de
// référence. On attend le prochain changement de `chrome.storage.local`, on
// lit tout, puis on se remet à l'écoute — tant que la fenêtre vit.
async function followSharedSettings(win, partition, name) {
  const wc = win.webContents;
  const snapshot = () => wc.executeJavaScript('new Promise((resolve) => chrome.storage.local.get(null, resolve))');
  const nextChange = () =>
    wc.executeJavaScript(`new Promise((resolve) => {
      const onChange = (_changes, area) => {
        if (area !== 'local') return;
        chrome.storage.onChanged.removeListener(onChange);
        chrome.storage.local.get(null, resolve);
      };
      chrome.storage.onChanged.addListener(onChange);
    })`);
  try {
    // Premier passage après cette version : les réglages de la session d'où
    // l'on ouvre les options deviennent ceux de partout.
    if (!sharedStore().get(name)) {
      const current = await snapshot();
      if (current && Object.keys(current).length && sharedStore().update(name, current, partition)) {
        propagateSharedSettings(name);
      }
    }
    while (!wc.isDestroyed()) {
      const data = await nextChange();
      if (sharedStore().update(name, data, partition)) propagateSharedSettings(name);
    }
  } catch {
    /* fenêtre fermée */
  }
}

// Charge les extensions actives dans une session (une seule fois par session)
async function ensureExtensionsForPartition(partition) {
  if (isPrivatePartition(partition)) return true;
  if (!extensionSyncStarted) await extensionSyncReady;

  const pending = pendingExtensionLoads.get(partition);
  if (pending) return pending;

  const loadPromise = (async () => {
    let success = true;
    try {
      const ses = getSessionForPartition(partition);
      const loaded = loadedPerPartition.get(partition) || new Set();
      const getAll = () =>
        typeof ses.extensions?.getAllExtensions === 'function'
          ? ses.extensions.getAllExtensions()
          : ses.getAllExtensions();
      for (const ext of enabledExtensions) {
        if (loaded.has(ext.id)) continue;
        if (getAll().some((loadedExt) => loadedExt.id === ext.id)) {
          loaded.add(ext.id);
          continue;
        }
        try {
          const loadedExt = await sesExtensions(ses).loadExtension(ext.path);
          loaded.add(loadedExt.id);
        } catch (err) {
          success = false;
          console.error('[orbit] échec chargement extension', ext.name, ':', err.message);
        }
      }
      loadedPerPartition.set(partition, loaded);
      for (const ext of enabledExtensions) {
        if (loaded.has(ext.id)) await syncSharedSettings(partition, ext);
      }
    } catch (err) {
      success = false;
      console.error('[orbit] ensureExtensionsForPartition failed:', err.message);
    }
    return success;
  })();
  pendingExtensionLoads.set(partition, loadPromise);
  try {
    return await loadPromise;
  } finally {
    if (pendingExtensionLoads.get(partition) === loadPromise) {
      pendingExtensionLoads.delete(partition);
    }
  }
}

// Réconcilie l'état du store React avec les sessions (charger / décharger)
async function syncExtensions(list) {
  // Une extension dont le dossier a disparu ne peut pas être chargée. On la
  // sort de la liste active ET on la signale au renderer : sans cela elle
  // restait affichée « installée » dans le catalogue, bouton d'installation
  // désactivé — impossible de la remettre en place.
  //
  // Seuls les dossiers que NOUS gérons sont jugés : une extension chargée
  // depuis ailleurs (dossier embarqué, chemin fourni par la ligne de commande)
  // ne doit jamais être retirée parce qu'un de ses chemins nous est étranger.
  const extensionsRoot = path.join(app.getPath('userData'), 'extensions');
  const managed = (dir) =>
    path.resolve(dir).startsWith(`${path.resolve(extensionsRoot)}${path.sep}`);
  const missing = findMissingExtensions(list, (dir) => !managed(dir) || fs.existsSync(dir));
  const missingIds = new Set(missing.map((e) => e.id));
  if (missing.length) {
    console.warn('[orbit] extensions introuvables :', missing.map((e) => `${e.name} (${e.path})`).join(', '));
  }
  enabledExtensions = (list || []).filter((e) => e.enabled && !missingIds.has(e.id));
  extensionSyncStarted = true;
  markExtensionSyncReady();
  for (const partition of knownPartitions) {
    try {
      const ses = getSessionForPartition(partition);
      // API moderne (session.extensions) ; getAllExtensions est déprécié
      const getAll = () =>
        typeof ses.extensions?.getAllExtensions === 'function'
          ? ses.extensions.getAllExtensions()
          : ses.getAllExtensions();
      for (const ext of getAll()) {
        if (!enabledExtensions.some((e) => e.id === ext.id)) {
          sesExtensions(ses).removeExtension(ext.id);
        }
      }
    } catch { /* ignore */ }
    loadedPerPartition.delete(partition);
    await ensureExtensionsForPartition(partition);
  }
  const previous = nativeAppKinds;
  const phoneBefore = phoneEnabled();
  nativeAppKinds = await computeNativeAppKinds(enabledExtensions);
  const apps = extensionApps.sync(enabledExtensions);
  nativeAppsKnown = true;
  // Extension retirée ou désactivée pendant qu'un miroir tournait : on ferme
  // la fenêtre scrcpy plutôt que de laisser un processus orphelin.
  void previous;
  if (phoneBefore && !phoneEnabled()) {
    phoneRuntime?.stopMirror?.();
    phoneRuntime?.stopAppSession?.();
    stopPhoneNotifications();
  } else if (!phoneBefore && phoneEnabled()) {
    startPhoneNotifications();
  }
  return {
    success: true,
    nativeApps: [...nativeAppKinds],
    apps,
    missing: missing.map((e) => ({ id: e.id, name: e.name, path: e.path })),
  };
}

function removeExtensionFromAll(id, managedPath) {
  for (const partition of knownPartitions) {
    try {
      const ses = getSessionForPartition(partition);
      const getAll = () =>
        typeof ses.extensions?.getAllExtensions === 'function'
          ? ses.extensions.getAllExtensions()
          : ses.getAllExtensions();
      if (getAll().some((e) => e.id === id)) {
        sesExtensions(ses).removeExtension(id);
      }
    } catch { /* ignore */ }
    loadedPerPartition.get(partition)?.delete(id);
  }
  // On ne supprime que les dossiers qu'on a nous-mêmes extraits (.crx)
  if (managedPath) {
    try { fs.rmSync(managedPath, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

// Tout window.open depuis l'UI React → navigateur système
function openExternalHandler({ url }) {
  if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
    openInSystemBrowser(url);
  }
  return { action: 'deny' };
}

// Durcissement commun à TOUS les <webview> d'Orbit (fenêtre principale comme
// fenêtres secondaires) : sandbox, preload KeePassXC, contournement des
// en-têtes, extensions et cookies persistants pour la partition visée.
// On mémorise aussi la partition de chaque guest — indispensable pour ouvrir
// un pop-up dans la MÊME session que l'app d'origine.
let pendingGuestPartition = null;
const guestPartitions = new Map();

// Partition d'une page privée (voir src/lib/session.js) : sans `persist:`,
// Electron la garde en mémoire — cookies, cache et stockage disparaissent avec
// le processus, rien n'est jamais écrit sur le disque.
function isPrivatePartition(partition) {
  return typeof partition === 'string' && partition.startsWith('priv:');
}

function hardenWebviewAttach(event, webPreferences, params) {
    // Durcir le guest
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    // Garder les apps ACTIVES même quand la fenêtre est masquée/minimisée
    // (sinon Chromium gèle les timers/polling → plus de notifications quand
    // Orbit est caché, ex. via le raccourci global).
    webPreferences.backgroundThrottling = false;

    // Page d'une app d'extension (Onda…) : session par défaut, où l'extension
    // est chargée, et le seul pont `window.orbit` — pas de remplissage
    // d'identifiants, pas d'iframes privilégiés.
    if (params?.src && extensionApps.isAppPage(params.src)) {
      webPreferences.preload = path.join(__dirname, 'extension-app-preload.cjs');
      webPreferences.nodeIntegrationInSubFrames = false;
      delete webPreferences.partition;
      pendingGuestPartition = null;
      return;
    }

    // Preload de détection/remplissage des identifiants (KeePassXC).
    // Injecté ici (le main process connaît __dirname ; les preloads
    // sandboxés, eux, n'y ont pas accès).
    webPreferences.preload = path.join(__dirname, 'credentials-preload.cjs');
    // Injecter le preload AUSSI dans les iframes : beaucoup de formulaires
    // (inscription, paiement…) vivent dans un cadre — sans ça, ni le
    // remplissage identifiants ni le bouton 🎲 n'y apparaissent. Sûr : node
    // reste désactivé (+ sandbox + isolation), on ne fait qu'exécuter le preload.
    webPreferences.nodeIntegrationInSubFrames = true;

    // Appliquer le contournement X-Frame-Options à la partition du webview
    // (chaque profil utilise sa propre partition → cookies séparés)
    const partition = (params && params.partition) || 'persist:default';
    setupPartitionSession(partition);

    // Page privée : session en mémoire, rien n'en sort. Pas d'extensions (elles
    // gardent leur propre stockage sur disque et voient les pages visitées),
    // et surtout pas de cookies rendus persistants — c'est l'inverse du but.
    // (Electron refuse d'ailleurs toute extension dans une session en mémoire.)
    pendingGuestPartition = partition;
    if (isPrivatePartition(partition)) return;

    // Injecter les extensions actives dans la session du webview
    knownPartitions.add(partition);
    ensureExtensionsForPartition(partition);

    // Sessions durables : les cookies de session deviennent persistants
    // (sinon déconnexion à chaque fermeture de l'app)
    setupSessionCookiePersistence(partition);
}

// Associe un <webview> à sa partition : sans ça, un pop-up ouvert depuis
// l'app ne saurait pas dans quel « coffre à cookies » se placer.
function rememberGuestPartition(guestContents) {
  if (!guestContents || pendingGuestPartition === null) return;
  const partition = pendingGuestPartition;
  pendingGuestPartition = null;
  trackPartition(guestContents, partition);
}

function trackPartition(contents, partition) {
  if (!partition) return;
  const id = contents.id;
  guestPartitions.set(id, partition);
  contents.once('destroyed', () => guestPartitions.delete(id));
}

// Style des fenêtres secondaires, choisi dans Paramètres → Apparence :
//   'orbit'    → habillage Orbit (coins arrondis, en-tête épuré)
//   'native'   → fenêtre décorée par le système
//   'external' → navigateur par défaut
let popupStyle = 'orbit';
// Aperçu de lien : un lien ouvert « dans un nouvel onglet » (Ctrl+clic,
// clic molette, target=_blank) s'affiche d'abord PAR-DESSUS l'app, dans la
// fenêtre principale, avec le choix de ce qu'on en fait (page volante, écran
// partagé, fenêtre détachée, navigateur). Réglage poussé par l'interface.
let linkPeekEnabled = true;
// Thème/accent poussés par l'interface pour habiller les pop-ups à l'identique
let popupTheme = { theme: 'dark', accent: '#6366f1' };
const orbitPopups = new Set();
const orbitPopupRestoredBounds = new WeakMap();

ipcMain.handle('popup:setStyle', (_e, payload) => {
  if (payload && typeof payload.style === 'string') popupStyle = payload.style;
  if (payload && typeof payload.peek === 'boolean') linkPeekEnabled = payload.peek;
  if (payload && payload.theme) popupTheme.theme = payload.theme;
  if (payload && payload.accent) popupTheme.accent = payload.accent;
  return { success: true };
});

// La fenêtre appelante d'un contrôle de pop-up (fermer, réduire…)
const senderWindow = (event) => BrowserWindow.fromWebContents(event.sender);
ipcMain.handle('popup:close', (e) => {
  senderWindow(e)?.close();
  return { success: true };
});
ipcMain.handle('popup:minimize', (e) => {
  senderWindow(e)?.minimize();
  return { success: true };
});
ipcMain.handle('popup:maximize', (e) => {
  const win = senderWindow(e);
  if (!win || win.isDestroyed()) return { success: false, maximized: false };
  const restoredBounds = orbitPopupRestoredBounds.get(win);
  if (restoredBounds) {
    win.setBounds(restoredBounds);
    orbitPopupRestoredBounds.delete(win);
    return { success: true, maximized: false };
  }
  orbitPopupRestoredBounds.set(win, win.getBounds());
  win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
  return { success: true, maximized: true };
});
ipcMain.handle('popup:openExternal', (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) openInSystemBrowser(url);
  return { success: true };
});

// Redimensionnement manuel des pop-ups.
//
// Pourquoi ce détour par l'IPC plutôt que les bords natifs ? Une fenêtre
// `frame: false` + `transparent: true` ne reçoit pas de bordure de
// redimensionnement du système (c'est particulièrement net sous Linux/X11) :
// la fenêtre était donc figée à 920×720. L'habillage dessine ses propres
// poignées et nous demande les nouvelles dimensions.
ipcMain.handle('popup:getBounds', (e) => {
  const win = senderWindow(e);
  return win ? win.getBounds() : null;
});

ipcMain.handle('popup:setBounds', (e, bounds) => {
  const win = senderWindow(e);
  if (!win || win.isDestroyed() || win.isMaximized() || !bounds) return { success: false };
  const int = (v, fallback) => (Number.isFinite(v) ? Math.round(v) : fallback);
  const current = win.getBounds();
  // On borne aux minimums déclarés à la création : sans ça, un glissement
  // rapide peut produire une fenêtre de quelques pixels, impossible à rattraper.
  const [minW, minH] = win.getMinimumSize();
  win.setBounds({
    x: int(bounds.x, current.x),
    y: int(bounds.y, current.y),
    width: Math.max(minW, int(bounds.width, current.width)),
    height: Math.max(minH, int(bounds.height, current.height)),
  });
  return { success: true };
});

// Fenêtre secondaire habillée par Orbit : cadre sans décoration système, coins
// arrondis, en-tête maison, et à l'intérieur un <webview> branché sur la MÊME
// partition que l'app d'origine (sans quoi la connexion échoue).
// --- Sortie du tunnel (Tor / VPN) : l'assistant local prévient -------------
// Une app passée par Tor ou un VPN peut, sur un clic, faire ouvrir une page
// HORS du tunnel : navigateur du système, autre app, recherche Google… Le site
// verrait alors la vraie adresse IP. Avant de le faire, Orbit le dit et laisse
// choisir : rester protégé (la page s'ouvre dans Orbit, par le même tunnel),
// continuer quand même, ou annuler. Désactivable (Réglages → Confidentialité).
function tunnelOf(wc) {
  try {
    return wc && !wc.isDestroyed() ? sessionNetwork.get(wc.session) || null : null;
  } catch {
    return null;
  }
}

async function confirmTunnelExit(wc, url, what) {
  const network = tunnelOf(wc);
  if (!network || !privateNet.warningsEnabled()) return 'leave';
  const name = NETWORK_NAMES[network] || 'le VPN';
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    /* ignore */
  }
  const parent = BrowserWindow.fromWebContents(wc.hostWebContents || wc) || mainWindow;
  const { response, checkboxChecked } = await dialog.showMessageBox(parent, {
    type: 'warning',
    title: 'Vous allez sortir du tunnel',
    message: `${what} : la page s’ouvrirait hors de ${name}.`,
    detail:
      `${host || 'Le site'} verrait votre vraie adresse IP${network === 'tor' ? ', et pourrait relier cette visite à votre identité' : ''}.\n\n` +
      `« Rester protégé » ouvre la page dans une fenêtre Orbit, toujours par ${name}.`,
    buttons: ['Rester protégé', 'Continuer hors du tunnel', 'Annuler'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    checkboxLabel: 'Ne plus me prévenir (réactivable dans Réglages → Confidentialité)',
  });
  if (checkboxChecked) privateNet.setWarnings(false);
  return ['stay', 'leave', 'cancel'][response] || 'cancel';
}

// Remplace shell.openExternal pour tout ce qui part d'une page d'app.
async function openOutsideGuarded(wc, url, what) {
  if (!isWebUrl(url)) return;
  const choice = await confirmTunnelExit(wc, url, what);
  if (choice === 'leave') openInSystemBrowser(url);
  else if (choice === 'stay') createOrbitPopup(url, guestPartitions.get(wc.id));
}

function createOrbitPopup(url, partition) {
  const parentBounds = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null;
  const width = 920;
  const height = 720;
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 420,
    minHeight: 360,
    // Centrée sur la fenêtre principale : la pop-up « sort » visuellement d'Orbit
    ...(parentBounds
      ? {
          x: Math.round(parentBounds.x + (parentBounds.width - width) / 2),
          y: Math.round(parentBounds.y + (parentBounds.height - height) / 2),
        }
      : {}),
    parent: mainWindow,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // Une pop-up transparente ne doit pas peindre avant d'être habillée :
    // sans ça, un rectangle noir apparaît le temps du premier rendu.
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'popup-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      spellcheck: true,
    },
  });

  win.webContents.on('will-attach-webview', hardenWebviewAttach);
  win.webContents.on('did-attach-webview', (_event, guestContents) => {
    rememberGuestPartition(guestContents);
    // Raccourcis d'Orbit (capture Alt+Maj+S, enregistrement…) depuis la page
    // de la pop-up, comme depuis une app ou une fenêtre détachée.
    attachPageShortcuts(guestContents);
    // La page de la pop-up s'ouvre au zoom par défaut des réglages.
    attachWindowZoomPersistence(guestContents);
    // Menu contextuel natif dans la pop-up aussi (copier un lien, coller un
    // mot de passe…) — absent par défaut dans un <webview>.
    // Les pop-ups n'hébergent pas l'interface d'Orbit : menu natif.
    guestContents.on('context-menu', (event, params) => {
      event.preventDefault();
      showGuestContextMenu(guestContents, params, win);
    });
  });

  // L'UI de la pop-up elle-même n'ouvre jamais de fenêtre : tout window.open
  // venant de son <webview> repasse par le gestionnaire global.
  win.webContents.setWindowOpenHandler(openExternalHandler);

  loadOrbitFile(win, 'popup.html', [
    'popup:close', 'popup:minimize', 'popup:maximize', 'popup:openExternal', 'popup:getBounds', 'popup:setBounds',
  ], {
    query: {
      url,
      partition: partition || '',
      theme: popupTheme.theme,
      accent: popupTheme.accent,
    },
  });
  win.once('ready-to-show', () => win.show());
  orbitPopups.add(win);
  win.on('closed', () => orbitPopups.delete(win));
  return win;
}

// Popup d'une app embarquée (OAuth Google, connexion, target=_blank…) →
// s'ouvre DANS Orbit, dans une fenêtre qui PARTAGE la session du webview.
// Sans ça, la connexion partait dans le navigateur système et les cookies
// n'arrivaient jamais dans l'app → impossible de se connecter.
// Copie des automatisations de liens, poussée par le renderer à chaque
// changement. Le gestionnaire `setWindowOpenHandler` d'Electron doit répondre
// de façon SYNCHRONE : impossible d'interroger le renderer au moment du clic,
// d'où cette copie tenue à jour (même principe que les données de test).
let linkRules = [];
ipcMain.handle('rules:set', (_e, rules) => {
  linkRules = Array.isArray(rules) ? rules : [];
  return { success: true, count: linkRules.length };
});

// Un lien qu'on ouvre « à côté » (onglet), par opposition à une fenêtre que
// la page demande (`window.open(url, nom, 'width=…')` : connexion OAuth,
// paiement…), qui a besoin de son `window.opener` et garde donc son chemin.
const LINK_DISPOSITIONS = new Set(['foreground-tab', 'background-tab']);

// L'aperçu s'affiche dans la fenêtre principale : seulement pour un lien
// cliqué DANS une app de cette fenêtre (une fenêtre détachée garde ses
// pop-ups à elle).
function peekLink(guestContents, url, disposition) {
  if (!linkPeekEnabled || !LINK_DISPOSITIONS.has(disposition)) return false;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  let host = null;
  try {
    host = guestContents.hostWebContents;
  } catch {
    /* guest détruit */
  }
  if (!host || host.id !== mainWindow.webContents.id) return false;
  const partition = guestPartitions.get(guestContents.id) || 'persist:default';
  permLog(`lien ${hostOf(url)} → aperçu (depuis ${hostOf(guestContents.getURL())})`);
  mainWindow.webContents.send('link:peek', { url, partition });
  return true;
}

// Boutons de l'aperçu : « fenêtre détachée » rouvre le lien dans une pop-up
// Orbit, avec la session (partition) de l'app d'origine. La partition doit
// être l'une de celles qu'Orbit a lui-même attribuées à un <webview> : l'UI
// ne choisit pas une session arbitraire.
function isKnownPartition(partition) {
  if (typeof partition !== 'string' || !partition) return false;
  if (knownPartitions.has(partition)) return true;
  for (const p of guestPartitions.values()) if (p === partition) return true;
  return false;
}

ipcMain.handle('peek:detach', (event, { url, partition } = {}) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return { success: false };
  const target = String(url || '');
  if (!/^https?:\/\//i.test(target)) return { success: false, reason: 'bad-url' };
  createOrbitPopup(target, isKnownPartition(partition) ? partition : undefined);
  return { success: true };
});

const externalDialogs = new WeakSet();
async function confirmExternalApp(wc, url, source) {
  const scheme = callbackProtocol(url);
  if (!scheme || panicActive || !wc || wc.isDestroyed() || externalDialogs.has(wc)) return false;
  const page = wc.getURL();
  if (!isWebUrl(page)) return false;
  const origin = new URL(page).origin;
  if (source && new URL(source).origin !== origin) return false;
  if (sitePermissions.decisionFor(origin, 'openExternal') === 'deny') return false;
  const owner = owningWindow(wc);
  if (!owner || owner.isDestroyed()) return false;
  externalDialogs.add(wc);
  try {
    const name = app.getApplicationNameForProtocol(scheme + '://');
    const { response } = await dialog.showMessageBox(owner, {
      type: 'question', title: 'Orbit', buttons: ['Annuler', 'Ouvrir'], defaultId: 0, cancelId: 0,
      message: 'Continuer dans une application externe ?',
      detail: origin + ' demande à ouvrir ' + (name || 'une application') + ' (' + scheme + ':).',
    });
    return response === 1 && !panicActive && !wc.isDestroyed() && wc.getURL() === page;
  } finally {
    externalDialogs.delete(wc);
  }
}

async function externalPopup(wc, url) {
  try {
    if (await confirmExternalApp(wc, url)) await shell.openExternal(url);
  } catch {
    if (!wc.isDestroyed()) dialog.showErrorBox('Orbit', 'Impossible d’ouvrir cette application.');
  }
}

ipcMain.on('guest:link', (event, url, tab) => {
  const wc = event.sender;
  const partition = guestPartitions.get(wc.id);
  if (!partition || !isWebUrl(url) || panicActive || denyAdPopup(wc, url)) return;
  if (matchLinkRule(linkRules, url)?.action === 'block') return;
  if (!tab || tunnelOf(wc)) return createOrbitPopup(url, partition);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  showMainWindow();
  mainWindow.webContents.send('link:peek', { url, partition, tab: true });
});

function openInAppPopup(guestContents, url, disposition = 'default') {
  const from = hostOf(guestContents.getURL());
  const blank = !url || url === 'about:blank' || url === 'about:blank#blocked';

  // Fenêtre VIDE pilotée ensuite par la page qui l'ouvre — le schéma classique
  // de `const w = window.open(); w.location = …`. La refuser rendait le bouton
  // inerte, sans le moindre message. Elle doit rester une vraie fenêtre
  // Electron : l'ouvrant garde ainsi son `window.opener` et peut la piloter,
  // ce que notre habillage maison ne permet pas.
  if (blank) {
    permLog(`fenêtre vide demandée par ${from} — ouverte, pilotée par la page`);
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent: mainWindow,
        width: 920,
        height: 720,
        maximizable: true,
        fullscreenable: true,
        autoHideMenuBar: true,
        backgroundColor: '#0a0a0f',
        webPreferences: {
          session: guestContents.session,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          spellcheck: true,
          preload: path.join(__dirname, 'credentials-preload.cjs'),
        },
      },
    };
  }

  if (!(url.startsWith('http://') || url.startsWith('https://'))) {
    void externalPopup(guestContents, url);
    return { action: 'deny' };
  }

  // Pub déguisée en fenêtre : refusée par le bloqueur, avant les automatisations
  // (une règle utilisateur n'a pas à rouvrir une fenêtre qu'on vient de filtrer).
  if (denyAdPopup(guestContents, url)) return { action: 'deny' };

  // Automatisations : une règle peut décider du sort de ce lien avant tout
  // le reste (voir src/lib/rules.js).
  const rule = matchLinkRule(linkRules, url);
  // App passée par Tor / un VPN : un lien qui partirait HORS du tunnel (règle
  // « navigateur » / « autre app » / « page volante », style « externe »)
  // passe d'abord par l'assistant ; sinon la fenêtre reste dans le tunnel.
  const inTunnel = Boolean(tunnelOf(guestContents));
  // Connexion « avec Google / Facebook… » ou vraie fenêtre demandée par la
  // page : elle doit garder son `window.opener` pour renvoyer le résultat à
  // la page d'origine. Ni aperçu, ni habillage Orbit, ni navigateur externe
  // (voir src/lib/popupOpener.js) — sinon la connexion n'aboutit jamais.
  const needsOpener = popupNeedsOpener(url, disposition);
  const leaves =
    (rule && ['external', 'openInApp', 'flyPage'].includes(rule.action)) ||
    (popupStyle === 'external' && !needsOpener);
  if (inTunnel && leaves) {
    const partition = guestPartitions.get(guestContents.id);
    confirmTunnelExit(guestContents, url, 'Ce lien').then((choice) => {
      if (choice === 'stay') createOrbitPopup(url, partition);
      else if (choice === 'leave') {
        if (rule && rule.action !== 'external' && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('rules:linkRouted', { url, rule });
        } else openInSystemBrowser(url);
      }
    });
    return { action: 'deny' };
  }
  // Depuis une page privée, on ne renvoie jamais un lien vers une app ou une
  // page volante : il y retrouverait les cookies d'un compte connecté. Bloquer
  // ou ouvrir dans le navigateur, en revanche, ne trahit rien.
  const fromPrivate = isPrivatePartition(guestPartitions.get(guestContents.id));
  if (rule && !(fromPrivate && (rule.action === 'openInApp' || rule.action === 'flyPage'))) {
    if (rule.action === 'block') {
      permLog(`lien ${hostOf(url)} BLOQUÉ par la règle « ${rule.pattern} »`);
      return { action: 'deny' };
    }
    if (rule.action === 'external') {
      permLog(`lien ${hostOf(url)} → navigateur externe (règle « ${rule.pattern} »)`);
      // argus-disable-next-line — le schéma est vérifié en tête de fonction
      // (`if (!(url.startsWith('http://') || url.startsWith('https://')))` →
      // deny), une trentaine de lignes plus haut.
      openInSystemBrowser(url);
      return { action: 'deny' };
    }
    // `openInApp` et `flyPage` se jouent dans l'interface : on refuse la
    // fenêtre et on laisse le renderer faire le travail.
    if (mainWindow && !mainWindow.isDestroyed()) {
      permLog(`lien ${hostOf(url)} → ${rule.action} (règle « ${rule.pattern} »)`);
      mainWindow.webContents.send('rules:linkRouted', { url, rule });
      return { action: 'deny' };
    }
  }

  // Lien ouvert « dans un nouvel onglet » : aperçu dans Orbit d'abord.
  // L'aperçu s'ouvre dans une autre session : pas pour une app en tunnel.
  if (!needsOpener && !inTunnel && peekLink(guestContents, url, disposition)) return { action: 'deny' };

  if (needsOpener) {
    permLog(`fenêtre ${hostOf(url)} demandée par ${from} — fenêtre liée à la page (connexion)`);
  } else if (popupStyle === 'external') {
    permLog(`fenêtre ${hostOf(url)} demandée par ${from} — navigateur externe`);
    // argus-disable-next-line — même garde de schéma en tête de fonction.
    openInSystemBrowser(url);
    return { action: 'deny' };
  }

  if (!needsOpener && popupStyle === 'orbit') {
    permLog(`fenêtre ${hostOf(url)} demandée par ${from} — habillage Orbit`);
    // On refuse la fenêtre par défaut d'Electron pour construire la nôtre,
    // habillée, avec la partition de l'app d'origine.
    createOrbitPopup(url, guestPartitions.get(guestContents.id));
    return { action: 'deny' };
  }

  if (!needsOpener) permLog(`fenêtre ${hostOf(url)} demandée par ${from} — fenêtre système`);

  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      parent: mainWindow,
      width: 920,
      height: 720,
      minWidth: 480,
      minHeight: 420,
      maximizable: true,
      fullscreenable: true,
      autoHideMenuBar: true,
      backgroundColor: '#0a0a0f',
      webPreferences: {
        // Même session que l'app → mêmes cookies → connexion réussie
        session: guestContents.session,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: true,
        // Le même preload KeePassXC que les webviews : la popup de connexion
        // (ex. « Se connecter avec Google » dans Drive) est AUSSI une page de
        // formulaire — l'auto-remplissage des identifiants y fonctionne.
        preload: path.join(__dirname, 'credentials-preload.cjs'),
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Portail captif (Wi-Fi public : hôtel, aéroport, MikroTik…)
// ---------------------------------------------------------------------------
// On teste une URL « témoin » qui DOIT répondre 204 (vide). Si le réseau la
// détourne (redirection / page HTML), c'est qu'un portail exige une connexion
// → on ouvre sa page de login dans une petite fenêtre, sans quitter Orbit.
let captiveWindow = null;
let captiveWatchTimer = null;

async function detectCaptivePortal() {
  const urls = [
    'http://www.gstatic.com/generate_204',
    'http://connectivitycheck.gstatic.com/generate_204',
  ];
  for (const url of urls) {
    try {
      const res = await net.fetch(url, { redirect: 'follow', cache: 'no-store' });
      if (res.status === 204) return { portal: false };
      // Réponse inattendue (redirection suivie / page HTML) → portail captif.
      return { portal: true, url: res.url || url };
    } catch {
      // Erreur réseau → soit hors-ligne, soit URL bloquée : on tente la suivante
    }
  }
  return { portal: false, offline: true };
}

function watchCaptiveResolved() {
  clearInterval(captiveWatchTimer);
  captiveWatchTimer = setInterval(async () => {
    const r = await detectCaptivePortal();
    if (!r.portal) {
      clearInterval(captiveWatchTimer);
      captiveWatchTimer = null;
      if (captiveWindow && !captiveWindow.isDestroyed()) captiveWindow.close();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('orbit:captive', { detected: false });
      }
    }
  }, 4000);
}

function openCaptivePortalWindow(url) {
  if (captiveWindow && !captiveWindow.isDestroyed()) {
    captiveWindow.show();
    captiveWindow.focus();
    return;
  }
  captiveWindow = new BrowserWindow({
    width: 480,
    height: 660,
    parent: mainWindow || undefined,
    title: 'Connexion au réseau Wi-Fi',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      // Session dédiée non persistée : le portail ne pollue pas les sessions
      // des apps, et ses cookies éphémères disparaissent ensuite.
      partition: 'captive-portal',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  captiveWindow.loadURL(url).catch(() => {});
  captiveWindow.on('closed', () => {
    captiveWindow = null;
  });
  // Referme automatiquement dès que la connexion passe (portail validé).
  watchCaptiveResolved();
}

const minimizedFlag = () => path.join(app.getPath('userData'), 'start-minimized');
ipcMain.handle('startup:minimized', (_event, enabled) => {
  if (enabled === true) fs.writeFileSync(minimizedFlag(), '');
  else if (enabled === false) fs.rmSync(minimizedFlag(), { force: true });
});

ipcMain.handle('startup:login', (_event, enabled) => {
  const { execPath, execArgs } = systemIntegrationContext();
  if (process.platform === 'linux') {
    const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart');
    const file = path.join(dir, 'orbit.desktop');
    const entry = desktopEntry(execPath, execArgs);
    if (enabled === true) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, entry);
    } else if (enabled === false) fs.rmSync(file, { force: true });
    return fs.existsSync(file) && fs.readFileSync(file, 'utf8') === entry;
  }
  if (!app.isPackaged) throw new Error('Packaged app required');
  if (typeof enabled === 'boolean') app.setLoginItemSettings({ openAtLogin: enabled });
  return app.getLoginItemSettings().openAtLogin;
});

function createWindow(initial = false) {
  const minimized = initial && !pendingOpenLinks.length && !openLinksFromArgv(process.argv.slice(1)).length
    && fs.existsSync(minimizedFlag());
  // Restaure la taille/position de la dernière session (si toujours visible)
  const saved = loadWindowState();
  const defaultBounds = { width: 1400, height: 900 };
  const restored =
    saved && saved.width && saved.height && isBoundsVisible(saved)
      ? { width: saved.width, height: saved.height, x: saved.x, y: saved.y }
      : defaultBounds;

  // Icône de la fenêtre en nativeImage (et NON un chemin) : un chemin dans
  // app.asar n'est pas lisible par la couche X11/GTK → _NET_WM_ICON reste vide
  // et la barre des tâches n'affiche aucune icône.
  const appIcon = nativeImage.createFromPath(resourcePath('build/icon.png'));

  mainWindow = new BrowserWindow({
    ...restored,
    show: !minimized,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#0a0a0f',
    // Icône de la fenêtre (Linux/Windows)
    ...(process.platform !== 'darwin' && !appIcon.isEmpty() ? { icon: appIcon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true, // nécessaire pour afficher les apps dans la fenêtre
      spellcheck: true,
    },
  });

  // Renforce _NET_WM_ICON (barre des tâches / liste des fenêtres sous Linux)
  if (process.platform !== 'darwin' && !appIcon.isEmpty()) {
    mainWindow.setIcon(appIcon);
  }

  if (isDev) {
    loadOrbitDevPage(mainWindow, VITE_DEV_SERVER_URL);
    if (process.env.ORBIT_DEVTOOLS !== '0') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  } else {
    loadOrbitFile(mainWindow, '../dist/index.html');
  }

  // Mémorise la taille/position au redimensionnement / déplacement
  // Filet de sécurité des raccourcis globaux du studio : ils sont posés le
  // temps d'une prise et libérés par le renderer, mais un rechargement dur ne
  // laisse pas ce dernier faire son ménage. Un raccourci système qui survit à
  // ce qui l'a posé se découvre des heures plus tard, dans une autre
  // application — et on ne fait jamais le lien.
  mainWindow.webContents.on('did-start-loading', () => studio.releaseStudioKeys());
  mainWindow.on('resize', persistWindowState);
  mainWindow.on('move', persistWindowState);
  mainWindow.on('maximize', persistWindowState);
  mainWindow.on('unmaximize', persistWindowState);
  // Plein écran : prévient le renderer pour masquer barres et sidebar (F11)
  mainWindow.on('enter-full-screen', () => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('window:fullscreen-changed', true);
  });
  mainWindow.on('leave-full-screen', () => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('window:fullscreen-changed', false);
  });
  mainWindow.on('close', (e) => {
    // Fermer-vers-le-tray : on masque au lieu de quitter (sauf « Quitter » réel).
    // Filet de sécurité : on ne masque QUE si le tray existe ET est vivant.
    // Un tray cassé (échec de création, hôte SNI indisponible…) rendrait la
    // fenêtre INACCESSIBLE (aucun moyen de la rouvrir) — dans ce cas, on quitte
    // plutôt que de piéger l'utilisateur.
    const trayAlive = Boolean(tray && !tray.isDestroyed?.());
    if (!isQuitting && closeToTray && trayAlive) {
      e.preventDefault();
      mainWindow.hide();
      // Rappel des issues de secours : relancer Orbit ramène la fenêtre
      // (instance unique) et le raccourci global « afficher/masquer » marche
      // aussi quand la fenêtre est cachée.
      console.log(
        '[orbit] fenêtre masquée dans le tray — pour rouvrir : clic tray, relancer Orbit, ou raccourci global' +
          (summonAccel ? ` (${summonAccel})` : '')
      );
      if (!trayInfoShown) {
        trayInfoShown = true;
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: 'Orbit continue en arrière-plan',
              body: 'Clic sur l’icône de la barre système pour rouvrir, clic droit → Quitter.',
              icon: resourcePath('build/icon.png'),
              silent: true,
            }).show();
          }
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      const maximized = mainWindow.isMaximized();
      saveWindowState({ ...(maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()), maximized });
    }
    // Ferme les fenêtres secondaires, sinon l'app ne quitte pas (une fenêtre
    // resterait ouverte) sur Windows/Linux.
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) miniPlayerWindow.close();
    if (captiveWindow && !captiveWindow.isDestroyed()) captiveWindow.close();
    for (const popup of orbitPopups) {
      if (!popup.isDestroyed()) popup.close();
    }
    clearInterval(captiveWatchTimer);
  });

  // Rétablit le mode maximisé si la dernière session l'était
  if (minimized) {
    const win = mainWindow;
    win.once('ready-to-show', () => {
      if (win.isVisible() || panicActive) return;
      win.showInactive();
      win.minimize();
    });
  } else if (saved && saved.maximized) {
    mainWindow.once('ready-to-show', () => mainWindow.maximize());
  }

  // window.open depuis l'UI React → navigateur système
  mainWindow.webContents.setWindowOpenHandler(openExternalHandler);

  // Sécuriser les <webview> et appliquer le bypass à leur session
  mainWindow.webContents.on('will-attach-webview', hardenWebviewAttach);
  // Interface d'Orbit : boutons latéraux de la souris et défilement
  // automatique au clic molette, comme dans les pages.
  mouseGestures.attach(mainWindow.webContents, 'ui');
  // Clic droit dans l'interface : copier / coller (voir attachUiEditMenu).
  attachUiEditMenu(mainWindow.webContents);


  // Raccourcis GLOBAUX : interceptés AVANT que les apps embarquées ne les
  // voient (before-input-event) → Alt+K, Alt+Page… ouvrent Orbit même quand
  // le focus est dans Gmail/Slack, et les apps gardent leurs raccourcis Ctrl.
  mainWindow.webContents.on('did-attach-webview', (_event, guestContents) => {
    // La partition vient d'être calculée dans hardenWebviewAttach (les deux
    // événements se suivent immédiatement pour un même webview).
    rememberGuestPartition(guestContents);

    // Page d'une app d'extension : elle reste chez elle. Un lien web s'ouvre
    // dans Orbit au lieu de remplacer l'app (et de garder son pont).
    const keepExtensionPage = (event) => {
      const current = guestContents.getURL();
      if (!extensionApps.isAppPage(current)) return;
      if (extensionIdFromUrl(event.url) === extensionIdFromUrl(current)) return;
      event.preventDefault();
      if (isWebUrl(event.url)) openUrlInOrbitWindow(event.url);
    };
    guestContents.on('will-navigate', keepExtensionPage);
    guestContents.on('will-redirect', (event) => {
      if (event.isMainFrame) keepExtensionPage(event);
    });

    // Diagnostic : UA réellement reçue par chaque webview. Tout écart avec
    // l'UA Chrome authentique casse WhatsApp (« Chrome 100 ou version
    // ultérieure ») ou la connexion Google.
    guestContents.on('did-navigate', () => {
      const ua = guestContents.getUserAgent() || '';
      if (ua !== CHROME_UA) {
        console.log('[orbit] ⚠️ UA inattendue →', guestContents.getURL().slice(0, 60), '|', ua.slice(0, 110));
      }
    });

    attachPageShortcuts(guestContents);

    // Réinitialise les stats de blocage au début de chaque chargement de page.
    guestContents.on('did-start-loading', () => {
      adblock.clearBlockedStats(guestContents.id);
      // Les échecs de média de la page précédente n'expliquent pas celle-ci.
      mediaFailures.clear(guestContents.id);
    });

    // Le filtrage cosmétique n'est plus injecté ici : le preload de frame de
    // l'adblock (voir adblock.attachSession) s'en charge AVANT l'exécution des
    // scripts de la page, suit les mutations du DOM et injecte les scriptlets.
    // Un simple insertCSS au dom-ready laissait passer les pubs fabriquées
    // après le chargement.
    // Menu contextuel natif (clic droit) : copier/enregistrer une image,
    // ouvrir/copier/télécharger un lien, rechercher la sélection, couper/
    // coller dans un champ, précédent/suivant/recharger. Absent par défaut
    // dans un <webview> → on le construit et on l'affiche nous-mêmes.
    guestContents.on('context-menu', (event, params) => {
      event.preventDefault();
      // Electron ne détecte pas toujours le type 'password' (Shadow DOM,
      // composants custom). On fait un probe JS rapide quand le champ est
      // éditable mais que inputFieldType n'est pas 'password'.
      if (params.isEditable && params.inputFieldType !== 'password') {
        const cx = params.x, cy = params.y;
        guestContents
          .executeJavaScript(
            `(() => {\n              try {\n                const el = document.elementFromPoint(${cx}, ${cy});\n                if (!el) return null;\n                // Light DOM direct\n                if (el.matches && el.matches('input[type="password"]')) return 'p';\n                // Shadow DOM ouvert : chercher dans le shadowRoot\n                if (el.shadowRoot) {\n                  if (el.shadowRoot.querySelector('input[type="password"]')) return 'p';\n                }\n                // Remonter les hosts Shadow DOM\n                let node = el;\n                for (let i = 0; i < 10 && node; i++) {\n                  const root = node.getRootNode ? node.getRootNode() : null;\n                  if (root && root !== document && root.host) {\n                    const h = root.host;\n                    if (h.matches && h.matches('input[type="password"]')) return 'p';\n                    if (h.shadowRoot && h.shadowRoot.querySelector('input[type="password"]')) return 'p';\n                    node = root.host;\n                  } else break;\n                }\n              } catch(e) {}\n              return null;\n            })()`,
            true
          )
          .then((r) => {
            if (r === 'p') params.inputFieldType = 'password';
            showGuestContextMenu(guestContents, params, mainWindow);
          })
          .catch(() => showGuestContextMenu(guestContents, params, mainWindow));
      } else {
        showGuestContextMenu(guestContents, params, mainWindow);
      }
    });
    guestContents.once('destroyed', () => {
      lastContextParams.delete(guestContents.id);
      forgetDialogState(guestContents.id);
    });
    // « Ne plus afficher de dialogues » ne vaut que pour la page en cours :
    // une nouvelle navigation repart d'une ardoise vierge, comme dans Chrome.
    guestContents.on('did-navigate', () => forgetDialogState(guestContents.id));

  });
}

// ---------------------------------------------------------------------------
// IPC — Lecture vocale (moteur système / Piper)
// ---------------------------------------------------------------------------
// Réservé à l'interface : installer Piper télécharge et rend exécutable un
// binaire, ce n'est pas une action qu'une page embarquée doit pouvoir demander.
handleFromUi('tts:setPrefs', (_e, { engine, voiceId, pages, rate, elevenVoiceId, elevenModelId } = {}) => {
  const validEngines = ['system', 'local', 'piper', 'mms-tts', 'elevenlabs'];
  const id = (value) => (/^[\w-]{1,80}$/.test(String(value || '')) ? String(value) : '');
  let chosenEngine = validEngines.includes(engine) ? engine : 'system';
  let ref = /^[A-Za-z0-9][\w.-]{0,119}(?:#\d{1,4})?$/.test(String(voiceId || '')) ? String(voiceId) : '';
  // Réglage d'avant : « MMS-TTS malgache » = l'ancien modèle, toujours lisible.
  if (chosenEngine === 'mms-tts') {
    chosenEngine = 'local';
    ref = 'mms-mlg-legacy';
  }
  if (chosenEngine === 'piper') chosenEngine = 'local';
  ttsPrefs = {
    engine: chosenEngine,
    voiceId: ref,
    pages: pages !== false,
    rate: Math.min(2, Math.max(0.5, Number(rate) || 1)),
    elevenVoiceId: id(elevenVoiceId),
    elevenModelId: id(elevenModelId),
  };
  localVoiceInfo = { name: '', lang: '' };
  // Nom et langue de la voix (pour les sites) : seulement si une voix locale
  // est choisie — sinon le module des voix n'est même pas chargé.
  if (isLocalVoice()) {
    loadVoices()
      .then((voices) => {
        const v = voices.modelOf(ref);
        if (v) localVoiceInfo = { name: v.model.speakerNames?.[v.speaker] ? `${v.model.name} · ${v.model.speakerNames[v.speaker]}` : v.model.name, lang: v.model.lang };
      })
      .catch(() => {});
  }
  return { success: true };
});

// Voix installée, sans ses chemins (l'interface n'en a pas besoin).
const publicModel = ({ files: _f, dir: _d, onnx: _o, ...rest }) => rest;

// État affiché dans les réglages. Ne déclenche AUCUN téléchargement.
handleFromUi('tts:state', async () => {
  const system = { engine: tts.detectEngine(), hint: tts.missingEngineHint() };
  let piper = { installed: false, voices: [], catalog: [] };
  let voices = [];
  try {
    piper = (await loadPiper()).getState();
  } catch (err) {
    console.error('[orbit] état piper indisponible:', err.message);
  }
  try {
    voices = (await loadVoices()).installedModels().map(publicModel);
  } catch (err) {
    console.error('[orbit] voix locales indisponibles:', err.message);
  }
  // ElevenLabs : aucun appel réseau tant qu'aucune clé n'est enregistrée.
  let eleven = { configured: false, voices: [], models: [], usage: null };
  try {
    eleven = await (await loadEleven()).getState();
  } catch (err) {
    console.error('[orbit] état elevenlabs indisponible:', err.message);
  }
  return { success: true, system, piper, voices, eleven, prefs: ttsPrefs };
});

// Clé ElevenLabs : vérifiée auprès d'ElevenLabs puis chiffrée (trousseau du
// système). L'interface ne la relit jamais.
handleFromUi('tts:elevenSetKey', async (_e, { key } = {}) => (await loadEleven()).setKey(key));
handleFromUi('tts:elevenClearKey', async () => (await loadEleven()).clearKey());

// Progression envoyée à l'interface pendant les téléchargements (26 Mo pour le
// moteur, 28 à 120 Mo par voix : sans jauge, l'utilisateur croit à un blocage).
const ttsProgress = (payload) => pipeAudioToUi('orbit:tts-progress', payload);
const ttsFail = (err) => ({ success: false, error: String(err?.message || err) });

handleFromUi('tts:installEngine', async () => {
  try {
    const piper = await loadPiper();
    await piper.install(ttsProgress);
    return { success: true };
  } catch (err) {
    return ttsFail(err);
  }
});
handleFromUi('tts:uninstall', async () => (await loadPiper()).uninstall());

// Catalogue des voix (Hugging Face, en cache). `refresh` : relu au plus une
// fois par jour, ou tout de suite avec `force`.
handleFromUi('tts:catalog', async () => {
  try {
    return { success: true, ...(await loadVoices()).catalog() };
  } catch (err) {
    return ttsFail(err);
  }
});
handleFromUi('tts:refreshCatalog', async (_e, { force } = {}) => {
  try {
    const res = await (await loadVoices()).refresh({ force: force === true });
    return { success: true, ...res };
  } catch (err) {
    return ttsFail(err);
  }
});
handleFromUi('tts:addRepo', async (_e, { repo } = {}) => {
  try {
    return { success: true, ...(await (await loadVoices()).addRepo(repo)) };
  } catch (err) {
    return ttsFail(err);
  }
});
// Une voix du catalogue (et le moteur Piper s'il manque).
handleFromUi('tts:installVoice', async (_e, { id } = {}) => {
  try {
    return await (await loadVoices()).install(String(id || ''), ttsProgress);
  } catch (err) {
    return ttsFail(err);
  }
});
handleFromUi('tts:removeVoice', async (_e, { id } = {}) => {
  try {
    const voices = await loadVoices();
    if (String(ttsPrefs.voiceId).split('#')[0] === id) stopSpeaking();
    return voices.remove(String(id || ''));
  } catch (err) {
    return ttsFail(err);
  }
});
// Extrait d'une voix pas encore téléchargée (fichier d'exemple du dépôt).
handleFromUi('tts:sample', async (_e, { id } = {}) => {
  try {
    const url = await (await loadVoices()).sample(String(id || ''));
    return url ? { success: true, url } : { success: false, error: 'no-sample' };
  } catch (err) {
    return ttsFail(err);
  }
});
// Essai d'une voix installée précise, sans changer les réglages.
handleFromUi('tts:tryVoice', async (_e, { ref, text } = {}) => {
  try {
    const voices = await loadVoices();
    const v = voices.modelOf(String(ref || ''));
    if (!v) return { success: false, error: 'voice-missing' };
    const entry = beginSpeech({ frame: null, id: 0, timer: null });
    const res = await voices.speak(String(text || '').slice(0, 400) || 'Bonjour.', { ref, rate: ttsPrefs.rate, ...playbackTracker(entry) });
    if (!res?.success) endSpeech('error', entry);
    return res;
  } catch (err) {
    return ttsFail(err);
  }
});

// ---------------------------------------------------------------------------
// IPC — Stockage : où Orbit range ses fichiers, et changer ces dossiers
// ---------------------------------------------------------------------------
// Apps d'extension connues : actives, ou ayant laissé des données.
function extensionStorageEntries() {
  const titles = new Map(extensionApps.list().map((a) => [a.id, a.title]));
  try {
    for (const name of fs.readdirSync(path.join(app.getPath('userData'), 'extension-data'))) {
      if (!titles.has(name)) titles.set(name, name);
    }
  } catch {
    /* aucune donnée d'extension */
  }
  return titles;
}

handleFromUi('storage:list', () => {
  const titles = extensionStorageEntries();
  const locations = storage.listLocations({ extensionIds: [...titles.keys()] }).map((loc) => ({
    ...loc,
    title: storage.isExtensionLocation(loc.id) ? titles.get(loc.id.slice('extension:'.length)) || '' : '',
  }));
  return { success: true, userData: app.getPath('userData'), locations };
});

const storageIdOk = (id) => storage.LOCATIONS.some((l) => l.id === id) || storage.isExtensionLocation(id);

handleFromUi('storage:size', async (_e, { id } = {}) => {
  if (id === 'userData') return { success: true, ...(await storage.folderSize(app.getPath('userData'), { limit: 400_000 })) };
  if (!storageIdOk(id)) return { success: false, error: 'unknown-location' };
  return { success: true, ...(await storage.folderSize(storage.storageDir(id))) };
});

handleFromUi('storage:open', async (_e, { id } = {}) => {
  const dir = id === 'userData' ? app.getPath('userData') : storageIdOk(id) ? storage.storageDir(id) : '';
  if (!dir) return { success: false, error: 'unknown-location' };
  if (!fs.existsSync(dir)) return { success: false, error: 'missing' };
  const error = await shell.openPath(dir);
  return error ? { success: false, error } : { success: true };
});

handleFromUi('storage:pick', async (_e, { id } = {}) => {
  if (!storageIdOk(id)) return { success: false, error: 'unknown-location' };
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisir le dossier',
    defaultPath: storage.storageDir(id),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return { success: false, error: 'cancelled' };
  const check = storage.checkTarget(id, res.filePaths[0]);
  return check.ok ? { success: true, dir: check.dir } : { success: false, error: check.error };
});

// Rien ne doit écrire ni lire dans le dossier pendant qu'il change : on coupe
// la voix en cours (Piper / MMS lisent leurs fichiers à chaque phrase).
handleFromUi('storage:set', async (_e, { id, dir, move } = {}) => {
  if (!storageIdOk(id)) return { success: false, error: 'unknown-location' };
  stopSpeaking();
  return storage.setLocation(id, String(dir || ''), { move: move !== false });
});

handleFromUi('storage:reset', async (_e, { id, move } = {}) => {
  if (!storageIdOk(id)) return { success: false, error: 'unknown-location' };
  stopSpeaking();
  return storage.resetLocation(id, { move: move !== false });
});

// Essai de voix depuis les réglages, sans passer par une page.
handleFromUi('tts:preview', async (_e, { text } = {}) => {
  const sample = String(text || 'Bonjour, voici un aperçu de cette voix.');
  return speakText(null, sample);
});

// Lecture d'un texte fourni par l'interface (mode lecture).
handleFromUi('tts:speak', async (_e, { text } = {}) => {
  const value = String(text || '').slice(0, 100000).trim();
  if (!value) return { success: false, error: 'empty' };
  return speakText(null, value);
});

handleFromUi('tts:stop', () => {
  stopSpeaking();
  return { success: true };
});

// ---------------------------------------------------------------------------
// Menu contextuel dessiné par l'interface (au lieu du menu natif)
// ---------------------------------------------------------------------------
// Un Menu natif Electron ne se met pas en forme : impossible d'y placer une
// rangée d'icônes, des sections, ou le style d'Orbit. On envoie donc la
// description du clic à l'interface, qui dessine le menu en HTML — et on garde
// le menu natif en repli (réglage, ou fenêtre sans interface Orbit, ou erreur).
//
// SÉCURITÉ : les URL ne font PAS l'aller-retour. L'interface ne renvoie que le
// nom d'une action ; le processus principal relit les paramètres qu'il a lui-
// même mémorisés. Une interface compromise ne peut donc pas faire ouvrir une
// adresse de son choix — c'est le même raisonnement que pour `credentials:*`.
const lastContextParams = new Map(); // webContentsId -> params

let useCustomContextMenu = true;
ipcMain.handle('ctx:setMode', (_e, { custom } = {}) => {
  useCustomContextMenu = custom !== false;
  return { success: true };
});

// Texte affichable : une sélection peut peser plusieurs mégaoctets, l'interface
// n'a besoin que d'un aperçu pour composer ses libellés.
const preview = (text, max = 60) => {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  return t.length > max ? t.slice(0, max) + '…' : t;
};

function contextMenuState(wc, params) {
  const nav = wc.navigationHistory;
  const selection = String(params.selectionText || '').trim();
  return {
    wcId: wc.id,
    x: params.x,
    y: params.y,
    hostZoom: mainWindow.webContents.getZoomFactor() || 1,
    isEditable: Boolean(params.isEditable),
    canCopy: Boolean(params.editFlags?.canCopy),
    canCut: Boolean(params.editFlags?.canCut),
    canPaste: Boolean(params.editFlags?.canPaste),
    hasSelection: selection.length > 0,
    canProofread:
      Boolean(params.isEditable) &&
      params.inputFieldType !== 'password' &&
      Boolean(String(params.selectionText || '').trim()),
    selectionPreview: preview(selection, 40),
    hasLink: Boolean(params.linkURL),
    linkPreview: preview(params.linkURL, 50),
    hasImage: Boolean(params.hasImageContents),
    isVideo: params.mediaType === 'video',
    misspelled: params.misspelledWord || '',
    suggestions: (params.dictionarySuggestions || []).slice(0, 5),
    canBack: nav?.canGoBack ? nav.canGoBack() : wc.canGoBack?.() || false,
    canFwd: nav?.canGoForward ? nav.canGoForward() : wc.canGoForward?.() || false,
    translateTarget: translateConfig.target || 'fr',
    speaking: speakingNow(),
    isDev,
    isPasswordField: params.inputFieldType === 'password',
  };
}

async function captureProofreadSelection(wc, params) {
  const expected = String(params.selectionText || '');
  if (!expected || expected.length > 20000) return null;

  const frame = wc.focusedFrame;
  if (!frame || frame.isDestroyed()) return null;

  const token = crypto.randomUUID();
  const bookmarkKey = `__orbitProofreadSelection_${token}`;
  try {
    const captured = await frame.executeJavaScript(`(() => {
      const expected = ${JSON.stringify(expected)};
      const token = ${JSON.stringify(token)};
      const bookmarkKey = ${JSON.stringify(bookmarkKey)};
      const active = document.activeElement;
      if (
        active &&
        (active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLInputElement && ['text', 'search', 'url', 'tel'].includes(active.type))) &&
        Number.isInteger(active.selectionStart) &&
        Number.isInteger(active.selectionEnd) &&
        active.selectionEnd > active.selectionStart
      ) {
        const start = active.selectionStart;
        const end = active.selectionEnd;
        if (String(active.value || '').slice(start, end) !== expected) return false;
        window[bookmarkKey] = {
          token,
          kind: 'input',
          element: active,
          value: String(active.value || ''),
          start,
          end,
        };
        return true;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.toString() !== expected) return false;
      let element = selection.getRangeAt(0).commonAncestorContainer;
      if (element.nodeType !== Node.ELEMENT_NODE) element = element.parentElement;
      while (element && !element.isContentEditable) element = element.parentElement;
      if (!element) return false;
      window[bookmarkKey] = {
        token,
        kind: 'contenteditable',
        element,
        range: selection.getRangeAt(0).cloneRange(),
      };
      return true;
    })()`);
    return captured ? { frame, token } : null;
  } catch (error) {
    console.error('[orbit] mémorisation de la sélection pour la relecture échouée:', error);
    return null;
  }
}

async function openActiveEditorCorrection(wc, action) {
  if (wc.isDestroyed()) return;
  // Même règle que pour un clic droit : le panneau s'ouvre près de la page qui
  // a demandé la relecture (fenêtre principale ou fenêtre sœur détachée).
  const target = uiWindowFor(wc, action === 'proofread-editor' ? 'proofread' : 'assistant');
  if (!target) return;
  const reportMissingEditor = () => {
    if (action === 'proofread-editor') {
      sendToUi(target, 'orbit:proofreader:open', {
        wcId: wc.id,
        error: 'selection-capture-failed',
      });
    } else {
      sendToUi(target, 'orbit:assistant:selection', {
        wcId: wc.id,
        text: '',
        editable: true,
        error: 'no-editable-context',
      });
    }
  };
  let frame;
  try {
    frame = wc.focusedFrame;
  } catch (error) {
    console.error('[orbit] détection du champ actif échouée:', error);
    reportMissingEditor();
    return;
  }
  if (!frame || frame.isDestroyed()) {
    reportMissingEditor();
    return;
  }

  const token = crypto.randomUUID();
  const bookmarkKey = `__orbitProofreadSelection_${token}`;
  let captured;
  try {
    captured = await frame.executeJavaScript(`(() => {
      const token = ${JSON.stringify(token)};
      const bookmarkKey = ${JSON.stringify(bookmarkKey)};
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      const isTextInput = active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLInputElement &&
          ['text', 'search', 'url', 'tel'].includes(active.type));

      if (active instanceof HTMLInputElement && active.type === 'password') {
        return { error: 'no-editable-context' };
      }
      if (isTextInput) {
        const value = String(active.value || '');
        if (!value.trim()) return { error: 'no-editable-context' };
        const selectionStart = active.selectionStart ?? 0;
        const selectionEnd = active.selectionEnd ?? 0;
        const hasSelection = selectionEnd > selectionStart;
        const start = hasSelection ? selectionStart : 0;
        const end = hasSelection ? selectionEnd : value.length;
        window[bookmarkKey] = {
          token,
          kind: 'input',
          element: active,
          value,
          start,
          end,
        };
        active.setSelectionRange(start, end);
        return { text: value };
      }

      let editor = active;
      while (editor && !editor.isContentEditable) {
        editor = editor.parentElement || editor.getRootNode()?.host || null;
      }
      if (!editor) return { error: 'no-editable-context' };
      const selection = window.getSelection();
      if (!selection) return { error: 'no-editable-context' };
      const hasSelection =
        !selection.isCollapsed &&
        editor.contains(selection.getRangeAt(0).commonAncestorContainer);
      const range = hasSelection
        ? selection.getRangeAt(0).cloneRange()
        : document.createRange();
      if (!hasSelection) range.selectNodeContents(editor);
      const text = range.toString();
      if (!text.trim()) return { error: 'no-editable-context' };
      window[bookmarkKey] = {
        token,
        kind: 'contenteditable',
        element: editor,
        range: range.cloneRange(),
      };
      selection.removeAllRanges();
      selection.addRange(range);
      return { text };
    })()`);
  } catch (error) {
    console.error('[orbit] lecture du champ actif pour relecture échouée:', error);
    reportMissingEditor();
    return;
  }

  if (captured?.error || typeof captured?.text !== 'string') {
    reportMissingEditor();
    await frame.executeJavaScript(`delete window[${JSON.stringify(bookmarkKey)}]`).catch(() => {});
    return;
  }

  const params = {
    isEditable: true,
    inputFieldType: '',
    selectionText: captured.text,
    pageURL: wc.getURL(),
    proofreadBookmark: { frame, token },
  };
  lastContextParams.set(wc.id, params);

  if (action === 'proofread-editor') {
    requestProofread(wc, params);
  } else {
    requestAssistantSelection(wc, params);
  }
}

// Boutons « précédent / suivant » de la souris et défilement automatique au
// clic molette : voir electron/mouse-gestures.js (script injecté dans la page).
function attachMouseNavigation(contents) {
  mouseGestures.attach(contents, 'page');
}

// Zoom d'une page : mêmes bornes que dans Orbit (0.5 → 3, pas de 0.1).
function clampPageZoom(factor) {
  const value = Number(factor);
  if (!Number.isFinite(value)) return 1;
  return Math.min(3, Math.max(0.5, Math.round(value * 100) / 100));
}

// Fenêtre (BrowserWindow) qui héberge ce webContents (null sinon).
//
// C'est la seule façon fiable de reconnaître une fenêtre détachée, une pop-up
// modale ou une capture épinglée : elles ne sont pas des <webview>, et une
// pop-up n'était enregistrée nulle part — la capture la refusait donc comme
// « page inconnue » alors que c'est bien une fenêtre d'Orbit.
function orbitWindowFor(wc) {
  if (!wc || wc.isDestroyed?.()) return null;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents === wc) return win;
  }
  return null;
}

// Pop-up d'Orbit (vue d'URL, voir createOrbitPopup) dont la page est ce
// <webview> — ou null. La pop-up affiche `popup.html` : c'est sa PAGE qu'on
// capture, pas son habillage.
function orbitPopupForGuest(wc) {
  if (!wc || wc.isDestroyed?.() || wc.getType() !== 'webview') return null;
  const host = wc.hostWebContents;
  if (!host) return null;
  for (const win of orbitPopups) {
    if (!win.isDestroyed() && win.webContents.id === host.id) return win;
  }
  return null;
}

function popupGuestOf(win) {
  return (
    webContents
      .getAllWebContents()
      .find((w) => !w.isDestroyed() && w.getType() === 'webview' && w.hostWebContents?.id === win.webContents.id) || null
  );
}

// App de la fenêtre détachée qui héberge ce webContents (null sinon).
function detachedAppIdForWc(wcId) {
  for (const [appId, win] of detachedWindows) {
    if (!win.isDestroyed() && win.webContents.id === wcId) return appId;
  }
  return null;
}

// Zoom de chaque fenêtre sans interface Orbit. Chromium remet le zoom à 100 %
// à CHAQUE navigation : sans cette mémoire, régler le zoom puis cliquer un
// lien (ou changer de section) ramenait la page à sa taille d'origine. On
// garde donc la valeur le temps de la fenêtre — c'est ce que fait un
// navigateur — et on la réapplique à chaque chargement.
const windowZoomFactors = new Map(); // webContents.id → facteur de zoom

// Zoom par défaut des réglages (Réglages → Navigation), poussé par
// l'interface au démarrage et à chaque changement (`zoom:setDefault`).
// S'applique à toute fenêtre de page qui n'a pas son propre zoom : pop-ups,
// fenêtres ouvertes par une page, aperçus.
let defaultPageZoom = 1;

ipcMain.on('zoom:setDefault', (_event, factor) => {
  defaultPageZoom = clampPageZoom(factor);
});

function windowZoomFor(contents) {
  const factor = contents ? windowZoomFactors.get(contents.id) : undefined;
  return Number.isFinite(factor) ? factor : defaultPageZoom;
}

// webContents dont le zoom est tenu ici (fenêtres détachées, pop-ups…).
const zoomTrackedContents = new Set();

function attachWindowZoomPersistence(contents) {
  if (!contents) return;
  const wcId = contents.id;
  zoomTrackedContents.add(wcId);
  contents.once('destroyed', () => {
    windowZoomFactors.delete(wcId);
    zoomTrackedContents.delete(wcId);
  });
  const reapply = () => {
    const factor = windowZoomFor(contents);
    try {
      // Déjà au bon zoom : rien à faire (évite un re-rendu à chaque navigation).
      if (Math.abs(contents.getZoomFactor() - factor) < 0.001) return;
      contents.setZoomFactor(factor);
    } catch {
      /* fenêtre fermée pendant le chargement */
    }
  };
  contents.on('did-navigate', reapply);
  contents.on('did-navigate-in-page', reapply);
  contents.on('dom-ready', reapply);
  contents.on('did-finish-load', reapply);
}

// Affiche le palier de zoom dans la page elle-même (ces fenêtres n'ont ni
// barre d'outils ni pourcentage visible) : un petit badge qui s'efface.
function showWindowZoom(contents, factor) {
  try {
    contents.send('orbit-window:zoom', { factor });
  } catch {
    /* page en cours de destruction */
  }
}

// Applique un zoom à une fenêtre dont la page n'est pas un <webview> géré par
// l'interface, et prévient celle-ci pour que la valeur soit mémorisée sur
// l'app (boutons de la barre cohérents, zoom retrouvé au redémarrage).
function applyWindowZoom(contents, factor) {
  const zoom = clampPageZoom(factor);
  try {
    contents.setZoomFactor(zoom);
  } catch {
    return;
  }
  windowZoomFactors.set(contents.id, zoom);
  showWindowZoom(contents, zoom);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const appId = detachedAppIdForWc(contents.id);
  mainWindow.webContents.send('orbit:guest-zoom', {
    wcId: contents.id,
    factor: zoom,
    ...(appId ? { appId } : {}),
  });
}

// Clic droit dans l'interface d'Orbit (fenêtre principale, fenêtres-panneaux).
// Sans gestionnaire, Electron n'affiche RIEN : une réponse de l'assistant, un
// message ou un champ ne se copiaient qu'en connaissant Ctrl+C. On propose les
// gestes d'édition — et seulement eux, seulement quand ils servent (texte
// sélectionné, ou champ de saisie). Les menus propres à l'interface (apps,
// pages volantes…) appellent preventDefault : ils ne passent pas par ici.
const uiEditMenuAttached = new WeakSet();
function attachUiEditMenu(contents) {
  if (!contents || uiEditMenuAttached.has(contents)) return;
  uiEditMenuAttached.add(contents);
  contents.on('context-menu', (_event, params) => {
    const hasSelection = Boolean(params.selectionText && params.selectionText.trim());
    const editable = Boolean(params.isEditable);
    if (!hasSelection && !editable) return;
    const flags = params.editFlags || {};
    const template = [];
    if (editable) template.push({ label: 'Couper', role: 'cut', enabled: flags.canCut !== false && hasSelection });
    template.push({ label: 'Copier', role: 'copy', enabled: hasSelection });
    if (editable) template.push({ label: 'Coller', role: 'paste', enabled: flags.canPaste !== false });
    template.push({ type: 'separator' }, { label: 'Tout sélectionner', role: 'selectAll' });
    const win = BrowserWindow.fromWebContents(contents);
    Menu.buildFromTemplate(template).popup(win ? { window: win } : undefined);
  });
}

// Raccourcis d'une fenêtre SANS habitacle Orbit (fenêtre détachée, pop-up).
// Ces fenêtres n'ont ni barre d'outils ni menu d'application : sans ça, une
// page au zoom illisible ou une page bloquée n'offre aucune issue. On
// reproduit donc les gestes d'un navigateur.
const windowShortcutsAttached = new WeakSet();
function attachWindowShortcuts(contents) {
  if (!contents || windowShortcutsAttached.has(contents)) return;
  windowShortcutsAttached.add(contents);
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    const key = String(input.key || '');
    const lower = key.toLowerCase();
    const code = String(input.code || '');

    if (mod) {
      // Ctrl/Cmd + « + » : le clavier envoie « = » sans Maj et « + » avec.
      if (key === '+' || key === '=' || code === 'NumpadAdd') {
        event.preventDefault();
        applyWindowZoom(contents, contents.getZoomFactor() + 0.1);
        return;
      }
      if (key === '-' || key === '_' || code === 'NumpadSubtract') {
        event.preventDefault();
        applyWindowZoom(contents, contents.getZoomFactor() - 0.1);
        return;
      }
      if (key === '0' || code === 'Numpad0') {
        event.preventDefault();
        applyWindowZoom(contents, 1);
        return;
      }
      if (lower === 'r') {
        event.preventDefault();
        if (input.shift) contents.reloadIgnoringCache();
        else contents.reload();
        return;
      }      // Fenêtre détachée : Ctrl/⌘+W la ferme, comme un onglet de navigateur
      // (le menu d'application n'a plus de « Fermer » : voir installAppMenu).
      if (lower === 'w' && !input.shift && !input.alt) {
        event.preventDefault();
        const win = BrowserWindow.fromWebContents(contents);
        if (win && win !== mainWindow && !win.isDestroyed()) win.close();
        return;
      }
    }
    if (key === 'F5') {
      event.preventDefault();
      if (input.shift) contents.reloadIgnoringCache();
      else contents.reload();
      return;
    }
    // Historique au clavier, comme dans un navigateur (Alt + flèches).
    if (input.alt && (lower === 'arrowleft' || lower === 'arrowright')) {
      try {
        const nav = contents.navigationHistory;
        event.preventDefault();
        if (lower === 'arrowleft') nav?.goBack?.();
        else nav?.goForward?.();
      } catch {
        /* page en cours de destruction */
      }
    }
  });
}

// Clic droit dans une fenêtre sans interface Orbit : menu natif (copier,
// coller, lien, précédent/suivant, recharger, zoom).
const windowContextMenuAttached = new WeakSet();
function attachWindowContextMenu(contents, ownerWindow) {
  if (!contents || windowContextMenuAttached.has(contents)) return;
  windowContextMenuAttached.add(contents);
  contents.on('context-menu', (event, params) => {
    event.preventDefault();
    showGuestContextMenu(contents, params, ownerWindow);
  });
}

// Sélecteur au clavier ouvert dans l'interface : les touches qui le pilotent
// sont détournées des pages (sinon Entrée validerait un formulaire, Échap
// fermerait une boîte de dialogue du site).
let switcherOpen = false;
ipcMain.on('switcher:setOpen', (event, open) => {
  if (!fromOrbitUi(event)) return;
  switcherOpen = Boolean(open);
});
const SWITCHER_KEYS = {
  Enter: 'switcher-commit',
  Escape: 'switcher-cancel',
  ArrowRight: 'switcher-next',
  ArrowDown: 'switcher-next',
  ArrowLeft: 'switcher-prev',
  ArrowUp: 'switcher-prev',
};

function switcherInput(event, input) {
  if (!switcherOpen || !mainWindow || mainWindow.isDestroyed()) return false;
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Alt';
  let op = null;
  if (input.type === 'keyUp' && input.key === modifier) op = 'switcher-commit';
  else if (input.type === 'keyDown') {
    op = input.key === 'Tab' ? (input.shift ? 'switcher-prev' : 'switcher-next') : SWITCHER_KEYS[input.key] || null;
    if (op) event.preventDefault();
  }
  if (!op) return false;
  mainWindow.webContents.send('orbit:shortcut', op);
  return true;
}

function attachPageShortcuts(contents) {
  attachMouseNavigation(contents);
  contents.on('before-input-event', (event, input) => {
    if (switcherInput(event, input)) return;
    const action = matchShortcutInput(input, assistantChatShortcutKey);
    if (!action) return;
    // Alt+<lettre> d'une app d'extension : seulement si une app le réclame,
    // sinon la page garde sa touche.
    if (action.startsWith('app-key:') && !extensionApps.commandForKey(action.slice(8))) return;

    event.preventDefault();
    if (action === 'proofread-editor' || action === 'assistant-editor') {
      openActiveEditorCorrection(contents, action).catch((error) => {
        console.error('[orbit] ouverture de la relecture du champ actif échouée:', error);
      });
      return;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      // La capture se choisit DANS la fenêtre principale : sans la ramener
      // devant, un raccourci pressé depuis une fenêtre détachée ouvrait le
      // sélecteur derrière elle — donc « rien ne se passait ».
      if (action === 'screenshot') {
        if (mainWindow.isMinimized()) mainWindow.restore();
        // Depuis une pop-up (vue d'URL) : fenêtre ENFANT de la principale,
        // elle resterait au-dessus et cacherait le sélecteur. On l'écarte ;
        // elle revient pour être capturée, ou à la fermeture du sélecteur.
        const popup = orbitPopupForGuest(contents);
        if (popup) {
          setPopupAside(popup);
        }
        mainWindow.show();
        mainWindow.focus();
      }
      mainWindow.webContents.send('orbit:shortcut', action, { wcId: contents.id });
    }
  });
}

// Lecture des items de menu contextuel proposés par les extensions installées
// (content scripts). Protocole via le DOM — PAS window.__orbitCtx : les content
// scripts tournent dans un « monde isolé » avec leur propre JS, invisible depuis
// le main process. Le DOM, lui, est partagé. Le content script enregistre ses
// items dans data-orbit-ctx (JSON) quand il reçoit 'orbit:ctx-refresh', et
// exécute l'action demandée quand il reçoit 'orbit:ctx-action'.
async function readPageCtxItems(wc) {
  try {
    // Vider puis demander aux content scripts de se réenregistrer (synchrone :
    // les listeners DOM tournent pendant le dispatch).
    await wc.executeJavaScript(
      `(() => { try {
        document.documentElement.setAttribute('data-orbit-ctx', '[]');
        document.documentElement.dispatchEvent(new CustomEvent('orbit:ctx-refresh'));
      } catch (e) {} })()`
    );
    const raw = await wc.executeJavaScript(
      `(() => { try { return document.documentElement.getAttribute('data-orbit-ctx') || '[]'; } catch (e) { return '[]'; } })()`
    );
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    return items
      .filter((i) => i && i.id && i.label)
      .map((i) => ({ id: String(i.id), label: String(i.label) }));
  } catch {
    return [];
  }
}

// Nettoyage des items d'extensions après fermeture du menu
function cleanupPageCtx(wc) {
  if (!wc || wc.isDestroyed()) return;
  wc.executeJavaScript(
    `(() => { try { document.documentElement.setAttribute('data-orbit-ctx', '[]'); } catch (e) {} })()`
  ).catch(() => {});
}

// Affiche le menu : interface si possible, HTML dans la page sinon, natif en
// dernier recours. Renvoie true si un menu maison a été affiché.
async function showGuestContextMenu(guestContents, params, ownerWindow) {
  // Le menu HTML vole le contexte de focus dont Chromium a besoin pour
  // remplacer le mot. Le menu natif conserve la frame et applique la suggestion.
  const custom =
    useCustomContextMenu &&
    !params.misspelledWord &&
    ownerWindow === mainWindow &&
    mainWindow &&
    !mainWindow.isDestroyed();
  // Une fenêtre détachée, une pop-up ou une capture épinglée n'a pas
  // d'interface Orbit : le menu est alors dessiné DANS sa page (même apparence
  // que dans la fenêtre principale), au lieu du menu natif gris.
  const inPage =
    useCustomContextMenu &&
    !custom &&
    ownerWindow &&
    !ownerWindow.isDestroyed?.() &&
    ownerWindow !== mainWindow;
  // La sélection est mémorisée pour TOUT menu qui propose « Relire » — y
  // compris le menu NATIF d'une fenêtre détachée. Elle ne l'était que pour le
  // menu HTML de la fenêtre principale : ailleurs, la correction ne savait plus
  // où écrire et échouait aussitôt (ou écrivait dans la mauvaise page).
  if (
    params.isEditable &&
    params.inputFieldType !== 'password' &&
    String(params.selectionText || '').trim()
  ) {
    params.proofreadBookmark = await captureProofreadSelection(guestContents, params);
  }
  lastContextParams.set(guestContents.id, params);
  if (custom) {
    try {
      const state = contextMenuState(guestContents, params);
      // Options ajoutées par les extensions installées (color picker, etc.)
      const extItems = await readPageCtxItems(guestContents);
      // Entrées déclarées par les apps d'extension (Onda — écouter plus tard…).
      extensionApps.contextItems({ linkURL: params.linkURL, pageURL: guestContents.getURL() }).forEach((item, n) => {
        extItems.push({ id: `__app${n}`, label: item.label });
      });
      if (extItems.length) state.ctxItems = extItems;
      mainWindow.webContents.send('orbit:context-menu', state);
      return true;
    } catch (err) {
      console.error('[orbit] menu contextuel (interface) échoué:', err);
    }
  }
  if (inPage) {
    try {
      const template = buildGuestContextMenu(guestContents, params);
      if (await showPageContextMenu(guestContents, params, template)) return true;
    } catch (err) {
      console.error('[orbit] menu contextuel dans la page échoué:', err);
    }
  }
  return popupNativeGuestContextMenu(guestContents, params, ownerWindow);
}

function requestProofread(wc, params) {
  const text = String(params.selectionText || '');
  if (!params.isEditable || params.inputFieldType === 'password' || !text.trim()) {
    return { success: false, error: 'no-editable-selection' };
  }
  // Le panneau s'affiche dans la fenêtre d'où vient la sélection : l'interface
  // principale pour une app embarquée, une fenêtre sœur pour une fenêtre
  // détachée (voir uiWindowFor).
  const target = uiWindowFor(wc, 'proofread');
  if (!target) return { success: false, error: 'window-unavailable' };
  if (text.length > 20000) {
    sendToUi(target, 'orbit:proofreader:open', {
      wcId: wc.id,
      bookmarkToken: params.proofreadBookmark?.token,
      error: 'selection-too-long',
    });
    return { success: false, error: 'selection-too-long' };
  }
  if (!params.proofreadBookmark) {
    sendToUi(target, 'orbit:proofreader:open', {
      wcId: wc.id,
      error: 'selection-capture-failed',
    });
    return { success: false, error: 'selection-capture-failed' };
  }
  sendToUi(target, 'orbit:proofreader:open', {
    wcId: wc.id,
    text,
    bookmarkToken: params.proofreadBookmark.token,
  });
  return { success: true };
}

function requestAssistantSelection(wc, params) {
  const text = String(params.selectionText || '');
  if (!text.trim() || params.inputFieldType === 'password') {
    return { success: false, error: 'no-editable-selection' };
  }
  const target = uiWindowFor(wc, 'assistant');
  if (!target) return { success: false, error: 'window-unavailable' };
  sendToUi(target, 'orbit:assistant:selection', {
    wcId: wc.id,
    text,
    editable: Boolean(params.isEditable),
    bookmarkToken: params.proofreadBookmark?.token,
    error: text.length > 12000 ? 'context-too-long' : '',
  });
  return { success: true };
}

function focusGuestContents(wc) {
  return new Promise((resolve) => {
    let tries = 0;
    const checkFocus = () => {
      if (wc.isDestroyed()) {
        resolve(false);
        return;
      }
      if (wc.isFocused()) {
        setTimeout(() => resolve(!wc.isDestroyed()), 30);
        return;
      }
      if (tries++ >= 12) {
        resolve(false);
        return;
      }
      setTimeout(checkFocus, 20);
    };
    try {
      wc.focus();
      checkFocus();
    } catch {
      resolve(false);
    }
  });
}

handleFromUi('ctx:action', async (_event, { wcId, action, value } = {}) => {
  const wc = webContents.fromId(Number(wcId));
  const params = lastContextParams.get(Number(wcId));
  if (!wc || wc.isDestroyed() || !params) return { success: false, error: 'stale' };

  const nav = wc.navigationHistory;
  const pageUrl = params.pageURL || wc.getURL();

  switch (action) {
    case 'back':
      nav?.goBack ? nav.goBack() : wc.goBack?.();
      break;
    case 'forward':
      nav?.goForward ? nav.goForward() : wc.goForward?.();
      break;
    case 'reload':
      wc.reload();
      break;
    case 'copyPageUrl':
      copyTextToClipboard(pageUrl);
      break;
    case 'copy':
      if (!(await focusGuestContents(wc))) return { success: false, error: 'focus-failed' };
      wc.copy();
      break;
    case 'cut':
      // Notre menu contextuel est une fenêtre React : afficher/cliquer lui a
      // retiré le focus. On le rend au webview AVANT toute action d'édition,
      // sinon cut/paste/remplacement agissent sur un champ « qui n'a plus le
      // curseur » et ne font rien.
      wc.focus();
      wc.cut();
      break;
    case 'paste':
      wc.focus();
      wc.paste();
      break;
    case 'selectAll':
      wc.focus();
      wc.selectAll();
      break;
    case 'proofread':
      return requestProofread(wc, params);
    case 'assistant':
      return requestAssistantSelection(wc, params);
    case 'proofread:replace': {
      const { expected, replacement } = value || {};
      if (
        !params.isEditable ||
        params.inputFieldType === 'password' ||
        typeof expected !== 'string' ||
        typeof replacement !== 'string' ||
        !expected ||
        expected.length > 20000 ||
        replacement.length > 20000 ||
        params.selectionText !== expected ||
        !params.proofreadBookmark
      ) {
        return { success: false, error: 'stale-selection' };
      }
      if (params.pageURL && wc.getURL() !== params.pageURL) {
        return { success: false, error: 'stale-page' };
      }
      if (!(await focusGuestContents(wc))) {
        return { success: false, error: 'focus-failed' };
      }
      try {
        const { frame, token } = params.proofreadBookmark;
        const bookmarkKey = `__orbitProofreadSelection_${token}`;
        if (!frame || frame.isDestroyed()) return { success: false, error: 'stale-selection' };
        const result = await frame.executeJavaScript(`(() => {
          const bookmarkKey = ${JSON.stringify(bookmarkKey)};
          const saved = window[bookmarkKey];
          if (!saved || saved.token !== ${JSON.stringify(token)} || !saved.element?.isConnected) {
            return 'stale-selection';
          }
          const expected = ${JSON.stringify(expected)};
          const replacement = ${JSON.stringify(replacement)};
          const element = saved.element;
          if (saved.kind === 'input') {
            if (
              String(element.value || '') !== saved.value ||
              String(element.value || '').slice(saved.start, saved.end) !== expected
            ) return 'stale-selection';
            element.focus({ preventScroll: true });
            element.setRangeText(replacement, saved.start, saved.end, 'end');
            element.dispatchEvent(new InputEvent('input', {
              bubbles: true,
              inputType: 'insertReplacementText',
              data: replacement,
            }));
            delete window[bookmarkKey];
            return 'success';
          }
          if (saved.kind === 'contenteditable' && saved.range?.toString() === expected) {
            element.focus({ preventScroll: true });
            const range = saved.range;
            range.deleteContents();
            const inserted = document.createTextNode(replacement);
            range.insertNode(inserted);
            range.setStartAfter(inserted);
            range.collapse(true);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            element.dispatchEvent(new InputEvent('input', {
              bubbles: true,
              inputType: 'insertReplacementText',
              data: replacement,
            }));
            delete window[bookmarkKey];
            return 'success';
          }
          return 'stale-selection';
        })()`);
        if (result !== 'success') return { success: false, error: result };
        // Corrections posées : le panneau détaché a fini son travail.
        closePanelFor(wc);
        return { success: true };
      } catch (err) {
        console.error('[orbit] application de la correction locale échouée:', err);
        return { success: false, error: 'replace-failed' };
      }
    }
    case 'proofread:cancel': {
      const bookmark = params.proofreadBookmark;
      if (bookmark && bookmark.token === value && !bookmark.frame.isDestroyed()) {
        const bookmarkKey = `__orbitProofreadSelection_${bookmark.token}`;
        await bookmark.frame.executeJavaScript(
          `delete window[${JSON.stringify(bookmarkKey)}]`
        ).catch((error) => {
          console.error('[orbit] nettoyage de la sélection mémorisée échoué:', error);
        });
      }
      // Relecture abandonnée depuis un panneau détaché : la fenêtre n'a plus
      // rien à montrer, on la referme au lieu de laisser un cadre vide.
      closePanelFor(wc);
      return { success: true };
    }
    case 'replaceMisspelling': {
      // On n'accepte que les suggestions que le correcteur a lui-même fournies.
      if ((params.dictionarySuggestions || []).includes(value)) {
        // Chromium remplace le mot fautif de la frame FOCALISÉE. Notre menu
        // contextuel est une surcouche HTML dans la fenêtre Orbit : cliquer une
        // suggestion donne le focus à l'UI, pas à l'app. La frame focalisée de
        // l'app n'est alors plus « la bonne » et `replaceMisspelling` ne fait
        // RIEN (le mot reste souligné, rien ne change). Refocaliser puis
        // remplacer dans le MÊME tick ne suffit pas : le changement de frame
        // focalisée traverse le process de façon asynchrone. On rend donc le
        // focus, puis on remplace une fois qu'il est effectivement acquis.
        // (Le menu natif, lui, n'a pas ce problème : la pop-up native ne vole
        // pas le focus — voir buildGuestContextMenu.)
        let done = false;
        const replace = () => {
          if (done || wc.isDestroyed()) return;
          done = true;
          try {
            wc.replaceMisspelling(value);
          } catch {
            /* webContents parti entre-temps */
          }
        };
        try {
          wc.focus();
          let tries = 0;
          const waitFocused = () => {
            if (wc.isDestroyed() || done) return;
            if (wc.isFocused()) {
              // Petit délai : `isFocused()` peut être vrai un battement avant
              // que GetFocusedFrame() ne bascule côté frame de rendu.
              setTimeout(replace, 30);
              return;
            }
            if (tries++ < 12) setTimeout(waitFocused, 20);
            else replace(); // filet : on tente quand même plutôt que rien
          };
          waitFocused();
        } catch {
          replace();
        }
      }
      break;
    }
    case 'openLink':
      if (isWebUrl(params.linkURL)) openOutsideGuarded(wc, params.linkURL, 'Ouvrir le lien dans le navigateur');
      break;
    case 'copyLink':
      if (params.linkURL) copyTextToClipboard(params.linkURL);
      break;
    case 'downloadLink':
      downloadFromPage(wc, params.linkURL);
      break;
    case 'copyImage':
      if (!(await focusGuestContents(wc))) return { success: false, error: 'focus-failed' };
      wc.copyImageAt(params.x, params.y);
      break;
    case 'copyImageUrl':
      if (params.srcURL) copyTextToClipboard(params.srcURL);
      break;
    case 'saveImage':
      downloadFromPage(wc, params.srcURL);
      break;
    case 'openImage':
      if (isWebUrl(params.srcURL)) openOutsideGuarded(wc, params.srcURL, 'Ouvrir l’image dans le navigateur');
      break;
    case 'translate':
      if (params.selectionText) translateSelection(wc, params.selectionText.trim());
      break;
    case 'speakSelection':
      if (params.selectionText) speakText(wc, params.selectionText.trim());
      break;
    case 'speakPage':
      speakPage(wc);
      break;
    case 'stopSpeak':
      stopSpeaking();
      break;
    case 'search':
      if (params.selectionText) {
        openOutsideGuarded(
          wc,
          'https://www.google.com/search?q=' + encodeURIComponent(params.selectionText.trim()),
          'Rechercher sur Google'
        );
      }
      break;
    case 'downloadVideo':
      downloadVideoRequest(wc, videoRequestFromMenu(params, 'video'), wc.session);
      break;
    case 'downloadAudio':
      downloadVideoRequest(wc, videoRequestFromMenu(params, 'audio'), wc.session);
      break;
    case 'screenshot':
      captureGuestPage(
        wc,
        typeof value === 'string'
          ? value === 'full' || value === 'selection' ? value : 'visible'
          : value?.mode === 'full' || value?.mode === 'selection' ? value.mode : 'visible',
        value?.copyDirect === true
      );
      break;
    case 'pip':
      wc
        .executeJavaScript(
          `(() => { try { const v=document.querySelector('video'); if(v && v.requestPictureInPicture && !document.pictureInPictureElement) v.requestPictureInPicture().catch(()=>{}); } catch(e){} })()`,
          true
        )
        .catch(() => {});
      break;
    case 'inspect':
      inspectPage(wc, params.x, params.y);
      break;
    case 'generatePassword': {
      // Génère un mot de passe fort et l'injecte dans le champ
      const res = vault.generatePassword({ length: 20, symbols: true });
      if (res && res.password) {
        const escaped = JSON.stringify(res.password);
        wc.executeJavaScript(
          `(() => {
            // Cherche l'input password au clic, y compris dans le Shadow DOM
            const el = document.elementFromPoint(${params.x}, ${params.y});
            let input = null;
            if (el) {
              // Light DOM direct
              if (el.matches('input[type=password]')) input = el;
              else if (el.closest) input = el.closest('input[type=password]');
              // Shadow DOM : chercher dans le root du clic puis remonter
              if (!input) {
                let node = el;
                for (let i = 0; i < 10 && node && !input; i++) {
                  const root = node.getRootNode ? node.getRootNode() : null;
                  if (root && root !== document && root.host) {
                    const h = root.host;
                    if (h.matches && h.matches('input[type=password]')) input = h;
                    else if (h.shadowRoot) input = h.shadowRoot.querySelector('input[type=password]');
                    node = root.host;
                  } else break;
                }
              }
            }
            if (!input) return;
            const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${escaped});
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.focus();
            input.style.outline = '2px solid #10b981';
            input.style.outlineOffset = '1px';
            setTimeout(() => { input.style.outline = ''; }, 1800);
          })()`,
          true
        ).catch(() => {});
      }
      break;
    }
    case 'extCtx':
      if (/^__app\d+$/.test(String(value))) {
        const item = extensionApps.contextItems({ linkURL: params.linkURL, pageURL: wc.getURL() })[Number(String(value).slice(5))];
        if (item) runAppContextItem(item, params, wc);
        cleanupPageCtx(wc);
        break;
      }
      // Action de menu contextuel proposée par une extension (page to
      // markdown…). L'action vit dans le content script (monde isolé) : on
      // relaie via un événement DOM, qui traverse les mondes.
      if (typeof value === 'string' && value) {
        wc.executeJavaScript(
          `(() => { try {
            document.documentElement.dispatchEvent(new CustomEvent('orbit:ctx-action', { detail: { id: ${JSON.stringify(value)} } }));
          } catch (e) {} })()`
        ).catch(() => {});
        cleanupPageCtx(wc);
      }
      break;
    case 'ctxCleanup':
      cleanupPageCtx(wc);
      break;
    default:
      return { success: false, error: 'unknown-action' };
  }
  return { success: true };
});

let assistantModule = null;
async function loadAssistant() {
  if (!assistantModule) {
    assistantModule = await import('./assistant.js');
    assistantModule.setAssistantProgressReporter((payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('orbit:assistant:progress', payload);
      }
    });
  }
  return assistantModule;
}

handleFromUi('assistant:state', async () => (await loadAssistant()).getAssistantState());
handleFromUi('assistant:refreshCatalog', async () =>
  (await loadAssistant()).refreshAssistantModelCatalog()
);
handleFromUi('assistant:installModel', async (_event, { modelKey } = {}) =>
  (await loadAssistant()).installAssistantModel(modelKey)
);
handleFromUi('assistant:removeModel', async (_event, { modelKey } = {}) =>
  (await loadAssistant()).removeAssistantModel(modelKey)
);
handleFromUi('assistant:modelBaseUrl', async (_event, { modelKey } = {}) =>
  (await loadAssistant()).getAssistantModelBaseUrl(modelKey)
);
// Runtime WASM d'ONNX servi en HTTP de boucle locale : en `file://`, la page
// n'a le droit ni de le récupérer ni de l'importer (voir assistant-ort.js).
handleFromUi('assistant:ortAssets', async () => (await loadAssistant()).getAssistantOrtAssets());
handleFromUi('assistant:copyText', (_event, text) => {
  if (typeof text !== 'string' || text.length > 12000) {
    return { success: false, error: 'invalid-text' };
  }
  copyTextToClipboard(text);
  return { success: true };
});
handleFromUi('assistant:getDocument', async (_event, { wcId } = {}) => {
  const id = Number(wcId);
  const wc = webContents.fromId(id);
  const params = lastContextParams.get(id);
  if (
    !wc ||
    wc.isDestroyed() ||
    !params ||
    !params.isEditable ||
    params.inputFieldType === 'password'
  ) {
    return { success: false, error: 'no-editable-context' };
  }
  if (params.pageURL && wc.getURL() !== params.pageURL) {
    return { success: false, error: 'stale-page' };
  }
  try {
    const frame = wc.focusedFrame;
    if (!frame || frame.isDestroyed()) return { success: false, error: 'stale-page' };
    const x = Number(params.x);
    const y = Number(params.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { success: false, error: 'no-editable-context' };
    }
    const result = await frame.executeJavaScript(`(() => {
      const point = document.elementFromPoint(${x}, ${y});
      const active = document.activeElement;
      let field = point;
      for (let i = 0; i < 10 && field; i++) {
        if (field.matches?.('input, textarea, [contenteditable="true"], [role="textbox"]')) break;
        field = field.parentElement;
      }
      if (!field || !field.matches?.('input, textarea, [contenteditable="true"], [role="textbox"]')) {
        field = active;
      }
      if (!field || field.matches?.('input[type="password"]')) return null;
      if (field.matches?.('input, textarea')) return String(field.value || '');
      if (field.isContentEditable || field.matches?.('[contenteditable="true"], [role="textbox"]')) {
        return String(field.innerText || field.textContent || '');
      }
      return null;
    })()`);
    if (typeof result !== 'string' || !result.trim()) {
      return { success: false, error: 'no-editable-context' };
    }
    if (result.length > 12000) return { success: false, error: 'context-too-long' };
    return { success: true, text: result };
  } catch (error) {
    console.error('[orbit] lecture du champ de texte actif échouée:', error);
    return { success: false, error: 'context-read-failed' };
  }
});

let grammarModule = null;
async function loadGrammar() {
  if (!grammarModule) {
    grammarModule = await import('./grammar.js');
    grammarModule.setGrammarProgressReporter((payload) => {
      // L'installation peut être lancée depuis une fenêtre-panneau : la barre
      // de progression doit s'y afficher aussi, sinon le téléchargement semble
      // figé pendant plusieurs minutes.
      for (const win of [mainWindow, ...orbitPanelWindows.values()]) {
        if (win && !win.isDestroyed()) win.webContents.send('orbit:grammar:progress', payload);
      }
    });
  }
  return grammarModule;
}

handleFromUi('grammar:state', async (_event, options) =>
  (await loadGrammar()).getGrammarState(options)
);
handleFromUi('grammar:install', async () => (await loadGrammar()).installLanguageTool());
handleFromUi('grammar:remove', async () => (await loadGrammar()).removeLanguageTool());
handleFromUi('grammar:check', async (_event, { text, language } = {}) =>
  (await loadGrammar()).checkWithLanguageTool(text, language)
);

let aiProvidersModule = null;
async function loadAiProviders() {
  if (!aiProvidersModule) aiProvidersModule = await import('./ai-providers.js');
  return aiProvidersModule;
}

handleFromUi('ai-provider:state', async () =>
  (await loadAiProviders()).getAiProvidersState()
);
handleFromUi('ai-provider:configure', async (_event, { providerId, config } = {}) =>
  (await loadAiProviders()).configureAiProvider(providerId, config)
);
handleFromUi('ai-provider:clear-key', async (_event, { providerId } = {}) =>
  (await loadAiProviders()).clearAiProviderKey(providerId)
);
handleFromUi('ai-provider:list-models', async (_event, { providerId, config } = {}) =>
  (await loadAiProviders()).listAiProviderModels(providerId, config)
);
handleFromUi('ai-provider:test-key', async (_event, { providerId, config } = {}) =>
  (await loadAiProviders()).testAiProviderKey(providerId, config)
);
handleFromUi('ai-provider:test-model', async (_event, { providerId, model, config } = {}) =>
  (await loadAiProviders()).testAiProviderModel(providerId, model, config)
);
handleFromUi('ai-provider:complete', async (_event, request = {}) =>
  (await loadAiProviders()).completeWithAiProvider(request)
);
handleFromUi('ai-provider:complete-tools', async (_event, request = {}) =>
  (await loadAiProviders()).completeWithAiProviderTools(request)
);

// ---------------------------------------------------------------------------
// Outils d'Orbit pilotés par une IA (voir src/lib/orbitTools.js)
// ---------------------------------------------------------------------------
// Les outils s'exécutent DANS l'interface principale (c'est elle qui tient le
// store et les <webview>). Deux appelants passent par ce relais :
//   • une fenêtre-panneau de l'assistant (fenêtre détachée) — elle a déjà
//     demandé la confirmation dans sa propre carte ;
//   • le serveur MCP — l'interface demande alors confirmation elle-même.
const pendingToolCalls = new Map(); // requestId → { resolve, timer }
let toolCallSeq = 0;
const TOOL_CALL_TIMEOUT_MS = 3 * 60 * 1000; // le temps de cliquer « Autoriser »

function relayToolCall({ name, args, client = '', confirm = false }) {
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      resolve({ ok: false, error: 'Orbit window is not available' });
      return;
    }
    toolCallSeq += 1;
    const requestId = `tool-${Date.now()}-${toolCallSeq}`;
    const timer = setTimeout(() => {
      pendingToolCalls.delete(requestId);
      resolve({ ok: false, error: 'the user did not answer in time' });
    }, TOOL_CALL_TIMEOUT_MS);
    pendingToolCalls.set(requestId, { resolve, timer });
    sendToUi(mainWindow, 'orbit:tools:call', { requestId, name, args, client, confirm });
    // Une confirmation attend l'utilisateur : Orbit en arrière-plan le signale
    // dans la barre des tâches (rien de plus : pas de vol du focus).
    if (confirm && !mainWindow.isFocused()) {
      try {
        mainWindow.flashFrame(true);
        mainWindow.once('focus', () => mainWindow.flashFrame(false));
      } catch {
        /* plateforme sans clignotement : la carte reste visible dans Orbit */
      }
    }
  });
}

handleFromUi('tools:reply', (_event, { requestId, outcome } = {}) => {
  const pending = pendingToolCalls.get(requestId);
  if (!pending) return { success: false };
  pendingToolCalls.delete(requestId);
  clearTimeout(pending.timer);
  const ok = Boolean(outcome?.ok);
  pending.resolve(ok
    ? { ok: true, result: outcome.result }
    : { ok: false, error: String(outcome?.error || 'failed').slice(0, 2000) });
  return { success: true };
});

handleFromUi('tools:call', async (event, { name, args } = {}) => {
  // La fenêtre principale exécute elle-même ; seul un panneau passe ici.
  if (mainWindow && event.sender === mainWindow.webContents) return { ok: false, error: 'use the local executor' };
  return relayToolCall({ name: String(name || ''), args, client: '', confirm: false });
});

// --- Serveur MCP --------------------------------------------------------------
let orbitMcp = null;
async function loadOrbitMcp() {
  if (!orbitMcp) {
    const { createOrbitMcp } = await import('./orbit-mcp.js');
    orbitMcp = createOrbitMcp({
      dir: app.getPath('userData'),
      version: app.getVersion(),
      relay: relayToolCall,
      onLog: (entry) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('orbit:mcp:activity', { at: Date.now(), ...entry });
        }
      },
    });
  }
  return orbitMcp;
}

handleFromUi('mcp:state', async () => (await loadOrbitMcp()).state());
handleFromUi('mcp:configure', async (_event, config = {}) => (await loadOrbitMcp()).setConfig(config));
handleFromUi('mcp:create-token', async (_event, payload = {}) => (await loadOrbitMcp()).createToken(payload));
handleFromUi('mcp:revoke-token', async (_event, { id } = {}) => (await loadOrbitMcp()).revokeToken(String(id || '')));
handleFromUi('mcp:clear-log', async () => (await loadOrbitMcp()).clearLog());

// --- Historique du presse-papiers ------------------------------------------
let clipboardHistory = null;
async function loadClipboardHistory() {
  if (!clipboardHistory) {
    const { createClipboardHistory } = await import('./clipboard-history.js');
    const { readText, copyText, isMarkedSecret } = await import('./clipboard-compat.js');
    clipboardHistory = createClipboardHistory({ read: readText, write: copyText, isSecret: isMarkedSecret });
  }
  return clipboardHistory;
}
handleFromUi('clipboard-history:set-enabled', async (_event, on) =>
  (await loadClipboardHistory()).setEnabled(Boolean(on))
);
handleFromUi('clipboard-history:list', async () => {
  const history = await loadClipboardHistory();
  return { success: true, enabled: history.enabled(), items: history.list() };
});
handleFromUi('clipboard-history:copy', async (_event, { id } = {}) => (await loadClipboardHistory()).copy(String(id || '')));
handleFromUi('clipboard-history:remove', async (_event, { id } = {}) => (await loadClipboardHistory()).remove(String(id || '')));
handleFromUi('clipboard-history:clear', async () => (await loadClipboardHistory()).clear());

handleFromUi('assistant:set-chat-shortcut', (_event, key) => {
  const normalized = typeof key === 'string' ? key.toLowerCase() : null;
  if (normalized !== null && !['a', 'j', 'u', 'y'].includes(normalized)) {
    return { success: false, error: 'invalid-shortcut' };
  }
  assistantChatShortcutKey = normalized;
  return { success: true };
});

// ---------------------------------------------------------------------------
// Dialogues des pages (alert / confirm / prompt) et demandes d'autorisation
// ---------------------------------------------------------------------------
// Deux choses très différentes arrivent ici, mais elles se ressemblent à
// l'écran : la page veut poser une question, et Orbit doit y répondre avec sa
// propre fenêtre modale plutôt qu'avec la boîte grise d'Electron.
//
// Le point délicat, c'est `confirm()` et `prompt()` : la page attend une
// réponse *tout de suite*, sur la même ligne de code. Une modale dessinée par
// React arrive, elle, plusieurs millisecondes plus tard. Un pont asynchrone
// renverrait donc une promesse — toujours vraie — et `if (confirm(...))`
// serait systématiquement pris. C'est exactement ce qui rendait la première
// version inutilisable.
//
// La page est donc réellement bloquée : son preload interroge le processus
// principal en IPC *synchrone* (`sendSync`), qui répond « pas encore » par
// tranches de quelques dizaines de millisecondes jusqu'au clic de
// l'utilisateur. Le rendu de la page est figé pendant ce temps — comme dans un
// vrai navigateur — sans que le reste d'Orbit soit gelé.
// ---------------------------------------------------------------------------

// Attente courte qui ne consomme pas de CPU. `Atomics.wait` est autorisé sur le
// fil principal de Node (contrairement au navigateur).
const dialogWaitBuffer = new Int32Array(new SharedArrayBuffer(4));
function idleSlice(ms) {
  try {
    Atomics.wait(dialogWaitBuffer, 0, 0, ms);
  } catch {
    /* SharedArrayBuffer indisponible : la boucle tournera un peu plus vite */
  }
}

const POLL_SLICE_MS = 30;

// Demandes en cours : id → { kind, wcId, done, value, resolve }
const pendingPrompts = new Map();
let promptSeq = 0;

// Pages ayant reçu « ne plus afficher de dialogues » (remis à zéro à chaque
// navigation, comme le fait Chrome).
const silencedContents = new Set();
const dialogBursts = new Map(); // wcId → { count, since }

function forgetDialogState(wcId) {
  silencedContents.delete(wcId);
  dialogBursts.delete(wcId);
  // Nouvelle page : ses demandes d'accès repartent de zéro (bouton de la barre).
  pageRequests.delete(wcId);
}

// Où afficher la modale ? Uniquement dans la fenêtre qui héberge l'interface
// d'Orbit. Une pop-up (fenêtre de connexion Google…) n'a pas cette interface :
// on renvoie null, et l'appelant retombe sur la boîte native d'Electron.
function orbitUiFor(wc) {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const ui = mainWindow.webContents;
    if (!wc || wc.isDestroyed()) return null;
    if (wc.id === ui.id) return ui;
    const host = wc.hostWebContents;
    if (host && !host.isDestroyed() && host.id === ui.id) return ui;
    return null;
  } catch {
    return null;
  }
}

// L'interface accuse réception dès qu'elle affiche la modale. Sans cet accusé,
// on ne saurait pas distinguer « l'utilisateur réfléchit » de « la modale ne
// s'est jamais affichée » — et une demande de caméra restée sans réponse fait
// échouer un appel en silence, ce qui est le pire des deux mondes.
const ACK_TIMEOUT_MS = 3000;

function armAckTimeout(id, onLost) {
  const timer = setTimeout(() => {
    const entry = pendingPrompts.get(id);
    if (!entry || entry.acked || entry.done) return;
    permLog(`modale ${id} jamais affichée par l'interface — repli automatique`);
    onLost(entry);
  }, ACK_TIMEOUT_MS);
  timer.unref?.();
}

function finishPrompt(id, value) {
  const entry = pendingPrompts.get(id);
  if (!entry) return;
  entry.done = true;
  entry.value = value;
  if (entry.resolve) {
    pendingPrompts.delete(id);
    entry.resolve(value);
  }
  // Pour les dialogues JS, l'entrée reste jusqu'à ce que la page vienne
  // chercher sa réponse (`orbit-dialog:poll`).
}

// --- Dialogues JS -----------------------------------------------------------

// Ouverture : la page (via son preload) demande l'affichage et reçoit soit un
// identifiant à interroger, soit une réponse immédiate, soit « non pris en
// charge » (→ boîte native).
ipcMain.on('orbit-dialog:open', (event, payload = {}) => {
  const wc = event.sender;
  const ui = orbitUiFor(wc);
  const type = ['alert', 'confirm', 'prompt'].includes(payload.type) ? payload.type : 'alert';
  const cancelled = type === 'confirm' ? false : type === 'prompt' ? null : null;

  if (!ui) {
    permLog(`dialogue ${type} depuis ${hostOf(wc.getURL())} — pas d'interface, boîte native`);
    event.returnValue = { supported: false };
    return;
  }

  // « Ne plus afficher » coché, ou avalanche de dialogues : on répond
  // « annuler » sans rien montrer.
  if (silencedContents.has(wc.id)) {
    permLog(`dialogue ${type} depuis ${hostOf(wc.getURL())} — page mise en sourdine`);
    event.returnValue = { supported: true, done: true, value: cancelled };
    return;
  }

  const now = Date.now();
  const burst = dialogBursts.get(wc.id);
  if (!burst || now - burst.since > 20000) dialogBursts.set(wc.id, { count: 1, since: now });
  else burst.count += 1;
  const repeated = (dialogBursts.get(wc.id) || {}).count > 2;

  const id = `d${++promptSeq}`;
  pendingPrompts.set(id, { kind: 'js', wcId: wc.id, done: false, value: cancelled });
  ui.send('orbit:web-dialog', {
    id,
    kind: 'js',
    type,
    wcId: wc.id,
    origin: hostOf(wc.getURL()),
    message: String(payload.message || '').slice(0, 4000),
    defaultText: String(payload.defaultText || '').slice(0, 4000),
    // Au 3e dialogue d'affilée, on propose la case « ne plus afficher »,
    // comme un navigateur face à une page qui s'emballe.
    offerSilence: repeated,
  });
  permLog(`dialogue ${type} depuis ${hostOf(wc.getURL())} → modale ${id}`);
  armAckTimeout(id, () => finishPrompt(id, cancelled));
  event.returnValue = { supported: true, id };
});

// Attente : réponse « pas encore » par tranches courtes, jusqu'au clic.
ipcMain.on('orbit-dialog:poll', (event, id) => {
  const entry = pendingPrompts.get(id);
  if (!entry || entry.wcId !== event.sender.id) {
    event.returnValue = null;
    return;
  }
  if (!entry.done) idleSlice(POLL_SLICE_MS);
  if (entry.done) {
    pendingPrompts.delete(id);
    event.returnValue = { done: true, value: entry.value };
    return;
  }
  event.returnValue = { done: false };
});

// La page renonce (garde-fou de 3 minutes atteint).
ipcMain.on('orbit-dialog:drop', (event, id) => {
  const entry = pendingPrompts.get(id);
  if (entry && entry.wcId === event.sender.id) {
    pendingPrompts.delete(id);
    const ui = orbitUiFor(event.sender);
    if (ui) ui.send('orbit:web-dialog-close', { id });
  }
  event.returnValue = true;
});

// --- Autorisations ----------------------------------------------------------

// Demande à l'utilisateur. Résout `true`/`false`, ou `null` quand aucune
// interface ne peut poser la question (pop-up) — l'appelant applique alors sa
// politique par défaut.
function askPermission(wc, permission, origin, extra = {}) {
  const ui = orbitUiFor(wc);
  if (!ui) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = `p${++promptSeq}`;
    pendingPrompts.set(id, {
      kind: 'permission',
      wcId: wc ? wc.id : 0,
      done: false,
      resolve,
      origin,
      permission,
    });
    ui.send('orbit:web-dialog', {
      id,
      kind: 'permission',
      type: 'permission',
      wcId: wc ? wc.id : 0,
      permission,
      origin,
      ...extra,
    });
    // Modale jamais affichée : on rend la main à la politique par défaut
    // (`null`) au lieu de laisser l'appel se figer.
    armAckTimeout(id, () => {
      pendingPrompts.delete(id);
      resolve(null);
    });
    // Affichée mais laissée sans réponse pendant 2 minutes : on refuse — c'est
    // le choix sûr — et on ne mémorise rien.
    setTimeout(() => {
      if (pendingPrompts.has(id)) {
        pendingPrompts.delete(id);
        if (ui && !ui.isDestroyed()) ui.send('orbit:web-dialog-close', { id });
        resolve(false);
      }
    }, 2 * 60 * 1000).unref?.();
  });
}

// --- Réponse de l'interface -------------------------------------------------

handleFromUi('orbit-dialog:answer', (_event, { id, value, allowed, remember, silence } = {}) => {
  const entry = pendingPrompts.get(id);
  if (!entry) return { success: false, error: 'inconnu' };
  if (entry.kind === 'permission') {
    permLog(
      `réponse ${id} — ${entry.permission} sur ${entry.origin} : ` +
        `${allowed ? 'autorisé' : 'bloqué'}${remember ? ' (mémorisé)' : ''}`
    );
    // « Retenir mon choix » : la décision vaudra pour tout ce site, jusqu'à ce
    // qu'elle soit oubliée depuis Paramètres → Autorisations des sites.
    if (remember) sitePermissions.remember(entry.origin, entry.permission, !!allowed);
    else sitePermissions.rememberForSession(entry.origin, entry.permission, !!allowed);
    finishPrompt(id, !!allowed);
    return { success: true };
  }
  permLog(`réponse ${id} — dialogue${silence ? ' + mise en sourdine' : ''}`);
  if (silence) silencedContents.add(entry.wcId);
  finishPrompt(id, value === undefined ? null : value);
  return { success: true };
});

handleFromUi('orbit-dialog:ack', (_event, { id } = {}) => {
  const entry = pendingPrompts.get(id);
  if (entry) entry.acked = true;
  permLog(`modale ${id} affichée${entry ? '' : ' (demande déjà close)'}`);
  return { success: true };
});

// --- Bouton « Autorisations » de la barre ------------------------------------
//
// Ce que chaque page a demandé depuis son chargement : le bouton n'apparaît
// que lorsqu'il y a quelque chose à montrer, et signale en rouge un refus.
const pageRequests = new Map(); // wcId(page) → { origin, items: { permission: 'allowed'|'blocked' } }

function notePermissionRequest(wc, origin, permission, allowed) {
  if (!wc || !origin) return;
  let id;
  try {
    if (wc.isDestroyed()) return;
    id = wc.id;
  } catch {
    return;
  }
  let entry = pageRequests.get(id);
  if (!entry || entry.origin !== origin) {
    entry = { origin, items: {} };
    pageRequests.set(id, entry);
  }
  entry.items[permission] = allowed ? 'allowed' : 'blocked';
  const ui = orbitUiFor(wc);
  if (ui && !ui.isDestroyed()) {
    ui.send('orbit:permission-activity', { wcId: id, origin, permission, allowed });
  }
}

handleFromUi('permissions:site', (_event, { origin, wcId } = {}) => {
  const site = sitePermissions.originOf(origin || '');
  const page = wcId ? pageRequests.get(wcId) : null;
  return {
    success: true,
    origin: site,
    mode: sitePermissions.getMode(),
    decisions: sitePermissions.forSite(site),
    requests: page && page.origin === site ? { ...page.items } : {},
  };
});
handleFromUi('permissions:set', (_event, { origin, permission, value } = {}) =>
  sitePermissions.set(sitePermissions.originOf(origin || ''), permission, value ?? null)
);

// Vérification synchrone demandée par le preload des pages : rend 'prompt'
// quand rien n'est décidé (voir permissionPageState). L'origine est celle de
// la FRAME émettrice — une iframe de visio n'est pas la page qui l'héberge.
ipcMain.on('permissions:state', (event, { permission } = {}) => {
  try {
    let url = '';
    try {
      url = event.senderFrame?.url || event.sender.getURL();
    } catch { /* frame partie */ }
    const origin = sitePermissions.originOf(url);
    event.returnValue = permissionPageState(
      String(permission || ''),
      sitePermissions.getMode(),
      sitePermissions.decisionFor(origin, permission),
      origin
    );
  } catch {
    event.returnValue = 'denied';
  }
});

// Versions du moteur embarqué (Paramètres → À propos).
handleFromUi('app:engineVersions', () => ({
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  v8: process.versions.v8,
  platform: process.platform,
  arch: process.arch,
}));

handleFromUi('permissions:remember', (_event, { origin, permission, allowed } = {}) => {
  sitePermissions.remember(origin, permission, allowed);
  return { success: true };
});
handleFromUi('permissions:list', () => ({ success: true, mode: sitePermissions.getMode(), sites: sitePermissions.list() }));
handleFromUi('permissions:setMode', (_event, mode) => sitePermissions.setMode(mode));
handleFromUi('permissions:forget', (_event, { origin, permission } = {}) =>
  origin ? sitePermissions.forget(origin, permission) : sitePermissions.forgetAll()
);

// IPC — contrôles de fenêtre uniquement (le reste passe par les <webview>)
// ---------------------------------------------------------------------------
ipcMain.handle('window:minimize', () => {
  if (mainWindow) mainWindow.minimize();
  return { success: true };
});

ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return { success: false };
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  return { success: true, maximized: mainWindow.isMaximized() };
});

ipcMain.handle('window:close', () => {
  if (mainWindow) mainWindow.close();
  return { success: true };
});

// Plein écran : bascule + état courant (F11 côté renderer)
ipcMain.handle('window:toggleFullscreen', () => {
  if (!mainWindow) return { success: false };
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
  return { success: true, fullscreen: mainWindow.isFullScreen() };
});
ipcMain.handle('window:getFullscreen', () => {
  return { success: true, fullscreen: mainWindow ? mainWindow.isFullScreen() : false };
});

// Barre système : fermer-vers-le-tray + raccourci global d'invocation
ipcMain.handle('tray:setCloseToTray', (_e, enabled) => {
  closeToTray = enabled !== false;
  return { success: true };
});
ipcMain.handle('tray:setSummonHotkey', (_e, accelerator) => setSummonHotkey(accelerator || null));

// ---------------------------------------------------------------------------
// Notifications système (messages non lus des apps)
// ---------------------------------------------------------------------------
ipcMain.handle('notifications:show', (_event, { title, body, appId, silent } = {}) => {
  if (!Notification.isSupported()) return { success: false };
  // Mode panique : rien ne doit s'afficher à l'écran.
  if (panicActive) return { success: false, suppressed: true };
  try {
    const notif = new Notification({
      title: title || 'Orbit',
      body: body || '',
      icon: resourcePath('build/icon.png'),
      // Son perso joué côté renderer → on coupe le son système pour éviter le doublon
      silent: silent === true,
    });

    // Clic sur la notification → Orbit revient au premier plan ET ouvre l'app
    // qui l'a émise. La sélection de l'app se fait côté React via IPC.
    notif.on('click', () => {
      showMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (appId) mainWindow.webContents.send('orbit:activate-app', appId);
    });

    // Garder la notification EN VIE jusqu'à sa fermeture. Sans cette référence,
    // l'objet devient éligible au ramasse-miettes dès la fin de ce handler :
    // la notification reste affichée par le système, mais l'objet JS qui porte
    // le gestionnaire 'click' peut disparaître → « je clique sur la
    // notification et rien ne s'ouvre ». C'est la cause la plus fréquente des
    // clics de notification sans effet dans Electron.
    keepNotificationAlive(notif);

    notif.show();
    return { success: true };
  } catch (err) {
    console.error('[orbit] notification failed:', err);
    return { success: false };
  }
});

// Badge de la fenêtre (dock macOS / Unity) = total de messages non lus
ipcMain.handle('notifications:setBadge', (_event, count) => {
  try {
    const n = Math.max(0, count || 0);
    if (typeof app.setBadgeCount === 'function') {
      app.setBadgeCount(n);
    }
    // Infobulle du tray = nombre de messages non lus
    if (tray && !tray.isDestroyed?.()) {
      tray.setToolTip(n > 0 ? `Orbit — ${n} non lu${n > 1 ? 's' : ''}` : 'Orbit');
    }
    return { success: true };
  } catch (err) {
    console.error('[orbit] badge failed:', err);
    return { success: false };
  }
});

// ---------------------------------------------------------------------------
// Mini-lecteur flottant (toujours au-dessus) — pour l'audio surtout
// ---------------------------------------------------------------------------
// Petite fenêtre épinglée par-dessus les autres apps, avec pochette + contrôles.
// Elle ne pilote PAS le média elle-même : elle relaie ses actions à la fenêtre
// principale (qui possède les <webview>) et affiche l'état qu'on lui pousse.
let miniPlayerWindow = null;

const miniPlayerStateFile = () => path.join(app.getPath('userData'), 'miniplayer-state.json');
function loadMiniPlayerState() {
  try {
    return JSON.parse(fs.readFileSync(miniPlayerStateFile(), 'utf8'));
  } catch {
    return null;
  }
}
let mpSaveTimer = null;
function persistMiniPlayerPos() {
  clearTimeout(mpSaveTimer);
  mpSaveTimer = setTimeout(() => {
    if (!miniPlayerWindow || miniPlayerWindow.isDestroyed()) return;
    const b = miniPlayerWindow.getBounds();
    try {
      fs.writeFileSync(miniPlayerStateFile(), JSON.stringify({ x: b.x, y: b.y }));
    } catch {
      /* ignore */
    }
  }, 400);
}

function createMiniPlayer() {
  if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) {
    miniPlayerWindow.show();
    miniPlayerWindow.focus();
    return;
  }
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const width = 340;
  const height = 108;
  // Position mémorisée si toujours visible, sinon coin bas-droite par défaut.
  const saved = loadMiniPlayerState();
  const pos =
    saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) && isBoundsVisible({ ...saved, width, height })
      ? { x: saved.x, y: saved.y }
      : { x: wa.x + wa.width - width - 20, y: wa.y + wa.height - height - 20 };
  miniPlayerWindow = new BrowserWindow({
    width,
    height,
    x: pos.x,
    y: pos.y,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'miniplayer-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  miniPlayerWindow.setAlwaysOnTop(true, 'floating');
  loadOrbitFile(miniPlayerWindow, 'miniplayer.html', ['miniplayer:action']);
  miniPlayerWindow.once('ready-to-show', () => {
    miniPlayerWindow.show();
    // Demande à la fenêtre principale de pousser l'état courant
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('orbit:mp:request-state');
    }
  });
  miniPlayerWindow.on('move', persistMiniPlayerPos);
  miniPlayerWindow.on('closed', () => {
    miniPlayerWindow = null;
  });
}

// ---------------------------------------------------------------------------
// Ressources système (widget « moniteur » de l'en-tête)
// ---------------------------------------------------------------------------
// Le pourcentage CPU se calcule sur la DIFFÉRENCE entre deux relevés : une
// lecture isolée de os.cpus() donne le cumul depuis le démarrage, pas la
// charge actuelle.
let lastCpuSample = null;

function cpuTotals() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const t of Object.values(cpu.times)) total += t;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

ipcMain.handle('system:stats', () => {
  const sample = cpuTotals();
  let cpu = null;
  if (lastCpuSample) {
    const dTotal = sample.total - lastCpuSample.total;
    const dIdle = sample.idle - lastCpuSample.idle;
    if (dTotal > 0) cpu = Math.min(100, Math.max(0, ((dTotal - dIdle) / dTotal) * 100));
  }
  lastCpuSample = sample;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  return {
    cpu,
    cores: os.cpus().length,
    memUsed: totalMem - freeMem,
    memTotal: totalMem,
    uptime: os.uptime(),
    platform: process.platform,
  };
});

// Un instantané Electron pour toute la barre latérale. Plusieurs webviews
// peuvent partager le même processus et donc le même relevé.
handleFromUi('app:memory', (event, { webContentsIds } = {}) => {
  if (!Array.isArray(webContentsIds) || !webContentsIds.length) return {};
  const pids = new Map();
  for (const id of new Set(webContentsIds)) {
    if (!Number.isInteger(id) || id <= 0) continue;
    try {
      const wc = webContents.fromId(id);
      if (wc?.isDestroyed() === false && wc.hostWebContents?.id === event.sender.id) {
        const pid = wc.getOSProcessId();
        if (pid) pids.set(id, pid);
      }
    } catch {
      // La page s'est fermée depuis le relevé de la barre latérale.
    }
  }
  if (!pids.size) return {};
  const metrics = new Map(app.getAppMetrics().map((process) => [process.pid, process]));
  const result = {};
  for (const [id, pid] of pids) {
    const proc = metrics.get(pid);
    if (!proc?.memory) continue;
    result[id] = {
      residentSet: Math.round(proc.memory.workingSetSize || 0),
      pid,
      cpu: proc.cpu ? Math.round(proc.cpu.percentCPUUsage * 10) / 10 : null,
    };
  }
  return result;
});

ipcMain.handle('miniplayer:open', () => {
  createMiniPlayer();
  return { success: true };
});

// Touches média globales (⏯ ⏭ ⏮) — option. Quand activées, elles pilotent
// l'app « en lecture » même quand Orbit n'a pas le focus. Désactivées par
// défaut (pour ne pas voler les touches à un lecteur natif).
const MEDIA_KEY_MAP = {
  MediaPlayPause: 'playpause',
  MediaNextTrack: 'next',
  MediaPreviousTrack: 'prev',
};
function setMediaKeys(enabled) {
  for (const accel of Object.keys(MEDIA_KEY_MAP)) {
    try {
      globalShortcut.unregister(accel);
    } catch {
      /* ignore */
    }
  }
  if (!enabled) return { success: true, enabled: false };
  for (const [accel, action] of Object.entries(MEDIA_KEY_MAP)) {
    try {
      globalShortcut.register(accel, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('orbit:media-key', action);
        }
      });
    } catch {
      /* certaines plateformes ne supportent pas ces touches */
    }
  }
  return { success: true, enabled: true };
}
ipcMain.handle('mediakeys:setEnabled', (_e, on) => setMediaKeys(on));

// État poussé par la fenêtre principale → relayé au mini-lecteur
ipcMain.handle('miniplayer:state', (_e, state) => {
  if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) {
    miniPlayerWindow.webContents.send('orbit:mp:state', state || null);
  }
  return { success: true };
});

// Action du mini-lecteur → relayée à la fenêtre principale (qui pilote le média)
ipcMain.handle('miniplayer:action', (_e, action = {}) => {
  if (action.type === 'close') {
    if (miniPlayerWindow && !miniPlayerWindow.isDestroyed()) miniPlayerWindow.close();
    return { success: true };
  }
  if (action.type === 'goto') {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orbit:mp:action', action);
  }
  return { success: true };
});

// ---------------------------------------------------------------------------
// IPC — Bloqueur de pub
// ---------------------------------------------------------------------------
ipcMain.handle('adblock:setEnabled', (_e, on) => adblock.setEnabled(on));
ipcMain.handle('adblock:getState', () => adblock.getState());
// Niveau de filtrage (listes « pub + pistage » ou listes complètes). Le choix
// est retenu par le processus principal : il doit survivre au redémarrage.
ipcMain.handle('adblock:setLevel', (_e, level) => adblock.setLevel(level));
// Recharge une page après un changement de réglage : sans ça, « j'ai coupé le
// bloqueur » ne se voyait qu'au rechargement suivant, donc jamais tout de suite.
ipcMain.handle('shields:reload', (_e, webContentsId) => {
  const wc = webContents.fromId(Number(webContentsId));
  if (!wc || wc.isDestroyed()) return { success: false, error: 'stale' };
  wc.reload();
  return { success: true };
});

// Bloqueur de pub (Shields) par site / origine
ipcMain.handle('shields:getSiteSettings', (_e, url) => shields.getSiteSettings(shields.originOf(url)));
ipcMain.handle('shields:updateSiteSettings', (_e, url, updates) =>
  shields.updateSiteSettings(shields.originOf(url), updates)
);
ipcMain.handle('shields:resetSiteSettings', (_e, url) => shields.resetSiteSettings(shields.originOf(url)));
ipcMain.handle('shields:getDefaults', () => shields.getDefaults());
ipcMain.handle('shields:updateDefaults', (_e, updates) => shields.updateDefaults(updates));
ipcMain.handle('shields:listSites', () => shields.listSites());

ipcMain.handle('shields:getBlockedStats', (_e, webContentsId) =>
  adblock.getBlockedStats(Number(webContentsId))
);
ipcMain.handle('shields:clearBlockedStats', (_e, webContentsId) =>
  adblock.clearBlockedStats(Number(webContentsId))
);

// La page qu'affiche ce webview a-t-elle été mise à niveau vers HTTPS par le
// bouclier ? Renvoie la trace (from/to) ou null. C'est ce qui permet à
// l'interstitielle de proposer « continuer en HTTP » UNIQUEMENT quand ce retour
// a un sens : si l'adresse demandée était déjà en https, le bouton n'apparaît
// pas. La trace périmée est jetée ici — pas de ménage ailleurs à oublier.
ipcMain.handle('shields:lastHttpUpgrade', (_e, webContentsId) => {
  const id = Number(webContentsId);
  const entry = lastHttpUpgrade.get(id);
  if (!entry) return null;
  if (Date.now() - entry.at > UPGRADE_TRACE_MS) {
    lastHttpUpgrade.delete(id);
    return null;
  }
  return { from: entry.from, to: entry.to };
});

// L'utilisateur accepte le HTTP en clair pour CETTE origine, le temps de la
// session (voir httpAllowedOrigins). Renvoie l'URL http à charger : c'est le
// renderer qui déclenche la navigation, après avoir eu la confirmation.
ipcMain.handle('shields:allowHttp', (_e, url) => {
  const origin = originOfHttp(url);
  if (!origin) return { success: false, error: 'not-http' };
  httpAllowedOrigins.add(origin);
  console.warn('[orbit] connexion NON CHIFFRÉE acceptée par l’utilisateur :', origin);
  return { success: true, origin, url: String(url) };
});


// Config de traduction (langue cible + moteur Google/LibreTranslate)
ipcMain.handle('translate:setConfig', (_e, cfg = {}) => {
  translateConfig = {
    target: String(cfg.target || translateConfig.target || 'fr').slice(0, 8),
    engine: cfg.engine === 'libretranslate' ? 'libretranslate' : 'google',
    url: String(cfg.url || ''),
    apiKey: String(cfg.apiKey || ''),
    offer: cfg.offer === true,
    // Langues à toujours traduire (codes à 2 lettres) et sites à ne jamais
    // traduire (hôtes) : choisis depuis la bulle, modifiables dans Réglages.
    always: (Array.isArray(cfg.always) ? cfg.always : []).map((l) => String(l).slice(0, 2).toLowerCase()).filter((l) => /^[a-z]{2}$/.test(l)).slice(0, 50),
    never: (Array.isArray(cfg.never) ? cfg.never : []).map((h) => String(h).toLowerCase().slice(0, 253)).filter(Boolean).slice(0, 500),
  };
  return { success: true };
});

// ---------------------------------------------------------------------------
// IPC — Verrouillage / sécurité
// ---------------------------------------------------------------------------
ipcMain.handle('security:getState', () => security.getState());
ipcMain.handle('security:setAppLock', (_e, pin) => security.setAppLock(pin));
ipcMain.handle('security:removeAppLock', (_e, pin) => security.removeAppLock(pin));
ipcMain.handle('security:unlockApp', (_e, pin) => {
  const res = security.unlockApp(pin);
  // Fenêtres cachées par la panique : elles reviennent une fois le verrou levé.
  if (res?.success) restorePanicWindows();
  return res;
});
ipcMain.handle('security:lockApp', () => {
  // Verrouiller Orbit ferme aussi les trousseaux : laisser un coffre ouvert
  // derrière un écran de verrouillage viderait celui-ci de son sens.
  vault.lockAll();
  return security.lockApp();
});
ipcMain.handle('security:setProfileLock', (_e, { id, pin } = {}) => security.setProfileLock(id, pin));
ipcMain.handle('security:removeProfileLock', (_e, { id, pin } = {}) =>
  security.removeProfileLock(id, pin)
);
ipcMain.handle('security:unlockProfile', (_e, { id, pin } = {}) => {
  const res = security.unlockProfile(id, pin);
  if (res?.success) restorePanicWindows();
  return res;
});
ipcMain.handle('security:lockProfile', (_e, id) => security.lockProfile(id));
ipcMain.handle('security:dropProfile', (_e, id) => security.dropProfile(id));

// Verrouillage automatique après inactivité SYSTÈME (clavier/souris n'importe
// où — compte même quand on utilise une app embarquée, contrairement à un
// détecteur limité à la fenêtre React).
let autoLockMinutes = 0;
let autoLockTimer = null;
function setupAutoLock(minutes) {
  autoLockMinutes = Number(minutes) || 0;
  clearInterval(autoLockTimer);
  autoLockTimer = null;
  if (autoLockMinutes <= 0) return;
  autoLockTimer = setInterval(() => {
    try {
      const idleSec = powerMonitor.getSystemIdleTime();
      if (idleSec < autoLockMinutes * 60) return;
      const st = security.getState();
      if (st.appLockEnabled && st.appUnlocked) {
        vault.lockAll();
        security.lockApp();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('orbit:relock');
        }
      }
    } catch {
      /* ignore */
    }
  }, 20000);
}
ipcMain.handle('security:setAutoLock', (_e, minutes) => {
  setupAutoLock(minutes);
  return { success: true };
});

// ---------------------------------------------------------------------------
// IPC — Proxy / VPN par partition (session)
// ---------------------------------------------------------------------------
// Route une partition (app/profil) via un proxy (SOCKS/HTTP) — permet
// d'utiliser un VPN uniquement sur certaines apps/profils. Chaîne vide = direct.
//
// Authentification : on accepte "scheme://user:pass@host:port". Les identifiants
// sont RETIRÉS des règles (Electron ne les accepte pas là) et fournis via
// l'événement 'login' (proxy 407). Stockés par session, jamais persistés.
const proxyCreds = new WeakMap(); // ses -> { username, password }

function splitProxyAuth(rules) {
  const m = /^(\w+:\/\/)(?:([^:@/]+):([^@/]+)@)?(.+)$/.exec(String(rules).trim());
  if (!m) return { clean: String(rules).trim(), username: null, password: null };
  const [, scheme, user, pass, hostport] = m;
  return { clean: scheme + hostport, username: user || null, password: pass || null };
}

// Réseau privé : règle demandée par partition (`orbit:tor`, `orbit:vpn` ou
// proxy classique), pour la réappliquer quand un moteur démarre ou s'arrête.
const partitionRules = new Map(); // partition -> règle brute
const sessionNetwork = new WeakMap(); // session -> 'tor' | 'vpn'
const torSessions = new Set();
// Sessions passées par le VPN Orbit : à vider de leurs connexions quand le
// pays change, sinon elles garderaient l'ancienne sortie.
const orbitVpnSessions = new Set();

function sessionFor(partition) {
  return !partition || partition === 'default' ? session.defaultSession : session.fromPartition(partition);
}

async function applyProxyRule(partition, rules) {
  const ses = sessionFor(partition);
  const network = networkOfRule(rules);
  if (network) {
    partitionRules.set(partition || 'default', rules);
    sessionNetwork.set(ses, network);
    if (network === 'tor') torSessions.add(ses);
    else torSessions.delete(ses);
    if (network === 'orbitvpn') orbitVpnSessions.add(ses);
    else orbitVpnSessions.delete(ses);
    privateNet.ensure(network);
    // Moteur pas encore prêt : port fermé → aucune requête ne part en direct.
    await ses.setProxy({ proxyRules: privateNet.resolveRule(rules) });
    proxyCreds.delete(ses);
    applyWebRtcPolicy(ses, true);
    // Les connexions ouvertes avant le changement ne doivent pas resservir.
    await ses.closeAllConnections();
    return;
  }
  partitionRules.delete(partition || 'default');
  sessionNetwork.delete(ses);
  torSessions.delete(ses);
  orbitVpnSessions.delete(ses);
  return null;
}

privateNet.onPortsChange(async () => {
  for (const [partition, rules] of partitionRules) {
    try {
      await applyProxyRule(partition, rules);
    } catch (err) {
      console.error('[réseau privé] règle non réappliquée :', err.message);
    }
  }
});

ipcMain.handle('proxy:apply', async (_e, { partition, rules } = {}) => {
  try {
    const ses = sessionFor(partition);
    if (networkOfRule(rules)) {
      await applyProxyRule(partition, rules);
      return { success: true };
    }
    await applyProxyRule(partition, '');
    if (rules && rules.trim()) {
      const { clean, username, password } = splitProxyAuth(rules);
      if (username) proxyCreds.set(ses, { username, password: password || '' });
      else proxyCreds.delete(ses);
      await ses.setProxy({ proxyRules: clean });
      proxiedSessions.add(ses);
      applyWebRtcPolicy(ses, true);
    } else {
      proxyCreds.delete(ses);
      await ses.setProxy({ mode: 'direct' });
      proxiedSessions.delete(ses);
      applyWebRtcPolicy(ses, false);
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('panic:configure', (_e, cfg = {}) => configurePanic(cfg));
ipcMain.handle('panic:trigger', async () => {
  await triggerPanic();
  return { success: true };
});

// Réseau privé (Tor / VPN WireGuard) -----------------------------------------
const pnet = (fn) => async (_e, payload = {}) => {
  try {
    return (await fn(payload || {})) ?? { success: true };
  } catch (err) {
    return { success: false, error: String(err?.message || err) };
  }
};
ipcMain.handle('privateNet:state', pnet(() => ({ success: true, ...privateNet.getState() })));
ipcMain.handle('privateNet:install', pnet((p) => privateNet.installEngine(p.engine === 'wireproxy' ? 'wireproxy' : 'tor')));
ipcMain.handle('privateNet:startTor', pnet(() => privateNet.startTor({ byUser: true })));
ipcMain.handle('privateNet:stopTor', pnet(() => privateNet.stopTor({ byUser: true })));
ipcMain.handle('privateNet:startVpn', pnet(() => privateNet.startVpn({ byUser: true })));
ipcMain.handle('privateNet:stopVpn', pnet(() => privateNet.stopVpn({ byUser: true })));
ipcMain.handle('privateNet:setBridges', pnet((p) => privateNet.setTorBridges(p)));
ipcMain.handle('privateNet:setAutoStart', pnet((p) => privateNet.setAutoStart(p.on)));
ipcMain.handle('privateNet:setWarnings', pnet((p) => privateNet.setWarnings(p.on)));
ipcMain.handle('privateNet:removeVpn', pnet(() => privateNet.removeVpn()));
ipcMain.handle('privateNet:check', pnet((p) => privateNet.check(['vpn', 'orbitvpn'].includes(p.network) ? p.network : 'tor')));
// VPN Orbit : durée bornée (0 = jusqu'à l'arrêt), pays validé par le moteur.
ipcMain.handle('privateNet:startOrbitVpn', pnet((p) => {
  const minutes = Number(p.minutes);
  return privateNet.startOrbitVpn({ byUser: true, minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0 });
}));
ipcMain.handle('privateNet:stopOrbitVpn', pnet(() => privateNet.stopOrbitVpn({ byUser: true })));
ipcMain.handle('privateNet:setOrbitVpnLocation', pnet(async (p) => {
  const res = await privateNet.setOrbitVpnLocation(String(p.location || ''));
  // Nouveau pays : les connexions ouvertes sortiraient encore par l'ancien.
  if (res.success && res.live) for (const ses of orbitVpnSessions) await ses.closeAllConnections().catch(() => {});
  return res;
}));
ipcMain.handle('privateNet:newIdentity', pnet(async () => {
  const res = await privateNet.newIdentity();
  // Les connexions déjà ouvertes garderaient l'ancien circuit.
  if (res.success) for (const ses of torSessions) await ses.closeAllConnections().catch(() => {});
  return res;
}));
// Import : le fichier est choisi par l'utilisateur dans une boîte de dialogue
// du processus principal — l'interface ne transmet jamais de chemin.
ipcMain.handle('privateNet:importVpn', pnet(async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Configuration WireGuard',
    filters: [{ name: 'WireGuard', extensions: ['conf'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
  const file = res.filePaths[0];
  if (fs.statSync(file).size > 20000) return { success: false, error: 'Fichier trop volumineux.' };
  return privateNet.importVpn({ text: fs.readFileSync(file, 'utf8'), name: path.basename(file) });
}));

// Fournit les identifiants du proxy quand il en demande (407). N'intervient
// PAS pour l'authentification des sites eux-mêmes (laissée au comportement natif).
app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy) return;
  try {
    const creds = webContents && webContents.session && proxyCreds.get(webContents.session);
    if (creds && creds.username) {
      event.preventDefault();
      callback(creds.username, creds.password);
    }
  } catch {
    /* laisse échouer proprement */
  }
});

// ---------------------------------------------------------------------------
// Certificats TLS refusés — « continuer quand même », comme un navigateur
// ---------------------------------------------------------------------------
// Sans ce gestionnaire, Electron refuse SILENCIEUSEMENT tout certificat non
// valide : la navigation échoue (ERR_CERT_*) et l'app affichait un cadre vide.
// Un navigateur, lui, explique le risque et laisse décider. On fait pareil :
// l'interstitielle de WebView.jsx reconnaît les codes ERR_CERT_* et propose
// « Continuer quand même », qui passe par `security:trustCertificate`.
//
// Portée de la dérogation : l'HÔTE, et seulement pour la session en cours
// (jamais écrite sur disque). Un redémarrage d'Orbit redemande — c'est voulu :
// une exception TLS silencieusement reconduite pendant des mois est exactement
// ce qui rend ce genre d'avertissement inutile.
const trustedCertHosts = new Set();

app.on('certificate-error', (event, contents, url, error, _certificate, callback) => {
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    /* URL illisible : on refuse */
  }
  if (host && trustedCertHosts.has(host)) {
    // Choix explicite de l'utilisateur pour cet hôte : on accepte.
    event.preventDefault();
    callback(true);
    return;
  }
  // Refus par défaut. La navigation échoue avec un code ERR_CERT_*, que le
  // renderer traduit en interstitielle — l'utilisateur voit enfin pourquoi.
  console.warn('[orbit] certificat refusé :', host || url, '—', error);
  callback(false);
});

// Accepte le certificat de cet hôte jusqu'à la fermeture d'Orbit. Réservé à
// l'interface : une page embarquée ne doit pas pouvoir s'auto-approuver (le
// garde IPC bloque déjà les émetteurs de type `webview`, ceci le redit à
// l'endroit où ça compte).
ipcMain.handle('security:trustCertificate', (event, url) => {
  if (event?.sender?.getType?.() === 'webview') return { success: false, error: 'forbidden' };
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    return { success: false, error: 'bad-url' };
  }
  if (!host) return { success: false, error: 'bad-url' };
  trustedCertHosts.add(host);
  console.warn('[orbit] certificat accepté par l’utilisateur pour la session :', host);
  return { success: true, host };
});

// ---------------------------------------------------------------------------
// IPC — Portail captif
// ---------------------------------------------------------------------------
// Vérifie la connectivité ; si un portail est détecté, ouvre sa page et
// prévient l'interface (bannière). Appelé au démarrage, au retour en ligne et
// au focus de la fenêtre.
ipcMain.handle('captive:check', async () => {
  const r = await detectCaptivePortal();
  if (r.portal) {
    openCaptivePortalWindow(r.url);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('orbit:captive', { detected: true, url: r.url });
    }
  }
  return r;
});

// Rouvre manuellement la page du portail (bouton « Se connecter » de la bannière)
ipcMain.handle('captive:open', async () => {
  const r = await detectCaptivePortal();
  if (r.portal) openCaptivePortalWindow(r.url);
  else if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orbit:captive', { detected: false });
  }
  return r;
});

// ---------------------------------------------------------------------------
// IPC — Sauvegarde / restauration de la configuration
// ---------------------------------------------------------------------------
// Export chiffré optionnel : AES-256-GCM avec clé dérivée du mot de passe
// (scrypt + sel aléatoire) → portable entre machines (contrairement à
// safeStorage qui est lié au trousseau local).
function encryptBackup(jsonStr, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(password), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(jsonStr, 'utf8'), cipher.final()]);
  return JSON.stringify({
    orbit: 'enc1',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: enc.toString('base64'),
  });
}
function decryptBackup(container, password) {
  const key = crypto.scryptSync(String(password), Buffer.from(container.salt, 'base64'), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(container.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(container.tag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(container.data, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(dec.toString('utf8'));
}

// Fichiers du processus principal qu'une sauvegarde peut emporter. Noms
// whitelistés : un fichier de sauvegarde ne désigne jamais un chemin.
const BACKUP_MAIN_FILES = {
  dbConnections: 'db-connections.json',
  // Données des apps d'extension API et Base de données (collections,
  // historiques, favoris) : elles vivent dans le dossier de l'app.
  appApi: path.join('extension-data', 'api', 'data.json'),
  appDatabase: path.join('extension-data', 'database', 'data.json'),
  permissions: 'permissions.json',
  shields: 'shields.json',
};

function readMainBackupFiles(names) {
  const out = {};
  for (const name of names || []) {
    if (!MAIN_FILE_NAMES.includes(name) || !BACKUP_MAIN_FILES[name]) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), BACKUP_MAIN_FILES[name]), 'utf8'));
      // Mots de passe des bases : chiffrés par le trousseau de CETTE machine,
      // illisibles ailleurs — on ne les emporte pas.
      out[name] = name === 'dbConnections' ? portableDbConnections(raw) : raw;
    } catch {
      /* fichier absent : rien à exporter pour cette catégorie */
    }
  }
  return out;
}

// Restauration des fichiers du processus principal : fusion (connexions,
// autorisations) ou remplacement validé (boucliers), puis relecture par les
// modules concernés, sans redémarrer.
handleFromUi('backup:restoreMain', async (_e, { files } = {}) => {
  const done = [];
  const dir = app.getPath('userData');
  const readJson = (file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch {
      return null;
    }
  };
  const write = (file, value) => fs.writeFileSync(path.join(dir, file), JSON.stringify(value, null, 2));
  try {
    if (files?.dbConnections) {
      write(BACKUP_MAIN_FILES.dbConnections, mergeDbConnections(readJson(BACKUP_MAIN_FILES.dbConnections), files.dbConnections));
      databaseRuntime = null; // relu au prochain usage
      done.push('dbConnections');
    }
    if (files?.permissions) {
      write(BACKUP_MAIN_FILES.permissions, mergePermissions(readJson(BACKUP_MAIN_FILES.permissions), files.permissions));
      sitePermissions.init(dir);
      done.push('permissions');
    }
    if (files?.shields && typeof files.shields === 'object') {
      write(BACKUP_MAIN_FILES.shields, files.shields);
      shields.init(dir); // nettoie les valeurs invalides à la relecture
      done.push('shields');
    }
    // Données des apps d'extension : la page de l'app les relit aussitôt.
    for (const [name, appId] of [['appApi', 'api'], ['appDatabase', 'database']]) {
      const value = files?.[name];
      if (!value || typeof value !== 'object' || JSON.stringify(value).length > 8 * 1024 * 1024) continue;
      fs.mkdirSync(path.dirname(path.join(dir, BACKUP_MAIN_FILES[name])), { recursive: true });
      write(BACKUP_MAIN_FILES[name], value);
      extensionApps.notify(appId, { type: 'restored' });
      done.push(name);
    }
    return { success: true, restored: done };
  } catch (err) {
    return { success: false, error: String(err.message || err), restored: done };
  }
});

ipcMain.handle('backup:export', async (_e, { data, password, full, mainFiles } = {}) => {
  try {
    let payload = data;
    const extra = readMainBackupFiles(mainFiles);
    if (Object.keys(extra).length) payload = { ...payload, mainFiles: extra };
    // Sauvegarde complète (sessions + trousseaux) : toujours chiffrée.
    if (full && !password) return { success: false, error: 'Une sauvegarde complète doit être protégée par un mot de passe.' };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Exporter la configuration Orbit',
      defaultPath: `orbit-backup-${new Date().toISOString().slice(0, 10)}.orbit`,
      filters: [{ name: 'Sauvegarde Orbit', extensions: ['orbit', 'json'] }],
    });
    if (res.canceled || !res.filePath) return { success: false, canceled: true };
    if (full) {
      // Écrite AU FIL DE L'EAU (format 2) : aucune limite de taille, plus
      // d'« Invalid string length », rien laissé de côté.
      await writeStreamBackup(res.filePath, { config: payload, password, userDataDir: app.getPath('userData') });
      return { success: true, path: res.filePath, encrypted: true, skipped: [] };
    }
    const json = JSON.stringify(payload);
    fs.writeFileSync(res.filePath, password ? encryptBackup(json, password) : json);
    return { success: true, path: res.filePath, encrypted: Boolean(password), skipped: [] };
  } catch (err) {
    const msg = String(err.message || err);
    const tooBig = msg === 'tooBig' || err instanceof RangeError;
    return {
      success: false,
      error: tooBig
        ? 'Configuration trop volumineuse pour un seul fichier. Cochez « sauvegarde complète » (écrite en flux, sans limite) ou retirez l’historique.'
        : msg,
    };
  }
});

// Sauvegardes complètes en flux ouvertes à l'import : le fichier reste sur le
// disque (plusieurs Go possibles), l'interface ne reçoit qu'un jeton.
const streamImports = new Map(); // jeton → chemin
const stagedStreamPath = () => path.join(app.getPath('userData'), 'pending-restore-staged.ndjson');

// Restauration complète : on ÉTAGE les fichiers de session (pending-restore),
// on applique la configuration, puis on redémarre. Le fichier est consommé au
// PROCHAIN démarrage, AVANT qu'Electron n'ouvre la moindre partition — sinon la
// session en mémoire réécrirait par-dessus les cookies restaurés.
ipcMain.handle('backup:stage', (_e, { files, staged } = {}) => {
  try {
    // Sauvegarde en flux : déjà déchiffrée, vérifiée et étagée à l'import.
    if (staged) {
      const from = stagedStreamPath();
      if (!fs.existsSync(from)) return { success: false, error: 'Sauvegarde à restaurer introuvable : réimportez le fichier.' };
      fs.renameSync(from, pendingStreamRestorePath(app.getPath('userData')));
      return { success: true, count: Number(staged) || 0 };
    }
    const r = stageRestore(app.getPath('userData'), files);
    return { success: true, count: r.count };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('backup:relaunch', () => {
  app.relaunch();
  app.quit();
  return { success: true };
});

ipcMain.handle('backup:import', async () => {
  try {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Importer une configuration Orbit',
      properties: ['openFile'],
      filters: [{ name: 'Sauvegarde Orbit', extensions: ['orbit', 'json'] }],
    });
    if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
    if (isStreamBackup(res.filePaths[0])) {
      const token = crypto.randomBytes(12).toString('hex');
      streamImports.clear();
      streamImports.set(token, res.filePaths[0]);
      return { success: true, encrypted: true, blob: { stream: token } };
    }
    const raw = fs.readFileSync(res.filePaths[0], 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { success: false, error: 'Fichier illisible ou corrompu' };
    }
    if (parsed && parsed.orbit === 'enc1') return { success: true, encrypted: true, blob: parsed };
    return { success: true, encrypted: false, data: parsed };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('backup:decrypt', async (_e, { blob, password } = {}) => {
  if (blob && typeof blob.stream === 'string') {
    const file = streamImports.get(blob.stream);
    if (!file) return { success: false, error: 'Fichier à réimporter.' };
    try {
      const { config, count } = await readStreamBackup(file, { password, stagePath: stagedStreamPath() });
      return { success: true, data: { ...config, stagedFiles: count ? { count } : undefined } };
    } catch (err) {
      return {
        success: false,
        error: err.message === 'bad-password' ? 'Mot de passe incorrect ou fichier corrompu' : 'Fichier illisible ou corrompu',
      };
    }
  }
  try {
    return { success: true, data: decryptBackup(blob, password) };
  } catch {
    return { success: false, error: 'Mot de passe incorrect ou fichier corrompu' };
  }
});

// ---------------------------------------------------------------------------
// IPC — Synchronisation entre machines
// ---------------------------------------------------------------------------
// Orbit n'héberge aucun serveur : la synchronisation passe par un DOSSIER que
// l'utilisateur choisit (Drive, Nextcloud, Dropbox, un partage réseau…). C'est
// le service de stockage qui s'occupe de convoyer le fichier ; nous, on ne
// gère que le contenu — chiffré, pour que l'hébergeur ne voie rien.
//
// On réutilise volontairement le chiffrement des sauvegardes (AES-256-GCM,
// clé dérivée par scrypt) : un seul format à maintenir et à auditer.
const SYNC_FILE = 'orbit-sync.json';

// Identifiant stable de cette machine, pour savoir qui a écrit en dernier.
let cachedDeviceId = null;
function deviceIdentity() {
  if (cachedDeviceId) return cachedDeviceId;
  const file = path.join(app.getPath('userData'), 'device-id.json');
  try {
    cachedDeviceId = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    cachedDeviceId = { id: crypto.randomUUID(), name: os.hostname() };
    try {
      fs.writeFileSync(file, JSON.stringify(cachedDeviceId));
    } catch {
      /* dossier en lecture seule : l'id changera au prochain lancement,
         ce n'est pas bloquant (il ne sert qu'à l'affichage). */
    }
  }
  return cachedDeviceId;
}

ipcMain.handle('sync:identity', () => deviceIdentity());

// Phrase secrète de synchronisation : elle protège TOUTE la configuration
// déposée dans le dossier partagé. La garder dans le localStorage du renderer
// la laisserait en clair sur le disque — on la confie au trousseau de l'OS,
// comme la clé KeePassXC (voir electron/keepass.js).
const passFile = () => path.join(app.getPath('userData'), 'sync-pass.bin');

ipcMain.handle('sync:savePassphrase', async (_e, passphrase) => {
  try {
    const file = passFile();
    if (!passphrase) {
      // Phrase vidée : on retire le fichier plutôt que d'y laisser une chaîne
      // vide chiffrée, qui ressemblerait à une phrase valide.
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return { success: true, stored: false };
    }
    if (!(await secureStore.isAvailable())) {
      return { success: false, error: 'safeStorage indisponible' };
    }
    fs.writeFileSync(file, await secureStore.encrypt(String(passphrase)));
    return { success: true, stored: true };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('sync:loadPassphrase', async () => {
  try {
    const file = passFile();
    if (!fs.existsSync(file) || !(await secureStore.isAvailable())) return { passphrase: '' };
    return { passphrase: await secureStore.decrypt(fs.readFileSync(file)) };
  } catch {
    // Trousseau changé (réinstallation de l'OS, autre session) : on repart de
    // zéro, l'utilisateur ressaisira sa phrase.
    return { passphrase: '' };
  }
});

ipcMain.handle('sync:chooseFolder', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Dossier de synchronisation Orbit',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
  return { success: true, folder: res.filePaths[0] };
});

ipcMain.handle('sync:read', (_e, { folder, password } = {}) => {
  try {
    const file = path.join(folder, SYNC_FILE);
    // Pas encore de fichier = première machine à se synchroniser. Ce n'est pas
    // une erreur : l'appelant publiera simplement son état.
    if (!fs.existsSync(file)) return { success: true, snapshot: null, empty: true };
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.orbit === 'enc1') {
      if (!password) return { success: false, needsPassword: true };
      return { success: true, snapshot: decryptBackup(parsed, password) };
    }
    return { success: true, snapshot: parsed };
  } catch (err) {
    // Un JSON illisible signifie presque toujours un mot de passe erroné ou
    // une écriture concurrente interrompue par le service cloud.
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('sync:write', (_e, { folder, password, snapshot } = {}) => {
  try {
    const file = path.join(folder, SYNC_FILE);
    const json = JSON.stringify(snapshot);
    const payload = password ? encryptBackup(json, password) : json;
    // Écriture ATOMIQUE : on écrit à côté puis on renomme. Les clients de
    // synchronisation surveillent le dossier ; sans ça ils téléverseraient un
    // fichier à moitié écrit, que l'autre machine lirait comme corrompu.
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, payload);
    fs.renameSync(tmp, file);
    return { success: true, at: Date.now() };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// ---------------------------------------------------------------------------
// IPC — Téléchargements
// ---------------------------------------------------------------------------
ipcMain.handle('downloads:open', (_event, id) => {
  const rec = downloads.get(id) || getDownloadHistory().find((entry) => entry.id === id);
  if (!rec?.savePath || !fs.existsSync(rec.savePath)) return { success: false, error: 'file-not-found' };
  return shell.openPath(rec.savePath).then((error) => ({ success: !error, error }));
});

ipcMain.handle('downloads:reveal', (_event, id) => {
  const rec = downloads.get(id) || getDownloadHistory().find((entry) => entry.id === id);
  if (!rec?.savePath || !fs.existsSync(rec.savePath)) return { success: false, error: 'file-not-found' };
  shell.showItemInFolder(rec.savePath);
  return { success: true };
});

ipcMain.handle('downloads:cancel', (_event, id) => {
  const rec = downloads.get(id);
  if (rec?.engine) return { success: getDownloadEngine().cancel(id) };
  try {
    rec?.item?.cancel();
  } catch {
    /* déjà terminé */
  }
  return { success: Boolean(rec) };
});

ipcMain.handle('downloads:pause', (_event, id) => {
  const rec = downloads.get(id);
  if (rec?.engine) return { success: getDownloadEngine().pause(id) };
  try {
    if (typeof rec?.item?.pause !== 'function') return { success: false, error: 'not-pausable' };
    rec.item.pause();
    rec.active = false;
    rec.paused = true;
    broadcastDownload({ id, filename: rec.filename, savePath: rec.savePath, url: rec.url, kind: rec.kind, state: 'paused' });
    refreshDownloadPowerBlocker();
    return { success: true };
  } catch (error) {
    console.error('[orbit] mise en pause du téléchargement échouée:', error);
    return { success: false, error: String(error.message || error) };
  }
});

ipcMain.handle('downloads:resume', (_event, id) => {
  const rec = downloads.get(id);
  if (rec?.engine) return { success: getDownloadEngine().resume(id) };
  try {
    if (typeof rec?.item?.resume !== 'function') return { success: false, error: 'not-resumable' };
    rec.active = true;
    rec.paused = false;
    rec.item.resume();
    broadcastDownload({ id, filename: rec.filename, savePath: rec.savePath, url: rec.url, kind: rec.kind, state: 'progressing' });
    refreshDownloadPowerBlocker();
    return { success: true };
  } catch (error) {
    console.error('[orbit] reprise du téléchargement échouée:', error);
    return { success: false, error: String(error.message || error) };
  }
});

ipcMain.handle('downloads:list', () => ({ success: true, downloads: getDownloadHistory() }));

ipcMain.handle('downloads:remove', (_event, id) => {
  const rec = downloads.get(id);
  if (rec?.active || rec?.item) return { success: false, error: 'download-active' };
  if (rec?.engine) {
    const manager = getDownloadEngine();
    // Une tâche encore connue du moteur (en pause) doit aussi en sortir.
    if (manager.has(id) && !manager.remove(id)) return { success: false, error: 'download-active' };
  }
  downloads.delete(id);
  downloadHistory = getDownloadHistory().filter((entry) => entry.id !== id);
  saveDownloadHistory();
  return { success: true };
});

ipcMain.handle('downloads:clearHistory', () => {
  const activeIds = new Set([...downloads.entries()].filter(([, rec]) => rec.active || rec.item).map(([id]) => id));
  downloadHistory = getDownloadHistory().filter((entry) => activeIds.has(entry.id));
  saveDownloadHistory();
  for (const [id] of downloads) {
    if (!activeIds.has(id)) downloads.delete(id);
  }
  return { success: true };
});

// Ouvre le dossier des téléchargements : celui réglé par l'utilisateur s'il
// existe encore, sinon celui du système.
ipcMain.handle('downloads:openFolder', () => {
  const configured = String(downloadPrefs.dir || '').trim();
  const target = configured && fs.existsSync(configured) ? configured : systemDownloadsDir();
  shell.openPath(target);
  return { success: true, path: target };
});

// Réglages de téléchargement poussés par l'interface (dossier + « demander »).
ipcMain.handle('downloads:setPrefs', (_event, prefs = {}) => {
  const number = (value, min, max, fallback) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  downloadPrefs = {
    dir: String(prefs.dir || '').trim(),
    ask: Boolean(prefs.ask),
    videoQuality: ['best', '1080p', '720p', '480p'].includes(prefs.videoQuality)
      ? prefs.videoQuality
      : 'best',
    audioFormat: ['m4a', 'mp3'].includes(prefs.audioFormat) ? prefs.audioFormat : 'm4a',
    connections: number(prefs.connections, 1, 16, downloadPrefs.connections),
    maxConcurrent: number(prefs.maxConcurrent, 1, 10, downloadPrefs.maxConcurrent),
    globalRate: number(prefs.globalRate, 0, 10 * 1024 * 1024, downloadPrefs.globalRate),
    perFileRate: number(prefs.perFileRate, 0, 10 * 1024 * 1024, downloadPrefs.perFileRate),
    retries: number(prefs.retries, 0, 10, downloadPrefs.retries),
    categorize: Boolean(prefs.categorize),
    useCookies: prefs.useCookies !== false,
  };
  // Surface du bouton média : appliquée AUX PAGES DÉJÀ OUVERTES, sans
  // rechargement — un réglage qui n'agit qu'au prochain démarrage passe pour
  // un réglage cassé.
  const surface = ['both', 'overlay', 'topbar', 'none'].includes(prefs.buttonSurface)
    ? prefs.buttonSurface
    : 'both';
  if (surface !== mediaButtonSurface) {
    mediaButtonSurface = surface;
    for (const wc of webContents.getAllWebContents()) {
      if (!wc.isDestroyed()) wc.send('media:buttonSurfaceChanged', mediaButtonSurface);
    }
  }
  // Les limites s'appliquent À CHAUD, y compris aux transferts en cours.
  getDownloadEngine().setSettings(downloadPrefs);
  return { success: true, prefs: downloadPrefs };
});

// Choisir un dossier d'enregistrement : c'est le SEUL endroit où l'on accepte
// un chemin venant de l'interface, et il n'est utilisé que pour y écrire des
// téléchargements — jamais lu. Annulé → null (l'interface garde le réglage).
ipcMain.handle('downloads:pickFolder', async () => {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const configured = String(downloadPrefs.dir || '').trim();
  const defaultPath =
    configured && fs.existsSync(configured) && fs.statSync(configured).isDirectory()
      ? configured
      : systemDownloadsDir();
  try {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choisir le dossier de téléchargement',
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Choisir',
    });
    if (res.canceled || !res.filePaths[0]) return { success: false, canceled: true };
    return { success: true, path: res.filePaths[0] };
  } catch (err) {
    console.error('[orbit] sélection du dossier de téléchargement échouée:', err);
    return { success: false, error: String(err.message || err) };
  }
});

// Téléchargement vidéo/audio via yt-dlp — la progression alimente le MÊME
// panneau Téléchargements (broadcastDownload).
let mediaSeq = 0;
const mediaStarted = new Set();
// Cookies du domaine visé, lus dans la session de l'app qui affiche la page.
// Rend null si le réglage est coupé, si la session est inconnue, ou si la
// lecture échoue : l'absence de cookies n'empêche pas une vidéo publique.
async function mediaCookiesFor(ses, url) {
  if (!downloadPrefs.useCookies || !ses?.cookies) return null;
  try {
    const all = await ses.cookies.get({});
    const kept = selectCookiesForUrl(all, url);
    return kept.length ? kept : null;
  } catch (error) {
    console.warn('[orbit] cookies de session illisibles:', error.message);
    return null;
  }
}

function startMediaDownload(url, mode, ses = null) {
  const parsed = parseDownloadUrl(url);
  if (!parsed.success || parsed.type !== 'file') return { success: false, error: 'invalid-url' };
  if (!['video', 'audio'].includes(mode)) return { success: false, error: 'invalid-mode' };
  const existing = [...downloads.entries()].find(([, record]) =>
    record.active && record.kind === 'media' && record.mode === mode && record.url === parsed.url
  );
  if (existing) return { success: true, id: existing[0] };
  if (downloadPrefs.ask && pendingSavePrompts.has(parsed.url)) {
    console.warn(`[orbit] demande de destination en double ignorée pour ${parsed.url}`);
    return { success: false, error: 'destination-dialog-open' };
  }
  const id = `yt-${Date.now()}-${(mediaSeq += 1)}`;
  const record = {
    active: true,
    url: parsed.url,
    filename: mode === 'audio' ? 'Audio en préparation…' : 'Vidéo en préparation…',
    kind: 'media',
    mode,
    canPause: false,
  };
  downloads.set(id, record);
  const progress = (ev) => {
    const rec = downloads.get(id) || {};
    if (ev.proc) {
      const stop = () => {
        try { ev.proc.kill('SIGTERM'); } catch (error) {
          console.error('[orbit] arrêt du processus média échoué:', error);
        }
      };
      rec.item = { cancel: stop, kill: stop };
    }
    rec.active = ev.state === 'progressing' || ev.state === 'selecting';
    if (ev.savePath) rec.savePath = ev.savePath;
    rec.url = parsed.url;
    rec.filename = ev.filename || rec.filename;
    rec.kind = 'media';
    rec.mode = mode;
    downloads.set(id, rec);
    refreshDownloadPowerBlocker();
    const first = !mediaStarted.has(id);
    if (first) mediaStarted.add(id);
    broadcastDownload({
      id,
      filename: ev.filename,
      savePath: ev.savePath || rec.savePath || '',
      url: parsed.url,
      totalBytes: ev.totalBytes || 0,
      receivedBytes: ev.receivedBytes || 0,
      speedBytesPerSecond: ev.speedBytesPerSecond || 0,
      etaSeconds: ev.etaSeconds || 0,
      state: ev.state,
      error: ev.error || '',
      kind: 'media',
      mode,
      canPause: false,
      event:
        ev.state === 'completed' || ev.state === 'interrupted' || ev.state === 'cancelled'
          ? 'done'
          : first
            ? 'started'
            : 'updated',
    });
    if (ev.state === 'completed' || ev.state === 'interrupted' || ev.state === 'cancelled') {
      rec.item = null;
      downloads.set(id, rec);
      mediaStarted.delete(id);
      setTimeout(() => downloads.delete(id), 10 * 60 * 1000);
    }
  };
  // Lus UNE fois pour ce téléchargement : le titre et le transfert s'en
  // servent tous les deux, et relire le pot de cookies deux fois n'apporte
  // rien. L'échec est déjà absorbé par mediaCookiesFor (null).
  const cookiesReady = mediaCookiesFor(ses, parsed.url);

  const start = (outputTemplate, formatConfig) => {
    broadcastDownload({
      id,
      filename: record.filename,
      url: parsed.url,
      state: 'progressing',
      receivedBytes: 0,
      totalBytes: 0,
      kind: 'media',
      mode,
      canPause: false,
      event: 'started',
    });
    cookiesReady.then((cookies) => {
      downloader.downloadMedia({
        id,
        url: parsed.url,
        mode,
        outputTemplate,
        cookies,
        ...formatConfig,
      }, progress);
    });
  };
  const dir = ensureDownloadDir(downloadPrefs.dir || systemDownloadsDir());
  // La localisation de ffmpeg vit dans downloader.js, qui la transmet aussi à
  // yt-dlp (--ffmpeg-location). Deux détections séparées finiraient par ne
  // plus dire la même chose.
  const hasFfmpeg = downloader.hasFfmpeg();
  const formatConfig = mediaFormatOptions(mode, {
    videoQuality: downloadPrefs.videoQuality,
    audioFormat: downloadPrefs.audioFormat,
    hasFfmpeg,
  });
  if (formatConfig.audioFormat === 'mp3' && !formatConfig.extractAudio) {
    formatConfig.audioFormat = 'm4a';
  }
  if (downloadPrefs.ask) {
    record.active = false;
    progress({
      id,
      filename: 'Choisissez le nom du fichier…',
      state: 'selecting',
    });
    pendingSavePrompts.add(parsed.url);
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    // Le titre de la vidéo est demandé avant la boîte de dialogue : le nom
    // proposé doit dire de quelle vidéo il s'agit, pas « video.mp4 ».
    cookiesReady
      .then((cookies) => downloader.fetchMediaTitle(parsed.url, { cookies }))
      .catch(() => '')
      .then((title) => {
        const extension = mode === 'audio' ? (downloadPrefs.audioFormat || 'm4a') : 'mp4';
        const suggested =
          sanitizeFilename(title) || (mode === 'audio' ? 'audio' : 'video');
        return dialog.showSaveDialog(win, {
          title: mode === 'audio' ? 'Enregistrer l’audio' : 'Enregistrer la vidéo',
          defaultPath: path.join(dir, `${suggested}.${extension}`),
          buttonLabel: 'Enregistrer',
        });
      })
      .then(({ canceled, filePath }) => {
        if (canceled || !filePath) {
          pendingSavePrompts.delete(parsed.url);
          record.active = false;
          progress({ id, filename: record.filename, state: 'cancelled', error: '' });
          return;
        }
        const ext = path.extname(filePath);
        const base = ext ? filePath.slice(0, -ext.length) : filePath;
        const safeTemplate = `${base}.%(ext)s`;
        record.active = true;
        start(safeTemplate, formatConfig);
        pendingSavePrompts.delete(parsed.url);
      }).catch((error) => {
          pendingSavePrompts.delete(parsed.url);
        console.error('[orbit] dialogue de destination du média échoué:', error);
        record.active = false;
        progress({
          id,
          filename: record.filename,
          state: 'interrupted',
          error: String(error.message || error),
        });
      });
  } else {
    const template = path.join(dir, '%(title).200s [%(id)s].%(ext)s');
    start(template, formatConfig);
  }
  return { success: true, id };
}
// Clic droit : la vidéo SOUS le curseur (sa source, le lien qui l'entoure),
// sinon la page.
function videoRequestFromMenu(params = {}, mode) {
  return {
    mode,
    pageUrl: params.pageURL || '',
    src: params.mediaType === 'video' ? params.srcURL || '' : '',
    links: params.linkURL ? [params.linkURL] : [],
  };
}

// Pastille posée SUR la vidéo (media-button-preload.cjs). Canal propre aux
// pages (autorisé dans ipc-guard.js) : la session et l'adresse de la page sont
// TOUJOURS celles de l'expéditeur — une page ne peut ni choisir la session
// d'une autre app, ni se faire passer pour une autre page.
ipcMain.handle('media:downloadFromPage', (event, { mode, links, src } = {}) => {
  const wc = event.sender;
  return downloadVideoRequest(wc, { mode, links, src, pageUrl: wc.getURL() }, wc.session);
});

ipcMain.handle('media:download', (event, { url, mode, partition } = {}) => {
  // De QUELLE session lire les cookies ? Pas forcément celle de l'expéditeur.
  //
  //   • Appel depuis la PAGE (bouton posé sur la vidéo, clic droit) :
  //     l'expéditeur EST le webview de l'app, sa session est la bonne.
  //   • Appel depuis la BARRE d'Orbit : l'expéditeur est la fenêtre d'Orbit,
  //     dont la session ne connaît aucun cookie du site. Sans la partition de
  //     l'app, le téléchargement repartait en inconnu — donc en échec sur
  //     Facebook, alors que le bouton de la page, lui, fonctionnait.
  let ses = event.sender?.session;
  if (typeof partition === 'string' && partition) {
    try {
      ses = session.fromPartition(partition);
    } catch (error) {
      console.warn('[orbit] partition de téléchargement média inconnue:', error.message);
    }
  }
  // Même décision que la pastille et le clic droit (ici sans <video> à
  // décrire : la barre ne connaît que l'adresse de la page).
  return downloadVideoRequest(null, { mode, pageUrl: String(url || '') }, ses);
});

// Options facultatives du dialogue « Nouveau téléchargement » : nom, dossier,
// description, connexions, plafond propre et priorité. Absentes = réglages
// généraux.
function normalizeDownloadOptions(options = {}) {
  const number = (value) => {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  return {
    directory: typeof options.directory === 'string' ? options.directory.trim() : '',
    name: sanitizeFilename(typeof options.name === 'string' ? options.name : ''),
    description: String(options.description || '').slice(0, 200),
    connections: number(options.connections),
    rate: number(options.rateBytesPerSecond),
    priority: number(options.priority) ?? 0,
    deferred: Boolean(options.deferred),
  };
}

ipcMain.handle('downloads:startUrl', (_event, value, options = {}) => {
  const parsed = parseDownloadUrl(value);
  if (!parsed.success || parsed.type !== 'file') return { success: false, error: parsed.reason || 'invalid-url' };
  try {
    // Moteur accéléré : c'est ici qu'il apporte tout (connexions multiples,
    // reprise, limites de débit). Il retombe de lui-même en flux simple si le
    // serveur ne gère pas les plages d'octets.
    return getDownloadEngine().add({ url: parsed.url, ...normalizeDownloadOptions(options) });
  } catch (error) {
    console.error('[orbit] démarrage du téléchargement URL échoué:', error);
    try {
      session.defaultSession.downloadURL(parsed.url);
      return { success: true };
    } catch (fallbackError) {
      return { success: false, error: String(fallbackError.message || fallbackError) };
    }
  }
});

// Cible proposée par défaut au dialogue : dossier de base, sous-dossier de
// classement éventuel et nom suggéré par l'URL.
ipcMain.handle('downloads:defaultTarget', (_event, name) => {
  const baseDir = ensureDownloadDir(downloadPrefs.dir || systemDownloadsDir());
  const safeName = sanitizeFilename(name || '') || 'telechargement';
  const directory = downloadPrefs.categorize
    ? ensureDownloadDir(path.join(baseDir, downloadCategory(safeName)))
    : baseDir;
  return { success: true, baseDir, directory, filename: safeName };
});

// Réglages d'un téléchargement déjà lancé (connexions, débit, priorité).
ipcMain.handle('downloads:updateOptions', (_event, id, options = {}) => {
  const normalized = normalizeDownloadOptions(options);
  return {
    success: getDownloadEngine().setOptions(id, {
      connections: normalized.connections,
      rate: normalized.rate,
      priority: normalized.priority,
      description: normalized.description,
    }),
  };
});

ipcMain.handle('downloads:openTorrent', async (_event, value) => {
  const parsed = parseDownloadUrl(value);
  if (!parsed.success || parsed.type !== 'torrent') {
    return { success: false, error: parsed.reason || 'invalid-torrent-link' };
  }
  try {
    const torrentUrl = new URL(parsed.url);
    if (torrentUrl.protocol !== 'magnet:') {
      return { success: false, error: 'unsupported-torrent-protocol' };
    }
    // Le protocole est vérifié trois lignes plus haut : tout ce qui n'est pas
    // `magnet:` est refusé avant d'arriver ici, et `parseDownloadUrl` a déjà
    // exigé un identifiant de torrent valide. Ouvrir le client torrent du
    // système est le geste voulu.
    // argus-ignore ELECTRON-OPEN-EXTERNAL
    const error = await shell.openExternal(torrentUrl.href);
    return error ? { success: false, error } : { success: true };
  } catch (error) {
    console.error('[orbit] ouverture du lien torrent échouée:', error);
    return { success: false, error: String(error.message || error) };
  }
});

// ---------------------------------------------------------------------------
// Fenêtres-PANNEAUX : relecture et assistant à côté d'une fenêtre détachée.
// ---------------------------------------------------------------------------
// La relecture et l'assistant sont des surcouches de l'interface principale.
// Depuis une fenêtre détachée (ou une pop-up d'app), la demande partait donc
// dans la fenêtre principale — souvent derrière, parfois masquée : le panneau
// s'ouvrait bel et bien, mais hors du champ de vision, d'où « ça ne marche
// pas ». On ouvre ici une petite fenêtre sœur, chargée par la page
// `panel.html`, qui n'affiche QUE ce panneau-là.
// Une seule fenêtre par propriétaire, et par type de panneau : cliquer deux
// fois « Relire » ne doit pas empiler deux fenêtres.
const orbitPanelWindows = new Map(); // `${id du wc propriétaire}:${type}` -> BrowserWindow

// Fenêtre qui HÉBERGE un contenu : elle-même pour une page, la fenêtre hôte
// pour un <webview> (dont le webContents n'appartient à aucune BrowserWindow).
function owningWindow(contents) {
  if (!contents || contents.isDestroyed()) return null;
  try {
    if (contents.getType() === 'webview' && contents.hostWebContents) {
      return BrowserWindow.fromWebContents(contents.hostWebContents);
    }
    return BrowserWindow.fromWebContents(contents);
  } catch {
    return null;
  }
}

function panelWindowFor(ownerContents, kind) {
  const ownerWindow = owningWindow(ownerContents);
  if (!ownerWindow || ownerWindow.isDestroyed()) return null;
  const key = `${ownerWindow.webContents.id}:${kind}`;
  const existing = orbitPanelWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }
  const assistant = kind === 'assistant';
  const win = new BrowserWindow({
    width: assistant ? 1080 : 900,
    height: 820,
    minWidth: 520,
    minHeight: 380,
    parent: ownerWindow,
    title: assistant ? 'Assistant – Orbit' : 'Relecture – Orbit',
    backgroundColor: '#0a0a0f',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      // Même preload que l'interface : le panneau a besoin des mêmes canaux
      // (relecture, grammaire, assistant). Aucun accès au nœud pour la page.
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setUserAgent(CHROME_UA);
  // Aucun <webview> ici : un lien qu'une réponse de l'assistant demanderait
  // d'ouvrir part vers le navigateur système, comme depuis l'interface.
  win.webContents.setWindowOpenHandler(openExternalHandler);
  attachUiEditMenu(win.webContents);
  win.once('ready-to-show', () => win.show());
  const load = isDev
    ? loadOrbitDevPage(win, `${VITE_DEV_SERVER_URL}/panel.html?panel=${kind}`)
    : loadOrbitFile(win, '../dist/panel.html', null, { query: { panel: kind } });
  load.catch((err) => console.error('[orbit] panneau : chargement impossible', err?.message || err));
  orbitPanelWindows.set(key, win);
  win.on('closed', () => orbitPanelWindows.delete(key));
  return win;
}

// Envoi d'un panneau à sa fenêtre. Une fenêtre qui vient d'être créée n'a pas
// fini de charger sa page : un `send` immédiat se perdrait dans le vide (et
// l'utilisateur verrait une fenêtre vide). On attend donc la fin du chargement,
// plus un tour de boucle pour que React ait posé ses écouteurs.
function sendToUi(target, channel, payload) {
  // Apps d'extension qui ont la permission de ce canal (Téléphone…).
  if (target === mainWindow && !String(channel).startsWith('extapps:')) {
    try {
      extensionApps.forward(channel, payload);
    } catch {
      /* pas encore initialisé */
    }
  }
  const wc = target && !target.isDestroyed() ? target.webContents : null;
  if (!wc) return false;
  if (wc.isLoading()) {
    wc.once('did-finish-load', () => {
      setTimeout(() => {
        if (!wc.isDestroyed()) wc.send(channel, payload);
      }, 60);
    });
    return true;
  }
  wc.send(channel, payload);
  return true;
}

// Fenêtre d'interface qui doit recevoir une relecture / une sélection pour ce
// webContents. La fenêtre principale garde le comportement historique ; tout le
// reste reçoit son propre panneau.
function uiWindowFor(ownerContents, kind) {
  const ownerWindow = owningWindow(ownerContents);
  // Fenêtre principale (ou inconnue) : le panneau reste dans l'interface.
  if (ownerWindow && ownerWindow !== mainWindow && !ownerWindow.isDestroyed()) {
    const panel = panelWindowFor(ownerContents, kind);
    if (panel) return panel;
  }
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

// Referme le panneau de RELECTURE d'une fenêtre détachée (correction appliquée
// ou relecture abandonnée). L'assistant reste ouvert : c'est une conversation,
// pas une boîte de dialogue qu'on referme.
function closePanelFor(ownerContents) {
  const ownerWindow = owningWindow(ownerContents);
  if (!ownerWindow) return;
  const win = orbitPanelWindows.get(`${ownerWindow.webContents.id}:proofread`);
  if (win && !win.isDestroyed()) win.close();
}

// Un panneau est une fenêtre d'interface comme les autres : ses appels IPC
// (correction, grammaire, assistant) doivent être acceptés.
function isOrbitPanel(contents) {
  if (!contents) return false;
  for (const win of orbitPanelWindows.values()) {
    if (!win.isDestroyed() && win.webContents.id === contents.id) return true;
  }
  return false;
}

// Règles de session d'une partition d'app : boucliers et mise à niveau HTTPS,
// bloqueur, autorisations, téléchargements, UA Google. Toutes idempotentes.
//
// Posées quand le <webview> de l'app s'attache — mais une fenêtre DÉTACHÉE
// peut s'ouvrir sur une partition dont le webview ne s'est pas encore attaché
// depuis le lancement (app en veille) : elle se retrouvait alors sans
// boucliers, sans bloqueur et sans question d'autorisation.
function setupPartitionSession(partition) {
  if (!partition || partition === 'default') return;
  try {
    const pSes = session.fromPartition(partition);
    setupHeaderBypass(pSes);
    setupPermissions(pSes);
    setupDownloads(pSes);
    // UA « client identifié » pour les requêtes Google (connexion Gmail/Drive,
    // « Se connecter avec Google »), pendant que la page garde CHROME_UA
    setupGoogleUA(pSes);
  } catch (err) {
    console.error('[orbit] règles de session non posées :', partition, err);
  }
}

// Ouvrir une app dans une fenêtre DÉTACHÉE (séparée), en réutilisant la même
// partition → session/connexion partagée avec l'onglet embarqué.
const attachDetachedPopupHandler = (contents, parentWindow) => {
  contents.setWindowOpenHandler(({ url: popupUrl }) => {
    if (
      popupUrl !== 'about:blank' &&
      !/^https?:\/\//.test(popupUrl)
    ) {
      void externalPopup(contents, popupUrl);
      return { action: 'deny' };
    }
    // Même filtre que dans la fenêtre principale : une pop-up publicitaire
    // n'a pas à s'ouvrir parce qu'on est dans une fenêtre détachée.
    if (popupUrl !== 'about:blank' && denyAdPopup(contents, popupUrl)) {
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent: parentWindow,
        width: 920,
        height: 720,
        maximizable: true,
        fullscreenable: true,
        autoHideMenuBar: true,
        backgroundColor: '#0a0a0f',
        webPreferences: {
          session: contents.session,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          spellcheck: true,
          preload: path.join(__dirname, 'credentials-preload.cjs'),
        },
      },
    };
  });
  attachChildWindows(contents);
};
const attachChildWindows = (contents) => {
  contents.on('did-create-window', (childWindow) => {
    trackPartition(childWindow.webContents, guestPartitions.get(contents.id));
    attachMouseNavigation(childWindow.webContents);
    childWindow.webContents.setUserAgent(CHROME_UA);
    attachPageShortcuts(childWindow.webContents);
    attachWindowShortcuts(childWindow.webContents);
    attachWindowContextMenu(childWindow.webContents, childWindow);
    attachWindowZoomPersistence(childWindow.webContents);
    // Une fenêtre ouverte depuis la page reprend son zoom, comme dans un
    // navigateur (sinon chaque lien ouvert repartait à 100 %).
    const inherited = windowZoomFor(contents);
    if (inherited !== defaultPageZoom) windowZoomFactors.set(childWindow.webContents.id, inherited);
    attachDetachedPopupHandler(childWindow.webContents, childWindow);
  });
};

const detachedWindows = new Map();
ipcMain.handle('app:openDetached', async (_e, { appId, url, partition, title, zoom, profileId } = {}) => {
  if (!url || !/^https?:\/\//.test(url) || !partition) return { success: false };
  setupPartitionSession(partition);
  if (!isPrivatePartition(partition)) {
    const extensionsReady = await ensureExtensionsForPartition(partition);
    if (!extensionsReady) {
      console.error('[orbit] certaines extensions n’ont pas pu être chargées avant l’ouverture détachée');
    }
  }
  const existing = detachedWindows.get(appId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return { success: true };
  }
  const icon = nativeImage.createFromPath(resourcePath('build/icon.png'));
  const win = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 600,
    minHeight: 400,
    maximizable: true,
    fullscreenable: true,
    title: title || 'Orbit',
    backgroundColor: '#0a0a0f',
    autoHideMenuBar: true,
    ...(process.platform !== 'darwin' && !icon.isEmpty() ? { icon } : {}),
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      // Le même preload que les pages embarquées : Ctrl + molette, vrais
      // dialogues (alert/confirm/prompt), remplissage des identifiants et
      // bouton de données de test marchent donc ici aussi.
      preload: path.join(__dirname, 'credentials-preload.cjs'),
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setUserAgent(CHROME_UA);
  attachPageShortcuts(win.webContents);
  attachWindowShortcuts(win.webContents);
  attachWindowContextMenu(win.webContents, win);
  trackPartition(win.webContents, partition);
  attachDetachedPopupHandler(win.webContents, win);
  attachMouseNavigation(win.webContents);
  attachWindowZoomPersistence(win.webContents);
  // Zoom mémorisé de l'app : la fenêtre s'ouvre à la même taille de texte que
  // l'onglet embarqué, pas à 100 % à chaque fois. La persistance ci-dessus
  // l'applique dès le premier chargement terminé (et après chaque navigation).
  // Sans valeur transmise, la fenêtre suit le zoom par défaut.
  if (zoom !== undefined && zoom !== null) windowZoomFactors.set(win.webContents.id, clampPageZoom(zoom));
  win.loadURL(url);
  detachedWindows.set(appId, win);
  // Pour la panique : profil de l'app (la fenêtre reste cachée tant qu'il est
  // verrouillé) et nature privée (la fenêtre est fermée).
  const winId = win.id;
  detachedInfo.set(winId, {
    profileId: typeof profileId === 'string' && profileId.length <= 200 ? profileId : null,
    private: isPrivatePartition(partition),
  });
  win.on('closed', () => {
    detachedWindows.delete(appId);
    detachedInfo.delete(winId);
  });
  return { success: true };
});

// Zoom à la molette : le preload de la page a déjà appliqué le facteur dans le
// guest ; on le renvoie à l'interface pour le persister sur l'app concernée.
ipcMain.on('guest:zoom', (event, payload = {}) => {
  const factor = Number(payload?.factor);
  if (!Number.isFinite(factor)) return;
  const zoom = Math.min(3, Math.max(0.5, factor));
  // Fenêtre détachée : la page a déjà appliqué son zoom (Ctrl + molette, côté
  // preload). On retient seulement la valeur pour la réappliquer après chaque
  // navigation, on affiche le palier et on nomme l'app d'origine pour que
  // l'interface la retrouve.
  const appId = detachedAppIdForWc(event.sender.id);
  if (appId) {
    windowZoomFactors.set(event.sender.id, zoom);
    showWindowZoom(event.sender, zoom);
  } else if (zoomTrackedContents.has(event.sender.id)) {
    // Pop-up : le zoom choisi à la molette tient jusqu'à sa fermeture, au
    // lieu de retomber au zoom par défaut à la navigation suivante.
    windowZoomFactors.set(event.sender.id, zoom);
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('orbit:guest-zoom', {
    wcId: event.sender.id,
    factor: zoom,
    dir: Math.sign(Number(payload?.dir) || 0),
    ...(appId ? { appId } : {}),
  });
});

// ---------------------------------------------------------------------------
// IPC — Extensions Chrome
// ---------------------------------------------------------------------------
ipcMain.handle('extensions:sync', (_event, list) => syncExtensions(list));
ipcMain.handle('extensions:ensureForPartition', async (_event, partition) => {
  if (
    typeof partition !== 'string' ||
    partition.length > 200 ||
    !/^(?:persist:|priv:)/.test(partition)
  ) {
    return { success: false, error: 'invalid-partition' };
  }
  const success = await ensureExtensionsForPartition(partition);
  return success
    ? { success: true }
    : { success: false, error: 'extension-load-failed' };
});

ipcMain.handle('extensions:pickFolder', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Choisir le dossier de l'extension (celui qui contient manifest.json)",
    properties: ['openDirectory'],
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('extensions:pickCrx', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Choisir un fichier d'extension (.crx)",
    properties: ['openFile'],
    filters: [{ name: 'Extension Chrome', extensions: ['crx'] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

// Sélecteur de fichier ZIP pour installation
ipcMain.handle('extensions:pickZip', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisir un fichier ZIP d\'extension',
    properties: ['openFile'],
    filters: [{ name: 'Archive ZIP', extensions: ['zip'] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

// ---------------------------------------------------------------------------
// IPC — Export extension (packager en ZIP installable)
// ---------------------------------------------------------------------------

// Crée un ZIP du contenu d'une extension (dossier source) pour l'installer
// comme une extension Chrome classique (fichier .zip ou .crx).
async function exportExtensionToZip(extDir, zipPath) {
  const fs2 = await import('fs');
  const archiver = await import('archiver');
  const out = fs2.createWriteStream(zipPath);
  const archive = archiver.create('zip', { zlib: { level: 9 } });
  archive.pipe(out);

  // Parcours récursif du dossier source
  const walk = (dir) => {
    const entries = fs2.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(extDir, full);
      if (entry.isDirectory()) {
        archive.directory(full, rel);
        walk(full);
      } else {
        archive.append(fs2.createReadStream(full), { name: rel });
      }
    }
  };

  walk(extDir);
  await archive.finalize();
  return zipPath;
}

// Export de l'extension Fake Data Filler bundled avec Orbit
handleFromUi('extensions:exportFakeData', async () => {
  try {
    const srcDir = path.join(__dirname, 'extensions', 'fake-data-filler-orbit');
    const destDir = app.getPath('downloads');
    const zipName = 'fake-data-filler-orbit.zip';
    const zipPath = path.join(destDir, zipName);

    if (fs.existsSync(srcDir)) {
      await exportExtensionToZip(srcDir, zipPath);
    } else {
      const bundledZip = resourcePath(path.join('extensions-dist', zipName));
      if (fs.existsSync(bundledZip)) {
        await fs.promises.copyFile(bundledZip, zipPath);
      } else {
        // Ni sources ni archive embarquée : c'est le cas NORMAL dans un paquet
        // publié depuis que les extensions sont téléchargées. On va donc la
        // chercher au catalogue — avec les mêmes contrôles de taille et
        // d'empreinte que n'importe quelle installation.
        const store = await loadExtensionStore();
        const catalog = await store.fetchCatalog({ cachePath: extensionCatalogCache() });
        const entry = (catalog.extensions || []).find((item) => item.file === zipName);
        if (!entry) {
          return { success: false, error: 'Archive Fake Data introuvable au catalogue' };
        }
        const downloaded = await store.downloadExtension({
          entry,
          destDir: path.join(app.getPath('userData'), 'extensions', 'downloads'),
          url: catalog.url,
        });
        if (!downloaded.success) return downloaded;
        await fs.promises.copyFile(downloaded.zipPath, zipPath);
        await fs.promises.rm(downloaded.zipPath, { force: true });
      }
    }
    return { success: true, zipPath };
  } catch (err) {
    console.error('[orbit] export fake data échoué :', err.message);
    return { success: false, error: String(err.message || err) };
  }
});

// Extensions OPTIONNELLES livrées avec Orbit (archives non installées).
//
// Ce chemin-là ne sert plus qu'en développement et aux anciens paquets : les
// archives ne sont plus embarquées dans l'application (voir
// `extensions:catalog`). Son absence n'est donc pas une erreur, juste une
// liste vide.
ipcMain.handle('extensions:listBundled', () => {
  try {
    const catalogPath = resourcePath(path.join('extensions-dist', 'catalog.json'));
    if (!fs.existsSync(catalogPath)) return { success: true, extensions: [] };
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const dir = path.dirname(catalogPath);
    const extensions = (Array.isArray(catalog.extensions) ? catalog.extensions : [])
      .filter((e) => e?.file)
      .map((e) => ({ ...e, zipPath: path.join(dir, e.file) }))
      .filter((e) => fs.existsSync(e.zipPath));
    return { success: true, extensions };
  } catch (err) {
    return { success: false, error: String(err?.message || err) };
  }
});

// --- Magasin d'extensions (catalogue publié, archives téléchargées) --------
//
// Le module est chargé à la demande : un utilisateur qui n'ouvre jamais
// l'onglet Extensions ne paie ni son code ni son cache.
let extensionStore = null;
async function loadExtensionStore() {
  if (!extensionStore) extensionStore = await import('./extension-store.js');
  return extensionStore;
}

const extensionCatalogCache = () =>
  path.join(app.getPath('userData'), 'extension-catalog.json');

ipcMain.handle('extensions:catalog', async (_event, { refresh } = {}) => {
  try {
    const store = await loadExtensionStore();
    return await store.fetchCatalog({ cachePath: extensionCatalogCache(), refresh: !!refresh });
  } catch (err) {
    return { success: false, extensions: [], error: String(err?.message || err) };
  }
});

// Installation depuis le catalogue : on RE-LIT le catalogue (cache frais ou
// réseau) au lieu de faire confiance à ce que le renderer renvoie. Le
// renderer ne transmet qu'un nom de fichier ; taille et empreinte attendues
// viennent du catalogue, jamais de lui.
ipcMain.handle('extensions:installFromCatalog', async (_event, { file } = {}) => {
  let zipPath = null;
  try {
    const store = await loadExtensionStore();
    const catalog = await store.fetchCatalog({ cachePath: extensionCatalogCache() });
    const entry = (catalog.extensions || []).find((item) => item.file === file);
    if (!entry) {
      return { success: false, error: 'Cette extension n’est pas (ou plus) au catalogue.' };
    }
    // Orbit lancé depuis les sources (non empaqueté) a déjà le code de la
    // prochaine version : il accepte les extensions qui l'exigent.
    if (app.isPackaged && !isCompatibleWithOrbit(entry, app.getVersion())) {
      return {
        success: false,
        error: `Cette extension nécessite Orbit ${entry.minOrbitVersion} ou plus récent (vous avez ${app.getVersion()}). Mettez Orbit à jour, puis réessayez.`,
      };
    }
    const downloads = path.join(app.getPath('userData'), 'extensions', 'downloads');
    const download = await store.downloadExtension({ entry, destDir: downloads, url: catalog.url });
    if (!download.success) return download;
    zipPath = download.zipPath;
    const installed = await installExtensionFromZip(zipPath);
    return installed;
  } catch (err) {
    console.error('[orbit] installation depuis le catalogue échouée:', err);
    return { success: false, error: String(err?.message || err) };
  } finally {
    // L'archive a été extraite : la garder ne sert qu'à occuper le disque.
    if (zipPath) {
      try {
        fs.rmSync(zipPath, { force: true });
      } catch { /* sans conséquence */ }
    }
  }
});

// Installation depuis un fichier ZIP (extrait puis chargé comme extension).
//
// Fonction et non handler : le magasin d'extensions télécharge une archive
// avant de l'installer, et doit emprunter EXACTEMENT ce chemin — extraction,
// contrôle du manifeste, déchargement de l'ancienne version, chargement.
async function installExtensionFromZip(zipPath) {
  try {
    // Vérifier que le fichier existe
    if (!fs.existsSync(zipPath)) {
      return { success: false, error: 'Fichier ZIP introuvable' };
    }

    // Extraire le ZIP dans un dossier temporaire
    const tempDir = path.join(app.getPath('userData'), 'extensions', `zip-temp-${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    // Extraire le ZIP (linux: unzip, windows: powershell). La sortie des deux
    // commandes ne sert à rien en cas de succès : seul l'échec parle, via
    // l'exception.
    if (process.platform === 'win32') {
      // Même principe que la branche POSIX : les arguments partent en tableau,
      // ce qui supprime la couche cmd.exe et son expansion de `%VAR%`. Le
      // doublement des apostrophes reste nécessaire — mais lui, c'est bien la
      // règle de PowerShell, et il s'applique à l'intérieur de SON argument.
      const { execFileSync } = await import('child_process');
      try {
        execFileSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${tempDir.replace(/'/g, "''")}' -Force`,
          ],
          { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
        );
      } catch (e) {
        throw new Error(`Échec extraction ZIP (PowerShell): ${e.stderr || e.message}`);
      }
    } else {
      // Arguments passés en TABLEAU, sans shell : il n'y a alors plus rien à
      // échapper. L'ancienne version doublait les apostrophes (`'` → `''`),
      // ce qui est la règle de PowerShell — en shell POSIX, `''` à l'intérieur
      // de guillemets simples ne protège rien, il ferme et rouvre la chaîne.
      // L'apostrophe était donc silencieusement PERDUE : une extension rangée
      // sous un dossier « O'Brien » ne s'installait pas, avec pour seul
      // message une erreur d'unzip sur un chemin introuvable.
      const { execFileSync } = await import('child_process');
      try {
        execFileSync('unzip', ['-o', zipPath, '-d', tempDir], {
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (e) {
        throw new Error(`Échec extraction ZIP (unzip): ${e.stderr || e.stdout || e.message}`);
      }
    }
    console.log('[orbit] ZIP extrait:', zipPath, '→', tempDir);

    // Vérifier que l'extraction a fonctionné
    const extractList = fs.readdirSync(tempDir);
    if (extractList.length === 0) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      return { success: false, error: 'Le ZIP est vide ou l\'extraction a échoué' };
    }
    console.log('[orbit] Contenu extrait:', extractList.join(', '));

    // Vérifier que manifest.json existe
    const manifestPath = path.join(tempDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      return { success: false, error: 'Le ZIP ne contient pas de manifest.json' };
    }

    // Lire le manifeste AVANT le chargement : une réinstallation du même ZIP
    // doit décharger l'ancienne version (repérée par son nom) dans chaque
    // session, sinon les DEUX versions du content script tournent en parallèle
    // (ex : color picker qui remplace le menu contextuel alors que la nouvelle
    // ne le touche plus).
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const extName = String(manifest.name || '');

    // Dossier d'installation STABLE, dérivé du nom : l'ID d'une extension non
    // packagée est calculé à partir de son CHEMIN. Installer chaque version
    // dans `zip-temp-<horodatage>` donnait donc un nouvel ID à chaque mise à
    // jour, et les réglages de l'extension (chrome.storage.local : snippets,
    // notes, préférences…) restaient rangés sous l'ancien ID — d'où des
    // réglages « effacés » après une mise à jour. Même dossier = même ID.
    // Le nettoyage ne doit JAMAIS emporter une extraction encore utilisée :
    // les extensions installées avant le dossier stable `zip-<nom>` vivent
    // encore dans des `zip-temp-*`, et c'est de là qu'elles sont chargées.
    const extRoot = path.join(app.getPath('userData'), 'extensions');
    const keepDirs = [tempDir, ...enabledExtensions.map((e) => e.path).filter(Boolean)];
    for (const partition of knownPartitions) {
      try {
        const ses = getSessionForPartition(partition);
        const getAll = () =>
          typeof ses.extensions?.getAllExtensions === 'function'
            ? ses.extensions.getAllExtensions()
            : ses.getAllExtensions();
        for (const loadedExt of getAll()) {
          if (loadedExt.path) keepDirs.push(loadedExt.path);
        }
      } catch { /* session indisponible */ }
    }
    pruneStaleInstallDirs(extRoot, { keep: keepDirs });
    const targetDir = path.join(extRoot, `zip-${extensionDirSlug(extName)}`);
    // Anciens noms (extension renommée) : la version installée sous l'un
    // d'eux est remplacée, pas doublée.
    let formerNames = [];
    try {
      const m = JSON.parse(fs.readFileSync(path.join(tempDir, 'manifest.json'), 'utf8'));
      formerNames = (Array.isArray(m.orbit?.formerNames) ? m.orbit.formerNames : []).map(String).slice(0, 5);
    } catch {
      /* manifeste déjà validé plus haut */
    }
    const sameName = (n) => n === extName || formerNames.includes(n);
    const formerDirs = [];

    // Ancien ID de l'extension dans chaque session, mémorisé avant déchargement.
    const previousIds = new Map();
    for (const partition of knownPartitions) {
      try {
        const ses = getSessionForPartition(partition);
        const getAll = () =>
          typeof ses.extensions?.getAllExtensions === 'function'
            ? ses.extensions.getAllExtensions()
            : ses.getAllExtensions();
        for (const loaded of getAll()) {
          if (sameName(loaded.name)) {
            if (loaded.name !== extName && loaded.path && loaded.path !== targetDir) formerDirs.push(loaded.path);
            previousIds.set(partition, loaded.id);
            sesExtensions(ses).removeExtension(loaded.id);
            loadedPerPartition.get(partition)?.delete(loaded.id);
          }
        }
      } catch { /* ignore */ }
    }

    // Remplacement atomique (retour arrière si le renommage échoue).
    const backupDir = replaceExtensionDir(tempDir, targetDir);

    // Charger l'extension
    console.log('[orbit] chargement extension depuis:', targetDir);
    let ext;
    try {
      ext = await sesExtensions(session.defaultSession).loadExtension(targetDir);
    } catch (loadError) {
      // Version qui ne se charge pas (manifeste refusé… ) : on remet la
      // précédente en place plutôt que de laisser l'utilisateur sans
      // extension du tout.
      if (backupDir) {
        try {
          fs.rmSync(targetDir, { recursive: true, force: true });
          fs.renameSync(backupDir, targetDir);
          await sesExtensions(session.defaultSession).loadExtension(targetDir).catch(() => {});
        } catch { /* l'ancienne version reste dans le dossier de sauvegarde */ }
      }
      throw loadError;
    }

    // Migration du stockage hérité : la première mise à jour après ce
    // changement d'ID ne doit pas coûter ses snippets à l'utilisateur. On
    // décharge juste après le premier chargement (le temps de connaître le
    // nouvel ID), on recopie, puis on recharge.
    const previousId = previousIds.values().next().value;
    if (previousId && previousId !== ext.id) {
      const storagePaths = [];
      for (const partition of knownPartitions) {
        try {
          storagePaths.push(getSessionForPartition(partition).storagePath);
        } catch { /* session indisponible */ }
      }
      sesExtensions(session.defaultSession).removeExtension(ext.id);
      const migrated = copyExtensionStorage({ storagePaths, fromId: previousId, toId: ext.id });
      if (migrated > 0) console.log('[orbit] réglages de', extName, 'repris de l’ancienne installation');
      ext = await sesExtensions(session.defaultSession).loadExtension(targetDir);
    }

    // Le dossier de sauvegarde ne sert plus : la nouvelle version est chargée.
    discardDirectory(backupDir);
    // Dossier de l'ancienne version, installée sous un ancien nom.
    for (const dir of new Set(formerDirs)) {
      if (path.resolve(dir).startsWith(path.resolve(extRoot) + path.sep)) discardDirectory(dir);
    }
    console.log('[orbit] extension chargée:', ext.name, 'id:', ext.id);
    return {
      success: true,
      extension: {
        id: ext.id,
        name: ext.name,
        formerNames,
        version: ext.version,
        path: targetDir,
        managed: false,
        source: 'zip',
      },
    };
  } catch (err) {
    console.error('[orbit] installation depuis ZIP échouée:', err);
    return { success: false, error: String(err.message || err) };
  }
}

ipcMain.handle('extensions:installFromZip', (_event, zipPath) => installExtensionFromZip(zipPath));

ipcMain.handle('extensions:install', async (_event, { kind, path: extPath } = {}) => {
  try {
    let dir = extPath;
    let managed = false;
    if (kind === 'crx') {
      // Dossier stable (pas d'horodatage) : une réinstallation garde le même
      // chemin, et donc le même emplacement de stockage sur le disque.
      const name = path.basename(extPath, '.crx');
      const extRoot = path.join(app.getPath('userData'), 'extensions');
      const staged = path.join(extRoot, `crx-temp-${Date.now()}`);
      await unpackCrx(extPath, staged);
      const target = path.join(extRoot, `crx-${extensionDirSlug(name, 'ext')}`);
      dir = target;
      discardDirectory(replaceExtensionDir(staged, target));
      managed = true;
    }
    // Chargement de validation sur la session par défaut
    const ext = await sesExtensions(session.defaultSession).loadExtension(dir);
    return {
      success: true,
      extension: {
        id: ext.id,
        name: ext.name,
        version: ext.version,
        path: dir,
        managed,
        source: kind === 'crx' ? 'crx' : 'folder',
      },
    };
  } catch (err) {
    console.error('[orbit] installation extension échouée:', err);
    return { success: false, error: String(err.message || err) };
  }
});

// Installation directe depuis le Chrome Web Store (collez l'URL ou l'ID)
ipcMain.handle('extensions:installWebStore', async (_event, { idOrUrl } = {}) => {
  try {
    const extId = extractExtensionId(idOrUrl);
    if (!extId) {
      return {
        success: false,
        error: "Collez l'URL de l'extension (chromewebstore.google.com/…) ou son ID",
      };
    }

    const extRoot = path.join(app.getPath('userData'), 'extensions');
    fs.mkdirSync(extRoot, { recursive: true });
    const tmpCrx = path.join(extRoot, `.cws-${extId}-${Date.now()}.crx`);

    const ok = await downloadCrxFromWebStore(extId, tmpCrx);
    if (!ok) {
      return {
        success: false,
        error:
          'Téléchargement impossible depuis le Chrome Web Store (extension payante, retirée ou ID invalide ?)',
      };
    }

    // Dossier stable, là aussi, pour ne pas laisser un dossier orphelin par
    // mise à jour (l'ID d'un CRX vient de sa clé, mais le PATH de chargement
    // reste ce qu'on enregistre dans la liste des extensions installées).
    const staged = path.join(extRoot, `.cws-temp-${extId}`);
    try {
      await unpackCrx(tmpCrx, staged);
    } finally {
      try { fs.unlinkSync(tmpCrx); } catch { /* ignore */ }
    }
    const dir = path.join(extRoot, extId);
    discardDirectory(replaceExtensionDir(staged, dir));

    const ext = await sesExtensions(session.defaultSession).loadExtension(dir);
    return {
      success: true,
      extension: {
        id: ext.id,
        name: ext.name,
        version: ext.version,
        path: dir,
        managed: true,
        source: 'webstore',
      },
    };
  } catch (err) {
    console.error('[orbit] installation web store échouée:', err);
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('extensions:uninstall', (_event, { id, path: extPath, managed } = {}) => {
  try {
    // App d'extension (Onda…) : ses données et fichiers partent avec elle.
    const appId = extPath ? extensionApps.appIdOfPath(extPath) : null;
    removeExtensionFromAll(id, managed ? extPath : null);
    if (appId) extensionApps.purge(appId);
    enabledExtensions = enabledExtensions.filter((e) => e.id !== id);
    return { success: true };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// Infos d'affichage d'une extension (nom, version, icône, page d'options)
// pour la barre d'extensions de l'en-tête (comme un navigateur).
// L'icône est lue depuis le disque et renvoyée en data URL : les ressources
// chrome-extension:// non listées dans web_accessible_resources sont bloquées
// par Chromium (ERR_BLOCKED_BY_CLIENT) depuis la page React.
ipcMain.handle('extensions:getInfo', (_event, { path: extPath } = {}) => {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'));
    const icons = manifest.icons || {};
    const sizes = Object.keys(icons).map(Number).sort((a, b) => b - a);

    let iconUrl = null;
    if (sizes.length > 0) {
      try {
        const iconFile = icons[sizes[0]];
        const iconPath = path.join(extPath, iconFile);
        if (fs.existsSync(iconPath)) {
          const ext = path.extname(iconFile).toLowerCase();
          const mime =
            ext === '.svg' ? 'image/svg+xml' :
            ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
            ext === '.gif' ? 'image/gif' :
            ext === '.webp' ? 'image/webp' :
            ext === '.ico' ? 'image/x-icon' :
            'image/png';
          iconUrl = `data:${mime};base64,${fs.readFileSync(iconPath).toString('base64')}`;
        }
      } catch {
        /* icône illisible → placeholder */
      }
    }

    // Avertissements : ce que cette extension précise ne pourra pas faire ici.
    // La liste des API réellement absentes est relevée à la main sur la version
    // d'Electron embarquée — voir electron/extension-warnings.js, qui explique
    // la méthode et ce que le relevé a corrigé (les anciens messages
    // décourageaient à tort TOUTE extension Manifest V3).
    const warnings = extensionWarnings(manifest);

    return {
      success: true,
      info: {
        name: manifest.name,
        version: manifest.version,
        manifestVersion: manifest.manifest_version || 2,
        hasOptions: Boolean(manifest.options_ui?.page || manifest.options_page),
        // Extension sans panneau mais avec une action dans la page (Sticky
        // Notes, Color Picker…) : un clic dans la barre la déclenche, au lieu
        // d'un bouton flottant posé sur chaque site.
        launcher:
          typeof manifest.orbit?.launcher === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(manifest.orbit.launcher)
            ? manifest.orbit.launcher
            : null,
        // Panneau d'action : l'interface principale de la plupart des
        // extensions. S'il existe, un clic sur l'icône doit l'ouvrir plutôt
        // que de proposer un menu « Options / Désactiver ».
        hasPopup: Boolean(
          manifest.action?.default_popup || manifest.browser_action?.default_popup
        ),
        iconUrl,
        warnings,
        // Une extension peut déclarer qu'elle active une app NATIVE d'Orbit
        // (`orbit.nativeApp`). Elle ne fournit pas le code (il est dans Orbit),
        // elle sert de paquet d'installation/activation partageable.
        nativeApp: manifest.orbit?.nativeApp || null,
        // App portée par l'extension elle-même (`orbit.app`) : son code est
        // dans le ZIP, Orbit ne fait que l'afficher.
        app: extensionApps.appIdOfPath(extPath) || null,
      },
    };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// Ouvre la page d'options d'une extension (chrome-extension://<id>/options.html)
// Fiabilisé : on ATTEND le chargement de l'extension avant d'ouvrir la page
// (sinon la fenêtre s'affiche vide/morte), on force le focus, et les erreurs
// remontent à l'interface au lieu de laisser une fenêtre inerte.
ipcMain.handle('extensions:openOptions', async (_event, { id, path: extPath, partition } = {}) => {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'));
    const optionsPage = manifest.options_ui?.page || manifest.options_page;
    if (!optionsPage) {
      return { success: false, error: "Cette extension n'a pas de page d'options" };
    }

    // La page d'options tourne dans la MÊME partition que l'app active : c'est
    // elle que les content scripts de l'extension utilisent (chaque webview
    // d'app a sa propre partition → son propre chrome.storage.local).
    // Si on ouvrait les options dans une partition dédiée, les snippets
    // enregistrés dans la page d'options n'atteindraient JAMAIS les content
    // scripts des apps (partitions différentes = storages différentes).
    // Chute sur la partition par défaut `persist:default` (apps du profil par
    // défaut) quand aucune app n'est active.
    const ses = partition ? session.fromPartition(partition) : session.defaultSession;
    const getAll = () =>
      typeof ses.extensions?.getAllExtensions === 'function'
        ? ses.extensions.getAllExtensions()
        : ses.getAllExtensions();
    if (!getAll().some((e) => e.id === id)) {
      await sesExtensions(ses).loadExtension(extPath);
    }
    // Réglages partagés : la page s'ouvre sur la copie de référence, et ce
    // qu'on y enregistre vaut ensuite pour toutes les sessions.
    const flags = readOrbitManifestFlags(extPath);
    const sharedPartition = partition || 'default';
    if (flags.sharedSettings) await syncSharedSettings(sharedPartition, { id, path: extPath });

    const win = new BrowserWindow({
      width: 900,
      height: 700,
      minWidth: 480,
      minHeight: 420,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: ses,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: true,
      },
    });

    // Afficher + focus UNE FOIS la page prête (évite la fenêtre blanche inerte)
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });

    await win.loadURL(`chrome-extension://${id}/${optionsPage}`);
    if (flags.sharedSettings) followSharedSettings(win, sharedPartition, flags.name);
    return { success: true };
  } catch (err) {
    console.error("[orbit] ouverture page d'options échouée:", err);
    return { success: false, error: String(err.message || err) };
  }
});

// ---------------------------------------------------------------------------
// Popup d'action d'une extension — le panneau qui s'ouvre sous son icône
// ---------------------------------------------------------------------------
// C'est l'interface PRINCIPALE de la plupart des extensions (Wappalyzer,
// Lighthouse, gestionnaires de mots de passe…). Orbit ne l'ouvrait pas : un
// clic sur l'icône ne proposait que « Options » et « Désactiver », donc ces
// extensions étaient installables mais inutilisables.
//
// Deux détails font la différence entre « ça s'ouvre » et « ça sert » :
//   • la SESSION : le popup doit tourner dans la partition de l'app affichée,
//     sinon il lit un autre chrome.storage que les content scripts ;
//   • l'ONGLET ACTIF : voir extension-popup-preload.cjs — sans cette rustine le
//     popup s'ouvre pour annoncer qu'aucune page n'est ouverte.
//
// Taille : Chrome ajuste le popup à son contenu. On fait pareil après le rendu,
// dans les bornes de Chrome (25×25 minimum, 800×600 maximum).
const POPUP_MAX = { width: 800, height: 600 };
const POPUP_MIN = { width: 240, height: 100 };

let extensionPopup = null;

function closeExtensionPopup() {
  if (extensionPopup && !extensionPopup.isDestroyed()) extensionPopup.close();
  extensionPopup = null;
}

ipcMain.handle(
  'extensions:openPopup',
  async (
    event,
    { id, path: extPath, partition, activeTabId, activeTabUrl, activeTabTitle, anchor } = {}
  ) => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(extPath, 'manifest.json'), 'utf8'));
      // `action` en Manifest V3, `browser_action` en V2 : les deux existent
      // encore dans la nature.
      const popupPage =
        manifest.action?.default_popup || manifest.browser_action?.default_popup || '';
      if (!popupPage) return { success: false, error: 'Cette extension n’a pas de panneau' };

      const ses = partition ? session.fromPartition(partition) : session.defaultSession;
      const getAll = () =>
        typeof ses.extensions?.getAllExtensions === 'function'
          ? ses.extensions.getAllExtensions()
          : ses.getAllExtensions();
      if (!getAll().some((e) => e.id === id)) await sesExtensions(ses).loadExtension(extPath);

      // Un seul panneau à la fois, comme dans un navigateur : rouvrir sur une
      // autre icône remplace le précédent au lieu de les empiler.
      closeExtensionPopup();

      const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
      const win = new BrowserWindow({
        width: 380,
        height: 480,
        ...POPUP_MIN,
        parent: parent && !parent.isDestroyed() ? parent : undefined,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        show: false,
        backgroundColor: '#ffffff',
        webPreferences: {
          session: ses,
          nodeIntegration: false,
          contextIsolation: true,
          // Bac à sable ACTIF : le preload de la rustine n'utilise que
          // `webFrame` et `process.argv`, tous deux disponibles dans un
          // preload sandboxé (vérifié sous Electron 45). L'ancien
          // `sandbox: false` n'était pas nécessaire.
          sandbox: true,
          preload: path.join(__dirname, 'extension-popup-preload.cjs'),
          additionalArguments: [
            `--orbit-active-tab=${Number(activeTabId) || -1}`,
            // Encodés : une URL contient des caractères qui couperaient
            // l'argument en deux (espaces, guillemets selon la plate-forme).
            `--orbit-active-url=${encodeURIComponent(String(activeTabUrl || ''))}`,
            `--orbit-active-title=${encodeURIComponent(String(activeTabTitle || ''))}`,
          ],
        },
      });
      extensionPopup = win;

      // Un panneau qui « ouvre un onglet » (rapport PageSpeed, page d'aide…)
      // passe par `window.open`. Sans gestionnaire, Electron ouvrirait une
      // fenêtre nue, hors de l'habillage d'Orbit et hors de ses règles de
      // liens. On réutilise donc le même chemin que les liens des apps.
      win.webContents.setWindowOpenHandler(openExternalHandler);
      win.on('closed', () => {
        if (extensionPopup === win) extensionPopup = null;
      });
      // Se referme en cliquant ailleurs, comme un vrai popup de navigateur.
      // Ne se déclenche que si le panneau a PRIS le focus (l'utilisateur a
      // cliqué dedans) : à l'ouverture il ne l'a pas, volontairement — voir
      // `showInactive` plus bas. La fermeture au clic dans Orbit est pilotée
      // par l'interface, qui appelle `extensions:closePopup`.
      win.on('blur', () => win.close());

      await win.loadURL(`chrome-extension://${id}/${popupPage}`);

      // Ajustement à la taille du contenu. Mesuré APRÈS le premier rendu :
      // beaucoup de popups construisent leur contenu en JavaScript, donc la
      // mesure faite au chargement vaudrait zéro.
      try {
        const size = await win.webContents.executeJavaScript(`new Promise((r) => {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const d = document.documentElement, b = document.body;
            r({ w: Math.max(d.scrollWidth, b ? b.scrollWidth : 0), h: Math.max(d.scrollHeight, b ? b.scrollHeight : 0) });
          }));
        })`);
        const w = Math.min(POPUP_MAX.width, Math.max(POPUP_MIN.width, Math.ceil(size.w) || 380));
        const h = Math.min(POPUP_MAX.height, Math.max(POPUP_MIN.height, Math.ceil(size.h) || 480));
        win.setContentSize(w, h);
      } catch {
        /* mesure impossible : on garde la taille par défaut */
      }

      // Ancrage sous l'icône cliquée. `anchor` est en coordonnées de la fenêtre
      // hôte ; on le ramène à l'écran, puis on le ramène DANS l'écran — un
      // panneau à moitié dehors est pire qu'un panneau décalé.
      try {
        const [pw, ph] = win.getSize();
        const host = parent && !parent.isDestroyed() ? parent.getBounds() : null;
        if (host && anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
          const area = screen.getDisplayMatching(host).workArea;
          const x = Math.round(Math.min(Math.max(host.x + anchor.x - pw / 2, area.x), area.x + area.width - pw));
          const y = Math.round(Math.min(Math.max(host.y + anchor.y, area.y), area.y + area.height - ph));
          win.setPosition(x, y);
        } else if (host) {
          win.center();
        }
      } catch {
        /* positionnement impossible : la fenêtre reste où Electron l'a mise */
      }

      // AFFICHÉ SANS PRENDRE LE FOCUS — ce n'est pas un détail cosmétique.
      //
      // Pour Electron, l'onglet « actif » est la page FOCALISÉE. Donner le
      // focus au panneau fait donc de LUI l'onglet actif : la tâche de fond de
      // l'extension interroge alors `chrome.tabs.query({ active: true })`,
      // reçoit sa propre page `chrome-extension://…`, et conclut qu'aucune
      // page n'est ouverte. C'est très exactement l'erreur « no active tab
      // found » de Wappalyzer, et la raison pour laquelle son panneau
      // s'ouvrait en disant n'avoir rien à analyser.
      //
      // En laissant le focus à la fenêtre d'Orbit, la page de l'app reste
      // l'onglet actif et l'extension la trouve. Un clic dans le panneau lui
      // donne le focus normalement (saisie au clavier comprise) ; il se
      // referme alors sur `blur`, comme un panneau de navigateur.
      win.showInactive();
      return { success: true };
    } catch (err) {
      console.error('[orbit] ouverture du panneau d’extension échouée:', err);
      return { success: false, error: String(err.message || err) };
    }
  }
);

ipcMain.handle('extensions:closePopup', () => {
  closeExtensionPopup();
  return { success: true };
});

// ---------------------------------------------------------------------------
// IPC — Outils développeur : « Base de données » et « API »
//
// Même principe que le Téléphone : le code est dans Orbit, mais rien n'est
// chargé ni accepté tant qu'une extension active ne déclare pas
// `orbit.nativeApp: "database"` ou `"api"`. Les pilotes SQL (mysql2, pg,
// mssql) ne sont importés qu'à la première connexion de leur type.
// ---------------------------------------------------------------------------
let databaseRuntime = null;
let databaseDrivers = null;
let apiRuntime = null;

function requireNativeApp(kind, label) {
  // Ancienne extension « interrupteur » ou app d'extension du même nom.
  if (nativeAppsKnown && !nativeAppKinds.has(kind) && !extensionApps.has(kind)) {
    throw new Error(`Cette fonction est fournie par l'extension « ${label} » : installez-la pour l'utiliser.`);
  }
}

async function loadDatabase() {
  requireNativeApp('database', 'Orbit Base de données');
  if (!databaseRuntime) {
    databaseRuntime = await import('./database.js');
    const driverStore = await import('./db-drivers.js');
    const catalog = await loadExtensionStore();
    databaseRuntime.init(
      app.getPath('userData'),
      {
        available: await secureStore.isAvailable(),
        encrypt: (text) => secureStore.encryptToBase64(String(text)),
        decrypt: (b64) => secureStore.decryptFromBase64(b64),
      },
      {
        // SQL Server n'est pas embarqué : téléchargé et vérifié à la première
        // connexion (voir db-drivers.js). En développement, le module installé
        // par npm sert directement, sauf ORBIT_DRIVERS_FROM_NETWORK=1.
        loadDriver: (name) =>
          driverStore.loadDriver(name, {
            dir: path.join(app.getPath('userData'), 'db-drivers'),
            catalogUrl: catalog.catalogUrl(),
            fetch: (url) => net.fetch(url),
            preferBundled: !app.isPackaged && process.env.ORBIT_DRIVERS_FROM_NETWORK !== '1',
          }),
      }
    );
    databaseDrivers = driverStore;
  }
  return databaseRuntime;
}

async function loadApiClient() {
  requireNativeApp('api', 'Orbit API');
  if (!apiRuntime) apiRuntime = await import('./api-client.js');
  return apiRuntime;
}

// Contrat `{ success, ... }` : une erreur de pilote (mot de passe refusé,
// syntaxe SQL…) revient en clair dans `error`, jamais en exception.
function devGuard(loader, fn) {
  return async (_event, payload = {}) => {
    try {
      const mod = await loader();
      return (await fn(mod, payload || {})) ?? { success: true };
    } catch (err) {
      return { success: false, error: String(err?.message || err) };
    }
  };
}

function handleDevFromUi(channel, loader, fn) {
  handleFromUi(channel, devGuard(loader, fn));
}

handleDevFromUi('db:driverStatus', loadDatabase, (_db, p) => ({
  success: true,
  ...databaseDrivers.driverStatus({ mssql: 'mssql', oracle: 'oracledb' }[p.driver] || '', { dir: path.join(app.getPath('userData'), 'db-drivers') }),
}));
handleDevFromUi('db:list', loadDatabase, (db) => ({ success: true, connections: db.list() }));
handleDevFromUi('db:save', loadDatabase, (db, p) => db.upsert(p));
handleDevFromUi('db:remove', loadDatabase, (db, p) => db.remove(p.id));
handleDevFromUi('db:test', loadDatabase, (db, p) => db.test(p));
handleDevFromUi('db:connect', loadDatabase, (db, p) => db.connect(p.id));
handleDevFromUi('db:disconnect', loadDatabase, (db, p) => db.disconnect(p.id));
handleDevFromUi('db:tables', loadDatabase, (db, p) => db.tables(p.id));
handleDevFromUi('db:schema', loadDatabase, (db, p) => db.schema(p.id));
handleDevFromUi('db:columns', loadDatabase, (db, p) => db.columns(p.id, p.schema, p.table));
handleDevFromUi('db:query', loadDatabase, (db, p) => db.query(p.id, String(p.sql || ''), p.params || []));
handleDevFromUi('db:browse', loadDatabase, (db, p) => db.browse(p.id, p));
handleDevFromUi('db:update', loadDatabase, (db, p) => db.updateRow(p.id, p));
handleDevFromUi('db:insert', loadDatabase, (db, p) => db.insertRow(p.id, p));
handleDevFromUi('db:delete', loadDatabase, (db, p) => db.deleteRow(p.id, p));
handleDevFromUi('db:analyze', loadDatabase, (db, p) => db.analyze(p.id, p.schema, p.table));
handleFromUi('db:pickSqlite', async (_e, { create } = {}) => {
  const opts = {
    title: create ? 'Nouvelle base SQLite' : 'Ouvrir une base SQLite',
    filters: [
      { name: 'SQLite', extensions: ['sqlite', 'sqlite3', 'db', 'db3', 's3db'] },
      { name: 'Tous les fichiers', extensions: ['*'] },
    ],
  };
  const res = create
    ? await dialog.showSaveDialog(mainWindow, { ...opts, defaultPath: 'base.sqlite' })
    : await dialog.showOpenDialog(mainWindow, { ...opts, properties: ['openFile'] });
  const file = create ? res.filePath : res.filePaths?.[0];
  return res.canceled || !file ? { success: false, canceled: true } : { success: true, file };
});

handleDevFromUi('api:send', loadApiClient, (api, p) => api.send(p, { canRead: isGrantedDevFile }));
handleDevFromUi('api:cancel', loadApiClient, (api, p) => api.cancel(p.id));

// Fichiers des outils développeur (.sql, .http, collections, exports) :
// toujours choisis par l'utilisateur dans une boîte de dialogue.
//
// Le processus principal ne lit ni n'écrit un chemin que parce que
// l'interface le lui donne : seuls les fichiers passés par une boîte de
// dialogue pendant cette session sont autorisés (réécrire un .sql ouvert,
// joindre un fichier à une requête). Un chemin inventé est refusé.
const grantedDevFiles = new Set();
const grantDevFile = (file) => {
  if (file) grantedDevFiles.add(path.resolve(file));
  return file;
};
const isGrantedDevFile = (file) => Boolean(file) && grantedDevFiles.has(path.resolve(String(file)));
handleFromUi('devfiles:open', async (_e, { title, filters } = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: title || 'Ouvrir',
    properties: ['openFile'],
    filters: Array.isArray(filters) ? filters : undefined,
  });
  const file = grantDevFile(res.filePaths?.[0]);
  if (res.canceled || !file) return { success: false, canceled: true };
  try {
    const stat = fs.statSync(file);
    if (stat.size > 20 * 1024 * 1024) return { success: false, error: 'Fichier trop volumineux (20 Mo max).' };
    return { success: true, path: file, name: path.basename(file), content: fs.readFileSync(file, 'utf8') };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
handleFromUi('devfiles:pick', async (_e, { title } = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, { title: title || 'Choisir un fichier', properties: ['openFile'] });
  const file = grantDevFile(res.filePaths?.[0]);
  return res.canceled || !file ? { success: false, canceled: true } : { success: true, path: file, name: path.basename(file) };
});
handleFromUi('devfiles:save', async (_e, { path: target, defaultPath, content, filters } = {}) => {
  // Réécrire un fichier sans redemander : seulement s'il a été ouvert ou
  // enregistré par une boîte de dialogue. Sinon, on la propose.
  // …ou s'il a été ouvert depuis le système (double-clic sur un .http).
  const openedFromSystem = target && openedLocalFiles.has(normalizeLocalPath(target));
  let file = target && (isGrantedDevFile(target) || openedFromSystem) ? target : null;
  if (!file) {
    const res = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultPath || undefined,
      filters: Array.isArray(filters) ? filters : undefined,
    });
    if (res.canceled || !res.filePath) return { success: false, canceled: true };
    file = grantDevFile(res.filePath);
  }
  try {
    fs.writeFileSync(file, String(content ?? ''), 'utf8');
    return { success: true, path: file, name: path.basename(file) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ---------------------------------------------------------------------------
// IPC — Téléphone (pont natif : adb + scrcpy pour l'app « Téléphone »)
//
// Le module natif pèse lourd (adb, scrcpy, extraction d'icônes dans les APK) et
// n'a aucune raison d'être chargé sur une installation qui n'a pas l'extension
// « Téléphone Orbit » : il est importé à la PREMIÈRE commande, et seulement si
// une extension active déclare `orbit.nativeApp: "phone"`.
//
// Chaque réponse suit le même contrat `{ success, ... }` : le renderer n'a
// jamais à interpréter une exception, seulement un champ `error` lisible.
// ---------------------------------------------------------------------------
// Le Téléphone est présent : app d'extension « phone » (ou, avant elle,
// l'extension « interrupteur »).
function phoneEnabled() {
  return nativeAppKinds.has('phone') || extensionApps.has('phone');
}

async function loadPhone() {
  if (nativeAppsKnown && !phoneEnabled()) {
    throw new Error(
      "L'app Téléphone est fournie par l'extension « Téléphone Orbit » : installez-la pour l'utiliser."
    );
  }
  if (!phoneRuntime) {
    phoneRuntime = await import('./phone.js');
    // Ses événements (moteur, miroir) vont aussi à l'app d'extension.
    phoneRuntime.setBroadcastHook?.((channel, payload) => extensionApps.forward(channel, payload));
  }
  return phoneRuntime;
}

function phoneGuard(handler) {
  return async (_event, payload) => {
    try {
      const phone = await loadPhone();
      return (await handler(payload || {}, phone)) ?? { success: true };
    } catch (err) {
      return { success: false, error: String(err?.message || err) };
    }
  };
}

function publishPhoneNotifications(payload) {
  const safe = {
    serial: payload?.serial || null,
    items: Array.isArray(payload?.items) ? payload.items : [],
  };
  phoneNotifCache = safe;
  extensionApps.forward('phone:notifications', safe);
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('phone:notifications', safe);
    } catch {
      /* fenêtre en cours de fermeture */
    }
  }
}

async function pollPhoneNotifications() {
  if (!phoneEnabled()) return;
  const phone = await loadPhone();
  if (!phoneNotifSerial) {
    const devices = await phone.listDevices().catch(() => []);
    phoneNotifSerial = devices.find((d) => d.state === 'device')?.serial || null;
  }
  if (!phoneNotifSerial) {
    if (phoneNotifCache.items.length) publishPhoneNotifications({ serial: null, items: [] });
    return;
  }

  const keys = await phone.listNotificationKeys({ serial: phoneNotifSerial });
  const known = new Set(keys);
  const added = keys.filter((k) => !phoneNotifKnown.has(k));
  // Un appel ne change pas de clé quand on le décroche : seul son texte passe
  // de « Appel entrant » à « Appel en cours ». Tant qu'un appel vit, on relit
  // donc le détail à chaque tour — sinon le bandeau d'Orbit continuerait de
  // proposer « Décrocher » pendant la conversation.
  const liveCall = phoneNotifCache.items.some((item) => {
    if (item.category !== 'call') return false;
    const phase = phone.describeCallState(item);
    return phase === 'ringing' || phase === 'ongoing' || phase === 'outgoing';
  });
  if (!added.length && known.size === phoneNotifKnown.size && !liveCall) {
    if (!phoneNotifPrimed && known.size === 0) phoneNotifPrimed = true;
    return;
  }
  phoneNotifKnown = known;

  const res = await phone.listNotifications({ serial: phoneNotifSerial });
  if (!res.success) {
    // Appareil débranché ou verrouillé : on ne garde pas des notifications
    // fantômes, et on redétectera l'appareil au prochain tour.
    if (!keys.length) {
      phoneNotifSerial = null;
      if (phoneNotifCache.items.length) publishPhoneNotifications({ serial: null, items: [] });
    }
    return;
  }
  publishPhoneNotifications({ serial: phoneNotifSerial, items: res.items });

  // Au premier passage, tout est « nouveau » : annoncer l'arriéré au démarrage
  // n'aurait aucun sens.
  if (!phoneNotifPrimed) {
    phoneNotifPrimed = true;
    return;
  }
  if (phone.getSettings().desktopNotifications === false) return;
  for (const item of res.items) {
    if (added.includes(item.key)) announcePhoneNotification(phoneNotifSerial, item);
  }
}

// Alerte du bureau : cliquer dessus ouvre Orbit ET l'app concernée.
function announcePhoneNotification(serial, item) {
  try {
    // Mode panique : pas d'aperçu de message ni de nom d'appelant à l'écran.
    if (panicActive || !Notification.isSupported()) return;
    const call = item.category === 'call';
    // Un appel s'annonce par QUI appelle : le titre de la notification Android
    // est souvent générique (« Appel entrant »), l'identité est ailleurs.
    const caller = call ? phoneRuntime.describeCallNotification(item, item.appName) : null;
    const notification = new Notification({
      title: call
        ? `Appel — ${caller.unknown ? 'appelant inconnu' : caller.who}`
        : item.title || item.package,
      body: call
        ? [caller.detail, item.text].filter(Boolean).join(' · ') || 'Appel entrant'
        : item.text || item.package,
      urgency: call ? 'critical' : 'normal',
      icon: resourcePath(path.join('build', 'icon.png')),
    });
    notification.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('phone:open-request', { serial, package: item.package });
      extensionApps.forward('phone:open-request', { serial, package: item.package });
      extensionApps.notify('phone', { type: 'open-request' });
      sendToUi(mainWindow, 'extapps:open', { appId: 'phone' });
    });
    notification.show();
  } catch {
    /* système sans notifications */
  }
}

function startPhoneNotifications() {
  stopPhoneNotifications();
  phoneNotifTimer = setInterval(() => {
    pollPhoneNotifications().catch(() => {});
  }, 12000);
  pollPhoneNotifications().catch(() => {});
}

function stopPhoneNotifications() {
  if (phoneNotifTimer) clearInterval(phoneNotifTimer);
  phoneNotifTimer = null;
  phoneNotifKnown = new Set();
  phoneNotifPrimed = false;
  phoneNotifSerial = null;
  if (phoneNotifCache.items.length) publishPhoneNotifications({ serial: null, items: [] });
}

ipcMain.handle('phone:status', phoneGuard(async (_p, phone) => {
  const [engine, devices] = await Promise.all([
    phone.engineStatus(),
    phone.listDevices().catch(() => []),
  ]);
  const settings = phone.getSettings();
  const ready = (d) => d.state === 'device';
  const preferred = devices.find((d) => d.serial === settings.serial && ready(d));
  const serial = preferred?.serial || devices.find(ready)?.serial || null;
  const selected = devices.find((d) => d.serial === serial) || null;
  return {
    success: true,
    engine,
    devices,
    serial,
    device: selected,
    settings,
    mirror: phone.mirrorStatus(),
    platform: process.platform,
  };
}));

ipcMain.handle('phone:refreshDevices', phoneGuard(async (p, phone) => {
  if (p.connectionsFor) {
    return { success: true, connections: await phone.deviceConnections(p.connectionsFor) };
  }
  return { success: true, devices: await phone.listDevices() };
}));
ipcMain.handle('phone:connect', phoneGuard((p, phone) => phone.connectDevice(p.address, { name: typeof p.name === 'string' ? p.name : '' })));
ipcMain.handle('phone:pair', phoneGuard((p, phone) => phone.pairDevice(p)));
ipcMain.handle('phone:discoverWireless', phoneGuard((_p, phone) => phone.discoverWireless()));
ipcMain.handle('phone:qrStart', phoneGuard((_p, phone) => phone.startQrPairing()));
ipcMain.handle('phone:qrWait', phoneGuard((_p, phone) => phone.waitQrPairing()));
ipcMain.handle('phone:qrCancel', phoneGuard((_p, phone) => phone.cancelQrPairing()));
ipcMain.handle('phone:switchToWireless', phoneGuard((p, phone) => phone.switchToWireless(p.serial)));
ipcMain.handle('phone:forgetWireless', phoneGuard((p, phone) => phone.forgetWireless(p)));
ipcMain.handle('phone:disconnect', phoneGuard((p, phone) => phone.disconnectDevice(p.serial)));
ipcMain.handle('phone:listApps', phoneGuard((p, phone) => phone.listApps(p)));
ipcMain.handle('phone:getIcon', phoneGuard((p, phone) => phone.getIcon(p)));
ipcMain.handle('phone:clearCache', phoneGuard((p, phone) => {
  phone.clearIconCache(p.serial);
  return { success: true };
}));
ipcMain.handle('phone:launch', phoneGuard((p, phone) => phone.launchApp(p)));
ipcMain.handle('phone:foreground', phoneGuard((p, phone) => phone.foregroundPackage(p)));
ipcMain.handle('phone:openUrl', phoneGuard((p, phone) => phone.openUrlOnDevice(p)));
ipcMain.handle('phone:screen', phoneGuard((p, phone) => phone.captureScreen(p)));
ipcMain.handle('phone:tap', phoneGuard((p, phone) => phone.sendTap(p)));
ipcMain.handle('phone:swipe', phoneGuard((p, phone) => phone.sendSwipe(p)));
ipcMain.handle('phone:key', phoneGuard((p, phone) => phone.sendKey(p)));
ipcMain.handle('phone:setRadio', phoneGuard((p, phone) => phone.setDeviceRadio(p)));
ipcMain.handle('phone:openSettings', phoneGuard((p, phone) => phone.openDeviceSettings(p)));
ipcMain.handle('phone:text', phoneGuard((p, phone) => phone.sendText(p)));
ipcMain.handle('phone:startMirror', phoneGuard((p, phone) => phone.startMirror(p)));
ipcMain.handle('phone:stopMirror', phoneGuard((_p, phone) => phone.stopMirror()));
// Chaque app Android ouvre sa fenêtre scrcpy native indépendante du miroir.
ipcMain.handle('phone:startApp', phoneGuard((p, phone) => phone.startAppSession(p)));
ipcMain.handle('phone:stopApp', phoneGuard((p, phone) => phone.stopAppSession(p)));
ipcMain.handle('phone:appSession', phoneGuard((_p, phone) => ({
  success: true,
  ...phone.appSessionStatus(),
})));
ipcMain.handle('phone:engineStatus', phoneGuard(async (p, phone) => ({
  success: true,
  ...(await phone.engineStatus({ checkUpdate: !!p.checkUpdate })),
})));
ipcMain.handle('phone:installEngine', phoneGuard((_p, phone) => phone.installEngine()));
ipcMain.handle('phone:getSettings', phoneGuard((_p, phone) => ({ success: true, settings: phone.getSettings() })));
ipcMain.handle('phone:setSettings', phoneGuard((p, phone) => ({ success: true, settings: phone.setSettings(p) })));

// --- Notifications du téléphone --------------------------------------------
ipcMain.handle('phone:notifications', phoneGuard(async () => ({
  success: true,
  serial: phoneNotifCache.serial,
  items: phoneNotifCache.items,
})));
ipcMain.handle(
  'phone:dismissNotification',
  phoneGuard(async (p, phone) => {
    const res = await phone.dismissNotification(p);
    if (res.success) {
      phoneNotifKnown.delete(String(p.key || ''));
      publishPhoneNotifications({
        serial: phoneNotifCache.serial,
        items: phoneNotifCache.items.filter((item) => item.key !== p.key),
      });
    }
    return res;
  })
);
ipcMain.handle(
  'phone:dismissNotifications',
  phoneGuard(async (p, phone) => {
    const res = await phone.dismissNotifications(p);
    const dismissed = new Set(Array.isArray(res.dismissedKeys) ? res.dismissedKeys : []);
    if (dismissed.size) {
      for (const key of dismissed) phoneNotifKnown.delete(String(key));
      publishPhoneNotifications({
        serial: phoneNotifCache.serial,
        items: phoneNotifCache.items.filter((item) => !dismissed.has(item.key)),
      });
    }
    return res;
  })
);
ipcMain.handle('phone:expandShade', phoneGuard((p, phone) => phone.expandNotificationShade(p)));

// --- Journal d'appels -------------------------------------------------------
ipcMain.handle('phone:callLog', phoneGuard((p, phone) => phone.listCallLog(p)));
ipcMain.handle('phone:placeCall', phoneGuard((p, phone) => phone.placeCall(p)));

// --- Envoi de fichiers vers le téléphone ------------------------------------
// Les chemins ne viennent JAMAIS du renderer : il demande l'envoi, le
// processus principal ouvre le sélecteur du système et ne pousse que ce que
// l'utilisateur y a désigné.
// `folder: true` ouvre un sélecteur de DOSSIERS. Deux sélecteurs et non un :
// Windows et Linux n'acceptent pas `openFile` et `openDirectory` dans le même
// dialogue (seul macOS le permet), et un dialogue qui ne montrerait pas les
// fichiers sur deux systèmes sur trois serait pire que deux boutons clairs.
ipcMain.handle(
  'phone:sendFiles',
  phoneGuard(async ({ serial, folder } = {}, phone) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: folder ? 'Envoyer un dossier au téléphone' : 'Envoyer au téléphone',
      buttonLabel: 'Envoyer',
      properties: folder
        ? ['openDirectory', 'multiSelections', 'dontAddToRecent']
        : ['openFile', 'multiSelections', 'dontAddToRecent'],
    });
    if (result.canceled || !result.filePaths?.length) return { success: false, cancelled: true };
    return phone.pushFiles({ serial, paths: result.filePaths });
  })
);

// Glisser-déposer ordinateur → téléphone : les chemins viennent des fichiers
// que l'utilisateur a lâchés sur l'interface d'Orbit (jamais d'une page web :
// handleFromUi refuse tout autre émetteur), vers le dossier affiché.
handleFromUi('phone:pushDropped', async (_e, { serial, paths, remoteDir } = {}) => {
  try {
    const phone = await loadPhone();
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p));
    return await phone.pushFiles({ serial, paths: list, remoteDir });
  } catch (err) {
    return { success: false, error: String(err?.message || err) };
  }
});

// Téléphone → ordinateur : parcourir le stockage, récupérer des fichiers.
ipcMain.handle('phone:listDir', phoneGuard((p, phone) => phone.listPhoneDir(p)));
ipcMain.handle(
  'phone:pullFiles',
  phoneGuard(async ({ serial, paths } = {}, phone) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Récupérer depuis le téléphone',
      buttonLabel: 'Enregistrer ici',
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    });
    if (result.canceled || !result.filePaths?.[0]) return { success: false, cancelled: true };
    return phone.pullFromPhone({ serial, paths, dest: result.filePaths[0] });
  })
);
// Le chemin vient d'une récupération qu'on vient de faire (dossier choisi par
// l'utilisateur) : on ne montre qu'un fichier qui existe.
ipcMain.handle('phone:showReceived', (_e, { file } = {}) => {
  if (typeof file === 'string' && path.isAbsolute(file) && fs.existsSync(file)) shell.showItemInFolder(file);
  return { success: true };
});

// Téléphone → ordinateur, sans passer par « Enregistrer sous » : ouvrir un
// fichier avec l'application par défaut de l'ordinateur, ou le glisser vers
// le bureau / un dossier. Une copie locale est faite au préalable (voir
// phone.pullToCache) ; un fichier ouvert puis modifié est renvoyé au téléphone
// à chaque enregistrement.
function phoneEntryArg(e) {
  return {
    path: typeof e?.path === 'string' ? e.path : '',
    size: Number(e?.size) || 0,
    mtime: Number(e?.mtime) || 0,
  };
}

handleFromUi('phone:openFile', async (event, { serial, entry } = {}) => {
  try {
    const phone = await loadPhone();
    const arg = phoneEntryArg(entry);
    const r = await phone.pullToCache({ serial, ...arg });
    if (!r.success) return r;
    const sender = event.sender;
    phone.watchForWriteBack({ serial, remote: arg.path, local: r.local }, (info) => {
      if (!sender.isDestroyed()) sender.send('phone:file-synced', info);
      extensionApps.forward('phone:file-synced', info);
    });
    const err = await shell.openPath(r.local);
    return err ? { success: false, error: err } : { success: true };
  } catch (err) {
    return { success: false, error: String(err?.message || err) };
  }
});

// Préparation anticipée (appui sur un fichier) : le glisser part plus vite.
handleFromUi('phone:prefetch', async (_e, { serial, entry } = {}) => {
  try {
    const phone = await loadPhone();
    await phone.pullToCache({ serial, ...phoneEntryArg(entry) });
  } catch {
    /* simple anticipation */
  }
  return { success: true };
});

// Glisser vers l'ordinateur : `startDrag` exige des fichiers locaux. La copie
// peut prendre un instant ; si l'utilisateur a relâché entre-temps
// (phone:cancelDrag), on ne démarre rien.
const phoneDragCancelled = new Set();
ipcMain.on('phone:cancelDrag', (event, { token } = {}) => {
  if (fromOrbitUi(event) && typeof token === 'string') phoneDragCancelled.add(token);
});
// La même chose pour l'app d'extension (par `ipc.invoke`, permission « phone »).
uiHandlers.set('phone:cancelDrag', (_event, { token } = {}) => {
  if (typeof token === 'string') phoneDragCancelled.add(token);
  return { success: true };
});
handleFromUi('phone:startDrag', async (event, { serial, entries, token } = {}) => {
  try {
    const phone = await loadPhone();
    const list = (Array.isArray(entries) ? entries : []).slice(0, 100).map(phoneEntryArg);
    const results = await Promise.all(list.map((e) => phone.pullToCache({ serial, ...e })));
    const files = results.filter((r) => r.success).map((r) => r.local);
    if (phoneDragCancelled.delete(token)) return { success: false, cancelled: true };
    if (!files.length) return { success: false, error: results.find((r) => r.error)?.error || 'récupération impossible' };
    let icon = await app.getFileIcon(files[0], { size: 'normal' }).catch(() => null);
    if (!icon || icon.isEmpty()) icon = nativeImage.createFromPath(trayIconPath());
    event.sender.startDrag({ file: files[0], files, icon });
    return { success: true, count: files.length, failed: results.length - files.length };
  } catch (err) {
    return { success: false, error: String(err?.message || err) };
  }
});

// --- Widgets du bureau ------------------------------------------------------
ipcMain.handle('phone:calendar', phoneGuard((p, phone) => phone.listCalendarEvents(p)));
ipcMain.handle('phone:media', phoneGuard((p, phone) => phone.readMediaSession(p)));
ipcMain.handle('phone:mediaKey', phoneGuard((p, phone) => phone.sendMediaKey(p)));
ipcMain.handle('phone:storage', phoneGuard((p, phone) => phone.readStorage(p)));

// --- Sonnerie et Ne pas déranger --------------------------------------------
ipcMain.handle('phone:setRingerMode', phoneGuard((p, phone) => phone.setRingerMode(p)));
ipcMain.handle('phone:setDnd', phoneGuard((p, phone) => phone.setDoNotDisturb(p)));

// ---------------------------------------------------------------------------
// IPC — KeePassXC (pont natif : auto-remplissage des identifiants)
// ---------------------------------------------------------------------------
ipcMain.handle('keepass:status', async () => {
  try {
    return await keepassCheckStatus();
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

ipcMain.handle('keepass:setEnabled', (_event, enabled) => {
  keepassSetEnabled(enabled !== false);
  return { success: true };
});

// Association : déclenche le dialog d'approbation dans KeePassXC
ipcMain.handle('keepass:associate', async () => {
  try {
    return await keepassAssociate();
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// Appelé par le preload des <webview> quand un champ de connexion reçoit le focus
ipcMain.handle('keepass:getLogins', async (_event, { url } = {}) => {
  try {
    return await keepassGetLogins(url);
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// Clic DANS une app embarquée : relayé à l'interface pour qu'elle referme ses
// menus et panneaux. Les événements souris d'un <webview> ne traversent pas la
// frontière de processus ; c'est le seul moyen de les connaître.
ipcMain.on('guest:interact', (event) => {
  if (event.sender.getType() !== 'webview') return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orbit:guest-interact');
  }
});

// Diagnostic : logs du preload d'identifiants.
//
// Ils partaient uniquement dans la console du processus principal — invisible
// dans l'application installée, dont la sortie standard n'est branchée nulle
// part. Une panne de proposition d'identifiants était donc indiagnosticable
// autrement qu'en relançant tout en mode développement.
// On les écrit aussi dans <userData>/credentials.log, tronqué quand il
// dépasse 256 Ko. Ce journal ne contient JAMAIS de mot de passe ni
// d'identifiant : uniquement des noms de domaine, des compteurs et des
// libellés d'erreur.
// Un journal par sujet, tronqué à 256 Ko. Aucun ne contient de secret :
// noms de domaine, compteurs, verdicts et libellés d'erreur seulement.
const logSizes = new Map();

function fileLog(name, tag, message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  console.log(tag, message);
  try {
    const file = path.join(app.getPath('userData'), name);
    let size = logSizes.get(name);
    if (size === undefined) {
      try {
        size = fs.statSync(file).size;
      } catch {
        size = 0;
      }
    }
    if (size > 256 * 1024) {
      fs.writeFileSync(file, '');
      size = 0;
    }
    fs.appendFileSync(file, line);
    logSizes.set(name, size + Buffer.byteLength(line));
  } catch {
    /* un journal ne doit jamais faire échouer ce qu'il observe */
  }
}

const credLog = (message) => fileLog('credentials.log', '[credentials]', message);

// Dialogues et autorisations : sans trace sur disque, une modale qui ne
// s'affiche pas est indiscernable d'une app silencieuse.
const permLog = (message) => fileLog('permissions.log', '[permissions]', message);

// Hôte d'une URL, pour le journal : on n'y écrit jamais l'URL complète, qui
// peut porter des jetons de connexion dans sa requête.
const hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return '?';
  }
};

ipcMain.on('keepass:dbg', (event, message) => {
  credLog(`[page ${hostOf(event.sender.getURL())}] ${message}`);
});

// ---------------------------------------------------------------------------
// IPC — Coffre-fort intégré (trousseaux chiffrés)
// ---------------------------------------------------------------------------
// Aucun de ces handlers ne renvoie un mot de passe « en passant » : la liste
// des entrées part sans les mots de passe, qui ne sortent que par reveal/copy,
// sur une action explicite de l'utilisateur.
const vaultWindow = (event) => BrowserWindow.fromWebContents(event.sender) || mainWindow;

// `ipcMain.handle` écoute TOUS les webContents du processus, y compris les
// <webview> qui affichent des sites tiers. Leur preload est isolé, donc une
// page ne peut pas appeler ipcRenderer aujourd'hui — mais faire reposer la
// sécurité du coffre entier sur cette seule barrière est un mauvais pari : un
// défaut d'isolation, ou un preload modifié, exposerait TOUS les mots de passe
// de tous les sites d'un coup.
//
// On exige donc que l'appelant soit l'interface d'Orbit elle-même. Une page
// embarquée n'a aucune raison légitime de lire le coffre : elle passe par
// `credentials:*`, qui ne lui rend que les identifiants de SON propre domaine.
function fromOrbitUi(event) {
  return isOrbitUiSender(event);
}

// Enregistre un handler réservé à l'interface d'Orbit.
function handleFromUi(channel, fn) {
  uiHandlers.set(channel, fn);
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromOrbitUi(event)) {
      console.warn('[orbit] appel refusé sur', channel, '— émetteur non autorisé');
      return { success: false, error: 'forbidden' };
    }
    return fn(event, ...args);
  });
}

// Fonds de l'accueil : lecture des fichiers locaux réservée à l'interface
// Orbit. Les pages embarquées ne peuvent ni parcourir un dossier ni lire le
// fond du bureau. Les images ne sont jamais copiées dans le profil synchronisé.
const dailyHomeImages = new Map();
const homeFolders = createHomeFolderStore(path.join(app.getPath('userData'), 'home-backgrounds'));

async function desktopWallpaperPath() {
  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "(Get-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name Wallpaper).Wallpaper",
    ], { timeout: 5000, windowsHide: true });
    return String(stdout || '').trim();
  }
  if (process.platform === 'darwin') {
    const { stdout } = await execFileAsync('osascript', [
      '-e', 'tell application "System Events" to get picture of item 1 of (get every desktop)',
    ], { timeout: 7000 });
    return String(stdout || '').trim();
  }
  if (process.platform === 'linux') {
    for (const [schema, key] of [
      ['org.gnome.desktop.background', 'picture-uri'],
      ['org.cinnamon.desktop.background', 'picture-uri'],
      ['org.mate.background', 'picture-filename'],
    ]) {
      try {
        const { stdout } = await execFileAsync('gsettings', ['get', schema, key], { timeout: 4000 });
        const value = String(stdout || '').trim().replace(/^['"]|['"]$/g, '');
        if (value.startsWith('file://')) return decodeURIComponent(new URL(value).pathname);
        if (path.isAbsolute(value)) return value;
      } catch {
        /* essayer l'environnement Linux suivant */
      }
    }
    try {
      const kde = await fs.promises.readFile(path.join(os.homedir(), '.config', 'plasma-org.kde.plasma.desktop-appletsrc'), 'utf8');
      const match = /^Image=(.+)$/m.exec(kde);
      if (match) {
        const value = match[1].trim();
        return value.startsWith('file://') ? decodeURIComponent(new URL(value).pathname) : value;
      }
    } catch {
      /* KDE non installé */
    }
    try {
      const { stdout } = await execFileAsync('xfconf-query', [
        '-c', 'xfce4-desktop', '-p', '/backdrop/screen0/monitor0/image-path',
      ], { timeout: 4000 });
      if (path.isAbsolute(String(stdout || '').trim())) return String(stdout).trim();
    } catch {
      /* XFCE non installé ou chemin non défini */
    }
    throw new Error('wallpaper-unsupported');
  }
  throw new Error('wallpaper-unsupported');
}

handleFromUi('homeBackground:pickFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choisir le dossier des fonds d’écran',
    properties: ['openDirectory'],
  });
  return result.canceled ? { success: false, canceled: true } : { success: true, folderPath: result.filePaths[0] };
});

handleFromUi('homeBackground:getFolder', (_event, { profileId } = {}) => homeFolders.getFolder(profileId));

handleFromUi('homeBackground:setFolder', async (_event, { profileId, folderPath } = {}) => {
  const result = await homeFolders.setFolder(profileId, folderPath);
  if (result.success && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('homeBackground:folderChanged', profileId);
  }
  return result;
});

handleFromUi('homeBackground:folderImage', (_event, { profileId, ...options } = {}) =>
  homeFolders.getImage(profileId, options));

handleFromUi('homeBackground:desktopImage', async (_event, { previousPath, previousMtime } = {}) => {
  try {
    const file = await desktopWallpaperPath();
    const info = await fs.promises.stat(file);
    const mtime = info.mtimeMs;
    if (file === previousPath && mtime === previousMtime) {
      return { success: true, unchanged: true, filePath: file, mtime };
    }
    return { success: true, imageUrl: await homeImageDataUrl(file), filePath: file, mtime, fileName: path.basename(file) };
  } catch (error) {
    return { success: false, error: String(error?.message || 'wallpaper-unavailable') };
  }
});

handleFromUi('homeBackground:dailyImage', async (_event, { locale, previousDay } = {}) => {
  const markets = new Set(['en-US', 'en-GB', 'en-CA', 'en-AU', 'fr-FR', 'fr-CA', 'de-DE', 'es-ES', 'it-IT', 'pt-BR', 'ja-JP', 'zh-CN', 'zh-TW', 'ko-KR', 'nl-NL', 'ru-RU', 'pl-PL', 'tr-TR']);
  const requestedMarket = String(locale || '');
  const market = markets.has(requestedMarket)
    ? requestedMarket
    : requestedMarket.toLowerCase().startsWith('fr')
      ? 'fr-FR'
      : requestedMarket.toLowerCase().startsWith('de')
        ? 'de-DE'
        : requestedMarket.toLowerCase().startsWith('es')
          ? 'es-ES'
          : 'en-US';
  const today = new Date().toISOString().slice(0, 10);
  let cached = dailyHomeImages.get(market);
  if (!cached) {
    try {
      const cacheFile = path.join(app.getPath('userData'), 'home-backgrounds', `${market}.json`);
      const saved = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8'));
      if (saved?.day && typeof saved.imageUrl === 'string' && saved.imageUrl.startsWith('data:image/')) {
        cached = saved;
        dailyHomeImages.set(market, saved);
      }
    } catch {
      /* première utilisation ou cache absent */
    }
  }
  if (cached?.day === today) {
    return previousDay === today
      ? { success: true, unchanged: true, day: today }
      : { success: true, ...cached };
  }
  try {
    const archiveUrl = `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=${market}`;
    const archive = await net.fetch(archiveUrl, { signal: AbortSignal.timeout(12_000) });
    if (!archive.ok) throw new Error('daily-image-unavailable');
    const payload = await archive.json();
    const imagePath = payload?.images?.[0]?.url;
    if (typeof imagePath !== 'string') throw new Error('daily-image-unavailable');
    const imageUrl = new URL(imagePath, 'https://www.bing.com');
    if (imageUrl.protocol !== 'https:' || !/(^|\.)bing\.com$/i.test(imageUrl.hostname)) throw new Error('daily-image-url-invalid');
    const response = await net.fetch(imageUrl.toString(), { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error('daily-image-download-failed');
    const mime = (response.headers.get('content-type')?.split(';')[0] || 'image/jpeg').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(mime)) throw new Error('daily-image-format-invalid');
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > 20 * 1024 * 1024) throw new Error('image-size-limit');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('image-size-limit');
    const value = { day: today, imageUrl: `data:${mime};base64,${bytes.toString('base64')}`, credit: payload.images[0].copyright || '' };
    dailyHomeImages.set(market, value);
    try {
      const cacheDir = path.join(app.getPath('userData'), 'home-backgrounds');
      await fs.promises.mkdir(cacheDir, { recursive: true });
      await fs.promises.writeFile(path.join(cacheDir, `${market}.json`), JSON.stringify(value));
    } catch {
      /* le cache en mémoire suffit pour cette session */
    }
    return { success: true, ...value };
  } catch (error) {
    return cached
      ? { success: true, ...cached, stale: true }
      : { success: false, error: String(error?.message || 'daily-image-unavailable') };
  }
});

// ---------------------------------------------------------------------------
// IPC — Studio d'enregistrement
// ---------------------------------------------------------------------------
// Réservé à l'interface d'Orbit : une page embarquée ne doit jamais pouvoir
// énumérer les écrans, lire la position du curseur, ni écrire une vidéo.
handleFromUi('studio:sources', () => studio.listSources());
// Source à pré-choisir quand le studio s'ouvre depuis une fenêtre détachée ou
// une pop-up : l'identifiant de capture de SA fenêtre. Rien pour la fenêtre
// principale (le studio y garde son choix habituel).
handleFromUi('studio:sourceFor', (_e, { wcId } = {}) => {
  const wc = webContents.fromId(Number(wcId));
  if (!wc || wc.isDestroyed()) return { success: false };
  const win = orbitWindowFor(wc) || orbitPopupForGuest(wc);
  if (!win || win.isDestroyed() || win === mainWindow) return { success: false };
  try {
    return { success: true, id: win.getMediaSourceId() };
  } catch {
    return { success: false };
  }
});
// Dépose le choix de source juste avant la capture (voir studio.js).
handleFromUi('studio:prepare', (_e, payload = {}) =>
  studio.setPendingSource(payload.id, { audio: payload.audio }));
handleFromUi('studio:cancelPrepare', () => studio.clearPendingSource());
// Son du système sous Linux : entrée temporaire recopiant la sortie par défaut.
handleFromUi('studio:systemAudio', (_e, { enabled } = {}) =>
  enabled ? studio.enableSystemAudio() : studio.disableSystemAudio());
handleFromUi('studio:cursor', () => studio.cursorPoint());
// Traduire la page d'une app (bouton de barre, palette, Alt+Maj+R, proposition).
// Thèmes de la communauté (Réglages → Apparence) : catalogue et fichier vérifié.
const themeCatalogCache = () => path.join(app.getPath('userData'), 'theme-catalog.json');
handleFromUi('themes:catalog', (_event, { refresh } = {}) =>
  themeStore.fetchThemeCatalog({ cachePath: themeCatalogCache(), refresh: !!refresh })
);
handleFromUi('themes:download', (_event, { id } = {}) =>
  themeStore.downloadTheme({ id: String(id || ''), cachePath: themeCatalogCache() })
);
// Inspecteur intégré (voir devtools-panel.js). L'interface décide OÙ le
// panneau s'affiche ; le processus principal vérifie QUELLE page il inspecte.
handleFromUi('devtools:show', (_event, { webContentsId, bounds, inspectAt } = {}) =>
  devtoolsPanel.show({ mainWindow, guestId: webContentsId, bounds, inspectAt }));
handleFromUi('devtools:hide', (_event, { webContentsId } = {}) =>
  devtoolsPanel.hide({ guestId: webContentsId }));
handleFromUi('devtools:close', (_event, { webContentsId } = {}) =>
  devtoolsPanel.close({ guestId: webContentsId }));
handleFromUi('devtools:emulate', (_event, { webContentsId, touch, userAgent, network } = {}) =>
  devtoolsPanel.emulate({ mainWindow, guestId: webContentsId, touch, userAgent, network }));
handleFromUi('devtools:clearSite', (_event, { webContentsId, what } = {}) =>
  devtoolsPanel.clearSite({ mainWindow, guestId: webContentsId, what }));

// Capture d'une ZONE de la fenêtre principale, telle qu'affichée — pour la
// capture d'appareil de la vue responsive, prise par tuiles (voir
// WebView.jsx) : capturePage() d'un <webview> plus grand que la zone visible
// n'est pas fiable (mesuré : ni la page entière, ni la partie visible).
handleFromUi('ui:captureRect', async (_event, rect = {}) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { success: false };
  const n = (v) => Math.max(0, Math.round(Number(v) || 0));
  const area = { x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) };
  if (!area.width || !area.height) return { success: false, error: 'empty' };
  const image = await mainWindow.webContents.capturePage(area);
  return { success: true, dataUrl: image.toDataURL(), size: image.getSize() };
});

// Image composée par l'interface (capture d'appareil, avec ou sans cadre) :
// elle rejoint le parcours normal d'une capture — aperçu, annotations,
// enregistrement, copie, épinglage.
handleFromUi('screenshot:adopt', (_event, { dataUrl, url, pixelRatio, copyDirect } = {}) => {
  const base64 = parsePngDataUrl(dataUrl);
  if (!base64 || !mainWindow || mainWindow.isDestroyed()) return { success: false, error: 'invalid-image' };
  const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
  if (image.isEmpty()) return { success: false, error: 'invalid-image' };
  if (copyDirect === true) {
    copyImageToClipboard(image);
    if (Notification.isSupported()) {
      const notif = new Notification({
        title: 'Capture copiée',
        body: 'L’image est disponible dans le presse-papiers.',
        silent: true,
      });
      keepNotificationAlive(notif);
      notif.show();
    }
    return { success: true };
  }
  if (activeScreenshotId) pendingScreenshots.delete(activeScreenshotId);
  const id = crypto.randomUUID();
  const ratio = Math.max(1, Number(pixelRatio) || 1);
  pendingScreenshots.set(id, { image, url: typeof url === 'string' ? url : null, pixelRatio: ratio });
  activeScreenshotId = id;
  mainWindow.webContents.send('orbit:screenshot-preview', {
    id,
    filename: screenshotName(),
    dataUrl: image.toDataURL(),
    pixelRatio: ratio,
    sensitive: [],
  });
  return { success: true };
});
handleFromUi('devtools:stopEmulation', (_event, { webContentsId } = {}) =>
  devtoolsPanel.stopEmulation({ guestId: webContentsId }));
handleFromUi('devtools:lighthouse', (_event, { webContentsId } = {}) => {
  const icon = nativeImage.createFromPath(resourcePath('build/icon.png'));
  return devtoolsPanel.openLighthouse({
    mainWindow,
    guestId: webContentsId,
    icon: process.platform !== 'darwin' && !icon.isEmpty() ? icon : undefined,
  });
});

// « Inspecter » d'une page embarquée : c'est l'interface qui ouvre le panneau
// (elle seule sait où le placer). Pour une autre fenêtre (détachée, pop-up),
// on garde les outils de Chromium dans leur propre fenêtre.
function inspectPage(wc, x, y) {
  if (!wc || wc.isDestroyed()) return;
  // Jamais les outils sur une surface d'Orbit (interface, capture épinglée,
  // studio…) hors développement : leur console a accès aux API privilégiées
  // exposées par le preload. Seules les PAGES (sites) s'inspectent.
  const url = wc.getURL();
  const isWebPage = wc.getType() === 'webview' || /^https?:/i.test(url);
  if (!isWebPage || (mainWindow && !mainWindow.isDestroyed() && wc === mainWindow.webContents)) {
    if (!isDev) return;
  }
  if (orbitUiFor(wc) && wc.getType() === 'webview' && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('orbit:devtools-open', { wcId: wc.id, x, y });
    return;
  }
  try {
    if (Number.isFinite(x) && Number.isFinite(y)) wc.inspectElement(x, y);
    else wc.openDevTools({ mode: 'detach' });
  } catch {
    /* page fermée entre-temps */
  }
}

handleFromUi('translate:page', (_event, { webContentsId, mode } = {}) => {
  const wc = webContents.fromId(Number(webContentsId));
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return { success: false };
  const active = pageTranslations.has(wc.id);
  if (mode === 'on' && active) return { success: true, active };
  if (mode === 'off' && !active) return { success: true, active };
  toggleTranslation(wc);
  return { success: true };
});
handleFromUi('translate:state', (_event, { webContentsId } = {}) => ({
  active: pageTranslations.has(Number(webContentsId)),
}));
handleFromUi('ui:mouseGestures', (_event, cfg) => {
  mouseGestures.configure(cfg && typeof cfg === 'object' ? cfg : {});
  return { success: true };
});
handleFromUi('ui:pageScrollbar', (_event, cfg) => {
  pageScrollbar.configure(cfg && typeof cfg === 'object' ? cfg : {});
  return { success: true };
});
// Pendant l'enregistrement seulement : voir setThrottling dans studio.js.
handleFromUi('studio:throttling', (e, { enabled } = {}) =>
  studio.setThrottling({ enabled, window: vaultWindow(e) })
);
// Raccourcis globaux : posés le temps de la prise, pour que les touches du
// studio répondent depuis l'application qu'on est en train de filmer.
handleFromUi('studio:globalKeys', (e, { enabled } = {}) =>
  studio.setStudioKeys({ enabled, window: vaultWindow(e) })
);
handleFromUi('studio:save', (_e, payload = {}) => studio.saveRecording(payload));
handleFromUi('studio:saveAs', (e, payload = {}) =>
  studio.saveRecordingAs({ ...payload, window: vaultWindow(e) })
);
handleFromUi('studio:reveal', (_e, payload = {}) => studio.revealRecording(payload));
handleFromUi('studio:hasFfmpeg', () => ({ success: true, available: studio.hasFfmpeg() }));
handleFromUi('studio:toMp4', (_e, payload = {}) => studio.convertToMp4(payload));
handleFromUi('studio:edit', (_e, payload = {}) => studio.editRecording(payload));

handleFromUi('vault:state', () => vault.getState());
handleFromUi('vault:create', (_e, payload) => vault.create(payload));
handleFromUi('vault:unlock', (_e, { id, password } = {}) => vault.unlock(id, password));
// Mémorisation facultative du mot de passe maître dans le trousseau de l'OS.
// Le mot de passe ne revient jamais à l'interface : elle demande le
// déverrouillage, le processus principal le fait.
handleFromUi('vault:unlockRemembered', (_e, { id } = {}) => vault.unlockRemembered(id));
handleFromUi('vault:remember', (_e, { id, password } = {}) => vault.rememberMaster(id, password));
handleFromUi('vault:forgetRemembered', (_e, { id } = {}) => vault.forgetMaster(id));
handleFromUi('vault:lock', (_e, { id } = {}) => (id ? vault.lock(id) : vault.lockAll()));
handleFromUi('vault:update', (_e, { id, ...patch } = {}) => vault.updateVault(id, patch));
handleFromUi('vault:changeMaster', (_e, { id, current, next } = {}) =>
  vault.changeMasterPassword(id, current, next)
);
handleFromUi('vault:remove', (_e, { id, password } = {}) => vault.remove(id, password));
// Coffre au mot de passe oublié : supprimé sans être ouvert. Garde-fous : le
// nom retapé à l'identique, ET le code d'Orbit quand il en existe un (sinon
// n'importe qui devant l'écran pourrait effacer les coffres).
handleFromUi('vault:removeForgotten', (_e, { id, confirmName, pin } = {}) => {
  const pinOk = security.checkAppPin(String(pin || ''));
  if (pinOk === false) return { success: false, error: 'bad-pin' };
  return vault.removeForgotten(id, confirmName);
});

handleFromUi('vault:entries', (_e, { id } = {}) => vault.listEntries(id));
handleFromUi('vault:saveEntry', (_e, { id, entry } = {}) => vault.saveEntry(id, entry));
handleFromUi('vault:deleteEntry', (_e, { id, entryId } = {}) => vault.deleteEntry(id, entryId));
handleFromUi('vault:setCategories', (_e, { id, categories } = {}) =>
  vault.setCategories(id, categories)
);
handleFromUi('vault:reveal', (_e, { id, entryId, field } = {}) =>
  vault.revealSecret(id, entryId, field)
);
handleFromUi('vault:copy', (_e, { id, entryId, field } = {}) =>
  vault.copySecret(id, entryId, field)
);
handleFromUi('vault:totp', (_e, { id, entryId } = {}) => vault.entryTotp(id, entryId));
handleFromUi('vault:audit', (_e, { id } = {}) => vault.audit(id));
handleFromUi('vault:auditBreaches', (_e, { id } = {}) => vault.auditBreaches(id));
handleFromUi('vault:strength', (_e, { password } = {}) => vault.strength(password));
handleFromUi('vault:generate', (_e, opts = {}) =>
  opts.passphrase ? vault.generatePassphrase(opts.words) : vault.generatePassword(opts)
);
handleFromUi('vault:import', (e, { id } = {}) =>
  vault.importFromFile(id, { window: vaultWindow(e) })
);
handleFromUi('vault:export', (e, { id, password, format, passphrase } = {}) =>
  vault.exportToFile(id, { password, format, passphrase, window: vaultWindow(e) })
);
// Import direct d'une base KeePass (.kdbx). Voie complète : elle n'a besoin
// ni que KeePassXC tourne, ni d'association, et rapporte TOUTES les entrées —
// y compris celles sans URL, que le protocole navigateur ne peut pas rendre.
//
// Le mot de passe de la base vient de l'interface, sert à l'ouvrir, et n'est
// ni conservé ni journalisé. Le fichier est lu en lecture seule.
handleFromUi('vault:importKdbx', async (e, { id, password, keyFile } = {}) => {
  const picked = await dialog.showOpenDialog(vaultWindow(e), {
    title: 'Ouvrir une base KeePass',
    filters: [{ name: 'Base KeePass', extensions: ['kdbx'] }],
    properties: ['openFile'],
  });
  if (picked.canceled || !picked.filePaths[0]) return { success: false, error: 'canceled' };

  const read = await readKdbx({
    path: picked.filePaths[0],
    password,
    keyFilePath: typeof keyFile === 'string' && keyFile ? keyFile : null,
  });
  if (!read.success) {
    credLog(`importKdbx refusé : ${read.error}`);
    return read;
  }
  const res = await vault.importRows(id, read.rows, {
    window: vaultWindow(e),
    categories: read.categories,
  });
  if (!res.success) return res;
  credLog(
    `importKdbx base="${read.name}" entrees=${read.total} vides=${read.skipped.empty} ` +
      `corbeille=${read.skipped.recycled} nouvelles=${res.imported} fusionnees=${res.merged}`
  );
  return { ...res, total: read.total, skipped: read.skipped, name: read.name };
});

handleFromUi('vault:importArchive', (e, { id, passphrase } = {}) =>
  vault.importArchive(id, { passphrase, window: vaultWindow(e) })
);

// Rapatriement de la base KeePassXC dans un trousseau. Les mots de passe
// passent de KeePassXC au trousseau chiffré SANS traverser le renderer : seul
// le compte-rendu (des nombres et des titres) remonte à l'interface.
handleFromUi('vault:importKeepass', async (e, { id, urls } = {}) => {
  try {
    const collected = await keepassCollectAll({
      // Sites des apps d'Orbit : servent de repli quand KeePassXC ne sait pas
      // énumérer sa base (versions antérieures à la 2.8).
      fallbackUrls: Array.isArray(urls) ? urls.filter((u) => typeof u === 'string') : [],
      onProgress: ({ done, total }) => {
        if (!e.sender.isDestroyed()) {
          e.sender.send('vault:importKeepassProgress', { done, total });
        }
      },
    });
    if (!collected.success) return collected;
    const res = await vault.importRows(id, collected.rows, { window: vaultWindow(e) });
    if (!res.success) return res;
    credLog(
      `importKeepass mode=${collected.mode} base=${collected.scanned} urls=${collected.urls} ` +
        `echecs=${collected.failed} nouvelles=${res.imported} fusionnees=${res.merged} ` +
        `ecrasees=${res.overwritten}`
    );
    return {
      ...res,
      mode: collected.mode,
      reason: collected.reason,
      scanned: collected.scanned,
      sites: collected.urls,
      failed: collected.failed,
      withoutUrl: collected.withoutUrl,
    };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});
// Sauvegarde automatique chiffrée des trousseaux. La phrase de passe part vers
// le trousseau de l'OS et ne revient jamais à l'interface (voir vault-backup.js).
handleFromUi('vaultBackup:state', () => ({ success: true, ...vaultBackup.getState() }));
handleFromUi('vaultBackup:configure', (_e, payload = {}) => vaultBackup.configure(payload));
handleFromUi('vaultBackup:forgetPassphrase', () => vaultBackup.forgetPassphrase());
handleFromUi('vaultBackup:run', () => vaultBackup.runNow({ manual: true }));
handleFromUi('vaultBackup:pickDir', async (e) => {
  const res = await dialog.showOpenDialog(vaultWindow(e), {
    title: 'Dossier des sauvegardes chiffrées',
    defaultPath: vaultBackup.getState().dir || vaultBackup.suggestedDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return { success: false, error: 'canceled' };
  return vaultBackup.configure({ dir: res.filePaths[0] });
});
handleFromUi('vaultBackup:reveal', () => {
  const dir = vaultBackup.getState().dir;
  if (!dir) return { success: false, error: 'dir-required' };
  shell.openPath(dir);
  return { success: true };
});

handleFromUi('vault:ignored', () => ({ success: true, domains: vault.ignoredDomains() }));
handleFromUi('vault:unignore', (_e, { domain } = {}) => vault.unignoreDomain(domain));

// ---------------------------------------------------------------------------
// IPC — Identifiants UNIFIÉS (KeePassXC + coffre-fort intégré)
// ---------------------------------------------------------------------------
// Le preload des pages ne connaît qu'une seule source : ici. Les deux systèmes
// peuvent coexister (KeePassXC pour l'historique, le coffre pour le reste) et
// l'utilisateur voit une seule liste de comptes dans la page.
// L'URL est prise sur le webContents ÉMETTEUR, pas dans le message. Une page
// ne doit jamais pouvoir demander « les identifiants de banque.fr » : elle
// n'obtient que ceux du site qu'elle affiche réellement.
//
// Et c'est la FRAME émettrice qui compte, pas l'onglet : le preload tourne
// aussi dans les iframes (nodeIntegrationInSubFrames). Avec l'URL de l'onglet,
// une iframe tierce (pub, widget) posée sur banque.fr recevrait — et remplirait
// dans SON formulaire — les identifiants de banque.fr.
// L'URL déclarée par la page (`_claimed`) n'est jamais crue.
const isHttpUrl = (u) => /^https?:\/\//i.test(String(u || ''));
function senderUrl(event, _claimed) {
  try {
    const frame = event.senderFrame;
    if (frame) {
      if (isHttpUrl(frame.url)) return frame.url;
      // about:blank / srcdoc héritent de l'origine de leur parent.
      if (isHttpUrl(frame.origin)) return frame.origin;
      return '';
    }
    const real = event.sender.getURL();
    if (isHttpUrl(real)) return real;
  } catch {
    /* webContents ou frame partis */
  }
  return '';
}

// Quelles sources d'identifiants Orbit interroge dans les pages. Réglé depuis
// l'interface (Paramètres → Mots de passe / KeePassXC), jamais depuis une page.
//   'both' | 'keepass' | 'vault' | 'none'
let credentialSource = 'both';
const useKeepass = () => credentialSource === 'both' || credentialSource === 'keepass';
const useVault = () => credentialSource === 'both' || credentialSource === 'vault';

// Le code à usage unique est proposé dans les pages par défaut, mais c'est un
// secret de plus qui sort du coffre sur un clic : l'utilisateur peut l'écarter
// (Réglages → Mots de passe → source des identifiants).
let offerTotp = true;

handleFromUi('credentials:setTotpOffer', (_event, enabled) => {
  offerTotp = enabled !== false;
  return { success: true, offerTotp };
});

handleFromUi('credentials:setSource', (_event, source) => {
  const allowed = ['both', 'keepass', 'vault', 'none'];
  credentialSource = allowed.includes(source) ? source : 'both';
  // KeePassXC garde son propre interrupteur interne : on le tient aligné pour
  // qu'aucune requête ne parte vers le socket quand l'utilisateur l'a écarté.
  keepassSetEnabled(useKeepass());
  return { success: true, source: credentialSource };
});

ipcMain.handle('credentials:getLogins', async (event, { url: claimed } = {}) => {
  const url = senderUrl(event, claimed);
  if (credentialSource === 'none') return { success: true, count: 0, entries: [], disabled: true };
  if (!url) return { success: true, count: 0, entries: [] };
  const entries = [];
  let keepassError = null;
  let kpCount = null;

  try {
    const kp = useKeepass() ? await keepassGetLogins(url) : null;
    if (kp && kp.success) {
      kpCount = (kp.entries || []).length;
      for (const e of kp.entries || []) entries.push({ ...e, source: 'keepass' });
    } else if (kp && kp.error && kp.error !== 'disabled' && kp.error !== 'not-associated') {
      keepassError = kp.error;
    }
  } catch (err) {
    keepassError = String(err.message || err);
  }

  const local = useVault()
    ? vault.findLogins(url)
    : { entries: [], lockedVaults: 0, openVaults: 0 };
  entries.push(...local.entries);

  // Un même compte peut exister des deux côtés (import depuis KeePassXC) :
  // on ne le montre qu'une fois, en gardant la version du coffre intégré.
  const seen = new Set();
  const merged = [];
  for (const e of entries) {
    const key = `${e.login}|${e.password}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Option coupée : la page n'apprend même pas qu'un code existe, donc elle
    // n'affiche pas de bouton qui serait refusé au clic.
    merged.push(offerTotp ? e : { ...e, hasTotp: false });
  }

  credLog(
    `getLogins ${hostOf(url)} — source=${credentialSource} keepass=${
      kpCount === null ? 'ignoré' : kpCount
    }${keepassError ? ' err=' + keepassError : ''} coffre=${local.entries.length} ` +
      `(ouverts=${local.openVaults} verrouillés=${local.lockedVaults}) → ${merged.length}`
  );

  return {
    success: true,
    count: merged.length,
    entries: merged,
    lockedVaults: local.lockedVaults,
    openVaults: local.openVaults,
    keepassError,
  };
});

// La page vient de soumettre un formulaire : faut-il proposer d'enregistrer ?
// Repose entièrement sur la soumission mise de côté ici même : la page n'a rien
// à fournir, donc rien à falsifier.
ipcMain.handle('credentials:shouldOffer', (event) => {
  // Enregistrer va forcément dans un trousseau intégré : sans lui, rien à
  // proposer (KeePassXC gère ses propres ajouts depuis son interface).
  if (!useVault()) return { offer: false, reason: 'vault-disabled' };
  const rec = pendingCredentials.get(event.sender.id);
  if (!rec) return { offer: false, reason: 'no-pending' };
  const { url, login, password } = rec;
  if (vault.isIgnored(url)) return { offer: false, reason: 'ignored' };
  const all = vault.list();
  const state = vault.lookupSaveState(url, login, password);
  // Déjà connu et inchangé (dans un trousseau ouvert) → rien à proposer.
  if (state.known && !state.changed) return { offer: false, reason: 'known' };
  // On renvoie TOUS les trousseaux (ouverts ET verrouillés) : la bannière
  // propose un select unifié + « ➕ Nouveau ». Déverrouiller/créer se fait à
  // ce moment-là, sans jamais devoir taper un nom exact.
  return {
    offer: true,
    update: state.known && state.changed,
    entryId: state.entryId || null,
    vaultId: state.vaultId || null,
    // createVault : plus aucun trousseau du tout → on démarre sur « Nouveau ».
    createVault: all.length === 0,
    vaults: all.map((v) => ({ id: v.id, name: v.name, icon: v.icon, unlocked: v.unlocked })),
  };
});

// La page ne transmet PAS le mot de passe : il n'a jamais quitté le processus
// principal (voir stashPending / takePending). Elle indique seulement dans quel
// trousseau ranger la soumission mise de côté.
// Code TOTP demandé par la page, au moment où elle en a besoin.
//
// La page nomme une entrée (vaultId + entryId), mais ne peut pas se servir de
// ça pour lire l'entrée d'un AUTRE site : on revérifie que cette entrée fait
// bien partie des identifiants du domaine réellement affiché par l'émetteur.
// Sans ce contrôle, une page malveillante pourrait réclamer le code d'une
// banque en devinant un identifiant d'entrée.
ipcMain.handle('credentials:totp', (event, { vaultId, entryId, copy } = {}) => {
  if (!useVault()) return { success: false, error: 'vault-disabled' };
  if (!offerTotp) return { success: false, error: 'totp-disabled' };
  const url = senderUrl(event);
  if (!url) return { success: false, error: 'no-url' };
  const allowed = vault
    .findLogins(url)
    .entries.some((e) => e.vaultId === vaultId && e.entryId === entryId);
  if (!allowed) {
    credLog(`totp REFUSÉ pour ${hostOf(url)} — entrée hors du domaine émetteur`);
    return { success: false, error: 'forbidden' };
  }
  // Pas de champ à remplir dans la page : le code est copié ICI et n'entre
  // jamais dans le contexte du site. Le presse-papiers est vidé après 30 s.
  if (copy) {
    const res = vault.copySecret(vaultId, entryId, 'totp');
    credLog(`totp ${hostOf(url)} → ${res.success ? 'copié' : res.error}`);
    return res;
  }
  const res = vault.entryTotp(vaultId, entryId);
  credLog(`totp ${hostOf(url)} → ${res.success ? 'fourni' : res.error}`);
  return res;
});

ipcMain.handle('credentials:save', (event, { vaultId, entryId, title } = {}) => {
  const rec = pendingCredentials.get(event.sender.id);
  if (!rec) return { success: false, error: 'no-pending' };
  pendingCredentials.delete(event.sender.id);
  return vault.saveEntry(vaultId, {
    id: entryId || undefined,
    title: title || '',
    url: rec.url,
    username: rec.login,
    password: rec.password,
  });
});

ipcMain.handle('credentials:ignore', (event, { url: claimed } = {}) =>
  vault.ignoreDomain(senderUrl(event, claimed))
);

// Déverrouille un trousseau existant ET sauvegarde les identifiants en attente.
// Utilisé quand l'utilisateur choisit, dans la bannière, un trousseau verrouillé.
ipcMain.handle('credentials:unlockAndSave', (event, { vaultId, password: master, entryId, title } = {}) => {
  const rec = pendingCredentials.get(event.sender.id);
  if (!rec) return { success: false, error: 'no-pending' };
  const unlockRes = vault.unlock(vaultId, master);
  if (!unlockRes || unlockRes.success === false) {
    return { success: false, error: unlockRes?.error || 'unlock-failed' };
  }
  const saveRes = vault.saveEntry(vaultId, {
    id: entryId || undefined,
    title: title || '',
    url: rec.url,
    username: rec.login,
    password: rec.password,
  });
  if (saveRes.success) pendingCredentials.delete(event.sender.id);
  return saveRes;
});

// Crée un trousseau ET sauvegarde les identifiants en une seule étape.
// Utilisé quand aucun trousseau n'est ouvert : l'utilisateur crée un trousseau
// depuis le panneau de proposition d'enregistrement.
ipcMain.handle('credentials:createAndSave', (event, { name, password: master, entry } = {}) => {
  const rec = pendingCredentials.get(event.sender.id);
  if (!rec) return { success: false, error: 'no-pending' };
  const createResult = vault.create({ name, password: master });
  if (!createResult.success) return createResult;
  // Le trousseau est créé ET déverrouillé : on sauvegarde l'entrée
  const saveResult = vault.saveEntry(createResult.id, {
    title: entry?.title || '',
    url: rec.url,
    username: rec.login,
    password: rec.password,
  });
  if (saveResult.success) pendingCredentials.delete(event.sender.id);
  return saveResult;
});

// Formulaire soumis : on met les identifiants DE CÔTÉ le temps que la page
// navigue, puis la nouvelle page vient les reprendre pour proposer de les
// enregistrer. Ce relais vit dans le processus principal — le passer par
// sessionStorage exposerait le mot de passe aux scripts de la page.
const pendingCredentials = new Map(); // webContentsId -> { url, login, password, at }

ipcMain.handle('credentials:stashPending', (event, { login, password } = {}) => {
  const id = event.sender.id;
  const url = senderUrl(event, '');
  if (!password || !url) return { success: false };
  pendingCredentials.set(id, { url, login: String(login || ''), password: String(password), at: Date.now() });
  try {
    event.sender.once('destroyed', () => pendingCredentials.delete(id));
  } catch {
    /* ignore */
  }
  return { success: true };
});

// Ne renvoie JAMAIS le mot de passe : la page a seulement besoin de savoir
// qu'il y a une soumission en attente et pour quel compte, afin d'afficher la
// proposition. Le secret reste ici jusqu'à `credentials:save`.
ipcMain.handle('credentials:takePending', (event) => {
  const rec = pendingCredentials.get(event.sender.id);
  // Passé 90 s, la soumission n'a plus de rapport avec la page affichée.
  // `taken` : on ne propose qu'UNE fois. Le mot de passe reste ici jusqu'à
  // l'enregistrement, mais chaque navigation ne doit pas rouvrir la proposition
  // que l'utilisateur vient de fermer.
  if (!rec || rec.taken || Date.now() - rec.at > 90000) {
    if (rec && Date.now() - rec.at > 90000) pendingCredentials.delete(event.sender.id);
    return { success: false };
  }
  rec.taken = true;
  return { success: true, url: rec.url, login: rec.login };
});

ipcMain.handle('credentials:generate', (_event, opts = {}) => vault.generatePassword(opts));

// Données de test (« Fake data ») : valeurs personnalisées poussées par le
// renderer (Réglages) et lues par le preload des webviews. Défaut vide = tout
// aléatoire.
let fakeDataConfig = {};
let fakeDataEnabled = true;
ipcMain.handle('fakedata:get', () => ({
  custom: fakeDataConfig || {},
  enabled: fakeDataEnabled,
}));
ipcMain.handle('fakedata:set', (_event, cfg = {}) => {
  fakeDataConfig = cfg && typeof cfg === 'object' ? cfg : {};
  // Notifier tous les preload (webviews) : on('fakeData:stateChanged') dans
  // credentials-preload.cjs reçoit cet événement et rafraîchit la config.
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) {
      wc.send('fakeData:stateChanged');
    }
    // Publier AUSSI directement dans le DOM de la page (attribut
    // data-orbit-fake-data) : le content script de l'extension Fake Data
    // installée via ZIP lit cet attribut. Les webviews n'ont pas toutes le
    // preload d'identifiants — sans ce push, la config (email, nom…)
    // n'atteignait jamais certaines pages.
    try {
      if (!wc.isDestroyed() && wc.getType() === 'webview') {
        wc.executeJavaScript(
          `try{document.documentElement.setAttribute('data-orbit-fake-data',${JSON.stringify(
            JSON.stringify(fakeDataConfig || {})
          )});window.dispatchEvent(new CustomEvent('orbit:fake-data',{detail:${JSON.stringify(
            fakeDataConfig || {}
          )}}))}catch(e){}`
        ).catch(() => {});
      }
    } catch {
      /* ignore */
    }
  }
  return { success: true };
});
ipcMain.handle('fakedata:setEnabled', (_event, enabled) => {
  fakeDataEnabled = enabled !== false;
  // Notifier tous les preload (webviews) que l'état a changé
  // on('fakeData:stateChanged') dans credentials-preload.cjs reçoit cet événement
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) {
      wc.send('fakeData:stateChanged');
    }
  }
  return { success: true, enabled: fakeDataEnabled };
});

// Purge les cookies/session d'un compte désinstallé (session unique par app).
// La clé de session est STABLE (sessionKey) : elle ne change pas quand l'app
// est déplacée d'un profil à l'autre, donc le compte/cache la suivent. Repli
// sur l'ancien schéma `profileId:appId` pour les données déjà installées.
ipcMain.handle('sessions:clear', (_event, { sessionKey, profileId, appId } = {}) => {
  try {
    const key = sessionKey || `${profileId}:${appId}`;
    const ses = session.fromPartition(isPrivatePartition(key) ? key : `persist:${key}`);
    ses.clearStorageData().catch(() => {});
    // clearStorageData ne touche pas au cache HTTP : sans ça, les images et
    // scripts d'une page volante fermée restaient lisibles sur le disque.
    ses.clearCache().catch(() => {});
    return { success: true };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// Purge les cookies d'un hôte précis (ex. webmail o2switch) : quand la session
// SERVEUR expire mais que le cookie « zombie » survit (élevé à +1 an par la
// persistance des sessions durables), le site boucle en redirections
// (ERR_TOO_MANY_REDIRECTS → page d'erreur ≈ page blanche). On retire alors
// uniquement les cookies de cet hôte pour revenir à un état de connexion sain.
ipcMain.handle('sessions:clearHost', async (_event, { sessionKey, host } = {}) => {
  try {
    if (!sessionKey || !host) return { success: false, error: 'sessionKey et host requis' };
    const ses = session.fromPartition(`persist:${sessionKey}`);
    const cookies = await ses.cookies.get({ domain: host });
    for (const c of cookies) {
      await ses.cookies.remove(cookieSetUrl(c), c.name).catch(() => {});
    }
    return { success: true, removed: cookies.length };
  } catch (err) {
    return { success: false, error: String(err.message || err) };
  }
});

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
// --- Mise à jour automatique (electron-updater) ----------------------------
const { autoUpdater } = electronUpdater;

// L'auto-update Linux ne fonctionne que depuis une AppImage (pas .deb/dev).
function updateSupported() {
  if (isDev || !app.isPackaged) return false;
  if (process.platform === 'linux' && !process.env.APPIMAGE) return false;
  return true;
}

let updateInitDone = false;
// Dernière erreur connue de l'auto-update. Elle est renvoyée au bouton
// « Vérifier les mises à jour » : « impossible de vérifier » sans la raison
// laissait l'utilisateur devant un échec muet, sans piste (réseau, dépôt
// privé, release sans latest.yml…).
let lastUpdateError = '';
function initAutoUpdate() {
  if (updateInitDone || !updateSupported()) return;
  updateInitDone = true;
  // Le téléchargement ne part PAS tout seul.
  //
  // Une version d'Orbit pèse une centaine de mégaoctets. Les télécharger sans
  // prévenir, c'est vider un forfait mobile ou un partage de connexion sans que
  // personne ne l'ait demandé — et sans que rien ne l'indique à l'écran, le
  // transfert étant invisible. On annonce donc la version disponible, et le
  // téléchargement attend un clic (voir `update:download` et UpdateBanner).
  autoUpdater.autoDownload = false;
  // En revanche, une mise à jour DÉJÀ téléchargée s'installe à la fermeture :
  // à ce stade les octets sont dépensés, rien ne sert de les laisser dormir.
  autoUpdater.autoInstallOnAppQuit = true;
  // Les journaux d'electron-updater passent par la console : c'est la seule
  // trace disponible dans les journaux d'Orbit quand le flux échoue.
  try {
    autoUpdater.logger = console;
  } catch {
    /* version sans journalisation : sans importance */
  }
  const send = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };
  autoUpdater.on('update-available', (info) => send('update:available', { version: info?.version }));
  autoUpdater.on('download-progress', (p) => send('update:progress', { percent: Math.round(p?.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => send('update:downloaded', { version: info?.version }));
  autoUpdater.on('error', (e) => {
    lastUpdateError = String(e?.message || e);
    console.error('[orbit] mise à jour :', lastUpdateError);
    send('update:error', { message: lastUpdateError });
  });
  autoUpdater.checkForUpdates().catch((e) => {
    lastUpdateError = String(e?.message || e);
  });
}

ipcMain.handle('update:check', async () => {
  if (!updateSupported()) return { success: false, reason: 'unsupported' };
  initAutoUpdate();
  lastUpdateError = '';
  try {
    const r = await autoUpdater.checkForUpdates();
    return {
      success: true,
      version: r?.updateInfo?.version || null,
      currentVersion: app.getVersion(),
    };
  } catch (e) {
    const detail = String(e?.message || e) || lastUpdateError;
    lastUpdateError = detail;
    console.error('[orbit] vérification de mise à jour échouée :', detail);
    return { success: false, reason: 'error', detail };
  }
});
// Téléchargement de la mise à jour, déclenché par le bouton de la bannière.
// C'est le seul chemin : `autoDownload` est à false pour qu'une centaine de
// mégaoctets ne parte jamais sans accord (voir initAutoUpdate).
ipcMain.handle('update:download', async () => {
  if (!updateSupported()) return { success: false, reason: 'unsupported' };
  initAutoUpdate();
  try {
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (e) {
    const detail = String(e?.message || e);
    lastUpdateError = detail;
    console.error('[orbit] téléchargement de la mise à jour échoué :', detail);
    return { success: false, reason: 'error', detail };
  }
});

ipcMain.handle('update:install', () => {
  isQuitting = true;
  try {
    autoUpdater.quitAndInstall();
  } catch {
    /* ignore */
  }
  return { success: true };
});
ipcMain.handle('app:getVersion', () => app.getVersion());

// ---------------------------------------------------------------------------
// Intégration système : figurer dans « Ouvrir avec » — et RIEN de plus.
// On ne s'auto-désigne jamais gestionnaire par défaut : sur Linux le bureau en
// décide, ailleurs le système impose une confirmation à l'utilisateur.
// ---------------------------------------------------------------------------
// Le module (default-app.js) ne connaît ni Electron ni l'utilisateur : il reçoit
// ce contexte, ce qui permet de le tester dans des dossiers temporaires.
function systemIntegrationContext() {
  const icon = resourcePath('build/icon.png');
  return {
    platform: process.platform,
    packaged: app.isPackaged,
    appName: 'Orbit',
    // AppImage : le point de montage est éphémère — l'entrée de bureau doit
    // pointer sur le FICHIER .AppImage, sinon l'association casse au démontage.
    execPath: process.env.APPIMAGE || process.execPath,
    // En développement, Electron a besoin du chemin du projet en argument.
    execArgs: app.isPackaged ? [] : [app.getAppPath()],
    iconPath: fs.existsSync(icon) ? icon : '',
    applicationsDir: path.join(app.getPath('home'), '.local', 'share', 'applications'),
    systemApplicationsDirs: ['/usr/share/applications', '/usr/local/share/applications'],
    // Où le bureau garde les choix « application par défaut » de l'utilisateur
    // (le premier est la référence freedesktop, le second un emplacement
    // historique que certains bureaux lisent encore).
    mimeappsFiles: [
      path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'mimeapps.list'),
      path.join(app.getPath('home'), '.local', 'share', 'applications', 'mimeapps.list'),
    ],
  };
}

// Après une mise à jour d'AppImage, le raccourci d'Orbit change de nom (voir
// default-app.js) : si l'utilisateur avait fait d'Orbit son navigateur par
// défaut, ce choix pointe vers un fichier disparu. On le reporte sur le
// raccourci actuel. L'intégrateur (AppImageLauncher…) peut créer ce raccourci
// quelques secondes après le lancement : un second essai rattrape ce cas.
function repairDefaultBrowserChoice(attempt = 0) {
  if (process.platform !== 'linux' || !process.env.APPIMAGE) return;
  try {
    const res = defaultApp.repairDefaults(systemIntegrationContext());
    if (res.changed) {
      console.log(`[default-app] choix « par défaut » reporté sur ${res.currentId}`);
      orbitDefaultProbe = { at: 0, value: false };
    } else if (res.reason === 'no-current-entry' && attempt < 2) {
      setTimeout(() => repairDefaultBrowserChoice(attempt + 1), 30_000).unref?.();
    }
  } catch (err) {
    console.warn('[default-app] réparation impossible :', err?.message || err);
  }
}

// Qui ouvre ce type aujourd'hui ? Lecture seule — sert uniquement à INFORMER
// l'écran de réglages (on ne défait jamais un choix de l'utilisateur).
function xdgMimeDefault(mime) {
  try {
    return execFileSync('xdg-mime', ['query', 'default', mime], { encoding: 'utf8', timeout: 4000 }).trim();
  } catch {
    return '';
  }
}

// Sans ce rafraîchissement, la liste « Ouvrir avec » peut ignorer la nouvelle
// entrée jusqu'à la prochaine session. Best effort : l'absence de la commande
// n'est pas une erreur (tous les bureaux ne l'ont pas).
function refreshDesktopDatabase(ctx) {
  try {
    execFileSync('update-desktop-database', [ctx.applicationsDir], { timeout: 8000 });
  } catch {
    /* ignore */
  }
}

function systemIntegrationStatus(ctx) {
  const probes =
    ctx.platform === 'linux'
      ? { webDefault: xdgMimeDefault('x-scheme-handler/http'), htmlDefault: xdgMimeDefault('text/html') }
      : {};
  return defaultApp.status(ctx, probes);
}

ipcMain.handle('sysint:status', () => systemIntegrationStatus(systemIntegrationContext()));

ipcMain.handle('sysint:propose', () => {
  const ctx = systemIntegrationContext();
  const res = defaultApp.propose(ctx);
  if (res.changed) refreshDesktopDatabase(ctx);
  // On renvoie l'état À JOUR : l'écran n'a pas à le redemander.
  return { ...res, status: systemIntegrationStatus(ctx) };
});

ipcMain.handle('sysint:unpropose', () => {
  const ctx = systemIntegrationContext();
  const res = defaultApp.unpropose(ctx);
  if (res.changed) refreshDesktopDatabase(ctx);
  return { ...res, status: systemIntegrationStatus(ctx) };
});

// L'interface est montée et écoute : on peut livrer les liens arrivés pendant
// le démarrage (l'OS nous a lancés avec une URL, ou un .html).
ipcMain.on('links:ready', () => {
  rendererLinksReady = true;
  const items = pendingOpenLinks;
  pendingOpenLinks = [];
  deliverOpenLinks(items);
});

// Les pages volantes ne survivent pas à Orbit (exclues du store persisté),
// mais leur partition `persist:fly:…` ne se purgeait qu'à la fermeture
// explicite de la page : quitter Orbit laissait cookies et cache sur le disque,
// sans plus rien dans l'interface pour les retrouver. Au démarrage, aucune page
// volante n'existe encore : tout dossier `fly:` restant est orphelin.
function purgeStaleFlyPartitions(userData) {
  const dir = path.join(userData, 'Partitions');
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return; // pas encore de partitions
  }
  for (const name of names) {
    if (!name.startsWith('fly%3A')) continue;
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    } catch (err) {
      console.error('[orbit] purge page volante échouée:', name, err.message);
    }
  }
}

// Menu d'application. Sans menu défini, Electron garde le sien — caché, mais
// ses raccourcis restent actifs : Ctrl+W (« Fermer la fenêtre ») fermait TOUT
// Orbit au lieu de l'onglet, comme dans un navigateur. Ctrl+R rechargeait
// l'interface elle-même.
//   • Windows / Linux : aucun menu (Orbit gère ses raccourcis lui-même).
//   • macOS : le strict nécessaire (menu de l'app pour ⌘Q, Édition pour
//     copier/coller, Fenêtre sans « Fermer ») — ⌘W ferme l'onglet libre.
function installAppMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { label: 'Fenêtre', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] },
    ])
  );
}

app.whenReady().then(async () => {
  // Serveur MCP : démarré seulement s'il a été activé dans les réglages (le
  // module n'est même pas chargé sinon — rien ne pèse au démarrage).
  setTimeout(() => {
    try {
      const configFile = path.join(app.getPath('userData'), 'mcp.json');
      if (fs.existsSync(configFile) && JSON.parse(fs.readFileSync(configFile, 'utf8'))?.enabled) {
        loadOrbitMcp().then((mcp) => mcp.autostart()).catch((err) => console.error('[orbit] démarrage MCP impossible:', err));
      }
    } catch (err) {
      console.error('[orbit] lecture de la configuration MCP impossible:', err);
    }
  }, 4000);
  installAppMenu();
  protocol.handle(APP_FILE_SCHEME, (request) => extensionApps.serveFile(request));
  // Seconde instance : on a déjà quitté plus haut, on ne construit rien.
  if (!gotInstanceLock) return;

  // Identifiant d'app Windows : indispensable pour les notifications natives
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.orbit.app');
  }

  // Restauration différée d'une sauvegarde complète : posée au redémarrage
  // qui suit l'import, AVANT toute session ouverte (le moindre
  // session.fromPartition chargerait les anciens cookies en mémoire, et la
  // fermeture les réécrirait par-dessus les fichiers restaurés).
  try {
    const restored = applyPendingRestore(app.getPath('userData'));
    // Format en flux (sauvegarde complète 2) : appliqué de la même façon.
    const streamed = applyPendingStreamRestore(app.getPath('userData'));
    if (streamed.count) console.log(`[orbit] restauration complète appliquée : ${streamed.count} fichier(s)`);
    if (streamed.error) console.error('[orbit] restauration complète ignorée :', streamed.error);
    if (restored.count > 0) {
      console.log(`[orbit] ${restored.count} fichier(s) de session restauré(s)`);
    } else if (restored.error) {
      console.error('[orbit] restauration différée impossible :', restored.error);
    }
  } catch {
    /* jamais bloquant au démarrage */
  }

  purgeStaleFlyPartitions(app.getPath('userData'));

  // Pont KeePassXC : charge l'association persistée + génère les clés de
  // session. Verrouillage (codes globaux / par profil), chiffré au repos.
  // Les deux sont ATTENDUS avant toute fenêtre : la lecture chiffrée est
  // asynchrone, et Orbit doit savoir s'il démarre verrouillé avant que
  // l'interface ne demande l'état de sécurité.
  await Promise.all([
    initKeepass(app.getPath('userData')).catch((err) => console.error('[orbit] KeePassXC :', err)),
    security.init(app.getPath('userData')),
  ]);

  // Réseau privé : réglages chargés ; les moteurs ne démarrent qu'à la demande.
  privateNet.init(app.getPath('userData'), {
    onChange: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('privateNet:changed', st);
    },
  });

  // Coffre-fort intégré : prépare le dossier des trousseaux (rien n'est
  // déverrouillé au démarrage — il faut toujours saisir le mot de passe maître)
  vault.init(app.getPath('userData'));

  // Sauvegarde automatique chiffrée des trousseaux. Elle ne peut archiver que
  // ce qui est ouvert : le planificateur ne fait donc rien tant que
  // l'utilisateur n'a pas déverrouillé un trousseau au moins une fois.
  vaultBackup.init(app.getPath('userData'), vault);

  // Autorisations par site (caméra, micro, position…) : décisions mémorisées
  sitePermissions.init(app.getPath('userData'));

  // Bloqueur de pub natif — l'état réel (on/off) est synchronisé par le
  // renderer depuis les réglages ; ici on prépare juste le chemin du cache.
  adblock.initAdblock(app.getPath('userData'), false);

  // Initialisation des Boucliers (Shields)
  shields.init(app.getPath('userData'));

  // Bypass + permissions + téléchargements pour la session principale (React)
  setupHeaderBypass(session.defaultSession);
  setupGoogleUA(session.defaultSession);
  setupPermissions(session.defaultSession);
  setupDownloads(session.defaultSession);

  // Idem pour les sessions des profils connus + extensions actives
  for (const p of ['work', 'personal']) {
    try {
      const pSes = session.fromPartition(`persist:${p}`);
      setupHeaderBypass(pSes);
      setupGoogleUA(pSes);
      setupPermissions(pSes);
      setupDownloads(pSes);
    } catch {
      /* ignore */
    }
  }

  createWindow(true);
  createTray();

  // Un lien (ou un .html) a lancé Orbit : on le met en file — il partira dès
  // que l'interface aura signalé qu'elle est prête à les recevoir.
  deliverOpenLinks(openLinksFromArgv(process.argv.slice(1)));

  // Choix « navigateur par défaut » cassé par une mise à jour : on le répare.
  setTimeout(repairDefaultBrowserChoice, 3000);

  // Mise à jour automatique (après un court délai, laisser la fenêtre s'afficher)
  setTimeout(initAutoUpdate, 6000);

  // Recharger les extensions au démarrage (Electron ne les garde pas en mémoire)
  for (const p of EXT_PARTITIONS) {
    ensureExtensionsForPartition(p);
  }

  // Détection d'un portail captif au démarrage (délai : laisser le Wi-Fi s'établir)
  setTimeout(async () => {
    const r = await detectCaptivePortal();
    if (r.portal) {
      openCaptivePortalWindow(r.url);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('orbit:captive', { detected: true, url: r.url });
      }
    }
  }, 3500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// window.open : l'UI React part vers le navigateur système, mais les popups
// des apps embarquées (OAuth, connexion…) s'ouvrent DANS Orbit avec la même
// session, pour que la connexion aboutisse dans l'application.
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') attachChildWindows(contents);
  contents.setWindowOpenHandler(({ url, disposition }) => {
    if (contents.getType() === 'webview') {
      return openInAppPopup(contents, url, disposition);
    }
    return openExternalHandler({ url });
  });
});

app.on('before-quit', (event) => {
  // Quitter annule les téléchargements en cours (le processus qui les écrit
  // s'arrête). On demande confirmation plutôt que de perdre le fichier — comme
  // le fait un navigateur.
  const pending = activeDownloadCount();
  if (pending > 0 && !downloadQuitConfirmed) {
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      type: 'warning',
      buttons: ['Continuer les téléchargements', 'Quitter quand même'],
      defaultId: 0,
      cancelId: 0,
      title: 'Téléchargements en cours',
      message:
        pending === 1
          ? 'Un téléchargement est en cours.'
          : `${pending} téléchargements sont en cours.`,
      detail:
        'Quitter Orbit les interrompt. Les téléchargements du moteur accéléré reprendront là où ils en étaient au prochain lancement ; les autres sont abandonnés.',
    });
    if (choice === 0) return;
    downloadQuitConfirmed = true;
    app.quit();
    return;
  }
  isQuitting = true;
  // Les transferts du moteur accéléré savent reprendre : on laisse leur état
  // (table des segments + fichier partiel) s'écrire sur le disque avant de
  // partir. Trois secondes au maximum : quitter ne doit jamais rester bloqué.
  if (downloadEngine && !engineFlushed) {
    engineFlushed = true;
    event.preventDefault();
    Promise.race([
      downloadEngine.stopAll().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).finally(() => app.quit());
  }
});

// Mise en veille / verrouillage de session de l'OS : on ferme les trousseaux.
// C'est le moment où l'utilisateur s'éloigne physiquement de la machine.
try {
  powerMonitor.on('suspend', () => vault.lockAll());
  // Retour de veille : l'horloge des apps d'extension a sauté, elles recalculent.
  powerMonitor.on('resume', () => extensionApps.emitAll('app', { type: 'resume' }));
  powerMonitor.on('lock-screen', () => vault.lockAll());
} catch {
  /* powerMonitor n'émet pas ces événements partout */
}

// « Oublier ce site à la fermeture » : on purge cookies et stockages de chaque
// origine concernée dans TOUTES les partitions connues (une même app peut avoir
// été ouverte sous plusieurs profils). L'opération est best-effort : au moment
// du quit, l'app part de toute façon.
function forgetShieldSites() {
  const origins = shields.sitesToForget();
  if (!origins.length) return;
  const partitions = new Set(['default', ...knownPartitions]);
  for (const partition of partitions) {
    let ses = null;
    try {
      ses = session.fromPartition(partition);
    } catch {
      ses = null;
    }
    if (!ses) continue;
    for (const origin of origins) {
      // cookies.remove exige un NOM : on liste donc ceux du domaine d'abord.
      // `clearStorageData({ origin })` vide en revanche localStorage, IndexedDB,
      // Cache Storage et service workers d'un coup.
      try {
        const host = new URL(origin).hostname;
        ses.cookies
          .get({ domain: host })
          .then((cookies) =>
            Promise.all(
              cookies.map((c) => ses.cookies.remove(cookieSetUrl(c), c.name).catch(() => {}))
            )
          )
          .catch(() => {});
        ses.clearStorageData({ origin }).catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }
}

app.on('will-quit', () => {
  // L'entrée « son du système » du studio ne doit pas survivre à Orbit.
  studio.disableSystemAudioSync();
  try {
    orbitMcp?.stop();
    clipboardHistory?.setEnabled(false);
  } catch {
    /* ignore */
  }
  privateNet.stopAll();
  try {
    forgetShieldSites();
  } catch {
    /* ignore */
  }
  try {
    globalShortcut.unregisterAll();
  } catch {
    /* ignore */
  }
  try {
    phoneRuntime?.cleanup?.();
    phoneRuntime?.stopAllWriteBacks?.();
  } catch {
    /* la fenêtre miroir est déjà fermée */
  }  // Bases ouvertes : on ferme proprement. Les connexions jetables n'ont
  // jamais été écrites, elles disparaissent avec le processus.
  databaseRuntime?.closeAll?.().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
