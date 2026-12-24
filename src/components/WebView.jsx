import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RotateCw, ExternalLink, X } from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useLoadingStore } from '../lib/loadingStore';
import { useMediaStore } from '../lib/mediaStore';
import { registerWebview, unregisterWebview } from '../lib/webviewRegistry';
import { useHistoryStore } from '../lib/historyStore';
import { effectiveZoom as appZoom } from '../lib/pageZoom.js';

// Accès hors composant au magasin d'historique : ces gestionnaires tournent
// dans des écouteurs d'événements du <webview>, pas pendant un rendu.
const recordHistory = (entry) => useHistoryStore.getState().record(entry);
const setHistoryTitle = (url, title) => useHistoryStore.getState().setTitle(url, title);

// Lu DANS la page (via executeJavaScript) : métadonnées de lecture (Media
// Session en priorité, sinon le titre de la page) + état lecture/pause.
//
// Ce qui compte VRAIMENT comme « lecture en cours » :
//   • un <video>/<audio> qui joue, ou en pause APRÈS avoir été lancé ;
//   • à défaut, une Media Session renseignée (players en iframe).
// Sont explicitement écartés :
//   • les bips de notification des apps (audio de quelques centaines de ms) :
//     une notification ne doit JAMAIS ouvrir une mini-barre de lecture ;
//   • les vidéos d'ambiance, muettes et en boucle (bannières de sites) ;
//   • les lecteurs seulement chargés, jamais lancés (currentTime à 0) — sinon
//     la barre s'ouvre toute seule sur n'importe quelle page contenant un player.
// Posé À CHAQUE 'dom-ready', dans la page. Deux événements seulement, et aucun
// n'est accessible autrement :
//   • 'encrypted' — Chromium l'émet quand le flux est chiffré par un DRM. C'est
//     le SEUL signal fiable : la demande EME du site échoue silencieusement
//     (Electron n'embarque pas Widevine) et le lecteur reste simplement noir ;
//   • 'error' sur un <video>/<audio> — l'erreur du lecteur, qui disparaît
//     aussitôt du DOM si personne ne l'a lue.
//
// Les deux sont écoutés en phase de CAPTURE sur `document` : ils ne REMONTENT
// pas (bubbles: false), mais la capture descend bien jusqu'à la cible. Un
// écouteur posé une fois sur document couvre donc tous les lecteurs de la page,
// y compris ceux créés plus tard — alors qu'attacher les écouteurs lecteur par
// lecteur, au rythme du sondage, raterait les pannes arrivées entre deux tours.
const WATCH_MEDIA_FN = `(() => {
  try {
    if (window.__orbitMediaWatch) return true;
    const w = { drm: false, error: null, el: null, at: 0 };
    window.__orbitMediaWatch = w;
    document.addEventListener('encrypted', () => { w.drm = true; }, true);
    document.addEventListener('error', (e) => {
      const t = e.target;
      if (!t || (t.tagName !== 'VIDEO' && t.tagName !== 'AUDIO') || !t.error) return;
      w.error = { code: t.error.code, message: String(t.error.message || '') };
      w.el = t;
      w.at = Date.now();
    }, true);
    // Le lecteur en panne est reparti (le site a relancé le flux, souvent en
    // changeant de format) : la panne n'a plus cours.
    document.addEventListener('playing', (e) => {
      if (e.target === w.el) { w.error = null; w.el = null; }
    }, true);
    return true;
  } catch (e) { return false; }
})()`;

const READ_MEDIA_FN = `(() => {
  try {
    const MIN_DUR = 5; // s — en dessous, c'est un son de notification
    const els = Array.from(document.querySelectorAll('video, audio'));
    const real = els.filter((x) => {
      if (x.muted && x.loop) return false; // vidéo d'ambiance
      const d = Number(x.duration);
      if (isFinite(d) && d > 0 && d < MIN_DUR) return false; // bip / jingle
      return true;
    });
    const playingEl = real.find((x) => !x.paused && !x.ended);
    const startedEl = real.find((x) => x.paused && !x.ended && x.currentTime > 0);
    const el = playingEl || startedEl || null;
    // Panne de lecture, relevée par WATCH_MEDIA_FN. Renvoyée dans LES DEUX
    // branches ci-dessous : une vidéo en panne est précisément une vidéo qui ne
    // joue pas, donc celle qui sort par « hasMedia: false ».
    const w = window.__orbitMediaWatch;
    // Une erreur ne compte que si elle concerne un lecteur que l'utilisateur
    // VOIT, et si le site ne s'en est pas remis dans les 2 s. Messenger et
    // Facebook préchargent des vidéos cachées et relancent un flux qui échoue :
    // sans ce tri, la bannière s'affichait sur une vidéo qui jouait.
    let err = w && w.error;
    if (err) {
      const t = w.el;
      if (Date.now() - w.at < 2000 || !t || !t.isConnected) err = null;
      else if (t.tagName === 'VIDEO') {
        const r = t.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) err = null;
      }
    }
    const fault = w && (w.drm || err) ? { drm: !!w.drm, error: err } : null;
    const ms = navigator.mediaSession;
    const md = ms && ms.metadata;
    const state = ms && ms.playbackState;
    const sessionPlaying = state === 'playing';
    // Media Session sans métadonnées = signal trop faible (une page peut la
    // laisser à 'playing' après un simple son) → on exige un titre.
    const sessionActive = !!md && (sessionPlaying || state === 'paused');
    if (!el && !sessionActive) return { hasMedia: false, fault };
    return {
      hasMedia: true,
      fault,
      paused: el ? !!el.paused : !sessionPlaying,
      sessionPlaying,
      currentTime: el && isFinite(el.currentTime) ? el.currentTime : 0,
      duration: el && isFinite(el.duration) ? el.duration : 0,
      title: (md && md.title) || document.title || '',
      artist: (md && md.artist) || '',
      artwork: (md && md.artwork && md.artwork.length ? md.artwork[md.artwork.length - 1].src : '') || '',
    };
  } catch (e) { return { hasMedia: false, fault: null }; }
})()`;
import { computeStartUrl, reloadUrlFor, isLoginPageUrl } from '../lib/urls';
import { isDisplayableFailure, describeLoadFailure } from '../lib/loadFailure';
import { describeMediaFault, mediaFaultKey } from '../lib/mediaFault';
import LoadFailure from './LoadFailure';
import TunnelBadge from './TunnelBadge';
import LinkStatus from './LinkStatus';
import DevToolsPanel from './DevToolsPanel';
import ResponsiveBar from './ResponsiveBar';
import {
  responsiveState,
  viewportOf,
  displayScale,
  userAgentFor,
  clampSize,
  zoomPlan,
  deviceById,
  networkConditionsFor,
  multiScale,
  MULTI_DEFAULT,
} from '../lib/responsive';
import { captureTiles, drawDeviceFrame } from '../lib/deviceCapture';
import { stepZoom, wheelZoom } from '../lib/viewZoom';
import DeviceMirror from './DeviceMirror';
import { logDiagnostic } from '../lib/diagnosticsStore';
import { recipes } from '../lib/recipes';
import { CHROME_UA } from '../lib/userAgent';
import { appPartition, resolveProxy } from '../lib/session';
import { networkOfRule, isOnionUrl } from '../lib/privateNetwork';
import { notificationsSilenced } from '../lib/dnd';
import { getBuiltinSound, playSound } from '../lib/sounds';

// Un <webview> par app installée. Reste monté (masqué proprement) quand
// l'app n'est pas affichée → l'état de la page est conservé, comme dans
// Station. En revanche une app en VEILLE est complètement démontée : elle
// se ferme et ne consomme plus de ressources en arrière-plan.
//
// Props :
//   active  — l'app a le focus (remplissage/notifications, zoom)
//   visible — l'app est À L'ÉCRAN (active OU dans l'écran partagé)
//   flexLayout — rendue dans une grille partagée (flex:1) au lieu de plein écran
const AUTOPLAY = {
  on: 'autoplayPolicy=document-user-activation-required',
  off: 'autoplayPolicy=no-user-gesture-required',
};

