import { videoSizer } from './videoSize.js';
// Surface flottante autonome : Orbit ne reçoit que les zones cliquables.
const mini = document.getElementById('mini');
const title = document.getElementById('title');
const collapseBtn = document.getElementById('collapse');
const pic = document.getElementById('pic');
const picToggle = document.getElementById('pictoggle');
const channel = new BroadcastChannel('onda-player');
const call = (action, payload = {}) => globalThis.orbit?.call('app', action, payload).catch(() => {});

let pos = null;
try { pos = JSON.parse(localStorage.getItem('onda-mini-position')); } catch { /* position par défaut */ }
let collapsed = false;
try { collapsed = localStorage.getItem('onda-mini-collapsed') === '1'; } catch { /* état par défaut */ }
// Image de la vidéo en cours : affichée par défaut, masquable.
let showPic = true;
try { showPic = localStorage.getItem('onda-mini-pic') !== '0'; } catch { /* état par défaut */ }
let lastVideo = null;

// L'image rejoue la vidéo SANS le son (le son reste dans Onda), recalée sur
// la position reçue d'Onda.
function syncPicture(v) {
  lastVideo = v || null;
  picToggle.hidden = !v;
  picToggle.setAttribute('aria-pressed', showPic ? 'true' : 'false');
  const wanted = Boolean(v && showPic && !collapsed && !mini.hidden);
  pic.hidden = !wanted;
  mini.classList.toggle('has-pic', wanted);
  if (!wanted) {
    if (pic.hasAttribute('src')) {
      pic.pause();
      pic.removeAttribute('src');
      pic.load();
    }
    return;
  }
  if (pic.getAttribute('src') !== v.src) pic.src = v.src;
  pic.playbackRate = Number(v.rate) || 1;
  if (Number.isFinite(v.time) && Math.abs(pic.currentTime - v.time) > 0.8) {
    try { pic.currentTime = v.time; } catch { /* pas encore chargée */ }
  }
  if (v.playing && pic.paused) pic.play().catch(() => {});
  else if (!v.playing && !pic.paused) pic.pause();
}

function applyCollapsed() {
  mini.classList.toggle('collapsed', collapsed);
  collapseBtn.textContent = collapsed ? '◂' : '▾';
  collapseBtn.title = collapsed ? 'Développer le lecteur' : 'Réduire le lecteur';
}

const pictureWidth = videoSizer(mini, 'onda-mini-width', () => {
  place();
  hits();
}, (active) => {
  pressed = active;
  hits();
});

function place() {
  mini.style.width = mini.classList.contains('has-pic') ? `${pictureWidth(320, true)}px` : '';
  const right = Number.isFinite(pos?.right) ? pos.right : 16;
  const bottom = Number.isFinite(pos?.bottom) ? pos.bottom : 16;
  mini.style.right = `${Math.max(0, Math.min(right, innerWidth - mini.offsetWidth))}px`;
  mini.style.bottom = `${Math.max(0, Math.min(bottom, innerHeight - mini.offsetHeight))}px`;
}

// Chromium zoome par origine : si la page Onda est zoomée (Ctrl+molette…),
// cette surface l'est aussi, et ses pixels ne sont plus ceux de la fenêtre
// d'Orbit, où les zones cliquables sont comparées au curseur. On ramène donc
// les zones aux pixels de la fenêtre. devicePixelRatio = échelle de l'écran ×
// zoom, exactement ; outerWidth (pixels de la fenêtre) / innerWidth donne le
// zoom à la bordure près, de quoi retrouver l'échelle de l'écran (un multiple
// de 0,25) puis le zoom exact.
function pageZoom() {
  const dpr = Number(window.devicePixelRatio) || 1;
  if (!(outerWidth > 0 && innerWidth > 0)) return 1;
  const rough = outerWidth / innerWidth;
  const screenScale = Math.max(1, Math.round((dpr / rough) * 4) / 4);
  const zoom = dpr / screenScale;
  return Number.isFinite(zoom) && zoom > 0.2 && zoom < 5 && Math.abs(zoom - 1) > 0.01 ? zoom : 1;
}

