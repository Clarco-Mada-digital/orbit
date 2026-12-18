import { useEffect, useRef } from 'react';
import { Play, Pause, Square, SkipForward, X, Maximize2, Music2, Check } from 'lucide-react';
import { useExtensionApps, runAppCommand } from '../lib/extensionAppsStore';
import { pointInHits, hitsAllowed, overlayClipPath } from '../lib/extensionApps';
import { useStore } from '../stores/useStore';
import { openExtensionApp } from '../lib/nativeApps';
import { defaultZoomOf } from '../lib/pageZoom.js';

// ---------------------------------------------------------------------------
// Apps d'extension (Onda…) : leur PAGE, venue du ZIP, tourne dans un <webview>
// sur la zone de contenu — visible quand l'app est ouverte, cachée mais
// vivante sinon (horloge, lecture). Orbit n'ajoute que ce qui doit rester
// visible quand l'app est cachée : un mini-lecteur et des cartes, décrits par
// l'app elle-même (`app.setStatus`, `app.prompt`).
// ---------------------------------------------------------------------------

const THEME_VARS = [
  'bg-primary', 'bg-secondary', 'bg-elevated', 'bg-hover', 'text-primary', 'text-secondary', 'text-muted',
  'border', 'border-light', 'accent-primary', 'accent-hover', 'accent-light',
];

// Les couleurs d'Orbit, pour que l'app s'habille comme lui.
function readTheme() {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const vars = {};
  for (const name of THEME_VARS) vars[name] = css.getPropertyValue(`--${name}`).trim();
  // Réglages d'apparence posés sur <html> (arrondis, densité…) : l'app les
  // reprend pour ressembler à Orbit.
  for (const prop of Array.from(root.style)) {
    if (prop.startsWith('--') && Object.keys(vars).length < 60) vars[prop.slice(2)] = root.style.getPropertyValue(prop).trim();
  }
  return {
    type: 'theme',
    mode: root.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    vars,
    // Taille de base (police + échelle de l'interface d'Orbit).
    fontSize: css.fontSize,
  };
}

function AppPage({ app, visible }) {
  const ref = useRef(null);
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  const defaultZoom = useStore((s) => defaultZoomOf(s.settings));
  const zoom = useExtensionApps((s) => s.zoom[app.id] ?? defaultZoom);
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Zoom d'Orbit (Ctrl +/−/0, boutons de la barre, Ctrl + molette) : appliqué
  // à la page de l'app, comme à une page web.
  useEffect(() => {
    try {
      ref.current?.setZoomFactor?.(zoom);
    } catch {
      /* page pas encore prête : appliqué au dom-ready */
    }
  }, [zoom]);

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return undefined;
    const apply = () => {
      try {
        wv.setZoomFactor(zoomRef.current);
        // Montée déjà visible : la page n'écoutait pas encore quand on le lui a dit.
        wv.send('orbit-app:event', { type: 'visibility', visible: visibleRef.current });
      } catch {
        /* page détruite */
      }
    };
    const onMessage = (e) => {
      if (e.channel !== 'orbit-app:zoom') return;
      const dir = Math.sign(Number(e.args?.[0]) || 0);
      if (dir) useExtensionApps.getState().adjustZoom(app.id, dir * 0.1, defaultZoomOf(useStore.getState().settings));
    };
    wv.addEventListener('dom-ready', apply);
    wv.addEventListener('ipc-message', onMessage);
    return () => {
      wv.removeEventListener('dom-ready', apply);
      wv.removeEventListener('ipc-message', onMessage);
    };
  }, [app.id]);

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return undefined;
    const sendTheme = () => {
      try {
        wv.send('orbit-app:event', readTheme());
      } catch {
        /* page pas prête */
      }
    };
    wv.addEventListener('dom-ready', sendTheme);
    // Thème ou accent changés : <html> change d'attributs.
    const obs = new MutationObserver(sendTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    return () => {
      wv.removeEventListener('dom-ready', sendTheme);
      obs.disconnect();
    };
  }, []);

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return;
    try {
      wv.send('orbit-app:event', { type: 'visibility', visible });
      if (visible) wv.focus();
    } catch {
      /* page pas prête */
    }
  }, [visible]);

  return (
    <webview
      ref={ref}
      src={app.url}
      // Pas de partition : la session par défaut, où l'extension est chargée.
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        visibility: visible ? 'visible' : 'hidden',
        pointerEvents: visible ? 'auto' : 'none',
        zIndex: visible ? 40 : -1,
        background: 'rgb(var(--bg-primary))',
      }}
    />
  );
}

