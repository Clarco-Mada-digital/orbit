// Surface flottante autonome : Orbit ne reçoit que les zones cliquables.
const mini = document.getElementById('mini');
const title = document.getElementById('title');
const channel = new BroadcastChannel('onda-player');
const call = (action, payload = {}) => globalThis.orbit?.call('app', action, payload).catch(() => {});
let pos = null;
try { pos = JSON.parse(localStorage.getItem('onda-mini-position')); } catch { /* position par défaut */ }
function place() {
  if (!pos || !Number.isFinite(pos.right) || !Number.isFinite(pos.bottom)) {
    mini.style.right = '16px'; mini.style.bottom = '16px'; return;
  }
  mini.style.right = `${Math.max(0, Math.min(pos.right, innerWidth - mini.offsetWidth))}px`;
  mini.style.bottom = `${Math.max(0, Math.min(pos.bottom, innerHeight - mini.offsetHeight))}px`;
}
let hover = false, pressed = false, last = '';
function hits() {
  const r = mini.getBoundingClientRect();
  const zones = mini.hidden ? [] : [{ x: r.left, y: r.top, w: r.width, h: r.height }];
  const sig = JSON.stringify([zones, hover || pressed]);
  if (sig !== last) { last = sig; call('overlayHits', { hits: zones, hover: hover || pressed }); }
}
channel.onmessage = ({ data }) => {
  if (data?.type !== 'state') return;
  mini.hidden = !data.item || data.visible;
  title.textContent = data.item?.title || '';
  document.getElementById('toggle').textContent = data.item?.playing ? '❚❚' : '▶';
  place(); hits();
};
for (const action of ['toggle', 'next', 'stop']) document.getElementById(action).onclick = () => channel.postMessage({ type: action });
document.getElementById('open').onclick = () => call('open');
let drag = null;
mini.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  const r = mini.getBoundingClientRect(); drag = { x: e.clientX - r.left, y: e.clientY - r.top };
  pressed = true; mini.setPointerCapture(e.pointerId); mini.classList.add('dragging'); hits();
});
mini.addEventListener('pointermove', (e) => {
  if (!drag) return;
  pos = { right: innerWidth - Math.max(0, Math.min(e.clientX - drag.x, innerWidth - mini.offsetWidth)) - mini.offsetWidth, bottom: innerHeight - Math.max(0, Math.min(e.clientY - drag.y, innerHeight - mini.offsetHeight)) - mini.offsetHeight };
  place(); hits();
});
function end() { if (!drag) return; drag = null; pressed = false; mini.classList.remove('dragging'); localStorage.setItem('onda-mini-position', JSON.stringify(pos)); hits(); }
mini.addEventListener('pointerup', end); mini.addEventListener('pointercancel', end);
mini.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; pos = null; localStorage.removeItem('onda-mini-position'); place(); hits(); });
window.addEventListener('mousemove', (e) => { const r = mini.getBoundingClientRect(); hover = !mini.hidden && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; hits(); }, true);
window.addEventListener('resize', () => { place(); hits(); });
setInterval(hits, 400);
call('hello'); channel.postMessage({ type: 'sync' });
