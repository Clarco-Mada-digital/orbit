// ---------------------------------------------------------------------------
// Décor animé d'un thème qui en DÉCRIT un (champ `decor`, src/lib/ambient.js).
//
// Même cycle de vie que le réseau de Tech (ThemeDecor.jsx) : un canvas, 30
// images/s au plus, figé — pas effacé — quand une app occupe la page, quand
// les animations sont coupées ou quand le système demande moins de
// mouvement. Le décor fait partie du thème ; c'est le mouvement qu'on coupe.
//
// Thème météo : la scène suit le relevé de la ville réglée dans Orbit (le
// même que le widget de l'en-tête, voir lib/weather.js). Sans ville, ou en
// attendant le premier relevé, on montre le dernier relevé connu, sinon un
// ciel dégagé de jour ou de nuit selon l'horloge.
// ---------------------------------------------------------------------------
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useStore } from '../../stores/useStore';
import { conditionsAt, decorUsesWeather, layersForMode, layersForScene } from '../../lib/ambient.js';
import { WEATHER_EVENT, loadWeather, readLastWeather } from '../../lib/weather.js';
import { createAmbient } from './engine.js';

const FRAME_MS = 1000 / 30;

// Variables du thème que les couleurs du décor peuvent nommer (« accent »…).
const VAR_NAMES = {
  accent: '--accent-primary',
  bgPrimary: '--bg-primary',
  bgSecondary: '--bg-secondary',
  bgElevated: '--bg-elevated',
  textPrimary: '--text-primary',
  textSecondary: '--text-secondary',
  textMuted: '--text-muted',
  border: '--border',
};

function readVars() {
  const style = getComputedStyle(document.documentElement);
  const out = {};
  for (const [key, name] of Object.entries(VAR_NAMES)) out[key] = style.getPropertyValue(name).trim();
  return out;
}

// Ambiance effective (clair/sombre), lue sur <html data-theme> posé par App.
function subscribeMode(callback) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
const readMode = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

// Relevé météo pour un thème qui en dépend. Relu à chaque nouveau relevé
// (événement émis par writeWeatherCache) et tous les quarts d'heure — c'est
// l'HEURE qui change la scène, pas un nouvel appel réseau.
function useWeatherConditions(enabled) {
  const cfg = useStore((s) => s.settings?.weather);
  const city = (cfg?.city || '').trim();
  const units = cfg?.units;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(WEATHER_EVENT, bump);
    const timer = setInterval(bump, 15 * 60 * 1000);
    // Relevé périmé ou absent : on en demande un (le cache de 12 h et le
    // chargeur partagé évitent de doubler l'appel du widget).
    if (city) loadWeather(city, units).catch(() => {});
    return () => {
      window.removeEventListener(WEATHER_EVENT, bump);
      clearInterval(timer);
    };
  }, [enabled, city, units]);

  return useMemo(() => {
    if (!enabled) return null;
    // `tick` force la relecture : l'heure en cours a pu changer de scène.
    void tick;
    return conditionsAt(city ? readLastWeather(city, units) : null);
  }, [enabled, city, units, tick]);
}

export default function AmbientDecor({ decor, side = false }) {
  const canvasRef = useRef(null);
  const mode = useSyncExternalStore(subscribeMode, readMode, () => 'dark');
  const conditions = useWeatherConditions(decorUsesWeather(decor));

  const layers = useMemo(() => {
    const all = conditions ? layersForScene(decor, conditions.scene, conditions.isDay) : decor?.layers || [];
    return layersForMode(all, mode);
  }, [decor, conditions, mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !layers.length) return undefined;

    const root = document.documentElement;
    const decorHost = canvas.closest('[data-decor]');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let vars = readVars();
    let varsKey = JSON.stringify(vars);
    const scene = createAmbient(context, { layers, images: decor?.images, side, vars: () => vars });
    const state = { width: 0, height: 0, frame: 0, last: 0, lastDraw: 0, start: performance.now(), frozenAt: 0 };

    const now = () => (performance.now() - state.start) / 1000;

    const coveredByApp = () => !side && decorHost?.dataset.decor === 'chrome';
    const active = () =>
      !document.hidden && !coveredByApp() && !root.classList.contains('no-animations') && !reducedMotion.matches;

    const loop = (stamp) => {
      state.frame = requestAnimationFrame(loop);
      if (state.lastDraw && stamp - state.lastDraw < FRAME_MS - 1) return;
      state.lastDraw = stamp;
      const dt = state.last ? (stamp - state.last) / 1000 : 0;
      state.last = stamp;
      scene.update(dt);
      scene.draw(now());
    };

    const sync = () => {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      state.last = 0;
      state.lastDraw = 0;
      scene.draw(now());
      if (active()) state.frame = requestAnimationFrame(loop);
    };

    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      if (width === state.width && height === state.height) return;
      state.width = width;
      state.height = height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      scene.resize(width, height, dpr);
      // Une image d'avance : le décor figé n'est pas un instantané vide.
      scene.update(0.05);
      sync();
    };

    // Couleurs du thème ou accent changés : on redessine les sprites.
    const rootObserver = new MutationObserver((records) => {
      const next = readVars();
      const key = JSON.stringify(next);
      const recolored = key !== varsKey;
      if (recolored) {
        vars = next;
        varsKey = key;
        scene.recolor();
      }
      if (recolored || records.some((r) => r.attributeName === 'class')) sync();
      else if (!state.frame) scene.draw(now());
    });
    rootObserver.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });

    const decorObserver = new MutationObserver(sync);
    if (decorHost && !side) decorObserver.observe(decorHost, { attributes: true, attributeFilter: ['data-decor'] });

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas.parentElement);

    scene.recolor();
    resize();
    document.addEventListener('visibilitychange', sync);
    reducedMotion.addEventListener('change', sync);

    // Une image fournie par le thème arrive après le premier dessin : on
    // redessine quand elle est prête, sinon le décor figé resterait vide.
    const pending = Object.values(decor?.images || {}).length;
    const late = pending ? setTimeout(() => !state.frame && scene.draw(now()), 300) : 0;

    return () => {
      cancelAnimationFrame(state.frame);
      clearTimeout(late);
      rootObserver.disconnect();
      decorObserver.disconnect();
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', sync);
      reducedMotion.removeEventListener('change', sync);
    };
  }, [layers, decor, side]);

  if (!layers.length) return null;
  return (
    <div className={side ? 'orbit-ambient-side' : 'orbit-ambient'} aria-hidden="true">
      <canvas ref={canvasRef} className="orbit-network__canvas" />
    </div>
  );
}