const ICONS = { play: Play, pause: Pause, stop: Square, next: SkipForward, open: Maximize2, close: X, music: Music2, check: Check, x: X };

function ActionButton({ action, onClick, round = false }) {
  const Icon = action.icon ? ICONS[action.icon] : null;
  if (round || !action.label) {
    return (
      <button type="button" onClick={onClick} className="rounded-full p-1.5 text-text-secondary hover:bg-bg-hover" title={action.label || action.icon} aria-label={action.label || action.icon}>
        {Icon ? <Icon size={14} /> : action.label}
      </button>
    );
  }
  return (
    <button type="button" onClick={onClick} className={`btn btn-sm ${action.primary ? 'btn-primary' : 'btn-ghost'}`}>
      {Icon ? <Icon size={13} /> : null} {action.label}
    </button>
  );
}

// Cartes et mini-lecteurs, en bas à droite de la fenêtre.
function Floating() {
  const apps = useExtensionApps((s) => s.apps);
  const open = useExtensionApps((s) => s.open);
  const status = useExtensionApps((s) => s.status);
  const prompts = useExtensionApps((s) => s.prompts);

  const cards = apps.flatMap((app) => (prompts[app.id] || []).map((p) => ({ app, p })));
  const players = apps.filter((app) => status[app.id] && open !== app.id);
  if (!cards.length && !players.length) return null;

  const answer = (app, prompt, action) => {
    useExtensionApps.getState().removePrompt(app.id, prompt.id);
    runAppCommand(app.id, action.id, { origin: 'prompt', args: { prompt: prompt.id } });
  };

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[9001] flex w-[min(380px,calc(100vw-2rem))] flex-col items-end gap-2">
      {cards.map(({ app, p }) => (
        <div key={`${app.id}:${p.id}`} className="pointer-events-auto w-full rounded-xl border border-border bg-bg-elevated p-3 shadow-xl" role="alertdialog" aria-label={p.title}>
          <div className="flex items-start gap-2">
            {app.icon ? <img src={app.icon} alt="" className="mt-0.5 h-5 w-5 shrink-0 rounded" /> : null}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-text-primary">{p.title}</div>
              {p.body ? <div className="text-xs text-text-muted">{p.body}</div> : null}
            </div>
            <button type="button" onClick={() => useExtensionApps.getState().removePrompt(app.id, p.id)} className="rounded p-0.5 text-text-muted hover:bg-bg-hover" aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
          {p.actions.length ? (
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              {p.actions.map((a) => (
                <ActionButton key={a.id} action={a} onClick={() => answer(app, p, a)} />
              ))}
            </div>
          ) : null}
        </div>
      ))}
      {players.map((app) => {
        const st = status[app.id];
        return (
          <div key={app.id} className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-border bg-bg-elevated py-1 pl-2 pr-1 shadow-lg">
            <button type="button" onClick={() => openExtensionApp(app.id)} className="flex min-w-0 items-center gap-2 text-left" title={`Ouvrir ${app.title}`}>
              {app.icon ? <img src={app.icon} alt="" className={`h-5 w-5 shrink-0 rounded ${st.playing ? 'animate-pulse' : ''}`} /> : null}
              <span className="min-w-0">
                <span className="block truncate text-xs text-text-primary">{st.title}</span>
                {st.subtitle ? <span className="block truncate text-[10px] text-text-muted">{st.subtitle}</span> : null}
              </span>
            </button>
            {st.actions.map((a) => (
              <ActionButton key={a.id} action={a} round onClick={() => runAppCommand(app.id, a.id, { origin: 'status' })} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

// Surface flottante d'une app (dock du Téléphone…) : une page transparente sur
// toute la fenêtre. Elle ne prend la souris QUE sur les zones qu'elle déclare ;
// partout ailleurs les clics vont à Orbit dessous.
const overlayHits = new Map(); // appId → [{ x, y, w, h }]
const overlayEls = new Map(); // appId → <webview>
const overlayHover = new Map(); // appId → boolean
const overlayActiveAt = new Map(); // appId → timestamp ms

// Toutes les surfaces couvrent la fenêtre, empilées au même niveau : la
// dernière montée passait AU-DESSUS des autres et pouvait intercepter leurs
// clics (le dock du Téléphone posé sur le mini-lecteur d'Onda). Celle qui
// prend la souris passe donc devant, et une seule la prend à la fois.
function setOverlayInteractive(appId, on) {
  const wv = overlayEls.get(appId);
  if (!wv) return;
  if (on) {
    for (const [otherId, other] of overlayEls) {
      if (otherId === appId) continue;
      if (otherId !== 'phone' && other.style.pointerEvents !== 'none') other.style.pointerEvents = 'none';
      if (other.style.zIndex !== '9000') other.style.zIndex = '9000';
    }
  }
  // Le téléphone est découpé à ses zones. Même sans mouvement préalable
  // dans Orbit, Chromium peut envoyer le premier clic directement au bouton.
  const interactive = on || (appId === 'phone' && overlayHits.get(appId)?.length);
  const pointerEvents = interactive ? 'auto' : 'none';
  if (wv.style.pointerEvents !== pointerEvents) wv.style.pointerEvents = pointerEvents;
  const z = on ? '9001' : '9000';
  if (wv.style.zIndex !== z) wv.style.zIndex = z;
}

// Surface dont une zone contient le point ; deux zones se chevauchent : la
// plus petite l'emporte (le bouton plutôt que le grand conteneur voisin).
function overlayAt(x, y) {
  let best = null;
  let bestArea = Infinity;
  for (const [appId, hits] of overlayHits) {
    for (const r of hits || []) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && r.w * r.h < bestArea) {
        best = appId;
        bestArea = r.w * r.h;
      }
    }
  }
  return best;
}

// La souris entre dans une zone déclarée : la surface la prend. Elle en
// ressort (ou la zone disparaît / l'overlay rate un mousemove) : Orbit reprend la main.
let lastCursor = null;
function cursorAt(x, y) {
  lastCursor = { x, y };
  const target = overlayAt(x, y);
  for (const appId of overlayHits.keys()) {
    if (appId === target) {
      setOverlayInteractive(appId, true);
    } else if (!overlayHover.get(appId) || Date.now() - (overlayActiveAt.get(appId) || 0) > 150) {
      overlayHover.set(appId, false);
      setOverlayInteractive(appId, false);
    }
  }
}

// Au-dessus d'une page web, `mousemove` n'arrive pas ici : le processus
// principal donne alors la position du curseur, tant qu'une surface a des
// zones (voir extapps:trackCursor).
let cursorTracking = false;
function syncCursorTracking() {
  const want = [...overlayHits.values()].some((h) => h.length > 0);
  if (want === cursorTracking) return;
  cursorTracking = want;
  window.electronAPI?.extApps?.trackCursor?.(want);
}

if (typeof document !== 'undefined') {
  document.addEventListener('mousemove', (e) => cursorAt(e.clientX, e.clientY), { passive: true, capture: true });
  window.electronAPI?.extApps?.onCursor?.((p) => {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) cursorAt(p.x, p.y);
  });
}

function AppOverlay({ app }) {
  const ref = useRef(null);
  useEffect(() => {
    const wv = ref.current;
    if (!wv) return undefined;
    overlayEls.set(app.id, wv);
    const sendTheme = () => {
      try {
        wv.send('orbit-app:event', readTheme());
      } catch {
        /* page pas prête */
      }
    };
    // Où sont les barres d'Orbit : une surface place ses panneaux entre elles.
    const sendLayout = () => {
      try {
        const top = document.querySelector('[data-orbit-bar="top"]')?.getBoundingClientRect();
        const bottom = document.querySelector('[data-orbit-bar="bottom"]')?.getBoundingClientRect();
        wv.send('orbit-app:event', {
          type: 'layout',
          top: top && top.height ? top.bottom : 0,
          bottom: bottom && bottom.height ? window.innerHeight - bottom.top : 0,
        });
      } catch {
        /* page pas prête */
      }
    };
    const onReady = () => {
      sendTheme();
      sendLayout();
    };
    wv.addEventListener('dom-ready', onReady);
    window.addEventListener('resize', sendLayout);
    const layoutTimer = setInterval(sendLayout, 3000);
    return () => {
      wv.removeEventListener('dom-ready', onReady);
      window.removeEventListener('resize', sendLayout);
      clearInterval(layoutTimer);
      overlayEls.delete(app.id);
      overlayHits.delete(app.id);
      overlayHover.delete(app.id);
      overlayActiveAt.delete(app.id);
      syncCursorTracking();
    };
  }, [app.id]);
  return (
    <webview
      ref={ref}
      src={app.overlayUrl}
      style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 9000, pointerEvents: 'none', background: 'transparent' }}
    />
  );
}

export function ExtensionAppOverlays() {
  const apps = useExtensionApps((s) => s.apps);
  return apps.filter((a) => a.overlayUrl).map((a) => <AppOverlay key={`${a.id}:${a.version}:${a.extId}`} app={a} />);
}

// Pages des apps : montées dans la zone de contenu (voir App.jsx).
export function ExtensionAppPages() {
  const apps = useExtensionApps((s) => s.apps);
  const mounted = useExtensionApps((s) => s.mounted);
  const open = useExtensionApps((s) => s.open);
  return apps
    .filter((app) => app.url && mounted.includes(app.id))
    .map((app) => <AppPage key={`${app.id}:${app.version}:${app.extId}`} app={app} visible={open === app.id} />);
}

// Événements du processus principal + éléments flottants.
export default function ExtensionAppsHost() {
  useEffect(() => {
    const off = window.electronAPI?.extApps?.onEvent?.((ev) => {
      const st = useExtensionApps.getState();
      if (!ev?.appId) return;
      if (ev.type === 'open') openExtensionApp(ev.appId);
      else if (ev.type === 'close') {
        if (st.open === ev.appId) st.setOpen(null);
      } else if (ev.type === 'mount') st.mount(ev.appId);
      else if (ev.type === 'status') st.setStatus(ev.appId, ev.status);
      else if (ev.type === 'badge') st.setBadge(ev.appId, ev.count);
      else if (ev.type === 'feed') st.setFeed(ev.appId, ev.feed);
      else if (ev.type === 'dnd') useStore.getState().updateSettings({ dnd: ev.on === true });
      else if (ev.type === 'dim') {
        // Mode concentration : les autres apps de la barre latérale s'estompent.
        if (ev.on) document.documentElement.dataset.focusDim = 'on';
        else delete document.documentElement.dataset.focusDim;
      }
      else if (ev.type === 'overlay') {
        const view = overlayEls.get(ev.appId);
        let hits = ev.hits || [];
        if (ev.appId === 'phone' && view) {
          // Le dock partage le zoom de la page de l'extension.
          let zoom = 1;
          try {
            zoom = view.getZoomFactor() || 1;
          } catch {
            // Vue en cours de montage.
          }
          if (zoom !== 1) {
            hits = hits.map(({ x, y, w, h }) => ({ x: x * zoom, y: y * zoom, w: w * zoom, h: h * zoom }));
          }
        }
        if (!hitsAllowed(hits, window.innerWidth, window.innerHeight)) hits = [];
        if (ev.appId === 'phone' && view) view.style.clipPath = overlayClipPath(hits);
        const isHover = ev.hover === true && hits.length > 0;
        overlayHits.set(ev.appId, hits);
        overlayHover.set(ev.appId, isHover);
        if (isHover) overlayActiveAt.set(ev.appId, Date.now());
        setOverlayInteractive(ev.appId, isHover);
        syncCursorTracking();
        // Une zone qui apparaît ou se met à jour sous un curseur immobile :
        // aucun mouvement ne viendra, on vérifie la dernière position connue.
        if (hits.length > 0 && lastCursor && pointInHits(hits, lastCursor.x, lastCursor.y)) {
          setOverlayInteractive(ev.appId, true);
        }
      }
      else if (ev.type === 'prompt') {
        if (ev.clear) st.removePrompt(ev.appId, ev.clear);
        else if (ev.prompt) {
          st.addPrompt(ev.appId, ev.prompt);
          if (ev.prompt.timeout) setTimeout(() => useExtensionApps.getState().removePrompt(ev.appId, ev.prompt.id), ev.prompt.timeout * 1000);
        }
      }
    });
    return () => off?.();
  }, []);
  return <Floating />;
}
