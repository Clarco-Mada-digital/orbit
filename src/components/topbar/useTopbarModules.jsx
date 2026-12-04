import { Fragment, useCallback, useState, useEffect, useRef } from 'react';
import { BookOpen,
  Languages,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Pin,
  PinOff,
  Bell,
  Search,
  CheckCheck,
  Puzzle,
  Settings2,
  Power,
  ZoomIn,
  ZoomOut,
  Columns2,
  Rows2,
  Unplug,
  Moon,
  LayoutGrid,
  Smartphone,
  Home as HomeIcon,
  Plus,
  Save,
  Trash2,
  ExternalLink,
  X,
  KeyRound,
  ShieldCheck,
  ShieldOff,
  Database,
  Globe,
} from 'lucide-react';
import { useStore, appVisibleIn } from '../../stores/useStore';
import { useShallow } from 'zustand/react/shallow';
import { layoutsFor, layoutFor, areaLetter } from '../../lib/splitLayouts';
import { loadExtensionInfo, clearExtensionInfoCache } from '../../lib/extensionInfo';
import { usePhoneStore } from '../../lib/phoneStore';
import { useDevToolsStore } from '../../lib/devToolsStore';
import { openNativeApp, openExtensionApp, closeExtensionApp, NATIVE_APP_KINDS } from '../../lib/nativeApps';
import { checkExtensionUpdates } from '../../lib/extensionAutoUpdate';
import { useExtensionApps } from '../../lib/extensionAppsStore';
import { useT } from '../../lib/i18n';
import { useZoneHold } from '../../lib/autoHide';
import { useGuestDismiss } from '../../lib/useDismiss';
import { useLoadingStore } from '../../lib/loadingStore';
import { getWebContentsIdFor, getWebview, reloadApp } from '../../lib/webviewRegistry';
import { appPartition } from '../../lib/session';
import OrbitLogo from '../OrbitLogo';
import AppIcon from '../AppIcon';
import Downloads from '../Downloads';
import NowPlaying from '../NowPlaying';
import ClockWidget from './ClockWidget';
import WeatherWidget from './WeatherWidget';
import OrbitVpnWidget from './OrbitVpnWidget';
import BatteryWidget from './BatteryWidget';
import FocusTimer from './FocusTimer';
import SystemWidget from './SystemWidget';
import ProfileWidget from './ProfileWidget';
import ShieldsPanel from './ShieldsPanel';
import PermissionsButton from './PermissionsButton';
import MediaDownloadButton, { topbarEnabled } from './MediaDownloadButton';
import { toggleAirFocusPanel } from '../../lib/airFocusPanel';

// Bouton « Traduire la page » : allumé tant que la page affichée est traduite.
function TranslateButton({ disabled, activeApp, t }) {
  const [state, setState] = useState({ id: null, active: false });
  const wcId = getWebContentsIdFor(activeApp);
  useEffect(() => {
    let alive = true;
    if (wcId) {
      window.electronAPI?.translateState?.(wcId)?.then?.((r) => {
        if (alive) setState({ id: wcId, active: Boolean(r?.active) });
      }).catch?.(() => {});
    }
    const off = window.electronAPI?.onTranslateState?.((p) => {
      if (p) setState({ id: p.webContentsId, active: Boolean(p.active) });
    });
    return () => {
      alive = false;
      if (typeof off === 'function') off();
    };
  }, [wcId]);
  const on = state.id === wcId && state.active;
  return (
    <button
      onClick={() => window.dispatchEvent(new Event('orbit:translate-page'))}
      className={`btn-icon ${on ? 'text-accent-primary bg-accent-primary/10' : ''}`}
      title={`${on ? t('tbm.translate.off') : t('tbm.translate')} (Alt+Maj+R)`}
      disabled={disabled}
    >
      <Languages size={18} />
    </button>
  );
}

function ShieldsButton({ appId, webContentsId, url, menuAlign, menuPos, t }) {
  const [show, setShow] = useState(false);
  // Le compteur est MÉMORISÉ AVEC l'id du webview qui l'a produit : sans ça,
  // changer d'app affiche le badge de la précédente tant que la première
  // requête n'est pas revenue.
  const [badge, setBadge] = useState({ id: null, total: 0 });
  const [siteEnabled, setSiteEnabled] = useState(true);

  // Un <webview> n'est interrogeable qu'une fois attaché et après `dom-ready`.
  // Au premier rendu ce n'est presque jamais le cas, et rien ne garantit un
  // nouveau rendu à ce moment-là — sans ce sondage, le badge resterait à 0
  // jusqu'au prochain rendu quelconque. On réessaie quelques fois, puis on
  // arrête (au-delà, l'id n'apparaîtra plus).
  const [polled, setPolled] = useState({ appId: null, id: null });
  // L'id sondé n'est retenu que s'il appartient à l'app courante : quand on change
  // d'app, le parent fournit déjà le bon `webContentsId` (ou null), donc aucune
  // recopie de prop dans un état n'est nécessaire.
  const wcId = polled.appId === appId && polled.id !== null ? polled.id : webContentsId;

  useEffect(() => {
    if (wcId || !appId) return undefined;
    let tries = 0;
    const id = setInterval(() => {
      tries += 1;
      const found = getWebContentsIdFor(appId);
      if (found !== null) {
        setPolled({ appId, id: found });
        clearInterval(id);
      } else if (tries >= 40) {
        clearInterval(id);
      }
    }, 250);
    return () => clearInterval(id);
  }, [wcId, appId]);

  const total = badge.id === wcId ? badge.total : 0;

  // Le badge ne compte que les requêtes annulées. L'interrogation est partagée
  // avec le panneau (qui rafraîchit aussi toutes les 5 s) : une seule horloge
  // pour les deux, sinon le compteur « saute » à l'ouverture du panneau.
  useEffect(() => {
    if (!wcId) return;
    let alive = true;
    const fetchStats = async () => {
      const s = await window.electronAPI?.shields?.getBlockedStats(wcId);
      if (alive && s) setBadge({ id: wcId, total: s.total || 0 });
    };
    fetchStats();
    const interval = setInterval(fetchStats, 5000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [wcId]);

  // L'icône suit l'état des boucliers DU SITE : barrée quand ils sont coupés.
  // Rafraîchit à chaque navigation (le site courant peut changer).
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const origin = (() => {
        try {
          return new URL(url).origin;
        } catch {
          return null;
        }
      })();
      if (!origin || !alive) {
        if (alive) setSiteEnabled(true);
        return;
      }
      const s = await window.electronAPI?.shields?.getSiteSettings(origin);
      if (alive && s) setSiteEnabled(s.enabled !== false);
    };
    read();
    return () => {
      alive = false;
    };
  }, [url]);

  return (
    <div className="relative">
      <button
        onClick={() => setShow(!show)}
        className={`btn-icon relative ${show ? 'bg-bg-hover' : ''}`}
        title={t('shields.title')}
      >
        {siteEnabled ? <ShieldCheck size={18} /> : <ShieldOff size={18} className="text-error" />}
        {total > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-error text-white text-[10px] font-bold flex items-center justify-center">
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>
      {show && (
        <div className={`absolute ${menuAlign} ${menuPos} z-50`}>
          <ShieldsPanel
            webContentsId={wcId}
            url={url}
            onClose={() => setShow(false)}
            onSiteEnabledChange={setSiteEnabled}
          />
        </div>
      )}
    </div>
  );
}

// Icône d'une extension dans une barre (comme la barre d'extensions d'un
// navigateur). Les infos (nom, icône, page d'options) sont chargées une fois
// via le main process, puis servies par le cache partagé : la barre, la liste
// repliée et la page Extensions se partagent la même lecture de manifeste.
function ExtensionIcon({ ext, onAction, onOpenMenu }) {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    let mounted = true;
    loadExtensionInfo(ext).then((res) => {
      if (mounted && res) setInfo(res);
    });
    return () => {
      mounted = false;
    };
  }, [ext.id, ext.path]);

  return (
    <button
      // Clic gauche : le panneau de l'extension (son interface principale).
      // Clic droit : le menu Options / Désactiver — comme dans un navigateur,
      // où la gestion de l'extension est au clic droit et jamais au clic
      // gauche, qui appartient à l'extension.
      onClick={(e) => onAction(ext, info, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        onOpenMenu(ext, info);
      }}
      className="w-9 h-9 flex items-center justify-center rounded-lg transition-colors hover:bg-bg-hover"
      title={
        info?.hasPopup
          ? `${info?.name || ext.name} — clic droit pour les options`
          : info?.name || ext.name
      }
    >
      {info?.iconUrl ? (
        <img
          src={info.iconUrl}
          alt=""
          className="w-4 h-4 object-contain"
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      ) : (
        <Puzzle size={16} className="text-text-muted" />
      )}
    </button>
  );
}

