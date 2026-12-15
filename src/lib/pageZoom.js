// ---------------------------------------------------------------------------
// Zoom des pages : un zoom PAR DÉFAUT (Réglages → Navigation), et un zoom
// propre à une app quand l'utilisateur l'a choisi.
//
// Règle : `zoom` d'une app (ou d'une page volante) vaut
//   • un nombre → zoom choisi pour CETTE app (Ctrl +/−, molette, barre…) ;
//   • absent / null → l'app suit le zoom par défaut.
// « Réinitialiser » (Ctrl 0) rend l'app au zoom par défaut, pas à 100 %.
//
// Module PUR : partagé par l'interface, le store et les tests.
// ---------------------------------------------------------------------------

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;

// Paliers proposés dans les réglages (ceux des navigateurs courants).
export const DEFAULT_ZOOM_CHOICES = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

// Borne et arrondit au centième. Valeur invalide → `fallback`.
export function clampZoom(value, fallback = 1) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(n * 100) / 100));
}

// Zoom par défaut des réglages (100 % si absent).
export function defaultZoomOf(settings) {
  return clampZoom(settings?.defaultZoom, 1);
}

// L'app a-t-elle son propre zoom ?
export function hasOwnZoom(item) {
  return typeof item?.zoom === 'number' && Number.isFinite(item.zoom);
}

// Zoom à appliquer à une app / page volante.
export function effectiveZoom(item, settings) {
  return hasOwnZoom(item) ? clampZoom(item.zoom) : defaultZoomOf(settings);
}

// Pas de Ctrl +/− : on part du zoom EFFECTIF (celui qu'on voit à l'écran).
export function steppedZoom(item, settings, delta) {
  return clampZoom(effectiveZoom(item, settings) + Number(delta || 0));
}
