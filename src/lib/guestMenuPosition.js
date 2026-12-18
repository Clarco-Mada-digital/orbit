// Electron donne le point dans la page en pixels indépendants du périphérique.
// Le zoom de la page est déjà inclus. Seul le zoom de l'interface intervient.
export function guestMenuAnchor({ x, y, hostZoom = 1 }, rect) {
  return { left: rect.left + x / hostZoom, top: rect.top + y / hostZoom };
}

export function fitGuestMenu(anchor, width, height, viewport, margin) {
  const { left, top } = anchor;
  return {
    left: Math.max(margin, left + width + margin > viewport.innerWidth ? left - width : left),
    top: Math.max(margin, Math.min(top, viewport.innerHeight - height - margin)),
  };
}