// Icône d'une ligne de la liste repliée des extensions (pastille/options).
function ExtPopoverIcon({ ext }) {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    let mounted = true;
    loadExtensionInfo(ext).then((res) => {
      if (mounted && res) setInfo(res);
    });
    return () => {
      mounted = false;
    };
  }, [ext.id, ext.path]);

  return (
    <div className="w-6 h-6 rounded-md bg-bg-elevated border border-border flex items-center justify-center flex-shrink-0 overflow-hidden">
      {info?.iconUrl ? (
        <img
          src={info.iconUrl}
          alt=""
          className="w-4 h-4 object-contain"
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      ) : (
        <Puzzle size={12} className="text-text-muted" />
      )}
    </div>
  );
}

// Logique partagée des modules de barre (en-tête ET barre du bas) : état des
// menus, actions de navigation, et rendu d'un module par son id. La disposition
// (quels modules, dans quelle zone, dans quel ordre) vient des paramètres —
// voir src/lib/topbarLayout.js et Paramètres → Apparence.
//
// `placement` : 'top' (menus sous la barre) ou 'bottom' (menus au-dessus).
export function useTopbarModules({ onOpenQuickSwitcher, onOpenVault, placement = 'top' }) {
  const {
    activeApp,
    activeProfile,
    apps,
    flyPages,
    extensions,
    nativeApps,
    updateExtensions,
    updateApp,
    setActiveApp,
    setActiveProfile,
    markAllRead,
    settings,
    updateSettings,
    adjustAppZoom,
    resetAppZoom,
    splitView,
    setSplitView,
    clearSplitView,
    toggleSplitDirection,
    workspaces,
    saveWorkspace,
    applyWorkspace,
    updateWorkspace,
    deleteWorkspace,
  } = useStore(
    useShallow((s) => ({ activeApp: s.activeApp, activeProfile: s.activeProfile, apps: s.apps, flyPages: s.flyPages, extensions: s.extensions, nativeApps: s.nativeApps, updateExtensions: s.updateExtensions, updateApp: s.updateApp, setActiveApp: s.setActiveApp, setActiveProfile: s.setActiveProfile, markAllRead: s.markAllRead, settings: s.settings, updateSettings: s.updateSettings, adjustAppZoom: s.adjustAppZoom, resetAppZoom: s.resetAppZoom, splitView: s.splitView, setSplitView: s.setSplitView, clearSplitView: s.clearSplitView, toggleSplitDirection: s.toggleSplitDirection, workspaces: s.workspaces, saveWorkspace: s.saveWorkspace, applyWorkspace: s.applyWorkspace, updateWorkspace: s.updateWorkspace, deleteWorkspace: s.deleteWorkspace })),
  );
  const t = useT();
  // App d'extension affichée et son zoom (les boutons de zoom la suivent).
  const extAppOpen = useExtensionApps((s) => s.open);
  const extZoom = useExtensionApps((s) => s.zoom);
  const extApps = useExtensionApps((s) => s.apps);
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  // Le bouton Téléphone n'existe que si son extension est installée, et son
  // badge compte les notifications du mobile poussées par le main process.
  const phoneNotifications = usePhoneStore((s) => s.notifications);
  const phoneOpen = usePhoneStore((s) => s.open);
  const devToolOpen = useDevToolsStore((s) => s.open);
  const phoneSerial = usePhoneStore((s) => s.serial);
  const phoneAvailable = Array.isArray(nativeApps) && nativeApps.includes('phone');
  const notifRef = useRef(null);
  const [extMenu, setExtMenu] = useState(null); // { ext, info } | null
  // Un panneau d'extension est-il ouvert ? Il vit dans une FENÊTRE séparée,
  // affichée sans prendre le focus (sinon il deviendrait lui-même l'onglet
  // actif — voir extensions:openPopup). N'ayant pas le focus, il ne peut pas
  // se refermer tout seul au clic ailleurs : c'est l'interface qui s'en charge.
  const [extPopupOpen, setExtPopupOpen] = useState(false);
  const extMenuRef = useRef(null);
  const [showExtsPopover, setShowExtsPopover] = useState(false);
  const [showSplitMenu, setShowSplitMenu] = useState(false);
  const [swapSel, setSwapSel] = useState(null); // zone sélectionnée pour un échange
  const splitMenuRef = useRef(null);
  const [showWsMenu, setShowWsMenu] = useState(false);
  const wsMenuRef = useRef(null);
  const [wsSaving, setWsSaving] = useState(false);
  const [wsName, setWsName] = useState('');
  const [showShieldsPanel, setShowShieldsPanel] = useState(false); // New state for ShieldsPanel
  // État du coffre : au moins un trousseau ouvert ? (pour la pastille du bouton)
  const [vaultLocked, setVaultLocked] = useState(true);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const st = await window.electronAPI?.vault?.state?.();
        const list = st?.vaults || [];
        if (alive) setVaultLocked(!list.some((v) => v.unlocked));
      } catch {
        /* ignore */
      }
    };
    check();
    const id = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  // Mode épuré : chacun de ces panneaux garde sa barre ouverte tant qu'il est
  // déplié. Sans ça, écarter la souris pour lire une notification refermerait
  // la barre — et le panneau avec elle.
  useZoneHold(placement, 'notifications', showNotifPanel);
  useZoneHold(placement, 'extensions', Boolean(extMenu) || showExtsPopover);
  useZoneHold(placement, 'split', showSplitMenu);
  useZoneHold(placement, 'workspaces', showWsMenu);

  // L'app active peut être une APPLICATION ou une PAGE VOLANTE (un onglet