export default function WebView({ app, active, visible, flexLayout }) {
  const ref = useRef(null);
  // Le <webview> est-il prêt ? executeJavaScript/sendInputEvent lèvent une
  // exception SYNCHRONE tant que 'dom-ready' n'a pas été émis (webview non
  // attaché) → on ne pilote la page qu'après.
  const domReadyRef = useRef(false);
  // Filet de sécurité anti boucle de redirection (voir handleDidFailLoad,
  // ERR_TOO_MANY_REDIRECTS) : horodatage de la dernière récupération. On
  // n'en déclenche qu'une toutes les 30 s — suffisant pour absorber la rafale
  // de did-fail-load d'une même boucle, tout en permettant de récupérer d'une
  // boucle PLUS TARDIVE (ex. rechargement manuel après reconnexion).
  const redirectLoopRef = useRef(0);
  const updateApp = useStore((s) => s.updateApp);
  // Réseau privé effectif (app → profil → Orbit), lu par les écouteurs.
  const appNetwork = useStore((s) =>
    networkOfRule(resolveProxy(app, s.profiles.find((p) => p.id === app.profileId), s.settings?.globalProxy))
  );
  const showTunnelBadge = useStore((s) => s.settings?.privateNetIndicator !== false);
  const networkRef = useRef(appNetwork);
  useEffect(() => {
    networkRef.current = appNetwork;
  }, [appNetwork]);
  const setAppLoading = useLoadingStore((s) => s.setAppLoading);
  const setMedia = useMediaStore((s) => s.setMedia);
  const clearMedia = useMediaStore((s) => s.clearMedia);
  const notificationsEnabled = useStore((s) => s.settings?.notifications !== false);
  const notifSoundName = useStore((s) => s.settings?.notificationSoundName || '');
  const notifSoundData = useStore((s) => s.settings?.notificationSound || '');
  const soundVolume = useStore((s) => s.settings?.soundVolume ?? 80);
  // Piste réellement jouée : import personnalisé, sinon son intégré choisi
  const notifSound = notifSoundData || (notifSoundName ? getBuiltinSound(notifSoundName) : '');
  // Réglages « Ne pas déranger » (évalués à l'instant de la notif)
  const dnd = useStore((s) => s.settings?.dnd);
  const quietHoursEnabled = useStore((s) => s.settings?.quietHoursEnabled);
  const quietStart = useStore((s) => s.settings?.quietStart);
  const quietEnd = useStore((s) => s.settings?.quietEnd);
  const autoPip = useStore((s) => s.settings?.autoPictureInPicture !== false);
  // Le profil de l'app partage-t-il ses connexions (mode « navigateur » / SSO) ?
  const sharedSession = useStore(
    (s) => !!s.profiles.find((p) => p.id === app.profileId)?.sharedSession
  );
  const partition = appPartition(app, sharedSession);
  const [extensionsReadyPartition, setExtensionsReadyPartition] = useState(null);
  // « Plafond » de non-lus déjà notifiés : on ne re-notifie que si le compteur
  // le DÉPASSE (le clignotement de titre 1↔0 ne le franchit jamais → pas de
  // notification/son en boucle). Réarmé à la lecture (app active ou 0 durable).
  const unreadRef = useRef(app.unread || 0);
  const zeroTimerRef = useRef(null);

  // Indicateur de chargement : un petit spinner s'affiche quand la page
  // se recharge (navigation, reload…). Délai de 500 ms avant d'apparaître
  // pour ne pas clignoter sur les recharges rapides (ex. redirections).
  const [loading, setLoading] = useState(false);
  const [crashed, setCrashed] = useState(false);
  // Échec de chargement de la FRAME PRINCIPALE : { code, description, url,
  // webContentsId }. Non nul → l'interstitielle remplace le cadre vide.
  // Remis à zéro dès qu'un nouveau chargement démarre.
  const [failure, setFailure] = useState(null);
  // Panne de LECTURE (vidéo protégée, segment bloqué, refus du CDN…). Ne
  // masque pas la page : une bannière discrète en bas, car le reste de l'app
  // fonctionne — seul le lecteur est en panne.
  const [mediaFault, setMediaFault] = useState(null);
  const loadingTimer = useRef(null);
  // Inspecteur intégré : null (fermé) ou { key, x?, y? } — x/y quand il est
  // ouvert par « Inspecter » au clic droit, pour sélectionner l'élément visé.
  const [inspect, setInspect] = useState(null);
  // Ancrage de l'inspecteur (sous la page ou à côté), mémorisé.
  const [dock, setDock] = useState(() => {
    try {
      return localStorage.getItem('orbit-devtools-dock') === 'right' ? 'right' : 'bottom';
    } catch {
      return 'bottom';
    }
  });
  const changeDock = (next) => {
    setDock(next);
    try {
      localStorage.setItem('orbit-devtools-dock', next);
    } catch {
      /* stockage indisponible */
    }
  };
  // Vue responsive : null (page normale) ou l'état décrit par lib/responsive.js.
  // Le dernier réglage est mémorisé pour la prochaine ouverture.
  const [responsive, setResponsiveState] = useState(null);
  const setResponsive = (next) => {
    setResponsiveState(next);
    if (next) {
      try {
        localStorage.setItem('orbit-responsive', JSON.stringify(next));
      } catch {
        /* stockage indisponible */
      }
    }
  };
  const toggleResponsive = () => {
    if (responsive) return setResponsive(null);
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem('orbit-responsive') || 'null');
    } catch {
      saved = null;
    }
    return setResponsive(saved?.deviceId ? { ...responsiveState(saved.deviceId), ...saved } : responsiveState());
  };
  // Taille de la scène (place disponible autour de l'appareil).
  const stageRef = useRef(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stageWatched = Boolean(responsive);
  // Mesurée seulement en vue responsive : sinon chaque app ouverte se
  // re-rendrait à chaque redimensionnement de la fenêtre, pour rien.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !stageWatched) return undefined;
    const observer = new ResizeObserver(() => {
      const r = stage.getBoundingClientRect();
      setStageSize({ width: r.width, height: r.height });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stageWatched]);
  const [resizing, setResizing] = useState(false);
  const deviceView = responsive ? viewportOf(responsive) : null;
  // Plusieurs appareils côte à côte : l'appareil choisi, puis les autres de
  // la sélection par défaut (sans doublon), à une échelle COMMUNE.
  const mirrorDevices = responsive?.multi
    ? MULTI_DEFAULT.filter((id) => id !== responsive.deviceId).slice(0, 2).map(deviceById)
    : [];
  const [capturing, setCapturing] = useState(false);
  const deviceScale = !responsive
    ? 1
    : capturing
      ? 1 // capture d'appareil : taille réelle (voir captureDevice)
      : mirrorDevices.length && responsive.zoom === 'fit'
        ? multiScale([deviceView, ...mirrorDevices.map((d) => ({ width: d.width, height: d.height }))], stageSize)
        : displayScale(responsive, stageSize);
  const devicePlan = responsive ? zoomPlan(deviceView, deviceScale, { shared: mirrorDevices.length > 0 }) : null;
  const frameRef = useRef(null);
  // Zoom réellement appliqué à la page : celui de l'appareil en vue
  // responsive, celui de l'app sinon. Lu par tous les endroits qui
  // (ré)appliquent le zoom — dont le rechargement provoqué par l'agent
  // mobile, qui sinon remettait le zoom de l'app.
  // Sans zoom propre, l'app suit le zoom par défaut des réglages.
  const defaultZoom = useStore((s) => s.settings?.defaultZoom);
  const effectiveZoom = devicePlan ? devicePlan.zoom : appZoom(app, { defaultZoom });
  const zoomRef = useRef(effectiveZoom);
  useEffect(() => {
    zoomRef.current = effectiveZoom;
  }, [effectiveZoom]);

  // Tactile et agent utilisateur mobile : émulés par le processus principal
  // (voir devtools-panel.js). Rien n'est demandé tant que la vue responsive
  // n'a jamais été ouverte sur cette page.
  const emulatingRef = useRef(false);
  const wantTouch = Boolean(responsive?.touch);
  const wantUa = responsive ? userAgentFor(responsive) : null;
  const wantNetwork = responsive?.network || 'none';
  const responsiveOn = Boolean(responsive);
  useEffect(() => {
    let id = null;
    try {
      id = ref.current?.getWebContentsId?.();
    } catch {
      id = null;
    }
    if (!id) return;
    const api = window.electronAPI;
    if (responsiveOn) {
      emulatingRef.current = true;
      api?.devtoolsEmulate?.({
        webContentsId: id,
        touch: wantTouch,
        userAgent: wantUa,
        network: networkConditionsFor(wantNetwork),
      });
    } else if (emulatingRef.current) {
      emulatingRef.current = false;
      api?.devtoolsStopEmulation?.(id);
    }
  }, [responsiveOn, wantTouch, wantUa, wantNetwork]);

  // Capture de l'appareil, à sa taille RÉELLE : on repasse le temps de la
  // capture à l'échelle 1, puis on photographie l'appareil par tuiles (voir
  // lib/deviceCapture.js). Le résultat rejoint l'aperçu de capture habituel.
  const captureDevice = async () => {
    if (!responsive || capturing) return;
    const view = viewportOf(responsive);
    const kind = deviceById(responsive.deviceId).kind;
    const withFrame = responsive.frame !== false;
    setCapturing(true);
    try {
      // Le temps que la page se remette en page à sa taille réelle.
      await new Promise((resolve) => setTimeout(resolve, 500));
      const shot = await captureTiles({
        stage: stageRef.current,
        frame: frameRef.current,
        size: view,
        captureRect: (rect) => window.electronAPI?.captureUiRect?.(rect),
      });
      if (!shot) return;
      const out = withFrame ? drawDeviceFrame(shot.canvas, kind, shot.ratio) : shot.canvas;
      let url = null;
      try {
        url = ref.current?.getURL?.() || null;
      } catch {
        url = null;
      }
      await window.electronAPI?.screenshots?.adopt?.({
        dataUrl: out.toDataURL('image/png'),
        url,
        pixelRatio: shot.ratio,
      });
    } catch (err) {
      console.error('[orbit] capture d’appareil échouée:', err);
    } finally {
      setCapturing(false);
    }
  };

  // Plusieurs appareils : défilement et navigation SYNCHRONISÉS. Le meneur est
  // l'appareil dont la position a bougé depuis le dernier passage ; les autres
  // le suivent (en proportion de la hauteur, les pages n'ayant pas la même
  // longueur d'un appareil à l'autre). Une navigation est suivie partout.
  const mirrorsRef = useRef(new Map()); // id d'appareil → <webview>
  const registerMirror = useCallback((id, el) => {
    if (el) mirrorsRef.current.set(id, el);
    else mirrorsRef.current.delete(id);
  }, []);
  const multiOn = mirrorDevices.length > 0;
  useEffect(() => {
    if (!multiOn) return undefined;
    const READ = `(() => { const e = document.scrollingElement || document.documentElement; const m = e.scrollHeight - e.clientHeight; return [m > 0 ? e.scrollTop / m : 0, location.href]; })()`;
    const last = new Map(); // <webview> → { ratio, url }
    // Suiveurs qu'on vient de déplacer : tant qu'ils n'ont pas atteint la
    // position (ou l'adresse) demandée, leur écart n'est PAS un geste de
    // l'utilisateur. Sans ce délai de grâce, l'appareil pas encore déplacé
    // passait pour le meneur et ramenait tout le monde en arrière (mesuré :
    // ping-pong, tout revenait en haut).
    const pending = new Map(); // <webview> → { ratio, url, until }
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const views = [ref.current, ...mirrorsRef.current.values()].filter(Boolean);
        const states = await Promise.all(
          views.map(async (wv) => {
            try {
              const [rawRatio, rawUrl] = await wv.executeJavaScript(READ);
              // Valeurs venues de la PAGE : on ne garde qu'un nombre borné et
              // une adresse http(s). Elles sont réinjectées dans les autres
              // appareils (script, loadURL) — rien d'autre n'y passe.
              const ratio = Math.min(1, Math.max(0, Number(rawRatio) || 0));
              const url = typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
              return url ? { wv, ratio, url } : null;
            } catch {
              return null; // page en cours de chargement
            }
          })
        );
        const live = states.filter(Boolean);
        const now = Date.now();
        for (const st of live) {
          const want = pending.get(st.wv);
          if (!want) continue;
          const arrived = st.url === want.url && (want.ratio == null || Math.abs(st.ratio - want.ratio) < 0.01);
          if (arrived || now > want.until) pending.delete(st.wv);
        }
        // Premier passage : la page principale mène — les autres appareils
        // la rejoignent là où elle est (adresse et position).
        const leader = !last.size
          ? live.find((st) => st.wv === ref.current)
          : live.find((st) => {
              if (pending.has(st.wv)) return false;
              const prev = last.get(st.wv);
              return prev && (prev.url !== st.url || Math.abs(prev.ratio - st.ratio) > 0.002);
            });
        if (leader) {
          for (const st of live) {
            if (st.wv === leader.wv) continue;
            if (st.url !== leader.url) {
              try {
                st.wv.loadURL(leader.url);
              } catch {
                /* pas prêt */
              }
              pending.set(st.wv, { url: leader.url, ratio: null, until: now + 8000 });
            } else if (Math.abs(st.ratio - leader.ratio) > 0.002) {
              st.wv
                .executeJavaScript(
                  // `instant` : une page en scroll-behavior: smooth glisserait
                  // lentement, et les suiveurs traîneraient derrière.
                  `(() => { const e = document.scrollingElement || document.documentElement; e.scrollTo({ top: ${leader.ratio} * (e.scrollHeight - e.clientHeight), behavior: 'instant' }); })()`
                )
                .catch(() => {});
              pending.set(st.wv, { url: st.url, ratio: leader.ratio, until: now + 800 });
            }
          }
        }
        for (const st of live) last.set(st.wv, { ratio: st.ratio, url: st.url });
      } finally {
        busy = false;
      }
    }, 150);
    return () => clearInterval(timer);
  }, [multiOn]);

  // Zoom de PRÉSENTATION (loupe) : agrandit ou réduit l'affichage des
  // appareils, jamais la page — elle garde la largeur de l'appareil. Par les
  // boutons de la barre, Ctrl + molette sur la scène, ou Ctrl + molette DANS
  // une page (geste réclamé à App.jsx, voir plus bas).
  const presentationRef = useRef({ responsive: null, scale: 1 });
  useEffect(() => {
    presentationRef.current = { responsive, scale: deviceScale };
  }, [responsive, deviceScale]);
  const setPresentationZoom = useCallback((next) => {
    const cur = presentationRef.current.responsive;
    if (!cur) return;
    const value = Math.round(Math.min(4, Math.max(0.1, next)) * 100) / 100;
    setResponsiveState({ ...cur, zoom: value });
    try {
      localStorage.setItem('orbit-responsive', JSON.stringify({ ...cur, zoom: value }));
    } catch {
      /* stockage indisponible */
    }
  }, []);
  // Ctrl + molette sur la scène (autour des appareils).
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !responsiveOn) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setPresentationZoom(wheelZoom(presentationRef.current.scale, event.deltaY));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [responsiveOn, setPresentationZoom]);
  // Ctrl + molette DANS une page de la vue responsive (la principale ou un
  // appareil de la vue Multi) : le preload a déjà zoomé la page ; on réclame
  // le geste, on agrandit la présentation, et on rend à chaque page le zoom
  // qui lui fait voir la largeur de son appareil.
  useEffect(() => {
    if (!responsiveOn) return undefined;
    const onGuestWheel = (event) => {
      const { wcId, dir } = event.detail || {};
      const views = [ref.current, ...mirrorsRef.current.values()].filter(Boolean);
      const mine = views.some((wv) => {
        try {
          return wv.getWebContentsId() === wcId;
        } catch {
          return false;
        }
      });
      if (!mine) return;
      event.preventDefault();
      if (dir) setPresentationZoom(wheelZoom(presentationRef.current.scale, dir > 0 ? -100 : 100));
      // Même échelle (borne atteinte) : rien ne déclencherait la remise du
      // bon zoom — on la fait ici.
      setTimeout(() => {
        try {
          ref.current?.setZoomFactor(zoomRef.current);
        } catch {
          /* pas prêt */
        }
        window.dispatchEvent(new Event('orbit:mirrors-rezoom'));
      }, 60);
    };
    window.addEventListener('orbit:guest-wheel-zoom', onGuestWheel);
    return () => window.removeEventListener('orbit:guest-wheel-zoom', onGuestWheel);
  }, [responsiveOn, setPresentationZoom]);


  // Poignées du cadre : on étire l'appareil à la souris. Le cadre est centré,
  // donc un déplacement horizontal compte double (les deux bords bougent).
  // Même recette que le séparateur de l'écran partagé (App.jsx) : événements
  // SOURIS sur la fenêtre + voile plein écran pendant le geste. Les
  // événements « pointer » sont annulés (pointercancel) dès que la souris
  // passe au-dessus d'un <webview> — mesuré, capture comprise.
  const startDeviceResize = (event, axis) => {
    if (event.button !== 0 || !responsive) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, ...viewportOf(responsive) };
    const base = responsive;
    const scale = devicePlan?.zoom || 1;
    const sizeAt = (e) => ({
      width: axis === 'y' ? start.width : clampSize(start.width + (2 * (e.clientX - start.x)) / scale),
      height: axis === 'x' ? start.height : clampSize(start.height + (e.clientY - start.y) / scale),
    });
    setResizing(axis);
    const move = (e) => setResponsiveState({ ...base, deviceId: 'responsive', rotated: false, ...sizeAt(e) });
    const up = (e) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('blur', up);
      setResizing(false);
      if (e && 'clientX' in e) setResponsive({ ...base, deviceId: 'responsive', rotated: false, ...sizeAt(e) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    // Filet de sécurité : la fenêtre perd le focus en plein geste.
    window.addEventListener('blur', up);
  };

  // Ouverture / bascule de l'inspecteur. Le détail désigne la page par son
  // webContents ; sans lui (raccourci pressé dans l'interface), c'est l'app
  // active qui est visée.
  useEffect(() => {
    const onDevtools = (event) => {
      const { wcId, x, y, toggle } = event.detail || {};
      let mine = false;
      try {
        mine = wcId ? ref.current?.getWebContentsId?.() === wcId : active;
      } catch {
        mine = false;
      }
      if (!mine) return;
      setInspect((current) =>
        toggle && current ? null : { key: Date.now(), x: Number(x), y: Number(y) }
      );
    };
    window.addEventListener('orbit:devtools', onDevtools);
    return () => window.removeEventListener('orbit:devtools', onDevtools);
  }, [active]);

  useEffect(() => {
    let active = true;
    const ensureExtensions = window.electronAPI?.ensureExtensionsForPartition;
    if (typeof ensureExtensions !== 'function') return undefined;

    ensureExtensions(partition)
      .then((result) => {
        if (!result?.success) {
          console.error('[orbit] extensions non prêtes pour la session', partition, result?.error || '');
        }
      })
      .catch((error) => {
        console.error('[orbit] préparation des extensions échouée:', error);
      })
      .finally(() => {
        if (active) setExtensionsReadyPartition(partition);
      });

    return () => { active = false; };
  }, [partition]);

  // URL de démarrage fixée AU MONTAGE de l'app : jamais une page de connexion
  // persistée (signin, 2FA, cpsess…) → on repart de la « maison » (recette).
  // Mémorisée par id : les navigations internes ne doivent pas la recharger.
  const startUrl = useMemo(() => computeStartUrl(app, recipes), [app.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return;

    registerWebview(app.id, wv);

    const handleNavigate = () => {
      // On ne garde que l'URL de la FRAME PRINCIPALE réelle (wv.getURL()).
      // did-navigate-in-page peut remonter des navigations parasites
      // (widgets/iframes : ex. contacts.google.com/widget/hovercard dans
      // Gmail) qui polluaient l'URL persistée → au redémarrage l'app
      // chargeait une page cassée et « il fallait se reconnecter ».
      let url = '';
      try {
        url = wv.getURL();
      } catch {
        /* ignore */
      }
      if (url) updateApp(app.id, { url });

      // Historique transverse (palette Alt+K) : le titre n'est pas encore
      // connu à cet instant, il arrivera par `page-title-updated` et viendra
      // compléter l'entrée. Une page privée n'y laisse aucune trace.
      // Tor : aucune trace locale non plus (ce qu'on attend de Tor Browser).
      if (url && !app.private && networkRef.current !== 'tor') {
        recordHistory({ url, appId: app.id, appName: app.name, title: '' });
      }

      // « Session perdue » : l'app est retombée d'elle-même sur SA page de
      // connexion. Jusqu'ici on ne s'en apercevait qu'en cliquant sur l'app —
      // avec ce marqueur, la barre latérale le signale tout de suite.
      // On ne compare que sur le MÊME hôte que la maison : un flux OAuth qui
      // passe par accounts.google.com n'est pas une déconnexion de l'app.
      if (url) {
        const home = app.homeUrl || app.url || '';
        let sameHost = false;
        try {
          sameHost = new URL(url).hostname === new URL(home).hostname;
        } catch {
          sameHost = false;
        }
        const lost = sameHost && isLoginPageUrl(url);
        // Lecture de l'état COURANT (pas la prop capturée) : on n'écrit que
        // sur transition, sinon chaque navigation réécrirait le store.
        const known = !!useStore.getState().apps.find((a) => a.id === app.id)?.signedOut;
        if (lost !== known) {
          updateApp(app.id, { signedOut: lost });
          if (lost) {
            logDiagnostic(
              app.id,
              app.name,
              'session-lost',
              'Retour sur la page de connexion',
              url
            );
          }
        }
      }
    };

    const handleTitle = (e) => {
      updateApp(app.id, { title: e.title });
      // Complète l'entrée d'historique créée à la navigation (le titre arrive
      // toujours après l'URL).
      try {
        if (!app.private && networkRef.current !== 'tor') setHistoryTitle(wv.getURL(), e.title);
      } catch {
        /* webview détruit entre-temps */
      }
      // Badge de messages non lus à partir du titre : "(2) Gmail" → 2
      const m = /^\((\d+)\)/.exec(e.title || '');
      const unread = m ? parseInt(m[1], 10) : 0;
      updateApp(app.id, { unread });

      // Notification SEULEMENT si le compteur dépasse le plafond déjà notifié
      // (et app non active, non coupée) → une notif par vague de messages, pas
      // à chaque clignotement de titre.
      // « En avant-plan » = app active ET fenêtre visible/focus. Si Orbit est
      // masqué/minimisé (ex. raccourci global), on notifie même l'app active.
      const inForeground = active && !document.hidden && document.hasFocus();
      if (
        unread > unreadRef.current &&
        !inForeground &&
        notificationsEnabled &&
        !app.muted &&
        !notificationsSilenced({ dnd, quietHoursEnabled, quietStart, quietEnd }) &&
        window.electronAPI?.showNotification
      ) {
        unreadRef.current = unread; // on monte le plafond
        // Son personnalisé (joué ici) → on coupe le son système côté natif
        playSound(notifSound, soundVolume);
        window.electronAPI.showNotification({
          title: app.name,
          body: `${unread} nouveau${unread > 1 ? 'x' : ''} message${unread > 1 ? 's' : ''} non lu${unread > 1 ? 's' : ''}`,
          // Permet à un clic sur la notification d'ouvrir cette app précise
          appId: app.id,
          silent: !!notifSound,
        });
      }

      // Lecture réelle : compteur à 0 pendant 5 s → on réarme le plafond
      // (un futur message re-notifiera). Le passage transitoire à 0 dû au
      // clignotement ne réarme pas (le compteur redevient >0 avant le délai).
      clearTimeout(zeroTimerRef.current);
      if (unread === 0) {
        zeroTimerRef.current = setTimeout(() => {
          unreadRef.current = 0;
        }, 5000);
      }
    };

    // Favicon RÉEL de la page, comme un onglet de navigateur. Il vaut aussi
    // pour une page privée : l'icône n'apprend rien de plus que le domaine
    // (déjà visible) et les lunettes restent affichées en pastille.
    const handleFavicon = (e) => {
      const icon = e.favicons && e.favicons.length > 0 ? e.favicons[0] : undefined;
      // Tor / VPN : l'icône serait chargée par la fenêtre d'Orbit, HORS du
      // tunnel — elle révélerait la vraie adresse IP au site. On ne la garde pas.
      if (icon && !networkRef.current) updateApp(app.id, { favicon: icon });
    };

    const handleDidFailLoad = (e) => {
      // -3 = ERR_ABORTED : navigation remplacée par une autre (redirections
      // normales de Gmail/Slack…). Bénin, on ne l'affiche pas comme erreur.
      if (e.errorCode === -3) return;
      // -310 = ERR_TOO_MANY_REDIRECTS : boucle de redirection. Cause fréquente :
      // cookie de session « zombie » (session serveur expirée mais cookie
      // conservé par la persistance des sessions durables) — ex. webmail
      // Roundcube/o2switch → l'app afficherait l'erreur Chrome (≈ page
      // blanche). On purge les cookies de l'hôte et on repart de la « maison » :
      // l'utilisateur retombe sur la page de connexion au lieu d'une page
      // cassée. (Au plus une tentative toutes les 30 s — si la maison boucle
      // elle aussi, on ne se bat pas contre le site.)
      if (e.errorCode === -310 && Date.now() - redirectLoopRef.current > 30000) {
        redirectLoopRef.current = Date.now();
        // `validatedURL`, pas `url` : l'événement `did-fail-load` d'un <webview>
        // ne porte PAS de champ `url` (c'est le nom côté webContents du main
        // process). On retombait donc toujours sur app.url, et la purge visait
        // l'hôte de l'app au lieu de celui qui boucle — parfois le même, souvent
        // pas (un SSO sur un autre domaine).
        const failedUrl = e.validatedURL || app.url || '';
        console.warn('[orbit] boucle de redirection détectée — purge de la session', app.name, failedUrl);
        logDiagnostic(
          app.id,
          app.name,
          'redirect-loop',
          'Boucle de redirection — cookies de l’hôte purgés',
          failedUrl
        );
        const sessionKey = app.sessionKey || `${app.profileId}:${app.id}`;
        let host = '';
        try {
          host = new URL(failedUrl).hostname;
        } catch {
          /* ignore */
        }
        const goHome = () => {
          try {
            ref.current?.loadURL(app.homeUrl || app.url);
          } catch {
            /* ignore */
          }
        };
        if (host && window.electronAPI?.clearHostSession) {
          window.electronAPI
            .clearHostSession({ sessionKey, host })
            .then(goHome)
            .catch(goHome);
        } else {
          goHome();
        }
        return;
      }
      console.warn('[orbit] échec de chargement', app.name, e.errorCode, e.errorDescription);
      const described = describeLoadFailure(e.errorCode, e.errorDescription);
      logDiagnostic(
        app.id,
        app.name,
        'load-failed',
        `${described.title} (${described.name})`,
        `${e.errorDescription || ''} ${e.validatedURL || ''}`.trim()
      );

      // Interstitielle : seulement pour la frame principale. Une sous-ressource
      // ou une iframe publicitaire qui échoue ne doit pas masquer une page qui
      // s'affiche parfaitement — c'est le cas le plus courant, et le recouvrir
      // d'un message d'erreur serait pire que le silence actuel.
      if (!e.isMainFrame || !isDisplayableFailure(e.errorCode)) return;
      let webContentsId = null;
      try {
        webContentsId = ref.current?.getWebContentsId?.() ?? null;
      } catch {
        /* webview détaché : l'interstitielle s'affichera sans l'offre HTTP */
      }
      setFailure({
        code: e.errorCode,
        description: e.errorDescription || '',
        url: e.validatedURL || '',
        webContentsId,
      });
    };

    // Indicateur de chargement. Deux vitesses :
    //   - le bouton Actualiser de la Topbar tourne IMMÉDIATEMENT (retour
    //     visuel au clic, comme dans un navigateur)
    //   - le voile plein cadre n'apparaît qu'après 500 ms, pour ne pas
    //     clignoter sur les recharges rapides (redirections…)
    // Crash du processus de rendu de l'app → on propose de recharger plutôt
    // qu'un cadre figé/blanc.
    const handleRenderGone = (e) => {
      // 'clean-exit' = fermeture normale (ex. navigation) : pas un crash.
      if (e && e.reason === 'clean-exit') return;
      console.warn('[orbit] webview planté', app.name, e?.reason || '');
      logDiagnostic(app.id, app.name, 'crash', 'La page a cessé de répondre', e?.reason || '');
      setCrashed(true);
    };

    const startLoading = () => {
      setCrashed(false);
      // Un nouveau chargement commence : l'échec précédent n'a plus cours.
      // C'est le bon moment (did-start-loading précède did-fail-load), et c'est
      // le seul : effacer l'échec sur did-stop-loading ferait disparaître
      // l'interstitielle aussitôt après l'avoir affichée.
      setFailure(null);
      setAppLoading(app.id, true);
      clearTimeout(loadingTimer.current);
      loadingTimer.current = setTimeout(() => setLoading(true), 500);
    };
    const stopLoading = () => {
      setAppLoading(app.id, false);
      clearTimeout(loadingTimer.current);
      setLoading(false);
    };

    // Appliquer le zoom mémorisé une fois la page chargée + marquer prêt
    const applyZoom = () => {
      domReadyRef.current = true;
      try {
        wv.setZoomFactor(zoomRef.current);
      } catch {
        /* ignore */
      }
    };

    wv.addEventListener('dom-ready', applyZoom);
    wv.addEventListener('did-navigate', handleNavigate);
    wv.addEventListener('did-navigate-in-page', handleNavigate);
    wv.addEventListener('page-title-updated', handleTitle);
    // L'événement du <webview> est `page-favicon-updated` (et non
    // `favicon-updated`) : mal orthographié, il ne se déclenchait jamais et
    // l'icône retombait sur le service de favicons par domaine.
    wv.addEventListener('page-favicon-updated', handleFavicon);
    wv.addEventListener('did-fail-load', handleDidFailLoad);
    // .onion hors de Tor : la navigation est annulée avant même de commencer
    // (aucun did-fail-load), le cadre resterait vide. On l'explique ici.
    const handleStartNavigation = (e) => {
      if (!e.isMainFrame || !isOnionUrl(e.url) || networkRef.current === 'tor') return;
      setFailure({ code: -20, description: 'ERR_BLOCKED_BY_CLIENT', url: e.url, webContentsId: null });
    };
    wv.addEventListener('did-start-navigation', handleStartNavigation);
    wv.addEventListener('render-process-gone', handleRenderGone);
    wv.addEventListener('crashed', handleRenderGone); // héritage (Electron ancien)
    wv.addEventListener('did-start-loading', startLoading);
    wv.addEventListener('did-stop-loading', stopLoading);

    return () => {
      unregisterWebview(app.id);
      // Démontage (veille, suppression…) : le chargement ne peut plus finir,
      // sinon le bouton Actualiser tournerait indéfiniment.
      setAppLoading(app.id, false);
      clearTimeout(loadingTimer.current);
      clearTimeout(zeroTimerRef.current);
      wv.removeEventListener('dom-ready', applyZoom);
      wv.removeEventListener('did-navigate', handleNavigate);
      wv.removeEventListener('did-navigate-in-page', handleNavigate);
      wv.removeEventListener('page-title-updated', handleTitle);
      wv.removeEventListener('page-favicon-updated', handleFavicon);
      wv.removeEventListener('did-fail-load', handleDidFailLoad);
      wv.removeEventListener('did-start-navigation', handleStartNavigation);
      wv.removeEventListener('render-process-gone', handleRenderGone);
      wv.removeEventListener('crashed', handleRenderGone);
      wv.removeEventListener('did-start-loading', startLoading);
      wv.removeEventListener('did-stop-loading', stopLoading);
    };
  }, [app.id, app.name, app.private, app.zoom, app.sleeping, app.muted, active, notificationsEnabled, notifSound, soundVolume, dnd, quietHoursEnabled, quietStart, quietEnd, updateApp, setAppLoading]);

  // « Lecture en cours » — effet DÉDIÉ, volontairement séparé de l'effet
  // principal ci-dessus : celui-ci se ré-exécute à chaque changement de réglage
  // (app active, zoom, notifications…). Y loger la détection média coupait le
  // suivi et vidait le store à chaque changement d'app → la mini-barre
  // disparaissait alors qu'une vidéo jouait toujours, et ne revenait qu'au
  // prochain événement média (d'où « il faut cliquer sur pause pour la voir »).
  //
  // On sonde donc EN CONTINU tant que le webview est monté : toutes les
  // secondes pendant la lecture (barre de progression fluide), toutes les
  // 3 s sinon — assez pour rattraper une lecture démarrée avant l'écoute des
  // événements, ou un player en iframe qui n'en émet aucun.
  useEffect(() => {
    const wv = ref.current;
    if (!wv) return;

    let timer = null;
    let stopped = false;
    let playing = false;
    // Dernière panne déjà traitée (clé stable) : le sondage repasse toutes les
    // secondes et redirait la même chose indéfiniment — une ligne de
    // diagnostic par tour, et une bannière qui se rouvre juste après avoir été
    // fermée.
    let lastFaultKey = '';

    // Guetteur de pannes, posé dans la page à chaque chargement. Idempotent
    // côté page, donc sans risque à rejouer.
    const installWatch = () => {
      try {
        const p = wv.executeJavaScript(WATCH_MEDIA_FN);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        /* webview pas attaché : le prochain dom-ready s'en chargera */
      }
    };

    // Une panne observée dans la page ne dit pas POURQUOI. La réponse est
    // souvent côté réseau (segment bloqué, cookie retiré, refus du CDN) : on va
    // la chercher dans le journal du processus principal avant de conclure.
    const reportFault = async (raw) => {
      let failures = [];
      try {
        const id = wv.getWebContentsId();
        const got = await window.electronAPI?.media?.failures?.(id);
        if (Array.isArray(got)) failures = got;
      } catch {
        /* journal indisponible : on conclut sur la seule erreur du lecteur */
      }
      if (stopped) return;
      const fault = describeMediaFault({ drm: raw.drm, error: raw.error, failures });
      const key = mediaFaultKey(fault);
      if (!fault || key === lastFaultKey) return;
      lastFaultKey = key;
      // Le message brut du lecteur (« PIPELINE_ERROR_DECODE: … ») dit quel
      // décodeur a lâché : sans lui, Diagnostics ne permet pas de remonter
      // à la cause.
      const playerMsg = String(raw.error?.message || '').trim();
      logDiagnostic(app.id, app.name, 'media-failed', fault.title, playerMsg ? `${fault.detail} (lecteur : ${playerMsg})` : fault.detail);
      setMediaFault(fault);
    };

    const schedule = () => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(tick, playing ? 1000 : 3000);
    };

    const tick = () => {
      if (stopped) return;
      if (!domReadyRef.current) return schedule();
      try {
        const p = wv.executeJavaScript(READ_MEDIA_FN);
        if (p && typeof p.then === 'function') {
          p.then((info) => {
            if (stopped) return;
            // Panne de lecture : traitée AVANT l'état de lecture, et quel que
            // soit cet état — une vidéo en panne est justement une vidéo qui
            // ne joue pas, donc celle qui ressort par « hasMedia: false ».
            if (info && info.fault) reportFault(info.fault);
            else if (lastFaultKey) {
              // La panne s'est résorbée (vidéo repartie, lecteur retiré) :
              // la bannière part avec elle.
              lastFaultKey = '';
              setMediaFault(null);
            }
            if (info && info.hasMedia) {
              playing = !!(info.sessionPlaying || !info.paused);
              setMedia(app.id, {
                // Un média en iframe peut ne pas être visible dans le DOM :
                // Media Session (playbackState) fait alors foi.
                playing,
                hasMedia: true,
                currentTime: info.currentTime,
                duration: info.duration,
                title: info.title,
                artist: info.artist,
                artwork: info.artwork,
              });
            } else {
              // Plus rien ne joue (ou ce n'était qu'un son de notification) :
              // on retire l'app du store, sinon la mini-barre resterait à
              // l'écran indéfiniment.
              playing = false;
              clearMedia(app.id);
            }
            schedule();
          }).catch(() => schedule());
        } else {
          schedule();
        }
      } catch {
        schedule(); // webview pas prêt / détaché
      }
    };

    // Les événements du webview ne servent qu'à réagir SANS attendre le
    // prochain sondage ; ils ne pilotent plus le cycle de vie du suivi.
    const onMediaEvent = () => {
      clearTimeout(timer);
      timer = setTimeout(tick, 100);
    };
    // Nouvelle page : le guetteur est reposé, et la panne de la page
    // précédente n'a plus cours (sinon la bannière suivrait l'utilisateur d'une
    // vidéo à l'autre).
    const onDomReady = () => {
      lastFaultKey = '';
      setMediaFault(null);
      installWatch();
    };
    wv.addEventListener('dom-ready', onDomReady);
    wv.addEventListener('media-started-playing', onMediaEvent);
    wv.addEventListener('media-paused', onMediaEvent);
    // Page déjà chargée au montage de cet effet (app réactivée, rendu rejoué) :
    // on ne peut pas compter sur un prochain dom-ready.
    if (domReadyRef.current) installWatch();
    schedule();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearMedia(app.id);
      wv.removeEventListener('dom-ready', onDomReady);
      wv.removeEventListener('media-started-playing', onMediaEvent);
      wv.removeEventListener('media-paused', onMediaEvent);
    };
  }, [app.id, app.name, setMedia, clearMedia]);

  // Quand on ouvre l'app (elle devient active), on la considère LUE : on réarme
  // le plafond de notifications → un prochain message re-notifiera.
  useEffect(() => {
    if (active) {
      unreadRef.current = 0;
      clearTimeout(zeroTimerRef.current);
    }
  }, [active]);

  // Bloqueur de pub PAR APP : on transmet au processus principal l'id du
  // webContents de cette page et le mode choisi ('on' / 'off' / hériter). Le
  // processus principal ne peut pas le deviner — plusieurs apps partagent
  // parfois la même session (profil partagé, conteneurs). Rejoué à chaque
  // navigation : un webview qui recharge garde le même webContents, mais une
  // app remise en veille puis réveillée en obtient un nouveau.
  useEffect(() => {
    const wv = ref.current;
    if (!wv || app.sleeping) return;
    const push = () => {
      try {
        window.electronAPI?.adblock?.setForContents?.(
          wv.getWebContentsId(),
          app.adblock === 'on' || app.adblock === 'off' ? app.adblock : null
        );
        window.electronAPI?.dataSaver?.setPage({ webContentsId: wv.getWebContentsId(), appId: app.id, mode: app.dataSaver });
      } catch {
        /* webview pas encore attaché — le prochain dom-ready s'en chargera */
      }
    };
    push();
    // 'did-start-loading' arrive AVANT que la page ne demande ses ressources :
    // c'est le seul moment où l'exception vaut aussi pour les scripts et les
    // images du premier chargement. 'dom-ready' sert de filet.
    wv.addEventListener('did-start-loading', push);
    wv.addEventListener('dom-ready', push);
    return () => {
      wv.removeEventListener('did-start-loading', push);
      wv.removeEventListener('dom-ready', push);
    };
  }, [app.id, app.adblock, app.dataSaver, app.sleeping]);

  // Zoom en temps réel : re-appliqué dès que le réglage change (boutons − / % / +)
  useEffect(() => {
    const wv = ref.current;
    if (!wv || app.sleeping || typeof wv.setZoomFactor !== 'function') return;
    try {
      wv.setZoomFactor(effectiveZoom);
    } catch {
      /* ignore */
    }
  }, [effectiveZoom, app.sleeping]);

  // Donner le focus au webview quand l'app devient active, et forcer un
  // re-composite peu après (anti « page blanche » après masquage : certaines
  // pages complexes perdent leur surface GPU pendant qu'elles sont cachées).
  useEffect(() => {
    if (!active || !ref.current) return;
    const wv = ref.current;
    wv.focus();
    const t = setTimeout(() => {
      try {
        // Ré-appliquer le même zoom force le guest à se re-peindre
        wv.setZoomFactor(zoomRef.current);
      } catch {
        /* ignore */
      }
    }, 80);
    return () => clearTimeout(t);
    // PAS de dépendance au zoom : en vue responsive « ajustée », il change à
    // chaque mouvement de poignée ; redonner le focus à la page fait alors
    // perdre le focus à la fenêtre (blur) et interrompt le geste (mesuré).
    // Le zoom est réappliqué par l'effet dédié ci-dessus.
  }, [active]);

  // Picture-in-Picture automatique : quand on QUITTE une app dont une vidéo
  // joue, on la sort en mini-fenêtre flottante (PiP natif Chromium) ; quand on
  // REVIENT, on referme le PiP. userGesture=true satisfait l'exigence de geste
  // utilisateur de l'API requestPictureInPicture.
  useEffect(() => {
    const wv = ref.current;
    // Ne rien faire tant que la page n'est pas prête (sinon executeJavaScript
    // lève une exception synchrone : webview non attaché / pas de dom-ready).
    if (!wv || app.sleeping || !domReadyRef.current || typeof wv.executeJavaScript !== 'function') {
      return;
    }
    const code =
      !active && autoPip
        ? `(() => { try { const v=[...document.querySelectorAll('video')].find(x=>!x.paused && x.readyState>2 && !x.disablePictureInPicture); if (v && !document.pictureInPictureElement && v.requestPictureInPicture) v.requestPictureInPicture().catch(()=>{}); } catch(e){} })()`
        : active
          ? `(() => { try { if (document.pictureInPictureElement) document.exitPictureInPicture().catch(()=>{}); } catch(e){} })()`
          : null;
    if (!code) return;
    try {
      const p = wv.executeJavaScript(code, true);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* webview pas prêt : on ignore */
    }
  }, [active, autoPip, app.sleeping]);

  // App en veille → pas de webview du tout : la page est fermée.
  // Au réveil, elle se recharge à neuf.
  if (app.sleeping) return null;

  return (
    <div
      // Même logique de masquage qu'avant, mais sur le conteneur : le webview
      // reste plein cadre, et l'indicateur de chargement s'affiche par-dessus.
      style={{
        position: visible ? 'relative' : 'absolute',
        inset: visible ? undefined : 0,
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        // Les apps masquées sont empilées à inset:0 PAR-DESSUS l'app affichée
        // (ordre du DOM). `pointer-events:none` suffit pour le DOM, mais un
        // <webview> possède sa propre surface de composition : selon l'ordre
        // d'empilement, une app masquée pouvait continuer à capter les clics
        // → « l'app est là mais je n'arrive pas à m'en servir, il faut
        // recharger ». On force donc l'app visible au-dessus de toutes.
        zIndex: visible ? 1 : 0,
        // En écran partagé, le webview remplit sa cellule (la taille est
        // pilotée par le conteneur : pane flex/grille + séparateur ajustable)
        ...(visible && flexLayout ? { width: '100%', height: '100%' } : {}),
      }}
      className={`w-full h-full min-w-0 min-h-0 flex ${inspect && dock === 'right' ? 'flex-row' : 'flex-col'}`}
    >
      {/* Colonne de la page : barre responsive éventuelle, puis la scène.
          La scène et le cadre sont TOUJOURS là — déplacer un <webview> dans
          le DOM le recharge ; seul leur style change en vue responsive. */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        {responsive && (
          <ResponsiveBar
            state={responsive}
            scale={deviceScale}
            onChange={setResponsive}
            onClose={() => setResponsive(null)}
            onCapture={captureDevice}
            capturing={capturing}
            onZoomStep={(dir) => setPresentationZoom(stepZoom(deviceScale, dir))}
          />
        )}
        <div
          ref={stageRef}
          className={`flex-1 min-w-0 min-h-0 relative ${responsive ? 'overflow-auto' : 'overflow-hidden'} ${
            multiOn ? 'flex items-start justify-[safe_center] gap-6 p-6 pt-10' : ''
          }`}
          style={
            responsive
              ? {
                  background:
                    'repeating-conic-gradient(rgba(127,127,127,.07) 0% 25%, transparent 0% 50%) 0 0 / 24px 24px',
                }
              : undefined
          }
        >
          <div
            ref={frameRef}
            className={responsive ? 'relative flex-shrink-0' : 'w-full h-full'}
            style={
              responsive
                ? {
                    width: devicePlan.boxWidth,
                    height: devicePlan.boxHeight,
                    margin: multiOn ? 0 : '24px auto',
                    // Pendant la capture, pas d'ombre : elle déborderait
                    // dans les tuiles.
                    boxShadow: capturing ? 'none' : '0 0 0 1px rgba(127,127,127,.35), 0 12px 40px rgba(0,0,0,.35)',
                  }
                : undefined
            }
          >
            {multiOn && (
              <span className="absolute -top-6 left-0 text-[11px] text-text-muted whitespace-nowrap">
                {responsive.deviceId === 'responsive' ? '' : `${deviceById(responsive.deviceId).name} · `}
                {deviceView.width} × {deviceView.height}
              </span>
            )}
            <webview
              ref={ref}
              src={
                typeof window.electronAPI?.ensureExtensionsForPartition === 'function' &&
                extensionsReadyPartition !== partition
                  ? 'about:blank'
                  : startUrl
              }
              // Partition (« coffre à cookies ») : soit propre à l'app (sessions
              // isolées, plusieurs comptes possibles), soit partagée avec tout le
              // profil (mode « navigateur » → SSO Google entre Gmail/YouTube/Drive).
              // Voir lib/session.js.
              partition={partition}
              useragent={CHROME_UA}
              allowpopups="true"
              // Lu à l'ouverture de la page ; sans choix, réglage général.
              webpreferences={AUTOPLAY[app.dataSaver]}
              // `flex` et non `block` : l'iframe interne d'un <webview> ne
              // s'étire qu'en display:flex — en block, la page retombait à
              // 150 px de haut (mesuré).
              className={responsive ? 'flex' : 'w-full h-full min-w-0 min-h-0'}
              style={
                responsive
                  ? {
                      // Taille AFFICHÉE ; le zoom de la page (devicePlan.zoom)
                      // lui fait voir la largeur réelle de l'appareil.
                      width: devicePlan.boxWidth,
                      height: devicePlan.boxHeight,
                    }
                  : undefined
              }
              // NB : le preload KeePassXC (détection/remplissage) est injecté par le
              // main process dans 'will-attach-webview' — pas d'attribut ici.
            />
            {responsive && !capturing && !multiOn && (
              <>
                {/* Voile plein écran pendant le geste : aucune page ne capte
                    la souris (voir startDeviceResize). */}
                {resizing && (
                  <div
                    className="fixed inset-0 z-[9999]"
                    style={{ cursor: resizing === 'x' ? 'ew-resize' : resizing === 'y' ? 'ns-resize' : 'nwse-resize' }}
                  />
                )}
                {/* Poignées : bord droit, bord bas, coin. */}
                <div
                  data-rs-handle="x"
                  onMouseDown={(e) => startDeviceResize(e, 'x')}
                  className="absolute top-1/2 -right-4 w-2.5 h-12 -translate-y-1/2 rounded-full bg-text-muted/40 hover:bg-accent-primary cursor-ew-resize"
                />
                <div
                  data-rs-handle="y"
                  onMouseDown={(e) => startDeviceResize(e, 'y')}
                  className="absolute left-1/2 -bottom-4 h-2.5 w-12 -translate-x-1/2 rounded-full bg-text-muted/40 hover:bg-accent-primary cursor-ns-resize"
                />
                <div
                  data-rs-handle="xy"
                  onMouseDown={(e) => startDeviceResize(e, 'xy')}
                  className="absolute -right-4 -bottom-4 w-3.5 h-3.5 rounded-sm bg-text-muted/40 hover:bg-accent-primary cursor-nwse-resize"
                />
              </>
            )}
          </div>
          {/* Autres appareils (vue « Multi ») : même session, même adresse,
              défilement et navigation synchronisés avec la page. */}
          {multiOn &&
            mirrorDevices.map((device) => (
              <DeviceMirror
                key={device.id}
                device={device}
                url={startUrl}
                partition={partition}
                scale={deviceScale}
                register={registerMirror}
              />
            ))}
        </div>
      </div>
      {inspect && (
        <DevToolsPanel
          webviewRef={ref}
          visible={visible}
          request={inspect}
          onClose={() => setInspect(null)}
          dock={dock}
          onDock={changeDock}
          responsive={Boolean(responsive)}
          onToggleResponsive={toggleResponsive}
        />
      )}
      {/* Adresse du lien survolé, en bas, du côté libre. */}
      <LinkStatus webviewRef={ref} visible={visible} />
      {/* Repère Tor / VPN : seulement pour une app en tunnel (désactivable). */}
      {appNetwork && showTunnelBadge ? <TunnelBadge network={appNetwork} /> : null}
      {/* Indicateur de chargement : fine barre de progression EN HAUT, discrète,
          dans la couleur d'accent du thème (aucun voile plein cadre → on garde
          la page visible pendant le rechargement, comme un vrai navigateur). */}
      {loading && visible && (
        <div className="orbit-progress" aria-hidden="true">
          <div className="orbit-progress__bar" />
        </div>
      )}

      {/* Panne de lecture vidéo. Une bannière, pas un voile : la page marche,
          c'est le lecteur qui ne démarre pas. Masquée pendant qu'une
          interstitielle de chargement occupe déjà le cadre. */}
      {mediaFault && visible && !failure && !crashed && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 max-w-xl w-[calc(100%-2rem)] flex items-start gap-3 rounded-xl border border-warning/40 bg-bg-elevated/95 backdrop-blur-xs px-4 py-3 shadow-lg">
          <AlertTriangle size={18} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{mediaFault.title}</p>
            <p className="text-xs text-text-muted mt-0.5">{mediaFault.detail}</p>
            {/* Un seul geste proposé, celui qui correspond à la cause. */}
            {mediaFault.action === 'browser' && (
              <button
                onClick={() => window.open(app.url, '_blank')}
                className="btn btn-sm mt-2"
              >
                <ExternalLink size={14} /> Ouvrir dans le navigateur
              </button>
            )}
            {mediaFault.action === 'reload' && (
              <button
                onClick={() => {
                  setMediaFault(null);
                  try {
                    ref.current?.reload();
                  } catch {
                    /* ignore */
                  }
                }}
                className="btn btn-sm mt-2"
              >
                <RotateCw size={14} /> Recharger la page
              </button>
            )}
          </div>
          <button
            onClick={() => setMediaFault(null)}
            className="btn btn-ghost btn-sm flex-shrink-0"
            aria-label="Fermer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Échec de chargement : ce qui s'affichait avant, c'était un cadre vide.
          Passe APRÈS la barre de progression et AVANT l'écran de crash : un
          plantage est plus grave qu'un échec réseau et doit l'emporter. */}
      {failure && visible && !crashed && (
        <LoadFailure
          app={app}
          failure={failure}
          onRetry={() => {
            try {
              // Même traitement que le bouton de l'écran de crash : on repart
              // d'une URL nettoyée de ses jetons éphémères (CSRF Roundcube…),
              // sinon « Réessayer » rejoue une adresse déjà périmée.
              const clean = reloadUrlFor(app.url);
              if (clean) ref.current?.loadURL(clean);
              else ref.current?.reload();
            } catch {
              /* ignore */
            }
          }}
          onLoadUrl={(url) => {
            try {
              ref.current?.loadURL(url);
            } catch {
              /* ignore */
            }
          }}
          onAccepted={(kind, url) => {
            // Trace volontairement visible dans Diagnostics : une connexion non
            // chiffrée ou un certificat invalide accepté à la main doit laisser
            // une trace consultable, pas seulement un souvenir.
            logDiagnostic(
              app.id,
              app.name,
              kind === 'http' ? 'insecure-http' : 'certificate-accepted',
              kind === 'http'
                ? 'Connexion non chiffrée acceptée par l’utilisateur'
                : 'Certificat non valide accepté par l’utilisateur',
              url
            );
          }}
        />
      )}

      {/* Récupération de crash : le processus de rendu de l'app a planté */}
      {crashed && visible && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-bg-primary/95 backdrop-blur-xs text-center p-6">
          <div className="w-14 h-14 rounded-2xl bg-error/15 flex items-center justify-center">
            <AlertTriangle size={28} className="text-error" />
          </div>
          <div>
            <p className="font-semibold">« {app.name} » a cessé de répondre</p>
            <p className="text-sm text-text-muted mt-1">
              La page a planté. Vous pouvez la recharger sans perdre votre session.
            </p>
          </div>
          <button
            onClick={() => {
              setCrashed(false);
              try {
                // URL nettoyée de ses jetons éphémères (CSRF Roundcube…)
                const clean = reloadUrlFor(app.url);
                if (clean) ref.current?.loadURL(clean);
                else ref.current?.reload();
              } catch {
                /* ignore */
              }
            }}
            className="btn btn-primary btn-sm"
          >
            <RotateCw size={15} /> Recharger l'application
          </button>
        </div>
      )}
    </div>
  );
}
