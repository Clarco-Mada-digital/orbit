// ---------------------------------------------------------------------------
// Onda — la Semaine en calendrier. Une grille heure par heure sur 7 jours, où
// l'on agit directement sur les passages :
//   • glisser un passage : autre heure, autre jour (ce passage seulement,
//     chaque même jour de la semaine, ou tous les jours à cette heure) ;
//   • tirer son bord bas : la durée de l'émission ;
//   • cliquer : le détail, écouter, préparer, retirer ce passage, ou le
//     déplacer au clavier (date et heure) ;
//   • cliquer ou tirer dans une case vide : une nouvelle émission à ce moment.
// Chaque changement s'annule d'un clic. La règle de l'émission n'est modifiée
// que si on le choisit : par défaut, seul le passage touché bouge.
// ---------------------------------------------------------------------------
import { state } from './store.js';
import * as L from './lib.js';
import * as engine from './engine.js';
import * as player from './player.js';
import { h, icon, toast } from './ui.js';

const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const ZOOMS = [36, 52, 76]; // pixels par heure
const SNAP = 15; // minutes ; Maj : 5
const STATUS = {
  ready: ['ok', 'Prêt'], ok: ['info', 'Trouvé'], fallback: ['violet', 'Remplacement'], later: ['', 'Le jour même'],
  live: ['live', 'Direct'], missing: ['warn', 'Manque'], error: ['warn', 'Erreur'],
};
const pref = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(`onda.cal.${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
};
const keep = (key, value) => {
  try {
    localStorage.setItem(`onda.cal.${key}`, JSON.stringify(value));
  } catch {
    /* mémoire de l'interface seulement */
  }
};

const ui = {
  offset: 0, // jours depuis aujourd'hui
  zoom: pref('zoom', 1),
  bands: pref('bands', true),
  scroll: null, // null : se placer sur la première émission
  pop: null, // { type: 'occ' | 'move' | 'new', … }
  drag: null,
  undo: null, // { label, restore }
};
let ctx = null; // { render, openEditor, go, showCover }

// Pendant un glisser, ou quand on écrit dans une bulle, un nouveau rendu
// arracherait l'élément des doigts : l'app attend.
export const isBusy = () => Boolean(ui.drag) || Boolean(document.activeElement?.closest?.('.cal-pop'));

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.pop && ctx) {
    ui.pop = null;
    ctx.render();
  }
});

const pxm = () => ZOOMS[ui.zoom] / 60;
const dayStart = (i) => {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + ui.offset + i);
};
const minutesOf = (at) => {
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes();
};
// Nombre de jours entre deux minuits (arrondi : les changements d'heure ne décalent rien).
const midnight = (at) => {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const daysFrom = (fromAt, at) => Math.round((midnight(at) - midnight(fromAt)) / L.DAY_MS);
const atOf = (dayIndex, minutes) => dayStart(dayIndex).getTime() + minutes * 60000;
const hhmm = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`;
const dateLabel = (at, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(at).toLocaleDateString('fr-FR', opts);
const durLabel = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `${m} min`);

function statusOf(o, show) {
  if (show.id === L.MATINALE_ID) return { status: 'ok', titles: ['Météo + tes émissions'] };
  if (show.source.kind === 'stream') return { status: 'live', titles: [show.record ? 'Enregistrement du direct' : 'En direct'] };
  const ready = state.episodes.filter((e) => (e.occ === o.key || e.alsoOcc?.includes(o.key)) && e.status === 'ready');
  if (ready.length) return { status: 'ready', titles: ready.map((e) => e.title) };
  const row = state.week?.rows?.[o.key];
  if (row) return row;
  const check = state.checks[o.key];
  if (check) return { ...check, status: check.status === 'ok' && check.fallback ? 'fallback' : check.status };
  return null;
}

// ── Changements, et leur annulation ──────────────────────────────────────────
function applyShow(prev, next, label, data = null) {
  if (!next) return;
  if (data) engine.moveOccurrenceData(data.from, data.to);
  const res = engine.saveShow(next);
  if (!res.ok) {
    toast(res.error);
    return;
  }
  ui.undo = {
    label,
    restore: () => {
      if (data) engine.moveOccurrenceData(data.to, data.from);
      engine.saveShow(prev);
    },
  };
}

function moveTo(show, fromAt, toAt, scope) {
  if (show.id === L.MATINALE_ID) {
    const m = state.settings.matinale;
    const prev = { ...m };
    engine.saveSettings({ matinale: { ...m, at: L.stampOf(toAt).slice(11) } });
    ui.undo = { label: `Ma matinale passe à ${L.hm(toAt)}`, restore: () => engine.saveSettings({ matinale: prev }) };
    return;
  }
  const next = L.moveOccurrence(show, fromAt, toAt, scope);
  const where = scope === 'one' ? `${dateLabel(toAt)} à ${L.hm(toAt)}` : scope === 'weekday' ? `chaque ${DAY_NAMES[new Date(toAt).getDay()]} à ${L.hm(toAt)}` : `tous les jours à ${L.hm(toAt)}`;
  applyShow(show, next, `« ${show.name} » : ${where}`, { from: L.occurrenceKey(show.id, fromAt), to: L.occurrenceKey(show.id, toAt) });
}

// Après un glisser ou le formulaire « Déplacer » : appliquer, ou demander la portée.
function proposeMove(show, fromAt, toAt, dayIndex) {
  if (fromAt === toAt) return;
  if (toAt <= Date.now()) {
    toast('Pas dans le passé.');
    return;
  }
  if (show.id === L.MATINALE_ID) {
    if (L.ymd(new Date(fromAt)) !== L.ymd(new Date(toAt))) {
      toast('Ma matinale : ses jours se règlent dans Réglages. Ici, seule l’heure change.');
      return;
    }
    moveTo(show, fromAt, toAt, 'all');
    return;
  }
  const scopes = L.moveScopes(show, fromAt, toAt);
  if (scopes.length === 1) moveTo(show, fromAt, toAt, 'one');
  else ui.pop = { type: 'move', showId: show.id, fromAt, toAt, scopes, day: dayIndex };
}

// ── Vue ──────────────────────────────────────────────────────────────────────
export function calendarView(context) {
  ctx = context;
  const now = Date.now();
  const from = dayStart(0).getTime();
  const to = dayStart(7).getTime();
  const all = engine.allShows();
  const occs = L.upcoming(all, from, to);
  const shows = Object.fromEntries(all.map((s) => [s.id, s]));
  const hourPx = ZOOMS[ui.zoom];
  const cols = Array.from({ length: 7 }, (_, i) => ({ i, date: dayStart(i), items: [] }));
  for (const o of occs) {
    const col = cols[daysFrom(from, o.at)];
    const show = shows[o.showId];
    if (!col || !show) continue;
    const start = minutesOf(o.at);
    const dur = show.duration || 30;
    col.items.push({ o, show, start, end: Math.min(1440, start + dur), dur, st: statusOf(o, show) });
  }

  const scroller = h('div', {
    class: 'cal-scroll',
    onscroll: (e) => { ui.scroll = e.currentTarget.scrollTop; },
  });
  // Placement après l'insertion (avant l'affichage) : pas de saut visible.
  queueMicrotask(() => {
    if (!scroller.isConnected) return;
    if (ui.scroll == null) {
      const firsts = cols.flatMap((c) => c.items.map((x) => x.start));
      const nowMin = ui.offset === 0 ? minutesOf(now) : 8 * 60;
      const target = Math.min(nowMin, ...(firsts.length ? firsts : [nowMin]));
      ui.scroll = Math.max(0, (target / 60 - 1) * hourPx);
    }
    scroller.scrollTop = ui.scroll;
    // Une bulle qui vient de s'ouvrir hors de vue y est ramenée (une fois).
    const pop = scroller.querySelector('.cal-pop');
    if (pop && ui.popSeen !== ui.pop) {
      ui.popSeen = ui.pop;
      pop.scrollIntoView({ block: 'nearest' });
      ui.scroll = scroller.scrollTop;
    }
  });

  scroller.append(
    h('div', { class: 'cal-head', style: { gridTemplateColumns: `52px repeat(7, minmax(92px, 1fr))` } },
      h('div', { class: 'cal-gutter' }),
      cols.map((c) => {
        const missing = c.items.filter((x) => x.st?.status === 'missing').length;
        const isToday = L.ymd(c.date) === L.ymd(new Date(now));
        return h('div', { class: `cal-day ${isToday ? 'today' : ''} ${c.date.getDay() === 0 || c.date.getDay() === 6 ? 'we' : ''}` },
          h('span', { class: 'wd' }, dateLabel(c.date, { weekday: 'short' }).replace('.', '')),
          h('b', {}, c.date.getDate()),
          c.items.length ? h('small', { class: 'muted' }, `${c.items.length}`) : null,
          missing ? h('span', { class: 'cal-warn', title: `${missing} passage(s) sans épisode trouvé` }, icon('alert')) : null);
      })),
    h('div', { class: 'cal-body', style: { gridTemplateColumns: `52px repeat(7, minmax(92px, 1fr))`, '--hour': `${hourPx}px` } },
      h('div', { class: 'cal-hours' }, Array.from({ length: 24 }, (_, hr) => h('span', { style: { top: `${hr * hourPx}px` } }, hr ? `${String(hr).padStart(2, '0')}:00` : ''))),
      cols.map((c) => dayColumn(c, now)),
    ),
  );

  return h('div', { class: 'cal' },
    toolbar(),
    ui.undo ? h('div', { class: 'cal-undo', role: 'status' }, icon('check'), h('span', { class: 'grow ellipsis' }, ui.undo.label),
      h('button', { class: 'btn sm', onclick: () => { ui.undo.restore(); ui.undo = null; ctx.render(); } }, 'Annuler'),
      h('button', { class: 'icon-btn', title: 'Fermer', onclick: () => { ui.undo = null; ctx.render(); } }, icon('x'))) : null,
    scroller,
    h('p', { class: 'small muted cal-tip' }, 'Glisse un passage pour changer son jour ou son heure (Maj : par 5 min), tire son bord bas pour sa durée, clique dans une case vide pour créer une émission.'),
  );
}

function toolbar() {
  const a = dayStart(0);
  const b = dayStart(6);
  const range = a.getMonth() === b.getMonth()
    ? `${a.getDate()} – ${b.getDate()} ${b.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`
    : `${dateLabel(a, { day: 'numeric', month: 'short' })} – ${dateLabel(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const shift = (d) => { ui.offset = d === 0 ? 0 : ui.offset + d; ui.pop = null; ui.scroll = null; ctx.render(); };
  const hasRot = state.settings.antenna.rotations.length > 0;
  return h('div', { class: 'cal-bar' },
    h('div', { class: 'seg' },
      h('button', { title: 'Semaine précédente', onclick: () => shift(-7) }, '‹'),
      h('button', { class: ui.offset === 0 ? 'on' : '', onclick: () => shift(0) }, 'Aujourd’hui'),
      h('button', { title: 'Semaine suivante', onclick: () => shift(7) }, '›')),
    h('b', { class: 'cal-range' }, range),
    h('span', { class: 'grow' }),
    h('div', { class: 'legend cal-legend' },
      [['ok', 'var(--ok)'], ['trouvé', 'rgb(var(--accent-primary))'], ['remplacement', 'var(--violet)'], ['manque', 'var(--warn)'], ['direct', 'var(--live)']]
        .map(([l, c]) => h('span', {}, h('i', { class: 'dot', style: { background: c } }), l === 'ok' ? 'prêt' : l))),
    hasRot ? h('label', { class: 'switch-line small', title: 'Les plages de tes rotations d’antenne, en fond' },
      h('input', { type: 'checkbox', class: 'switch', checked: ui.bands, onchange: (e) => { ui.bands = e.target.checked; keep('bands', ui.bands); ctx.render(); } }), 'Antenne') : null,
    h('div', { class: 'seg', title: 'Zoom' },
      h('button', { disabled: ui.zoom === 0, onclick: () => { ui.scroll = ui.scroll == null ? null : (ui.scroll / ZOOMS[ui.zoom]) * ZOOMS[ui.zoom - 1]; ui.zoom -= 1; keep('zoom', ui.zoom); ctx.render(); } }, '−'),
      h('button', { disabled: ui.zoom === ZOOMS.length - 1, onclick: () => { ui.scroll = ui.scroll == null ? null : (ui.scroll / ZOOMS[ui.zoom]) * ZOOMS[ui.zoom + 1]; ui.zoom += 1; keep('zoom', ui.zoom); ctx.render(); } }, '+')),
  );
}

// Les plages des rotations, en fond : on voit d'un coup d'œil ce que
// l'antenne joue autour des émissions.
function bandsOf(date) {
  const a = state.settings.antenna;
  if (!ui.bands || !a.rotations.length) return [];
  const out = [];
  for (let m = 0; m < 1440; m += 30) {
    const rot = L.activeRotation(a, new Date(date.getTime() + m * 60000 + 60000));
    const last = out.at(-1);
    if (last && last.rot?.id === rot?.id) last.end = m + 30;
    else out.push({ rot, start: m, end: m + 30 });
  }
  return out.filter((b) => b.rot);
}

function dayColumn(c, now) {
  const p = pxm();
  const isToday = L.ymd(c.date) === L.ymd(new Date(now));
  const col = h('div', {
    class: `cal-col ${isToday ? 'today' : ''}`,
    'data-day': c.i,
    style: { height: `${24 * ZOOMS[ui.zoom]}px` },
    onpointerdown: (e) => startCreate(e, c, col),
  },
  bandsOf(c.date).map((b) => h('div', { class: 'cal-band', vars: { '--c': b.rot.color }, style: { top: `${b.start * p}px`, height: `${(b.end - b.start) * p}px` }, title: `Antenne : ${b.rot.name}` },
    (b.end - b.start) * p > 28 ? h('span', {}, b.rot.name) : null)),
  L.layoutLanes(c.items).map((x) => eventBlock(x, c, now)),
  movePreview(c),
  isToday ? h('div', { class: 'cal-now', style: { top: `${minutesOf(now) * p}px` } }) : null,
  ui.pop && ui.pop.day === c.i ? popover(ui.pop, c, now) : null);
  return col;
}

function eventBlock(x, c, now) {
  const p = pxm();
  const { o, show, st } = x;
  const future = o.at > now;
  const pending = ui.pop?.type === 'move' && ui.pop.showId === show.id && ui.pop.fromAt === o.at;
  const [cls] = STATUS[st?.status] || ['', ''];
  const height = Math.max(20, (x.end - x.start) * p - 2);
  const el = h('div', {
    class: `ev ${future ? 'movable' : 'past'} ${cls ? `st-${cls}` : ''} ${height < 34 ? 'tight' : ''} ${pending ? 'pending' : ''} ${ui.pop?.type === 'occ' && ui.pop.key === o.key ? 'sel' : ''}`,
    tabindex: 0,
    role: 'button',
    'aria-label': `${show.name}, ${dateLabel(o.at, { weekday: 'long', day: 'numeric', month: 'long' })} à ${L.hm(o.at)}`,
    title: `${show.name}\n${L.hm(o.at)} – ${hhmm(x.end)}${st?.titles?.length ? `\n${st.titles[0]}` : ''}`,
    vars: { '--c': show.color },
    style: {
      top: `${x.start * p}px`,
      height: `${height}px`,
      // Chevauchements : côte à côte. Un bloc étroit ne garde que le nom
      // (voir la requête de conteneur .ev dans styles.css).
      left: `calc(${(x.lane / x.lanes) * 100}% + 2px)`,
      width: `calc(${100 / x.lanes}% - 4px)`,
    },
    onpointerdown: (e) => startMove(e, x, c, el),
    onkeydown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        ui.pop = { type: 'occ', key: o.key, day: c.i };
        ctx.render();
      }
    },
  },
  h('div', { class: 'ev-time' }, h('i', { class: 'ev-dot' }), `${L.hm(o.at)}${height >= 34 ? ` – ${hhmm(x.end)}` : ''}`),
  h('div', { class: 'ev-name ellipsis' }, show.name),
  height >= 52 && st?.titles?.length ? h('div', { class: 'ev-sub ellipsis' }, st.titles[0]) : null,
  future && show.id !== L.MATINALE_ID ? h('div', { class: 'ev-grip', title: 'Tirer pour changer la durée', onpointerdown: (e) => startResize(e, x, el) }) : null);
  return el;
}

// Pendant le choix de portée, le passage se montre déjà à sa nouvelle place.
function movePreview(c) {
  const pop = ui.pop;
  if (pop?.type !== 'move' || pop.day !== c.i) return null;
  const show = engine.showById(pop.showId);
  if (!show) return null;
  const p = pxm();
  const start = minutesOf(pop.toAt);
  const dur = show.duration || 30;
  return h('div', { class: 'ev preview', vars: { '--c': show.color }, style: { top: `${start * p}px`, height: `${Math.max(20, Math.min(1440 - start, dur) * p - 2)}px`, left: '2px', width: 'calc(100% - 4px)' } },
    h('div', { class: 'ev-time' }, `${L.hm(pop.toAt)} – ${hhmm(start + dur)}`),
    h('div', { class: 'ev-name ellipsis' }, show.name));
}

// ── Glisser un passage ───────────────────────────────────────────────────────
function columnsRects(el) {
  return [...el.closest('.cal-body').querySelectorAll('.cal-col')].map((col) => ({ col, rect: col.getBoundingClientRect() }));
}

function startMove(e, x, c, el) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const future = x.o.at > Date.now();
  const p = pxm();
  const cols = columnsRects(el);
  const drag = { x0: e.clientX, y0: e.clientY, moved: false, day: c.i, min: x.start };
  ui.drag = drag;
  el.setPointerCapture(e.pointerId);
  const label = el.querySelector('.ev-time');
  const move = (ev) => {
    if (!future) return;
    const dx = ev.clientX - drag.x0;
    const dy = ev.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      el.classList.add('dragging');
      // L'original reste en filigrane, pour voir d'où l'on part.
      const ghost = el.cloneNode(true);
      ghost.classList.add('ghost');
      ghost.classList.remove('dragging');
      el.parentNode.insertBefore(ghost, el);
      el.style.left = '2px';
      el.style.width = 'calc(100% - 4px)';
    }
    const hit = cols.find(({ rect }) => ev.clientX >= rect.left && ev.clientX < rect.right) || (ev.clientX < cols[0].rect.left ? cols[0] : cols.at(-1));
    const snap = ev.shiftKey ? 5 : SNAP;
    const raw = x.start + dy / p;
    drag.min = Math.max(0, Math.min(1440 - snap, Math.round(raw / snap) * snap));
    drag.day = Number(hit.col.dataset.day);
    if (el.parentNode !== hit.col) hit.col.append(el);
    el.style.top = `${drag.min * p}px`;
    label.lastChild.textContent = `${hhmm(drag.min)} – ${hhmm(drag.min + x.dur)}`;
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    ui.drag = null;
    if (!drag.moved) ui.pop = ui.pop?.type === 'occ' && ui.pop.key === x.o.key ? null : { type: 'occ', key: x.o.key, day: c.i };
    else proposeMove(x.show, x.o.at, atOf(drag.day, drag.min), drag.day);
    ctx.render();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

// ── Tirer le bord bas : la durée ─────────────────────────────────────────────
function startResize(e, x, el) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const p = pxm();
  const grip = e.currentTarget;
  const drag = { y0: e.clientY, dur: x.dur };
  ui.drag = drag;
  grip.setPointerCapture(e.pointerId);
  el.classList.add('resizing');
  const label = el.querySelector('.ev-time');
  const move = (ev) => {
    drag.dur = L.snapDuration(x.dur + (ev.clientY - drag.y0) / p);
    el.style.height = `${Math.max(20, Math.min(1440 - x.start, drag.dur) * p - 2)}px`;
    label.lastChild.textContent = `${L.hm(x.o.at)} – ${hhmm(x.start + drag.dur)} · ${durLabel(drag.dur)}`;
  };
  const up = () => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    grip.removeEventListener('pointercancel', up);
    ui.drag = null;
    if (drag.dur !== x.dur) applyShow(x.show, { ...x.show, duration: drag.dur }, `« ${x.show.name} » dure maintenant ${durLabel(drag.dur)} (tous ses passages)`);
    ctx.render();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', up);
}

// ── Case vide : créer ────────────────────────────────────────────────────────
function startCreate(e, c, col) {
  if (e.button !== 0 || e.target.closest('.ev, .cal-pop')) return;
  if (ui.pop) {
    ui.pop = null;
    ctx.render();
    return;
  }
  const p = pxm();
  const top = col.getBoundingClientRect().top;
  const at = (y) => Math.max(0, Math.min(1440, Math.round((y - top) / p / SNAP) * SNAP));
  const startMin = Math.floor((e.clientY - top) / p / SNAP) * SNAP;
  const drag = { start: startMin, end: startMin + 30, moved: false };
  ui.drag = drag;
  col.setPointerCapture(e.pointerId);
  const sel = h('div', { class: 'cal-sel' });
  const paint = () => {
    const a = Math.min(drag.start, drag.end);
    const b = Math.max(drag.start, drag.end);
    sel.style.top = `${a * p}px`;
    sel.style.height = `${(b - a) * p}px`;
    sel.textContent = `${hhmm(a)} – ${hhmm(b)}`;
  };
  paint();
  col.append(sel);
  const move = (ev) => {
    const end = at(ev.clientY);
    if (Math.abs(end - drag.start) >= SNAP) {
      drag.moved = true;
      drag.end = end === drag.start ? end + SNAP : end;
      paint();
    }
  };
  const up = () => {
    col.removeEventListener('pointermove', move);
    col.removeEventListener('pointerup', up);
    col.removeEventListener('pointercancel', up);
    ui.drag = null;
    const a = Math.min(drag.start, drag.end);
    const dur = Math.max(SNAP, Math.abs(drag.end - drag.start));
    if (atOf(c.i, a) <= Date.now()) {
      toast('Choisis un moment à venir.');
      ctx.render();
      return;
    }
    ui.pop = { type: 'new', day: c.i, start: a, dur };
    ctx.render();
  };
  col.addEventListener('pointermove', move);
  col.addEventListener('pointerup', up);
  col.addEventListener('pointercancel', up);
}

// ── Bulles ───────────────────────────────────────────────────────────────────
function popover(pop, c, now) {
  const p = pxm();
  const close = () => { ui.pop = null; ctx.render(); };
  let top = 0;
  let body = null;
  if (pop.type === 'new') {
    top = (pop.start + pop.dur) * p + 6;
    const at = atOf(c.i, pop.start);
    const time = hhmm(pop.start);
    const dow = new Date(at).getDay();
    const create = (schedule) => { ui.pop = null; ctx.openEditor(null, '', 'show', null, { returnTo: 'week', schedule, duration: pop.dur }); };
    body = [
      h('b', {}, 'Nouvelle émission'),
      h('p', { class: 'small muted' }, `${dateLabel(at, { weekday: 'long', day: 'numeric', month: 'long' })}, ${time} – ${hhmm(pop.start + pop.dur)} (${durLabel(pop.dur)})`),
      h('div', { class: 'cal-pop-acts' },
        h('button', { class: 'btn sm primary', onclick: () => create({ days: [dow], times: [time] }) }, icon('calendar'), `Chaque ${DAY_NAMES[dow]}`),
        h('button', { class: 'btn sm', onclick: () => create({ days: [1, 2, 3, 4, 5], times: [time] }) }, 'Lun–Ven'),
        h('button', { class: 'btn sm', onclick: () => create({ once: [L.stampOf(at)] }) }, 'Une seule fois')),
    ];
  } else if (pop.type === 'move') {
    const show = engine.showById(pop.showId);
    if (!show) return null;
    top = minutesOf(pop.toAt) * p + (show.duration || 30) * p + 6;
    const fromDow = new Date(pop.fromAt).getDay();
    const toDow = new Date(pop.toAt).getDay();
    const choose = (scope) => { ui.pop = null; moveTo(show, pop.fromAt, pop.toAt, scope); ctx.render(); };
    body = [
      h('b', {}, `Déplacer « ${show.name} »`),
      h('p', { class: 'small muted' }, `${dateLabel(pop.fromAt)} ${L.hm(pop.fromAt)} → ${dateLabel(pop.toAt)} ${L.hm(pop.toAt)}`),
      h('div', { class: 'cal-pop-col' },
        h('button', { class: 'btn sm primary', onclick: () => choose('one') }, 'Ce passage seulement'),
        pop.scopes.includes('weekday') ? h('button', { class: 'btn sm', onclick: () => choose('weekday') },
          fromDow === toDow ? `Tous les ${DAY_NAMES[fromDow]}s à ${L.hm(pop.toAt)}` : `Chaque ${DAY_NAMES[fromDow]} ${L.hm(pop.fromAt)} → ${DAY_NAMES[toDow]} ${L.hm(pop.toAt)}`) : null,
        pop.scopes.includes('all') ? h('button', { class: 'btn sm', onclick: () => choose('all') }, `Tous les jours : ${L.hm(pop.fromAt)} → ${L.hm(pop.toAt)}`) : null,
        h('button', { class: 'btn sm ghost', onclick: close }, 'Annuler')),
    ];
  } else if (pop.type === 'occ') {
    const x = c.items.find((it) => it.o.key === pop.key);
    if (!x) return null;
    const { o, show, st } = x;
    top = x.end * p + 6;
    const [cls, label] = STATUS[st?.status] || ['', ''];
    const future = o.at > now;
    const matinale = show.id === L.MATINALE_ID;
    let dateIn;
    let timeIn;
    const doMove = () => {
      if (!dateIn.value || !timeIn.value) return;
      const target = new Date(`${dateIn.value}T${timeIn.value}`).getTime();
      // La semaine affichée suit le passage, pour que la bulle reste à côté.
      const abs = daysFrom(Date.now(), target);
      if (abs < ui.offset || abs >= ui.offset + 7) ui.offset = Math.floor(abs / 7) * 7;
      ui.pop = null;
      proposeMove(show, o.at, target, abs - ui.offset);
      ctx.render();
    };
    const skip = () => {
      const next = L.skipOccurrence(show, o.at);
      ui.pop = null;
      if (next) applyShow(show, next, `« ${show.name} » ne passera pas ${dateLabel(o.at)} à ${L.hm(o.at)}`);
      else if (window.confirm(`C’était le dernier passage de « ${show.name} ». Supprimer l’émission ?`)) engine.deleteShow(show.id);
      ctx.render();
    };
    body = [
      h('div', { class: 'row' }, ctx.showCover(show, 38), h('div', { class: 'grow', style: { minWidth: 0 } },
        h('b', { class: 'ellipsis', style: { display: 'block' } }, show.name),
        h('div', { class: 'small muted' }, `${dateLabel(o.at, { weekday: 'long', day: 'numeric', month: 'long' })} · ${L.hm(o.at)} – ${hhmm(x.end)}`)),
      h('button', { class: 'icon-btn', title: 'Fermer', onclick: close }, icon('x'))),
      label ? h('div', { class: 'cal-pop-st' }, h('span', { class: `badge ${cls}` }, label), h('span', { class: 'small muted' }, st.titles?.length ? st.titles.slice(0, 3).join(' · ') : st.reason || '')) : null,
      h('div', { class: 'small muted' }, matinale ? 'Ma matinale' : L.scheduleSummary(show)),
      future ? h('div', { class: 'cal-pop-move' },
        (dateIn = h('input', { class: 'input', type: 'date', value: L.ymd(new Date(o.at)), 'aria-label': 'Date', disabled: matinale })),
        (timeIn = h('input', { class: 'input', type: 'time', value: L.stampOf(o.at).slice(11), 'aria-label': 'Heure', onkeydown: (e) => e.key === 'Enter' && doMove() })),
        h('button', { class: 'btn sm', onclick: doMove }, 'Déplacer')) : null,
      h('div', { class: 'cal-pop-acts' },
        h('button', { class: 'btn sm', onclick: () => { ui.pop = null; player.playByName(show.name); } }, icon('play'), 'Écouter'),
        future && engine.prefetchable(show) && st?.status !== 'ready' ? h('button', { class: 'btn sm', onclick: () => engine.fetchNow(show.id).then((r) => toast(r.ok ? 'Épisode prêt.' : `Rien trouvé : ${r.error}`)) }, icon('download'), 'Préparer') : null,
        h('button', { class: 'btn sm', onclick: () => { ui.pop = null; if (matinale) ctx.go('settings'); else ctx.openEditor(show, '', 'show', null, { returnTo: 'week' }); } }, icon('edit'), matinale ? 'Réglages' : 'Modifier'),
        future && !matinale ? h('button', { class: 'btn sm ghost danger', onclick: skip }, icon('trash'), 'Retirer ce passage') : null),
    ];
  }
  if (!body) return null;
  const maxTop = 24 * ZOOMS[ui.zoom] - 200;
  return h('div', {
    class: `cal-pop ${c.i >= 4 ? 'right' : ''}`,
    style: { top: `${Math.max(4, Math.min(maxTop, top))}px` },
    onpointerdown: (e) => e.stopPropagation(),
  }, body);
}