let hover = false;
let pressed = false;
let last = '';
function hits() {
  const r = mini.getBoundingClientRect();
  const z = pageZoom();
  const zones = mini.hidden ? [] : [{ x: r.left * z, y: r.top * z, w: r.width * z, h: r.height * z }];
  const sig = JSON.stringify([zones, hover || pressed]);
  if (sig !== last) {
    last = sig;
    call('overlayHits', { hits: zones, hover: hover || pressed });
  }
}

channel.onmessage = ({ data }) => {
  if (data?.type !== 'state') return;
  mini.hidden = !data.item || data.visible;
  title.textContent = data.item?.title || '';
  document.getElementById('toggle').textContent = data.item?.playing ? '❚❚' : '▶';
  applyCollapsed();
  syncPicture(data.video);
  place();
  hits();
};

for (const action of ['toggle', 'next', 'stop']) {
  document.getElementById(action).onclick = () => channel.postMessage({ type: action });
}
document.getElementById('open').onclick = () => call('open');
picToggle.onclick = () => {
  showPic = !showPic;
  try { localStorage.setItem('onda-mini-pic', showPic ? '1' : '0'); } catch { /* ignore */ }
  syncPicture(lastVideo);
  place();
  hits();
};
collapseBtn.onclick = () => {
  collapsed = !collapsed;
  try { localStorage.setItem('onda-mini-collapsed', collapsed ? '1' : '0'); } catch { /* ignore */ }
  applyCollapsed();
  syncPicture(lastVideo);
  place();
  hits();
};

let drag = null;
mini.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  const r = mini.getBoundingClientRect();
  drag = { x: e.clientX - r.left, y: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false, onPic: e.target === pic };
  pressed = true;
  mini.setPointerCapture(e.pointerId);
  mini.classList.add('dragging');
  e.preventDefault();
  hits();
});

mini.addEventListener('pointermove', (e) => {
  if (!drag) return;
  // Un tremblement de quelques pixels reste un clic.
  if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 4) return;
  drag.moved = true;
  const left = Math.max(0, Math.min(e.clientX - drag.x, Math.max(0, innerWidth - mini.offsetWidth)));
  const top = Math.max(0, Math.min(e.clientY - drag.y, Math.max(0, innerHeight - mini.offsetHeight)));
  pos = {
    right: Math.round(innerWidth - left - mini.offsetWidth),
    bottom: Math.round(innerHeight - top - mini.offsetHeight),
  };
  place();
  hits();
});

function end(e) {
  if (!drag) return;
  const { moved, onPic } = drag;
  drag = null;
  // Simple clic sur l'image (sans la déplacer) : on ouvre Onda.
  if (e.type === 'pointerup' && !moved && onPic) call('open');
  pressed = false;
  mini.classList.remove('dragging');
  try { mini.releasePointerCapture(e.pointerId); } catch { /* déjà relâché */ }
  if (moved && pos) {
    try { localStorage.setItem('onda-mini-position', JSON.stringify(pos)); } catch { /* ignore */ }
  }
  hits();
}
mini.addEventListener('pointerup', end);
mini.addEventListener('pointercancel', end);
mini.addEventListener('lostpointercapture', end);

mini.addEventListener('dblclick', (e) => {
  if (e.target.closest('button')) return;
  pos = null;
  try { localStorage.removeItem('onda-mini-position'); } catch { /* ignore */ }
  place();
  hits();
});

window.addEventListener('mousemove', (e) => {
  const r = mini.getBoundingClientRect();
  hover = !mini.hidden && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  hits();
}, true);

window.addEventListener('resize', () => { place(); hits(); });
setInterval(hits, 400);
applyCollapsed();
call('hello');
channel.postMessage({ type: 'sync' });
