// Le zoom de la page Téléphone s'applique aussi à sa surface flottante.
// Comme dans Onda, distinguer le zoom du facteur d'échelle de l'écran.
// Les ombres et bordures Linux faussent outerWidth et outerHeight de
// quantités différentes : leur rapport ne donne qu'une approximation.
export function overlayScale({ innerWidth, innerHeight, outerWidth, outerHeight, devicePixelRatio }) {
  const ratio = outerWidth / innerWidth;
  const dpr = Number(devicePixelRatio);
  if (Number.isFinite(dpr) && dpr > 0) {
    // Sous 100 % de densité, même une vue sans dimensions externes
    // exploitables est zoomée en arrière sur un écran standard.
    if (!(ratio > 0 && Number.isFinite(ratio))) return Math.min(1, dpr);
    const screenScale = Math.max(1, Math.round(4 * dpr / ratio) / 4);
    const zoom = dpr / screenScale;
    if (Math.abs(zoom - ratio) <= ratio * 0.05) return zoom;
    // Certains hôtes exposent la même largeur interne et externe.
    // Sur un écran standard, un DPR inférieur à 1 révèle alors le dézoom.
    if (dpr < 1 && ratio > dpr) return dpr;
  }
  return Number.isFinite(ratio) && ratio > 0 && Math.abs(innerHeight * ratio - outerHeight) <= 2
    ? ratio : 1;
}

// Le bouton, le panneau et l'appel déclarent chacun leur propre rectangle.
// Les icônes et les lignes masquées par le défilement ne doivent pas ajouter
// de zones : Orbit refuse les surfaces qui réclament trop de place.
export function phoneHits(rects, scale) {
  return rects.filter((r) => r.width > 0 && r.height > 0).map((r) => {
    const x = Math.floor(r.left * scale);
    const y = Math.floor(r.top * scale);
    return { x, y, w: Math.ceil(r.right * scale) - x, h: Math.ceil(r.bottom * scale) - y };
  });
}

export function trackOverlayHits(publish) {
  let pointer = null;
  let pressed = false;
  let last = '';
  let queued = false;
  const refresh = () => {
    queued = false;
    const rects = Array.from(document.querySelectorAll('[data-phone-hit]'), (el) => el.getBoundingClientRect());
    const hits = phoneHits(rects, overlayScale(window));
    const hover = pressed || Boolean(pointer && rects.some((r) =>
      pointer.x >= r.left && pointer.x < r.right && pointer.y >= r.top && pointer.y < r.bottom));
    const signature = JSON.stringify([hits, hover]);
    if (signature === last) return;
    last = signature;
    publish({ hits, hover });
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    // Même si Chromium suspend le rendu de la vue transparente, Orbit
    // doit recevoir les zones pour pouvoir lui rendre la souris.
    setTimeout(refresh, 0);
  };
  const reset = () => {
    pointer = null;
    pressed = false;
    schedule();
  };
  const move = (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    pressed = Boolean(event.buttons & 1);
    schedule();
  };
  new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, attributes: true });
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) window.addEventListener(type, move, true);
  window.addEventListener('pointercancel', reset, true);
  window.addEventListener('blur', reset);
  document.addEventListener('mouseleave', reset);
  window.addEventListener('resize', schedule);
  // Le premier envoi peut précéder l'écoute d'Orbit. Réannoncer les zones
  // même si le téléphone et le curseur n'ont pas bougé depuis.
  const announce = () => {
    last = '';
    schedule();
  };
  document.addEventListener('visibilitychange', announce);
  window.addEventListener('pageshow', announce);
  setInterval(announce, 3000);
  schedule();
}