// d'URL libre) : les deux vivent dans des listes distinctes du store
// (`apps` / `flyPages`). Chercher dans `apps` seul renvoyait `undefined` sur
// toute page volante, ce qui faisait disparaître d'un coup TOUS les modules
// dépendants de `app` — dont Boucliers, alors que la protection réseau, elle,
// s'appliquait bien (elle est posée sur la partition, pas sur la liste).
const app = apps.find((a) => a.id === activeApp)
    || flyPages.find((p) => p.id === activeApp)
    || null;

  // Partition de l'app active : la page d'options des extensions doit tourner
  // dans CETTE partition pour que leur chrome.storage soit partagé avec les
  // content scripts injectés dans l'app (sinon les réglages ne s'appliquent pas).
  const profiles = useStore.getState().profiles;
  const activeAppPartition = app
    ? appPartition(app, !!profiles.find((p) => p.id === app.profileId)?.sharedSession)
    : undefined;

  // Position verticale des menus déroulants selon que la barre est en haut ou en bas
  const menuPos = placement === 'bottom' ? 'bottom-full mb-2' : 'top-full mt-2';
  // Alignement horizontal : un module de la zone GAUCHE ouvre son menu vers la
  // droite (aligné à gauche), sinon le menu déborderait hors de la fenêtre.
  const alignFor = (zone) => (zone === 'left' ? 'left-0' : 'right-0');

  // Candidats à l'écran partagé : toutes les apps ATTEIGNABLES depuis le profil
  // courant — ce qui inclut les apps de portée « tous les profils ». (Avant, le
  // filtre strict par profil d'origine les excluait, et une app « tous profils »
  // n'entraînait que les apps de son profil d'origine.)
  const splitPartners = app
    ? apps.filter((a) => a.id !== app.id && !a.sleeping && appVisibleIn(a, activeProfile))
    : [];
  const splitActive = splitView && splitView.appIds.includes(activeApp);

  // Ajoute/retire une app du partage (2 à 4 apps max ; l'app active est l'ancre)
  const toggleSplitPartner = (partner) => {
    if (!splitView) {
      setSplitView({
        appIds: [activeApp, partner.id],
        direction: 'row',
        sizes: [0.5, 0.5],
      });
      setShowSplitMenu(false);
      return;
    }
    let appIds = [...splitView.appIds];
    // Si l'app active n'est pas dans le partage, elle devient l'ancre
    if (!appIds.includes(activeApp)) {
      if (appIds.length >= 4) appIds.pop();
      appIds.unshift(activeApp);
    }
    if (appIds.includes(partner.id)) {
      appIds = appIds.filter((id) => id !== partner.id);
      if (appIds.length < 2) {
        clearSplitView();
        setShowSplitMenu(false);
        return;
      }
    } else {
      if (appIds.length >= 4) appIds.pop();
      appIds.push(partner.id);
    }
    setSplitView({ ...splitView, appIds });
    setShowSplitMenu(false);
  };

  // Échange deux zones (positions) du partage → placement 2D libre : chaque
  // index d'appIds correspond à une case (gauche/droite/haut/bas, ou cellule
  // de la grille). Réordonne aussi les tailles.
  const swapZones = (i, j) => {
    if (!splitView || i === j) return;
    const ids = [...splitView.appIds];
    if (i < 0 || j < 0 || i >= ids.length || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    let sizes = splitView.sizes;
    if (Array.isArray(sizes) && sizes.length === ids.length) {
      sizes = [...sizes];
      [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
    }
    setSplitView({ ...splitView, appIds: ids, ...(sizes ? { sizes } : {}) });
  };

  // Gabarit courant (forme) + gabarit « virtuel » pour 2 apps (selon la direction).
  const nSplit = splitView?.appIds.length || 0;
  const curLayout =
    nSplit >= 3
      ? layoutFor(nSplit, splitView.layout)
      : nSplit === 2
        ? splitView.direction === 'col'
          ? { cols: '1fr', rows: '1fr 1fr', areas: '"a" "b"' }
          : { cols: '1fr 1fr', rows: '1fr', areas: '"a b"' }
        : null;
  const setLayout = (id) => setSplitView({ ...splitView, layout: id });

  // Clic sur une zone : 1er clic = sélection, 2e clic = échange avec la 1re.
  const handleZoneClick = (i) => {
    if (swapSel === null) setSwapSel(i);
    else if (swapSel === i) setSwapSel(null);
    else {
      swapZones(swapSel, i);
      setSwapSel(null);
    }
  };

  // Extensions activées → affichées dans la barre
  const enabledExtensions = extensions.filter((e) => e.enabled);

  // Extensions « épinglées » (gardées en icônes directes dans la barre). Les
  // autres se replient derrière la pastille 🧩 pour économiser la place.
  const pinnedExt = new Set(Object.keys(settings.pinnedExtensions || {}));
  const pinnedExts = enabledExtensions.filter((e) => pinnedExt.has(e.id));
  const hiddenExts = enabledExtensions.filter((e) => !pinnedExt.has(e.id));
  const togglePinnedExt = (id) => {
    const next = { ...(settings.pinnedExtensions || {}) };
    if (next[id]) delete next[id];
    else next[id] = true;
    updateSettings({ pinnedExtensions: next });
  };

  // Ouvre le menu d'une extension (icône épinglée ou ligne du menu replié),
  // en récupérant ses infos (icône, page d'options) à la volée pour que le
  // bouton « Options » soit là où il faut.
  const openExtMenu = (ext) => {
    setShowExtsPopover(false);
    setExtMenu({ ext, info: null });
    loadExtensionInfo(ext).then((info) => {
      if (info) setExtMenu((cur) => (cur?.ext.id === ext.id ? { ext, info } : cur));
    });
  };

  // Clic sur l'icône d'une extension — le geste qu'on attend d'un navigateur.
  //
  // Si l'extension a un PANNEAU d'action, c'est lui qu'on ouvre : c'est son
  // interface principale (analyser la page, lancer un rapport…). Avant, le clic
  // n'offrait que « Options » et « Désactiver », ce qui rendait inutilisables
  // les extensions dont tout se passe dans ce panneau.
  //
  // Sans panneau, on garde le menu : c'est alors le seul geste disponible.
  const openExtAction = (ext, info, event) => {
    // L'ancrage se lit TOUT DE SUITE : `currentTarget` est remis à null dès
    // que le gestionnaire rend la main, donc après le moindre `await`.
    let anchor;
    try {
      const r = event?.currentTarget?.getBoundingClientRect?.();
      if (r) anchor = { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom + 6) };
    } catch {
      /* ancrage optionnel : le panneau se centrera */
    }
    // Le panneau doit savoir quelle page est affichée, sinon il s'ouvre pour
    // annoncer qu'aucune page ne l'est (voir extension-popup-preload.cjs).
    const activeTabId = activeApp ? getWebContentsIdFor(activeApp) : null;
    // …et son ADRESSE : Electron n'accorde pas `activeTab`, donc l'extension
    // reçoit une URL vide et beaucoup de panneaux abandonnent en silence.
    // L'URL VIVE du webview d'abord (l'utilisateur a pu naviguer dans l'app),
    // l'URL enregistrée en repli.
    let activeTabUrl = app?.url || '';
    try {
      activeTabUrl = getWebview(activeApp)?.getURL?.() || activeTabUrl;
    } catch {
      /* webview pas prêt : l'URL enregistrée fera l'affaire */
    }
    const activeTabTitle = app?.title || app?.name || '';

    const lancer = (resolu) => {
      // Air Focus (version 2) : un panneau d'Orbit, le même sur toutes les
      // pages — accueil et apps natives comprises.
      if (resolu?.launcher === 'airFocus' && toggleAirFocusPanel()) {
        setShowExtsPopover(false);
        setExtMenu(null);
        return;
      }
      // Une page est-elle affichée ? Une extension qui a À LA FOIS une action
      // dans la page et une app native (Notes : note du site + bibliothèque)
      // agit sur la page quand il y en a une, et ouvre son app sinon.
      let pageShown = false;
      try {
        pageShown = Boolean(getWebview(activeApp)?.executeJavaScript);
      } catch {
        /* aucune page */
      }
      // Extension « app native » (Téléphone, Base de données, API, Notes) :
      // la cliquer ouvre l'app qu'elle active.
      if (resolu?.nativeApp && !(resolu.launcher && pageShown) && openNativeApp(resolu.nativeApp)) {
        setShowExtsPopover(false);
        setExtMenu(null);
        return;
      }
      // App portée par l'extension (Onda…) : la cliquer l'affiche, ou la
      // referme si elle l'est déjà.
      if (resolu?.app) {
        if (useExtensionApps.getState().open === resolu.app) closeExtensionApp();
        else openExtensionApp(resolu.app);
        setShowExtsPopover(false);
        setExtMenu(null);
        return;
      }
      // Action dans la page (Sticky Notes, Color Picker…) : on la déclenche
      // par le protocole DOM du menu contextuel, qui traverse le monde isolé
      // du content script. Remplace le bouton flottant que chacune posait en
      // bas à droite des pages.
      if (resolu?.launcher && !resolu.hasPopup) {
        let webview = null;
        try {
          webview = getWebview(activeApp);
        } catch {
          /* aucune page affichée */
        }
        if (webview?.executeJavaScript) {
          setShowExtsPopover(false);
          setExtMenu(null);
          webview
            .executeJavaScript(
              `document.documentElement.dispatchEvent(new CustomEvent('orbit:ctx-action', { detail: { id: ${JSON.stringify(resolu.launcher)} } }))`
            )
            .catch(() => {});
          return;
        }
      }
      // Pas de panneau : le menu reste le seul geste utile.
      if (!resolu?.hasPopup) return openExtMenu(ext);
      setShowExtsPopover(false);
      setExtMenu(null);
      setExtPopupOpen(true);
      window.electronAPI?.openExtensionPopup?.({
        id: ext.id,
        path: ext.path,
        partition: activeAppPartition,
        activeTabId,
        activeTabUrl,
        activeTabTitle,
        anchor,
      });
    };

    // Infos déjà connues (icône de la barre) : on part sans attendre. Sinon on
    // passe par le cache partagé — une lecture de manifeste, pas un aller-retour.
    if (info) lancer(info);
    else loadExtensionInfo(ext).then(lancer).catch(() => openExtMenu(ext));
  };

  // Fermer le panneau d'une extension : un clic N'IMPORTE OÙ dans Orbit, ou
  // Échap. Il est dans une autre fenêtre, sans focus — il ne recevra donc
  // jamais l'événement lui-même, et resterait affiché indéfiniment.
  useEffect(() => {
    if (!extPopupOpen) return undefined;
    const fermer = () => {
      setExtPopupOpen(false);
      window.electronAPI?.closeExtensionPopup?.();
    };
    const surTouche = (e) => {
      if (e.key === 'Escape') fermer();
    };
    // `mousedown` et non `click` : on ferme dès l'appui, comme un menu natif.
    document.addEventListener('mousedown', fermer);
    document.addEventListener('keydown', surTouche);
    return () => {
      document.removeEventListener('mousedown', fermer);
      document.removeEventListener('keydown', surTouche);
    };
  }, [extPopupOpen]);

  // Fermer les menus (extension + partage) en cliquant à l'extérieur
  useEffect(() => {
    const onClick = (e) => {
      if (extMenuRef.current && !extMenuRef.current.contains(e.target)) {
        setExtMenu(null);
        setShowExtsPopover(false);
      }
      if (splitMenuRef.current && !splitMenuRef.current.contains(e.target)) {
        setShowSplitMenu(false);
        setSwapSel(null);
      }
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target)) {
        setShowWsMenu(false);
        setWsSaving(false);
        setWsName('');
      }
    };
    // 'mousedown' en capture, comme partout ailleurs : un 'click' se déclenche
    // après que React ait pu retirer la cible du DOM, et fermait le menu à tort.
    window.addEventListener('mousedown', onClick, true);
    return () => window.removeEventListener('mousedown', onClick, true);
  }, []);

  // Un clic dans une app embarquée ne traverse pas la frontière de processus :
  // ces menus ne pouvaient pas savoir qu'on avait cliqué ailleurs.
  const closeMenus = useCallback(() => {
    setExtMenu(null);
    setShowExtsPopover(false);
    setShowSplitMenu(false);
    setShowWsMenu(false);
    setShowNotifPanel(false);
    setShowShieldsPanel(false);
  }, []);
  useGuestDismiss(
    Boolean(extMenu) || showSplitMenu || showWsMenu || showNotifPanel || showShieldsPanel,
    closeMenus
  );

  // Apps avec des messages non lus (tous profils confondus)
  const unreadApps = apps
    .filter((a) => a.unread > 0 && !a.sleeping)
    .sort((a, b) => b.unread - a.unread);
  const totalUnread = unreadApps.reduce((sum, a) => sum + a.unread, 0);

  // Actions sur les notifications du mobile, depuis le panneau d'Orbit :
  // ouvrir l'app concernée sur le téléphone, écarter une notification (Android
  // n'expose que « snooze » en ADB — voir electron/phone.js), tout écarter.
  const openPhoneNotification = (item) => {
    setShowNotifPanel(false);
    // Ouvre le panneau ET l'app sur son écran virtuel (même chemin qu'un
    // lancement depuis la grille).
    usePhoneStore.getState().requestOpen(item?.package || null);
  };
  const dismissPhoneNotification = async (item) => {
    usePhoneStore.getState().removeNotification(item.key);
    if (!phoneSerial) return;
    await window.electronAPI?.phone
      ?.dismissNotification?.({ serial: phoneSerial, key: item.key })
      .catch(() => {});
  };
  const dismissAllPhoneNotifications = async () => {
    const keys = usePhoneStore.getState().notifications.map((n) => n.key);
    if (!keys.length) return;
    usePhoneStore.getState().setNotifications([]);
    if (!phoneSerial) return;
    await window.electronAPI?.phone
      ?.dismissNotifications?.({ serial: phoneSerial, keys })
      .catch(() => {});
  };

  // Fermer le panneau en cliquant à l'extérieur
  useEffect(() => {
    const onClick = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setShowNotifPanel(false);
      }
    };
    window.addEventListener('mousedown', onClick, true);
    return () => window.removeEventListener('mousedown', onClick, true);
  }, []);

  // L'app active est-elle en train de charger ? (bouton Actualiser qui tourne)
  const isLoading = useLoadingStore((s) => !!s.loadingApps[activeApp]);

  const handleBack = () => getWebview(activeApp)?.goBack();
  const handleForward = () => getWebview(activeApp)?.goForward();
  // Logique partagée avec le raccourci Ctrl+R (voir webviewRegistry.reloadApp) :
  // on ne recharge jamais une URL portant un jeton éphémère (CSRF Roundcube,
  // code OAuth…) — périmé, il donnerait « Invalid request » / page blanche.
  const handleReload = () => reloadApp(activeApp, app?.url);

  const toggleFavorite = () => {
    if (app) {
      updateApp(activeApp, { isFavorite: !app.isFavorite });
    }
  };

  // ---------------------------------------------------------------------
  // Rendu d'un module de barre par son id.
  // ---------------------------------------------------------------------
  const renderModule = (id, key, zone = 'right') => {
    const menuAlign = alignFor(zone);
    switch (id) {
      case 'logo':
        return (
          <Fragment key={key}>
            <div className="flex items-center gap-2 min-w-0 app-drag">
              <OrbitLogo size={18} className="flex-shrink-0" />
              <span className="text-sm font-semibold flex-shrink-0">Orbit</span>
            </div>
          </Fragment>
        );
      case 'nav':
        return (
          <Fragment key={key}>
            <div className="flex items-center gap-1 flex-shrink-0 app-no-drag">
              <button
                onClick={handleBack}
                disabled={!activeApp}
                className="btn-icon disabled:opacity-30"
                title={t('tb.back')}
              >
                <ArrowLeft size={18} />
              </button>
              <button
                onClick={handleForward}
                disabled={!activeApp}
                className="btn-icon disabled:opacity-30"
                title={t('tb.forward')}
              >
                <ArrowRight size={18} />
              </button>
              <button
                onClick={handleReload}
                disabled={!activeApp}
                className="btn-icon disabled:opacity-30"
                title={isLoading ? t('tb.loading') : t('tb.reload')}
              >
                {/* L'icône tourne pendant tout le chargement de la page : signe
              visible que l'app recharge (comme dans un navigateur). */}
                <RotateCw size={18} className={isLoading ? 'animate-spin' : undefined} />
              </button>
            </div>
          </Fragment>
        );
      case 'appTitle': {
        // App d'extension affichée : c'est son nom et son icône qu'on montre,
        // pas ceux de la page cachée dessous.
        const extApp = extAppOpen ? extApps.find((a) => a.id === extAppOpen) : null;
        if (extApp) {
          return (
            <Fragment key={key}>
              <div className="flex items-center gap-2 min-w-0 app-drag">
                <div className="w-6 h-6 rounded-md bg-bg-elevated border border-border flex items-center justify-center flex-shrink-0 overflow-hidden">
                  {extApp.icon ? <img src={extApp.icon} alt="" className="w-4 h-4 rounded" /> : <Puzzle size={14} />}
                </div>
                <span className="text-sm font-medium truncate max-w-[200px]">{extApp.title}</span>
              </div>
            </Fragment>
          );
        }
        return (
          <Fragment key={key}>
            {app && (
              <div className="flex items-center gap-2 min-w-0 app-drag">
                <div className="w-6 h-6 rounded-md bg-bg-elevated border border-border flex items-center justify-center flex-shrink-0 overflow-hidden">
                  <AppIcon app={app} className="w-4 h-4 rounded" fallbackClassName="text-sm" />
                </div>
                <span className="text-sm font-medium truncate max-w-[200px]">
                  {app.title || app.name}
                </span>
              </div>
            )}
          </Fragment>
        );
      }
      case 'address': {
        if (extAppOpen) return <Fragment key={key} />;
        // L'adresse de la page affichée, comme la barre d'un navigateur. Un
        // clic ouvre la boîte « Modifier l'adresse » (la même qu'Alt+L).
        const url = app?.url || app?.homeUrl || '';
        const shown = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
        const secure = url.startsWith('https://');
        return (
          <Fragment key={key}>
            {app && (
              <button
                onClick={() => window.dispatchEvent(new Event('orbit:edit-url'))}
                className="app-no-drag flex items-center gap-1.5 min-w-0 max-w-[420px] h-7 px-2.5 rounded-lg bg-bg-elevated/60 border border-border/60 hover:border-border hover:bg-bg-hover text-xs text-text-secondary transition-colors"
                title={`${url}\n${t('tbm.address.edit')} (Alt+L)`}
              >
                <Globe size={13} className={`flex-shrink-0 ${secure ? 'text-success' : 'text-text-muted'}`} />
                <span className="truncate">{shown || t('tbm.address.empty')}</span>
              </button>
            )}
          </Fragment>
        );
      }
      case 'zoom':
        // App d'extension affichée (Onda…) : les boutons règlent SON zoom.
        if (extAppOpen) {
          const z = extZoom[extAppOpen] || 1;
          const ext = useExtensionApps.getState();
          return (
            <Fragment key={key}>
              <div className="flex items-center gap-0.5 flex-shrink-0 app-no-drag">
                <button onClick={() => ext.adjustZoom(extAppOpen, -0.1)} className="btn-icon w-8 h-8" title={t('tb.zoomOut')}>
                  <ZoomOut size={16} />
                </button>
                <button
                  onClick={() => ext.setZoom(extAppOpen, 1)}
                  className="text-xs font-medium min-w-[44px] px-1 py-1 text-center rounded hover:bg-bg-hover transition-colors"
                  title={t('tb.zoomReset')}
                >
                  {Math.round(z * 100)}%
                </button>
                <button onClick={() => ext.adjustZoom(extAppOpen, 0.1)} className="btn-icon w-8 h-8" title={t('tb.zoomIn')}>
                  <ZoomIn size={16} />
                </button>
              </div>
            </Fragment>
          );
        }
        return (
          <Fragment key={key}>
            {activeApp && (
              <div className="flex items-center gap-0.5 flex-shrink-0 app-no-drag">
                <button
                  onClick={() => adjustAppZoom(activeApp, -0.1)}
                  className="btn-icon w-8 h-8"
                  title={t('tb.zoomOut')}
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  onClick={() => resetAppZoom(activeApp)}
                  className="text-xs font-medium min-w-[44px] px-1 py-1 text-center rounded hover:bg-bg-hover transition-colors"
                  title={t('tb.zoomReset')}
                >
                  {Math.round((app?.zoom || 1) * 100)}%
                </button>
                <button
                  onClick={() => adjustAppZoom(activeApp, 0.1)}
                  className="btn-icon w-8 h-8"
                  title={t('tb.zoomIn')}
                >
                  <ZoomIn size={16} />
                </button>
              </div>
            )}
          </Fragment>
        );
      case 'search':
        return (
          <Fragment key={key}>
            <button
              onClick={onOpenQuickSwitcher}
              className="w-full max-w-md h-8 px-3 bg-bg-elevated border border-border rounded-lg flex items-center gap-2.5 text-text-muted hover:border-accent-primary/50 transition-all text-sm app-no-drag"
            >
              <Search size={16} />
              <span>{t('tb.search')}</span>
            </button>
          </Fragment>
        );
      case 'extensions':
        return (
          <Fragment key={key}>
            {enabledExtensions.length > 0 && (
              <>
                <div className="relative flex items-center gap-0.5 app-no-drag" ref={extMenuRef}>
                  {/* Extensions épinglées : icônes directes dans la barre */}
                  {pinnedExts.map((ext) => (
                    <ExtensionIcon
                      key={ext.id}
                      ext={ext}
                      onAction={openExtAction}
                      onOpenMenu={openExtMenu}
                    />
                  ))}

                  {/* Pastille « repli » : une seule icône, au clic elle déplie
                      la liste des extensions non épinglées (le barre garde ainsi
                      de la place quand on a beaucoup d'extensions). */}
                  <button
                    onClick={() => {
                      setShowExtsPopover((v) => !v);
                      setExtMenu(null);
                    }}
                    className={`relative w-9 h-9 flex items-center justify-center rounded-lg transition-colors ${
                      showExtsPopover ? 'bg-bg-hover' : 'hover:bg-bg-hover'
                    }`}
                    title={t('tb.extsTitle')}
                  >
                    <div className="w-8 h-8 flex items-center justify-center rounded-md border border-border bg-bg-elevated">
                      <Puzzle size={14} className="text-text-muted" />
                    </div>
                    {hiddenExts.length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-accent-primary text-white text-[10px] font-bold flex items-center justify-center border border-bg-primary">
                        {hiddenExts.length > 9 ? '9+' : hiddenExts.length}
                      </span>
                    )}
                  </button>

                  {/* Popover : toutes les extensions, les épinglées en premier.
                      Chaque ligne : icône, nom, épingler/détacher + actions. */}
                  {showExtsPopover && (
                    <div
                      className={`absolute ${menuAlign} ${menuPos} w-64 bg-bg-elevated border border-border rounded-xl shadow-2xl overflow-hidden z-50 animate-scale-in`}
                    >
                      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                        <span className="font-semibold text-sm">{t('tbm.extensions')}</span>
                        <span className="text-[11px] text-text-muted">
                          {enabledExtensions.length}
                        </span>
                      </div>
                      <div className="py-1 max-h-72 overflow-y-auto">
                        {enabledExtensions.length === 0 && (
                          <div className="px-4 py-3 text-xs text-text-muted">
                            {t('ex.none')}
                          </div>
                        )}
                        {enabledExtensions.map((ext) => (
                          <div
                            key={ext.id}
                            className="flex items-center gap-2 px-2 py-1.5 hover:bg-bg-hover transition-colors group"
                          >
                            <button
                              // Même règle que pour une icône épinglée : clic
                              // gauche = l'extension, clic droit = sa gestion.
                              onClick={(e) => openExtAction(ext, null, e)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                openExtMenu(ext);
                              }}
                              className="flex-1 flex items-center gap-3 px-2 py-1 text-sm text-left truncate"
                            >
                              <ExtPopoverIcon ext={ext} />
                              <span className="flex-1 truncate">{ext.name}</span>
                            </button>
                            <button
                              onClick={() =>
                                togglePinnedExt(ext.id)
                              }
                              className={`btn-icon w-7 h-7 ${
                                pinnedExt.has(ext.id)
                                  ? 'text-accent-primary'
                                  : 'opacity-0 group-hover:opacity-100'
                              }`}
                              title={
                                pinnedExt.has(ext.id)
                                  ? t('tb.extUnpin')
                                  : t('tb.extPin')
                              }
                            >
                              {pinnedExt.has(ext.id) ? <Pin size={14} /> : <PinOff size={14} />}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Menu de l'extension cliquée (icône épinglée ou ligne du
                      popover) : ancré au conteneur relatif de la barre. */}
                  {extMenu && (
                    <div className={`absolute ${menuAlign} ${menuPos} w-56 bg-bg-elevated border border-border rounded-xl shadow-2xl overflow-hidden z-50 animate-scale-in`}>
                      <div className="px-4 py-3 border-b border-border flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-bg-secondary border border-border flex items-center justify-center flex-shrink-0">
                          {extMenu.info?.iconUrl ? (
                            <img
                              src={extMenu.info.iconUrl}
                              alt=""
                              className="w-4 h-4 object-contain"
                              draggable={false}
                            />
                          ) : (
                            <Puzzle size={16} className="text-text-muted" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">
                            {extMenu.info?.name || extMenu.ext.name}
                          </div>
                          <div className="text-xs text-text-muted">v{extMenu.ext.version}</div>
                        </div>
                      </div>
                      {/* Ancienne extension « interrupteur » dont Orbit n'a plus le
                          code (Onda 1 → Onda 2 porte tout son code) : on le dit, et
                          on propose la mise à jour au lieu d'un menu sans issue. */}
                      {extMenu.info?.nativeApp && !NATIVE_APP_KINDS.includes(extMenu.info.nativeApp) && !extMenu.info.app ? (
                        <div className="px-4 py-3 border-b border-border text-xs text-text-secondary space-y-2">
                          <p>Cette version ne fonctionne plus avec cet Orbit : son code est maintenant dans l’extension elle-même.</p>
                          <button
                            type="button"
                            className="btn btn-primary w-full justify-center text-xs"
                            onClick={async () => {
                              const name = extMenu.ext.name;
                              setExtMenu(null);
                              const done = await checkExtensionUpdates({ force: true });
                              // Mise à jour faite (maintenant ou juste avant) : on ouvre l'app.
                              clearExtensionInfoCache();
                              const updated = useStore.getState().extensions.find((e) => e.name === name);
                              const fresh = updated ? await loadExtensionInfo(updated) : null;
                              if (fresh?.app && openExtensionApp(fresh.app)) return;
                              if (!done.length) {
                                try {
                                  new Notification('Mise à jour introuvable', { body: 'Installez la nouvelle version depuis Réglages → Extensions.' });
                                } catch {
                                  /* notifications indisponibles */
                                }
                              }
                            }}
                          >
                            Mettre à jour maintenant
                          </button>
                        </div>
                      ) : null}
                      <div className="py-1">
                        {extMenu.info?.hasOptions && (
                          <button
                            onClick={() => {
                              window.electronAPI?.openExtensionOptions?.({
                                id: extMenu.ext.id,
                                path: extMenu.ext.path,
                                partition: activeAppPartition,
                              });
                              setExtMenu(null);
                            }}
                            className="w-full flex items-center gap-3 px-4 py-2 text-sm hover:bg-bg-hover transition-colors"
                          >
                            <Settings2 size={15} /> Options
                          </button>
                        )}
                        <button
                          onClick={() => {
                            updateExtensions(
                              extensions.map((e) =>
                                e.id === extMenu.ext.id ? { ...e, enabled: false } : e,
                              ),
                            );
                            setExtMenu(null);
                          }}
                          className="w-full flex items-center gap-3 px-4 py-2 text-sm hover:bg-bg-hover transition-colors"
                        >
                          <Power size={15} /> Désactiver
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="w-px h-5 bg-border mx-1 flex-shrink-0"></div>
              </>
            )}
          </Fragment>
        );
      case 'split':
        return (
          <Fragment key={key}>
            {activeApp && splitPartners.length > 0 && (
              <div className="relative" ref={splitMenuRef}>
                <button
                  onClick={() => setShowSplitMenu((v) => !v)}
                  className={`btn-icon ${showSplitMenu || splitActive ? 'bg-bg-hover text-accent-primary' : ''}`}
                  title={t('tb.split')}
                >
                  <Columns2 size={18} />
                </button>

                {showSplitMenu && (
                  <div className={`absolute ${menuAlign} ${menuPos} w-64 bg-bg-elevated border border-border rounded-xl shadow-2xl overflow-hidden z-50 animate-scale-in`}>
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <span className="font-semibold text-sm">{t('tb.split')}</span>
                      {(!splitView || splitView.appIds.length === 2) && (
                        <button
                          onClick={toggleSplitDirection}
                          className="btn-icon w-7 h-7"
                          title={
                            splitView?.direction === 'col' ? t('tb.sideBySide') : t('tb.topBottom')
                          }
                        >
                          {splitView?.direction === 'col' ? (
                            <Columns2 size={14} />
                          ) : (
                            <Rows2 size={14} />
                          )}
                        </button>
                      )}
                    </div>
                    <div className="px-4 py-2 text-xs text-text-muted border-b border-border">
                      {splitView
                        ? t('tb.splitAddRemove', { n: splitView.appIds.length })
                        : t('tb.splitChoose')}
                    </div>
                    <div className="py-1 max-h-64 overflow-y-auto">
                      {splitPartners.map((partner) => {
                        const inSplit = splitView?.appIds.includes(partner.id);
                        return (
                          <button
                            key={partner.id}
                            onClick={() => toggleSplitPartner(partner)}
                            className={`w-full flex items-center gap-3 px-4 py-2 text-sm hover:bg-bg-hover transition-colors ${
                              inSplit ? 'text-accent-primary' : ''
                            }`}
                          >
                            <div
                              className="w-6 h-6 rounded-md flex items-center justify-center text-sm flex-shrink-0"
                              style={{ backgroundColor: `${partner.color}20` }}
                            >
                              <AppIcon
                                app={partner}
                                className="w-4 h-4 rounded"
                                fallbackClassName="text-sm"
                              />
                            </div>
                            <span className="flex-1 text-left truncate">{partner.name}</span>
                            {inSplit && <span className="text-xs text-accent-primary">✓</span>}
                          </button>
                        );
                      })}
                    </div>
                    {/* Snap Windows 11 : (1) choisir la FORME (gabarit), (2) placer
                        les apps dans les zones (clic-clic = échange). */}
                    {splitView && splitView.appIds.length >= 2 && (
                      <div className="border-t border-border px-4 py-3">
                        {splitView.appIds.length >= 3 && (
                          <>
                            <div className="pb-2 text-[11px] font-semibold text-text-muted uppercase tracking-wide">
                              {t('tb.splitShape')}
                            </div>
                            <div className="flex flex-wrap gap-1.5 mb-3">
                              {layoutsFor(splitView.appIds.length).map((l) => {
                                const active = curLayout && l.id === curLayout.id;
                                return (
                                  <button
                                    key={l.id}
                                    onClick={() => setLayout(l.id)}
                                    className={`p-1 rounded-md border transition-all ${
                                      active
                                        ? 'border-accent-primary bg-accent-primary/10'
                                        : 'border-border hover:border-accent-primary/50'
                                    }`}
                                    title={t(`tb.layout.${l.id}`)}
                                  >
                                    <div
                                      className="grid gap-[2px]"
                                      style={{
                                        width: 34,
                                        height: 26,
                                        gridTemplateColumns: l.cols,
                                        gridTemplateRows: l.rows,
                                        gridTemplateAreas: l.areas,
                                      }}
                                    >
                                      {splitView.appIds.map((_, i) => (
                                        <div
                                          key={i}
                                          style={{ gridArea: areaLetter(i) }}
                                          className={`rounded-[2px] ${
                                            active ? 'bg-accent-primary/60' : 'bg-text-muted/40'
                                          }`}
                                        />
                                      ))}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}

                        <div className="pb-2 text-[11px] font-semibold text-text-muted uppercase tracking-wide">
                          {t('tb.splitOrder')}
                        </div>
                        <div
                          className="grid gap-1"
                          style={{
                            height: 96,
                            gridTemplateColumns: curLayout?.cols,
                            gridTemplateRows: curLayout?.rows,
                            gridTemplateAreas: curLayout?.areas,
                          }}
                        >
                          {splitView.appIds.map((id, i) => {
                            const a = apps.find((x) => x.id === id);
                            const sel = swapSel === i;
                            return (
                              <button
                                key={id}
                                onClick={() => handleZoneClick(i)}
                                style={{ gridArea: areaLetter(i) }}
                                className={`relative flex flex-col items-center justify-center gap-1 rounded-lg border text-[11px] transition-all overflow-hidden ${
                                  sel
                                    ? 'border-accent-primary bg-accent-primary/15 ring-1 ring-accent-primary'
                                    : 'border-border bg-bg-secondary hover:border-accent-primary/50'
                                }`}
                                title={a?.name}
                              >
                                {a && (
                                  <>
                                    <div
                                      className="w-6 h-6 rounded flex items-center justify-center"
                                      style={{ backgroundColor: `${a.color}20` }}
                                    >
                                      <AppIcon app={a} className="w-4 h-4 rounded" fallbackClassName="text-xs" />
                                    </div>
                                    <span className="max-w-full truncate px-1">{a.name}</span>
                                  </>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-[11px] text-text-muted mt-2">{t('tb.splitSwapHint')}</p>
                      </div>
                    )}
                    {splitActive && (
                      <div className="border-t border-border py-1">
                        <button
                          onClick={() => {
                            clearSplitView();
                            setShowSplitMenu(false);
                          }}
                          className="w-full flex items-center gap-3 px-4 py-2 text-sm text-error hover:bg-error/10 transition-colors"
                        >
                          <Unplug size={15} /> {t('tb.splitExit')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </Fragment>
        );
      case 'workspaces':
        return (
          <Fragment key={key}>
            <div className="relative" ref={wsMenuRef}>
              <button
                onClick={() => setShowWsMenu((v) => !v)}
                className={`btn-icon ${showWsMenu ? 'bg-bg-hover text-accent-primary' : ''}`}
                title={t('tb.workspaces')}
              >
                <LayoutGrid size={18} />
              </button>

              {showWsMenu && (
                <div
                  className={`absolute ${menuAlign} ${menuPos} w-64 bg-bg-elevated border border-border rounded-xl shadow-2xl overflow-hidden z-50 animate-scale-in`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-4 py-3 border-b border-border">
                    <div className="font-semibold text-sm">{t('tb.workspaces')}</div>
                    <p className="text-[11px] text-text-muted mt-1 leading-snug">
                      {t('tb.workspacesHelp')}
                    </p>
                  </div>
                  <div className="py-1 max-h-64 overflow-y-auto">
                    {workspaces.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-text-muted">
                        {t('tb.workspacesEmpty')}
                      </div>
                    ) : (
                      workspaces.map((ws) => (
                        <div
                          key={ws.id}
                          className="w-full flex items-center gap-2 px-2 py-1 hover:bg-bg-hover transition-colors group"
                        >
                          <button
                            onClick={() => {
                              applyWorkspace(ws.id);
                              setShowWsMenu(false);
                            }}
                            className="flex-1 flex items-center gap-3 px-2 py-1 text-sm text-left truncate"
                          >
                            <LayoutGrid size={15} className="text-text-muted flex-shrink-0" />
                            <span className="flex-1 truncate">{ws.name}</span>
                            {ws.splitView && (
                              <span className="text-[10px] text-text-muted">split</span>
                            )}
                          </button>
                          {/* Réenregistrer sur l'état courant : ajuster un
                              espace ne doit pas obliger à le recréer. */}
                          <button
                            onClick={() => {
                              updateWorkspace(ws.id);
                              setShowWsMenu(false);
                            }}
                            className="btn-icon w-7 h-7 opacity-0 group-hover:opacity-100"
                            title={t('tb.workspaceUpdate')}
                          >
                            <Save size={14} />
                          </button>
                          <button
                            onClick={() => deleteWorkspace(ws.id)}
                            className="btn-icon w-7 h-7 opacity-0 group-hover:opacity-100 text-error"
                            title={t('common.remove')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="border-t border-border py-1">
                    {wsSaving ? (
                      <div className="px-3 py-2">
                        <input
                          type="text"
                          value={wsName}
                          onChange={(e) => setWsName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const name = wsName.trim();
                              if (name) {
                                saveWorkspace(name);
                                setWsSaving(false);
                                setWsName('');
                                setShowWsMenu(false);
                              }
                            } else if (e.key === 'Escape') {
                              setWsSaving(false);
                              setWsName('');
                            }
                          }}
                          placeholder={t('tb.workspacePrompt')}
                          className="input text-sm"
                          autoFocus
                        />
                        <div className="flex gap-2 mt-2">
                          <button
                            onClick={() => {
                              const name = wsName.trim();
                              if (name) {
                                saveWorkspace(name);
                                setWsSaving(false);
                                setWsName('');
                                setShowWsMenu(false);
                              }
                            }}
                            disabled={!wsName.trim()}
                            className="flex-1 btn btn-primary btn-sm disabled:opacity-40"
                          >
                            {t('common.save')}
                          </button>
                          <button
                            onClick={() => {
                              setWsSaving(false);
                              setWsName('');
                            }}
                            className="btn btn-secondary btn-sm"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => {
                          setWsName(t('tb.workspaceDefault'));
                          setWsSaving(true);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-2 text-sm hover:bg-bg-hover transition-colors"
                      >
                        <Plus size={15} /> {t('tb.saveLayout')}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </Fragment>
        );
      case 'favorite':
        return (
          <Fragment key={key}>
            {activeApp && (
              <button
                onClick={toggleFavorite}
                className={`btn-icon ${app?.isFavorite ? 'text-accent-primary' : ''}`}
                title={app?.isFavorite ? t('tb.favRemove') : t('tb.favAdd')}
              >
                {/* Épingle plutôt qu'étoile : le geste remonte l'app en haut de
                    la barre latérale — une étoile laissait attendre une simple
                    marque décorative. */}
                {app?.isFavorite ? <PinOff size={18} /> : <Pin size={18} />}
              </button>
            )}
          </Fragment>
        );
      case 'vault':
        return (
          <Fragment key={key}>
            <button
              onClick={() => onOpenVault?.()}
              className="btn-icon relative"
              title={t('tb.vaultTitle')}
            >
              <KeyRound size={18} />
              {/* Pastille : verte = un trousseau est ouvert, grise = tout verrouillé */}
              <span
                className={`absolute bottom-1 right-1 w-2 h-2 rounded-full border border-bg-primary ${
                  vaultLocked ? 'bg-text-muted' : 'bg-emerald-500'
                }`}
              />
            </button>
          </Fragment>
        );
      case 'nowPlaying':
        return (
          <Fragment key={key}>
            <NowPlaying />
          </Fragment>
        );
      case 'downloads':
        return (
          <Fragment key={key}>
            <Downloads placement={placement} align={menuAlign} />
          </Fragment>
        );
      case 'media': {
        // Surface coupée dans les réglages : aucun bouton, aucun espace
        // réservé — comme le module Téléphone sans son extension.
        if (!topbarEnabled(settings.mediaButtonSurface)) return null;
        return (
          <Fragment key={key}>
            <MediaDownloadButton
              app={app}
              partition={activeAppPartition}
              align={zone === 'left' ? 'left' : 'right'}
            />
          </Fragment>
        );
      }
      case 'database':
      case 'api': {
        // Sans l'extension correspondante : aucun bouton, aucun espace réservé.
        if (!Array.isArray(nativeApps) || !nativeApps.includes(id)) return null;
        const Icon = id === 'database' ? Database : Globe;
        const active = devToolOpen === id;
        return (
          <Fragment key={key}>
            <button
              onClick={() => {
                usePhoneStore.getState().setOpen(false);
                useDevToolsStore.getState().toggle(id);
              }}
              className={`btn-icon ${active ? 'bg-bg-hover text-accent-primary' : ''}`}
              title={t(id === 'database' ? 'tbm.database' : 'tbm.api')}
            >
              <Icon size={18} />
            </button>
          </Fragment>
        );
      }
      case 'phone': {
        // Sans extension : aucun bouton, aucun espace réservé.
        if (!Array.isArray(nativeApps) || !nativeApps.includes('phone')) return null;
        const phoneCount = phoneNotifications.length;
        return (
          <Fragment key={key}>
            <button
              onClick={() => {
                useDevToolsStore.getState().setOpen(null);
                usePhoneStore.getState().toggle();
              }}
              className={`btn-icon relative ${phoneOpen ? 'bg-bg-hover' : ''}`}
              title={t('tbm.phoneTitle')}
            >
              <Smartphone size={18} />
              {phoneCount > 0 && (
                <span className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 rounded-full bg-accent-primary text-white text-[10px] font-bold flex items-center justify-center">
                  {phoneCount > 99 ? '99+' : phoneCount}
                </span>
              )}
            </button>
          </Fragment>
        );
      }
      case 'notifications':
        return (
          <Fragment key={key}>
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => setShowNotifPanel((prev) => !prev)}
                className={`btn-icon relative ${showNotifPanel ? 'bg-bg-hover' : ''}`}
                title={t('tb.notifications')}
              >
                <Bell size={18} />
                {totalUnread > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 rounded-full bg-accent-primary text-white text-[10px] font-bold flex items-center justify-center">
                    {totalUnread > 99 ? '99+' : totalUnread}
                  </span>
                )}
              </button>

              {/* Panneau de notifications */}
              {showNotifPanel && (
                <div className={`absolute ${menuAlign} ${menuPos} w-80 bg-bg-elevated border border-border rounded-xl shadow-2xl overflow-hidden z-50 animate-scale-in`}>
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{t('tb.notifications')}</span>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => updateSettings({ dnd: !settings.dnd })}
                        className={`text-xs flex items-center gap-1 ${
                          settings.dnd
                            ? 'text-accent-primary'
                            : 'text-text-muted hover:text-text-primary'
                        }`}
                        title={t('tb.dnd')}
                      >
                        <Moon size={13} />
                        {settings.dnd ? t('tb.dndOn') : t('tb.dnd')}
                      </button>
                      {unreadApps.length > 0 && (
                        <button
                          onClick={markAllRead}
                          className="text-xs text-accent-primary hover:text-accent-hover flex items-center gap-1"
                        >
                          <CheckCheck size={13} />
                          {t('tb.readShort')}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Notifications du téléphone (extension Téléphone Orbit).
                      Toujours en tête : elles viennent d'un autre appareil et
                      demandent souvent une action immédiate. */}
                  {phoneAvailable ? (
                    <div className="border-b border-border">
                      <div className="flex items-center gap-2 px-4 py-2 text-xs text-text-muted">
                        <Smartphone size={12} className="text-accent-primary" />
                        <span className="font-medium">{t('tb.phone')}</span>
                        <span className="rounded-full bg-bg-hover px-1.5 py-0.5 text-[10px] tabular-nums">
                          {phoneNotifications.length}
                        </span>
                        <div className="ml-auto flex items-center gap-2">
                          {phoneNotifications.length > 0 && (
                            <>
                              <button
                                onClick={async () => {
                                  // Ouvre le volet Android sur le téléphone, puis
                                  // le panneau pour le voir en grand.
                                  if (phoneSerial) {
                                    await window.electronAPI?.phone
                                      ?.expandShade?.({ serial: phoneSerial })
                                      .catch(() => {});
                                  }
                                  usePhoneStore.getState().setOpen(true);
                                  setShowNotifPanel(false);
                                }}
                                className="hover:text-text-primary"
                                title={t('tb.phoneShade')}
                              >
                                <ExternalLink size={12} />
                              </button>
                              <button
                                onClick={dismissAllPhoneNotifications}
                                className="hover:text-text-primary"
                                title={t('tb.phoneDismissAll')}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => {
                              usePhoneStore.getState().setOpen(true);
                              setShowNotifPanel(false);
                            }}
                            className="text-accent-primary hover:text-accent-hover font-medium"
                          >
                            {t('tb.phoneOpen')}
                          </button>
                        </div>
                      </div>
                      {phoneNotifications.length === 0 ? (
                        <p className="px-4 pb-3 text-[11px] text-text-muted">{t('tb.phoneEmpty')}</p>
                      ) : (
                        <div className="max-h-44 overflow-y-auto">
                          {phoneNotifications.map((n) => (
                            <div
                              key={n.key}
                              className="group flex items-start gap-2 px-4 py-2 hover:bg-bg-hover"
                            >
                              <button
                                type="button"
                                onClick={() => openPhoneNotification(n)}
                                className="min-w-0 flex-1 text-left"
                                title={`${n.title || n.package} — ${n.package}`}
                              >
                                <div className="truncate text-xs font-medium text-text-primary">
                                  {n.title || n.package}
                                </div>
                                {n.text ? (
                                  <div className="line-clamp-2 text-[11px] text-text-muted">
                                    {n.text}
                                  </div>
                                ) : null}
                              </button>
                              <button
                                type="button"
                                onClick={() => dismissPhoneNotification(n)}
                                className="mt-0.5 rounded p-1 text-text-muted opacity-0 transition-opacity hover:bg-bg-elevated hover:text-text-primary group-hover:opacity-100"
                                title={t('tb.phoneDismiss')}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}

                  <div className="max-h-72 overflow-y-auto">
                    {unreadApps.length === 0 ? (
                      <div className="px-4 py-8 text-center text-text-muted text-sm">
                        <div className="text-3xl mb-2">🔕</div>
                        <p>{t('tb.noNotifications')}</p>
                      </div>
                    ) : (
                      unreadApps.map((a) => (
                        <button
                          key={a.id}
                          onClick={() => {
                            setActiveProfile(a.profileId);
                            setActiveApp(a.id);
                            setShowNotifPanel(false);
                          }}
                          className="w-full flex items-center gap-3 px-4 py-3 hover:bg-bg-hover transition-colors text-left"
                        >
                          <div
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-lg flex-shrink-0"
                            style={{ backgroundColor: `${a.color}20` }}
                          >
                            <AppIcon app={a} className="w-5 h-5 rounded" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-sm truncate">{a.name}</div>
                            <div className="text-xs text-text-muted truncate">
                              {a.title || a.url}
                            </div>
                          </div>
                          <span className="badge flex-shrink-0">
                            {a.unread > 99 ? '99+' : a.unread}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </Fragment>
        );
      case 'home':
        // Retour à la page d'accueil du profil : ferme l'écran partagé puis
        // désélectionne l'app — `showHome` (App.jsx) s'affiche alors. Sans
        // `clearSplitView`, le partage resterait actif et l'accueil restait
        // masqué derrière ses deux panneaux.
        return (
          <Fragment key={key}>
            <button
              onClick={() => {
                clearSplitView();
                setActiveApp(null);
              }}
              className="btn-icon"
              title={t('tbm.home')}
            >
              <HomeIcon size={18} />
            </button>
          </Fragment>
        );
      case 'clock':
        return <ClockWidget key={key} placement={placement} align={menuAlign} />;
      case 'weather':
        return <WeatherWidget key={key} placement={placement} align={menuAlign} />;
      case 'orbitVpn':
        return <OrbitVpnWidget key={key} placement={placement} align={menuAlign} />;
      case 'reader':
        return (
          <Fragment key={key}>
            <button
              onClick={() => window.dispatchEvent(new Event('orbit:reader-open'))}
              className="btn-icon"
              title={`${t('tbm.reader')} (F9)`}
              disabled={!activeApp}
            >
              <BookOpen size={18} />
            </button>
          </Fragment>
        );
      case 'translate':
        return (
          <Fragment key={key}>
            <TranslateButton disabled={!activeApp} activeApp={activeApp} t={t} />
          </Fragment>
        );
      case 'battery':
        return <BatteryWidget key={key} />;
      case 'focus':
        return <FocusTimer key={key} placement={placement} align={menuAlign} />;
      case 'system':
        return <SystemWidget key={key} />;
      case 'profile':
        return <ProfileWidget key={key} placement={placement} align={menuAlign} />;
      case 'shields':
        // Le bouton est rendu même quand l'identifiant manque : un <webview> pas
        // encore attaché vaut null, pas une exception. Le bouton s'affiche alors
        // sans badge ni panneau, ce qui vaut mieux qu'un emplacement vide qui
        // risque de ne jamais se repeupler.
        //
        // La garde porte sur `app`, PAS sur `activeApp` : l'id d'app active peut
        // être périmé (app fermée pendant que la barre se redessine), auquel cas
        // `apps.find` renvoie undefined. Tester `activeApp` ne protège de rien.
        return (
          <Fragment key={key}>
            {app && (
              <ShieldsButton
                appId={app.id}
                webContentsId={getWebContentsIdFor(app.id)}
                url={app.url}
                menuAlign={menuAlign}
                menuPos={menuPos}
                t={t}
              />
            )}
          </Fragment>
        );
      case 'permissions':
        // N'apparaît que lorsque le site actif a demandé un accès ou qu'une
        // décision existe pour lui (voir PermissionsButton).
        return (
          <Fragment key={key}>
            {app && (
              <PermissionsButton
                appId={app.id}
                url={app.url}
                menuAlign={menuAlign}
                menuPos={menuPos}
                t={t}
              />
            )}
          </Fragment>
        );
      case 'divider':
        return <div key={key} className="w-px h-5 bg-border flex-shrink-0" />;
      default:
        return null;
    }
  };


  return renderModule;
}
