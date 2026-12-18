// Même geste pour les deux vidéos. La surface flottante doit rester sous
// le seuil de 60 % de la fenêtre imposé par Orbit aux zones cliquables.
export function videoWidth(preferred, width, height, floating = false) {
  const controls = floating ? 42 : 0;
  const ratio = 9 / 16;
  const maxArea = width * height * 0.56;
  const areaWidth = (Math.sqrt(controls ** 2 + 4 * ratio * maxArea) - controls) / (2 * ratio);
  const max = Math.min(width - 4, (height - controls - 4) / ratio, floating ? areaWidth : Infinity);
  return Math.max(1, Math.floor(Math.min(max, Math.max(floating ? 240 : 200, preferred))));
}

export function videoSizer(container, key, redraw, onPress = () => {}) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'video-size';
  handle.title = 'Glisser pour redimensionner · Double-clic pour réinitialiser';
  handle.setAttribute('aria-label', 'Taille de la vidéo');
  handle.setAttribute('role', 'slider');
  container.append(handle);
  let preferred = 0;
  try { preferred = Number(localStorage.getItem(key)) || 0; } catch { /* stockage indisponible */ }
  let drag = null;

  function save() {
    try { localStorage.setItem(key, String(preferred)); } catch { /* préférence pour cette session */ }
  }
  function resize(width) {
    preferred = width;
    redraw();
    // Repartir de la taille visible à la prochaine frappe, même en butée.
    if (width) preferred = container.offsetWidth;
  }
  handle.onpointerdown = (event) => {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width: container.offsetWidth };
    handle.setPointerCapture(event.pointerId);
    onPress(true);
    event.preventDefault();
  };
  handle.onpointermove = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = drag.x - event.clientX;
    const dy = (drag.y - event.clientY) * 16 / 9;
    resize(Math.max(1, drag.width + (Math.abs(dx) >= Math.abs(dy) ? dx : dy)));
  };
  function finish(event) {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    onPress(false);
    save();
  }
  handle.onlostpointercapture = handle.onpointerup = handle.onpointercancel = finish;
  handle.ondblclick = () => { resize(0); save(); };
  handle.onkeydown = (event) => {
    const step = event.shiftKey ? 80 : 24;
    const sizes = {
      ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step,
      Home: -Infinity, End: Infinity,
    };
    if (event.key === 'Enter' || event.key === ' ') resize(0);
    else if (Object.hasOwn(sizes, event.key)) resize(container.offsetWidth + sizes[event.key]);
    else return;
    event.preventDefault();
    event.stopPropagation();
    save();
  };
  return (fallback, floating = false) => {
    const fit = (value) => videoWidth(value, innerWidth, innerHeight, floating);
    const width = fit(preferred || fallback);
    handle.setAttribute('aria-valuemin', fit(0));
    handle.setAttribute('aria-valuemax', fit(Infinity));
    handle.setAttribute('aria-valuenow', width);
    handle.setAttribute('aria-valuetext', `${width} pixels`);
    return width;
  };
}
