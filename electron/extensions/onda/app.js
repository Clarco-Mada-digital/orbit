// ---------------------------------------------------------------------------
// Onda — l'app. Toute l'interface, le moteur et le lecteur vivent dans ce ZIP ;
// Orbit n'affiche que la page et prête ses outils (voir host.js). Corriger ou
// enrichir Onda ne demande donc qu'une nouvelle version de l'extension.
// ---------------------------------------------------------------------------
import { call, on, inOrbit } from './host.js';
import { state, load, subscribe, changed } from './store.js';
import * as L from './lib.js';
import * as engine from './engine.js';
import * as player from './player.js';
import { h, icon, svg, toast, confirmBox } from './ui.js';
import { videoSizer } from './videoSize.js';
import { FX, BEDS } from './voice.js';
import { calendarView, isBusy as calendarBusy } from './calendar.js';

const FX_LABEL = Object.fromEntries(Object.entries(FX).map(([k, v]) => [k, v.label]));
const BED_LABEL = BEDS;

const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const COLORS = ['#0ea5e9', '#6366f1', '#a855f7', '#ec4899', '#f43f5e', '#f97316', '#f59e0b', '#84cc16', '#10b981', '#14b8a6'];
const KIND = {
  links: { label: 'Liens en ligne', icon: 'link', hint: 'YouTube, Facebook, SoundCloud, Mixcloud, Vimeo… (chaînes, playlists ou vidéos), fichiers audio, flux RSS — plusieurs à la fois.' },
  rss: { label: 'Podcast', icon: 'rss', hint: 'L’adresse du flux RSS du podcast.' },
  folder: { label: 'Dossier', icon: 'folder', hint: 'Un dossier de ton ordinateur : les fichiers y sont lus sur place, jamais copiés ni supprimés.' },
  stream: { label: 'Direct', icon: 'live', hint: 'Une radio (adresse du flux : MP3, AAC, .m3u, .pls, HLS…), ou un direct YouTube ou Facebook : l’adresse de la vidéo, de la chaîne ou de la page. Pour une chaîne ou une page, Onda trouve le direct du moment.' },
  voice: { label: 'Voix (TTS)', icon: 'volume', hint: 'Un texte dit par la voix d’Orbit, sur un fond et des effets composés par Onda — fabriqué en vrai fichier audio, comme le Studio d’Ondaria.' },
};
const MODES = [
  ['new', 'Le nouveau', 'Le plus récent pas encore pris'],
  ['newest', 'Le plus récent', 'Toujours le dernier publié'],
  ['date', 'Par date', 'Celui daté du jour dans son titre ou sa publication'],
  ['sequence', 'Dans l’ordre', 'Épisode 1, 2, 3… (position mémorisée)'],
  ['random', 'Au hasard', 'Sans répétition jusqu’à tout avoir écouté'],
  ['oldest', 'Le plus ancien', 'Le premier de la liste'],
  ['alpha', 'Alphabétique', 'Le suivant par ordre alphabétique'],
  ['fixed', 'Toujours le même', 'Un épisode choisi une fois pour toutes'],
];
const STARTS = [
  ['ask', 'Me demander', 'Une carte « C’est l’heure » et une notification'],
  ['auto', 'Lancer tout seul', 'Démarre en fondu, comme un réveil'],
  ['after', 'Après ce qui joue', 'Attend la fin de l’épisode en cours'],
  ['queue', 'Dans la file', 'S’ajoute à la suite de ce qui est prévu'],
];
const CATEGORY_ICON = { show: 'radio', music: 'music', jingle: 'wand', other: 'list' };
const CATEGORY_HINT = {
  show: 'Programmée à heure fixe : Onda la prépare et te prévient.',
  music: 'Une réserve de morceaux, jouée par l’antenne et entre deux émissions. Un horaire est possible mais pas obligatoire.',
  jingle: 'Un court habillage : dans les rotations de l’antenne, avant l’heure, ou juste avant une émission (Réglages).',
  other: 'Tout le reste : livres audio, cours, chroniques… Sans horaire, une réserve pour l’antenne.',
};
let showFilter = 'all';
const ORIGIN = { pool: ['Réserve', 'violet'], watch: ['Surveillance', 'info'], link: ['Écouter plus tard', 'violet'], recording: ['Enregistrement', 'live'], show: ['', ''] };

// ── Pochettes ────────────────────────────────────────────────────────────────
// L'image de la source (podcast, chaîne YouTube…) quand elle existe, sinon une
// pochette composée aux couleurs de l'émission : initiales et ondes.
const initials = (name) => String(name || 'O').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'O';
function generatedArt(color, name, size) {
  const el = h('div', { class: 'art-gen', vars: { '--c': color || '#0ea5e9' } });
  const waves = svg('<path d="M0 70 Q 25 55 50 70 T 100 70 V100 H0Z" fill="rgba(255,255,255,.10)"/><path d="M0 80 Q 25 68 50 80 T 100 80 V100 H0Z" fill="rgba(255,255,255,.08)"/><circle cx="82" cy="18" r="26" fill="rgba(255,255,255,.08)"/>');
  waves.setAttribute('viewBox', '0 0 100 100');
  waves.setAttribute('preserveAspectRatio', 'none');
  waves.setAttribute('aria-hidden', 'true');
  el.append(waves, h('span', { style: { fontSize: `${Math.round(size * 0.36)}px` } }, initials(name)));
  return el;
}
function cover({ image, color, name, icon: ic } = {}, size = 48, extra = '') {
  const box = h('div', { class: `cover ${extra}`, style: { width: `${size}px`, height: `${size}px` } });
  if (ic) {
    box.append(generatedArt(color, '', size));
    box.querySelector('span').replaceWith(icon(ic));
    return box;
  }
  if (image) {
    const img = h('img', { src: image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.replaceWith(generatedArt(color, name, size)));
    box.append(img);
  } else box.append(generatedArt(color, name, size));
  return box;
}
const showCover = (show, size, extra) => cover({ image: state.images[show?.id] || '', color: show?.color, name: show?.name, icon: show?.id === L.MATINALE_ID ? 'sun' : null }, size, extra);
const episodeCover = (e, size, extra) => {
  const show = engine.showById(e?.showId);
  return cover({ image: e?.image || state.images[show?.id] || '', color: show?.color || '#64748b', name: show?.name || e?.title }, size, extra);
};

// Moment de la journée : la couleur d'ambiance de l'accueil.
function moment(now) {
  const hr = new Date(now).getHours();
  if (hr < 5) return { hello: 'Bonne nuit', tint: '#6366f1' };
  if (hr < 12) return { hello: 'Bonjour', tint: '#f59e0b' };
  if (hr < 18) return { hello: 'Bon après-midi', tint: '#0ea5e9' };
  return { hello: 'Bonsoir', tint: '#a855f7' };
}

let tab = 'today';
const narrow = matchMedia('(max-width: 760px)');
let compactMenu = null;
try {
  const saved = localStorage.getItem('onda-compact-menu');
  if (saved !== null) compactMenu = saved === '1';
} catch { /* stockage indisponible */ }

function layoutMenu() {
  const shell = document.querySelector('.shell');
  if (!shell) return;
  const compact = compactMenu ?? narrow.matches;
  shell.classList.toggle('icons-only', compact);
  const toggle = shell.querySelector('.rail-toggle');
  toggle.title = compact ? 'Développer le menu' : 'Réduire le menu';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', String(!compact));
  updateVideoDock();
}
narrow.addEventListener('change', layoutMenu);

function toggleMenu() {
  compactMenu = !document.querySelector('.shell').classList.contains('icons-only');
  try { localStorage.setItem('onda-compact-menu', compactMenu ? '1' : '0'); } catch { /* session courante */ }
  // Ajuster la grille en place pour conserver les saisies et la lecture.
  layoutMenu();
}

let draft = null; // émission en cours d'édition
let draftPreview = null;
let renderQueued = false;
const root = () => document.getElementById('app');

// ── Charpente ────────────────────────────────────────────────────────────────
function render() {
  renderQueued = false;
  const app = root();
  if (!app) return;
  const keepScroll = app.querySelector('.main')?.scrollTop || 0;
  app.replaceChildren(
    h('div', { class: 'shell' },
      rail(),
      h('main', { class: 'main' }, h('div', { class: 'page' }, draft ? editorView() : views[tab]())),
      playerBar(),
    ),
  );
  const main = app.querySelector('.main');
  if (main && !draft) main.scrollTop = keepScroll;
  layoutMenu();
}

// Les changements arrivent par rafales (progression, état) : un rendu par image.
function schedule() {
  if (draft || renderQueued) return;
  // Un glisser en cours dans le calendrier, ou une saisie dans sa bulle :
  // on réessaie un peu plus tard plutôt que d'arracher l'élément.
  if (tab === 'week' && calendarBusy()) {
    setTimeout(schedule, 400);
    return;
  }
  renderQueued = true;
  requestAnimationFrame(render);
}

function go(next) {
  tab = next;
  draft = null;
  render();
  root().querySelector('.main')?.scrollTo(0, 0);
}

function rail() {
  const ready = state.episodes.filter((e) => e.status === 'ready' && !e.listenedAt && e.origin !== 'pool').length;
  const missing = Object.values(state.week?.rows || {}).filter((r) => r.status === 'missing').length;
  const disk = engine.diskBytes();
  const max = state.settings.maxDiskMb * 1048576;
  const item = (id, label, ic, count) =>
    h('button', { class: `nav ${tab === id ? 'on' : ''}`, onclick: () => go(id), title: count ? `${label} · ${count}` : label, 'aria-label': label, 'aria-current': tab === id ? 'page' : null }, h('span', { class: 'nav-ic' }, icon(ic)), h('span', { class: 'label' }, label), count ? h('span', { class: 'count' }, count) : null);
  return h('aside', { class: 'rail', 'aria-label': 'Menu Onda' },
    h('div', { class: 'brand' },
      h('img', { src: 'icon128.png', alt: '' }),
      h('div', { class: 'grow' }, h('b', {}, 'Onda'), h('small', {}, 'Tes émissions, à l’heure')),
      h('button', { class: 'icon-btn rail-toggle', onclick: toggleMenu }, icon('panel')),
      h('button', { class: 'icon-btn rail-close', title: 'Fermer Onda (la lecture continue)', onclick: () => call('app', 'close') }, icon('x')),
    ),
    item('today', 'Aujourd’hui', 'sun'),
    item('antenna', 'Antenne', 'live', player.ps.antennaOn ? '●' : null),
    item('week', 'Semaine', 'calendar', missing || null),
    item('shows', 'Émissions', 'radio', state.shows.length || null),
    item('queue', 'À écouter', 'list', ready || null),
    item('settings', 'Réglages', 'settings'),
    h('div', { class: 'spacer' }),
    railPlaying(),
    h('div', { class: 'disk', title: 'Place occupée par les fichiers d’Onda' },
      h('div', { class: 'row' }, icon('download'), h('span', {}, `${L.megabytes(disk)} sur ${L.megabytes(max)}`)),
      h('div', { class: 'meter' }, h('i', { style: { width: `${Math.min(100, (disk / max) * 100)}%` } })),
    ),
  );
}

// « En écoute » dans la barre latérale.
function railPlaying() {
  const item = player.ps.item;
  if (!item) return null;
  const show = engine.showById(item.showId);
  return h('div', { class: 'rail-now' },
    item.kind === 'episode' ? episodeCover(engine.episodeById(item.id), 40) : showCover(show, 40),
    h('div', { class: 'grow label' },
      h('small', { class: 'row' }, h('span', { class: `eq ${player.ps.playing ? '' : 'still'}` }, h('i'), h('i'), h('i')), player.ps.playing ? 'En écoute' : 'En pause'),
      h('div', { class: 'ellipsis', title: item.title }, item.title),
    ),
  );
}

// ── Statut d'un passage ──────────────────────────────────────────────────────
function occStatus(o, now) {
  const show = engine.showById(o.showId);
  if (o.recording) return { cls: 'live', label: 'Enregistrement…', icon: 'rec' };
  if (o.fetching) return { cls: 'info', label: 'Récupération…', icon: 'loader', spin: true };
  if (o.episodes.length) {
    const eps = o.episodes.map(engine.episodeById).filter(Boolean);
    const dl = eps.find((e) => e.status === 'downloading');
    if (dl) return { cls: 'info', label: `Téléchargement ${Math.round((dl.progress || 0) * 100)} %`, icon: 'loader', spin: true };
    if (o.check?.replacedBy) return { cls: 'violet', label: `Remplacée : ${o.check.replacedBy}`, icon: 'refresh', title: `${o.check.reason || ''}\n${eps.map((e) => e.title).join(' · ')}`.trim() };
    return { cls: 'ok', label: 'Prêt', icon: 'check', title: eps.map((e) => e.title).join(' · ') };
  }
  if (show?.source.kind === 'stream') return { cls: 'live', label: show.record ? 'Sera enregistré' : 'En direct', icon: show.record ? 'rec' : 'live' };
  if (show?.id === L.MATINALE_ID) return { cls: 'info', label: 'Météo + émissions', icon: 'sun' };
  if (o.check?.status === 'missing' || o.check?.status === 'error') return { cls: 'warn', label: 'À vérifier', icon: 'alert', title: o.check.reason };
  if (o.at < now) return { cls: '', label: 'Passé', icon: 'clock' };
  const prefetchAt = o.at - state.settings.prefetchMinutes * 60000;
  return { cls: '', label: `Préparé vers ${L.hm(prefetchAt)}`, icon: 'clock' };
}

const badge = (st) => h('span', { class: `badge ${st.cls}`, title: st.title || '' }, icon(st.icon, st.spin ? 'spin' : ''), st.label);

// ── Aujourd'hui ──────────────────────────────────────────────────────────────
function todayView() {
  const v = engine.view();
  const now = v.now;
  const today = L.ymd(new Date(now));
  const todays = v.upcoming.filter((o) => L.ymd(new Date(o.at)) === today);
  const nextOcc = v.upcoming.find((o) => o.at + (o.duration || 30) * 60000 > now);
  const ready = state.episodes.filter((e) => e.status === 'ready' && !e.listenedAt && e.origin !== 'pool').slice(0, 12);
  const { hello, tint } = moment(now);
  const name = state.settings.userName;

  if (!state.shows.length && !state.settings.matinale.enabled) return welcome();

  return h('div', {},
    h('div', { class: 'head' },
      h('div', {}, h('p', { class: 'eyebrow', style: { color: tint } }, new Date(now).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })), h('h1', { class: 'display' }, name ? `${hello}, ${name}` : hello)),
      h('div', { class: 'actions' },
        state.settings.matinale.enabled ? h('button', { class: 'btn', onclick: () => player.playMatinale() }, icon('sun'), 'Ma matinale') : null,
        h('button', { class: 'btn primary', onclick: () => openEditor() }, icon('plus'), 'Nouvelle émission'),
      ),
    ),
    nextOcc ? hero(nextOcc, now) : h('div', { class: 'hero' }, h('div', { class: 'kicker' }, 'Rien de prévu'), h('div', { class: 'title' }, 'Journée libre'), h('div', { class: 'what' }, 'Aucune émission dans les 7 prochains jours.')),
    quickLine(),
    state.missed.length ? missedBanner() : null,
    h('h2', {}, 'Au programme aujourd’hui', h('span', { class: 'sub' }, todays.length ? `${todays.length} passage${todays.length > 1 ? 's' : ''}` : '')),
    todays.length
      ? h('div', { class: 'timeline' }, todays.map((o) => slot(o, now)))
      : h('p', { class: 'muted' }, 'Rien aujourd’hui. La semaine est dans l’onglet « Semaine ».'),
    h('h2', {}, 'Prêts à écouter', h('span', { class: 'sub' }, ready.length ? `${ready.length}` : '')),
    ready.length ? h('div', { class: 'grid' }, ready.map(episodeCard)) : h('p', { class: 'muted' }, 'Les épisodes récupérés apparaissent ici.'),
  );
}

// Un lien à écouter une fois : tout de suite, ou plus tard.
let quickUrl = '';
async function listenNow(url) {
  if (!url.trim()) return false;
  const res = await player.playLink(url);
  if (!res.ok) toast(res.error);
  else if (res.waiting) toast('Récupération en cours : la lecture démarre dès que c’est prêt.');
  return res.ok;
}

function quickLine() {
  const run = async (later) => {
    const url = quickUrl.trim();
    if (!url) return;
    if (later) {
      const res = await engine.addLink(url);
      toast(res.ok ? 'Ajouté : l’audio est en cours de récupération.' : res.error);
      if (!res.ok) return;
    } else if (!(await listenNow(url))) return;
    quickUrl = '';
    render();
  };
  return h('div', { class: 'addline' },
    h('input', { class: 'input', 'aria-label': 'Lien à écouter', value: quickUrl, placeholder: 'Écouter un lien une fois : direct ou vidéo YouTube, Facebook, radio, podcast…', oninput: (e) => { quickUrl = e.target.value; }, onkeydown: (e) => e.key === 'Enter' && run(false) }),
    h('button', { class: 'btn primary', onclick: () => run(false) }, icon('play'), 'Maintenant'),
    h('button', { class: 'btn', onclick: () => run(true) }, icon('plus'), 'Plus tard'),
  );
}

function hero(o, now) {
  const show = engine.showById(o.showId);
  const live = o.at <= now;
  const st = occStatus(o, now);
  const eps = o.episodes.map(engine.episodeById).filter(Boolean);
  const playingThis = player.ps.item && (player.ps.item.occKey === o.key || (player.ps.item.kind === 'stream' && player.ps.item.showId === o.showId));
  const what = eps.length ? eps.map((e) => e.title).join(' · ') : show.source.kind === 'stream' ? 'En direct' : show.id === L.MATINALE_ID ? 'Météo et tes émissions, lues par la voix d’Orbit' : o.check?.reason ? `À vérifier : ${o.check.reason}` : L.pickSummary(show.source);
  const firstEp = eps[0];
  return h('section', { class: 'hero', vars: { '--c': show.color } },
    h('div', { class: 'when' }, h('b', {}, L.hm(o.at)), h('span', {}, live ? 'en ce moment' : L.untilLabel(o.at, now))),
    h('div', { class: 'hero-body' },
      firstEp ? episodeCover(firstEp, 132, 'hero-cover') : showCover(show, 132, 'hero-cover'),
      h('div', { class: 'grow' },
        h('div', { class: 'kicker' }, live ? 'En ce moment' : 'Prochaine émission'),
        h('div', { class: 'title' }, show.name),
        h('div', { class: 'what' }, what),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', onclick: () => player.playOccurrence(o) }, icon('play'), playingThis ? 'Reprendre' : 'Écouter'),
      engine.prefetchable(show) && !eps.length ? h('button', { class: 'btn', disabled: o.fetching, onclick: () => engine.fetchNow(show.id).then((r) => toast(r.ok ? 'Épisode prêt.' : `Rien trouvé : ${r.error}`)) }, icon('download'), 'Récupérer maintenant') : null,
      badge(st),
    ),
      ),
    ),
    h('div', { class: `bars ${playingThis && player.ps.playing ? '' : 'still'}` }, h('i'), h('i'), h('i'), h('i'), h('i')),
  );
}

function missedBanner() {
  const names = [...new Set(state.missed.map((m) => engine.showById(m.showId)?.name).filter(Boolean))];
  return h('div', { class: 'banner' },
    icon('alert'),
    h('div', { class: 'grow' }, h('b', {}, 'Manquées pendant l’absence d’Orbit : '), names.join(', ')),
    h('button', {
      class: 'btn sm primary',
      onclick: () => {
        const m = state.missed[0];
        const occ = { ...m, episodes: state.episodes.filter((e) => e.occ === m.key || e.alsoOcc?.includes(m.key)).map((e) => e.id) };
        engine.dismissMissed(m.key);
        player.playOccurrence(occ);
      },
    }, icon('play'), 'Écouter'),
    h('button', { class: 'btn sm ghost', onclick: () => engine.dismissMissed() }, 'Ignorer'),
  );
}

function slot(o, now) {
  const show = engine.showById(o.showId);
  const st = occStatus(o, now);
  const isNow = o.at <= now && o.at + o.duration * 60000 > now;
  const past = o.at + o.duration * 60000 <= now;
  const eps = o.episodes.map(engine.episodeById).filter(Boolean);
  return h('div', { class: `slot ${isNow ? 'now' : ''} ${past ? 'past' : ''}` },
    h('div', { class: 't' }, L.hm(o.at)),
    h('div', { class: 'rail-dot', vars: { '--c': show.color } }, showCover(show, 34, 'round')),
    h('div', { class: 'grow' },
      h('div', { class: 'name ellipsis' }, show.name),
      h('div', { class: 'small muted ellipsis' }, eps.length ? eps.map((e) => e.title).join(' · ') : o.check?.reason || L.scheduleSummary(show)),
    ),
    h('div', { class: 'row' },
      badge(st),
      o.recording ? h('button', { class: 'icon-btn', title: 'Arrêter l’enregistrement', onclick: () => engine.stopRecording(o.key) }, icon('stop')) : null,
      h('button', { class: 'icon-btn', title: 'Écouter', onclick: () => player.playOccurrence(o) }, icon('play')),
    ),
  );
}

function episodeCard(e) {
  const show = engine.showById(e.showId);
  const [originLabel, originCls] = ORIGIN[e.origin] || ['', ''];
  const pct = e.duration && e.position ? Math.min(100, (e.position / e.duration) * 100) : 0;
  return h('div', { class: 'ep-card', vars: { '--c': show?.color || '#64748b' } },
    h('div', { class: 'ep-art' }, episodeCover(e, 64), h('button', { class: 'ep-play', title: e.video ? 'Regarder' : 'Écouter', onclick: () => player.playEpisode(e.id) }, icon('play'))),
    h('div', { class: 'row small muted' }, show ? h('span', { class: 'ellipsis' }, show.name) : h('span', {}, 'Ajouté par toi'), originLabel ? h('span', { class: `badge ${originCls}` }, originLabel) : null),
    h('div', { class: 't', title: e.title }, e.title),
    pct ? h('div', { class: 'progress-thin' }, h('i', { style: { width: `${pct}%` } })) : null,
    h('div', { class: 'row' },
      h('span', { class: 'small muted grow' }, e.duration ? L.clock(e.duration) : ''),
      h('button', { class: 'icon-btn', title: 'Ajouter à la suite', onclick: () => player.enqueueEpisode(e.id) }, icon('queue')),
      h('button', { class: 'btn sm primary', onclick: () => player.playEpisode(e.id) }, icon('play'), e.video ? (pct ? 'Reprendre' : 'Regarder') : (pct ? 'Reprendre' : 'Écouter')),
    ),
  );
}

function welcome() {
  let url = '';
  return h('div', {},
    h('h1', {}, 'Bienvenue dans Onda'),
    h('p', { class: 'lead' }, 'Tes émissions préférées, prêtes à l’heure — podcasts, chaînes YouTube et autres, radios en direct ou dossiers de ton ordinateur.'),
    h('div', { class: 'hero', vars: { '--c': '#0ea5e9' } },
      h('div', { class: 'kicker' }, 'Pour commencer'),
      h('div', { class: 'title' }, 'Colle un lien'),
      h('div', { class: 'what' }, 'Une chaîne YouTube, une playlist, un podcast, une radio… Onda devine le reste ; tu choisiras l’heure ensuite. Ou écoute-le une fois, tout de suite.'),
      h('div', { class: 'row wrap' },
        h('input', { class: 'input', style: { maxWidth: '460px' }, placeholder: 'https://…', oninput: (ev) => { url = ev.target.value; } }),
        h('button', { class: 'btn primary', onclick: () => openEditor(null, url) }, icon('plus'), 'Créer l’émission'),
        h('button', { class: 'btn', onclick: () => listenNow(url) }, icon('play'), 'Écouter maintenant'),
      ),
    ),
    h('div', { class: 'grid', style: { marginTop: '18px' } },
      tip('calendar', 'À l’heure', 'L’épisode est récupéré avant l’heure, et Onda te prévient — ou lance tout seul.'),
      tip('wand', 'Comme une radio', 'Par date, dans l’ordre, au hasard sans répétition… et de la musique entre deux émissions proches, si tu veux.'),
      tip('eye', 'Surveillance', 'Onda regarde tes liens régulièrement et rapatrie les nouveautés.'),
      tip('trash', 'Léger', 'Rien n’est gardé plus longtemps que tu ne le choisis.'),
    ),
  );
}
const tip = (ic, title, body) => h('div', { class: 'card' }, h('div', { class: 'row' }, icon(ic), h('b', {}, title)), h('p', { class: 'small muted', style: { margin: '6px 0 0' } }, body));

// ── Semaine ──────────────────────────────────────────────────────────────────
let checking = false;
let weekMode = (() => {
  try {
    return localStorage.getItem('onda.weekMode') || 'cal';
  } catch {
    return 'cal';
  }
})();
function weekView() {
  const v = engine.view();
  const now = v.now;
  const rows = state.week?.rows || {};
  const start = new Date(now);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const STATUS = {
    ready: ['ok', 'Prêt'], ok: ['info', 'Trouvé'], fallback: ['violet', 'Remplacement'], later: ['', 'Le jour même'], live: ['live', 'Direct'], missing: ['warn', 'Manque'],
  };
  const asCalendar = weekMode === 'cal';
  const setMode = (m) => {
    weekMode = m;
    try {
      localStorage.setItem('onda.weekMode', m);
    } catch {
      /* préférence d'affichage seulement */
    }
    render();
  };
  return h('div', {},
    h('div', { class: 'head' },
      h('div', {}, h('h1', {}, asCalendar ? 'Semaine' : 'Les 7 prochains jours'), h('p', { class: 'lead' }, state.week ? `Vérifié à ${L.hm(state.week.at)} : ce qui passera, et ce qui manque.` : 'Vérifie ce que chaque source proposera, sans rien télécharger.')),
      h('div', { class: 'actions' },
        h('div', { class: 'seg' },
          h('button', { class: asCalendar ? 'on' : '', onclick: () => setMode('cal') }, icon('calendar'), 'Calendrier'),
          h('button', { class: asCalendar ? '' : 'on', onclick: () => setMode('list') }, icon('list'), 'Liste')),
        h('button', {
          class: 'btn primary',
          disabled: checking,
          onclick: async () => {
            checking = true;
            render();
            await engine.checkWeek(7);
            checking = false;
            render();
          },
        }, icon(checking ? 'loader' : 'refresh', checking ? 'spin' : ''), checking ? 'Vérification…' : 'Vérifier la semaine'),
      ),
    ),
    asCalendar ? calendarView({ render, openEditor, go, showCover }) : weekList(v, now, rows, days, STATUS),
  );
}

function weekList(v, now, rows, days, STATUS) {
  return h('div', {},
    h('div', { class: 'legend' },
      h('span', {}, h('i', { class: 'dot', style: { background: 'var(--ok)' } }), 'prêt'),
      h('span', {}, h('i', { class: 'dot', style: { background: 'rgb(var(--accent-primary))' } }), 'trouvé'),
      h('span', {}, h('i', { class: 'dot', style: { background: 'var(--violet)' } }), 'remplacement'),
      h('span', {}, h('i', { class: 'dot', style: { background: 'var(--warn)' } }), 'manque'),
      h('span', {}, h('i', { class: 'dot', style: { background: 'var(--live)' } }), 'direct'),
      state.settings.checkAt ? h('span', { class: 'muted' }, icon('clock'), `Vérification automatique du lendemain à ${state.settings.checkAt}`) : null,
    ),
    h('div', { class: 'week' }, days.map((d) => {
      const key = L.ymd(d);
      const occs = v.upcoming.filter((o) => L.ymd(new Date(o.at)) === key);
      return h('div', { class: `day ${key === L.ymd(new Date(now)) ? 'today' : ''}` },
        h('header', {}, h('span', {}, d.toLocaleDateString('fr-FR', { weekday: 'long' })), h('small', {}, d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))),
        occs.length ? occs.map((o) => {
          const show = engine.showById(o.showId);
          const r = o.episodes.length ? { status: 'ready', titles: o.episodes.map((id) => engine.episodeById(id)?.title).filter(Boolean) } : rows[o.key];
          const [cls, label] = STATUS[r?.status] || ['', ''];
          return h('div', { class: `occ ${r?.status === 'missing' ? 'missing' : ''}`, vars: { '--c': show.color }, title: r?.reason || (r?.titles || []).join('\n') },
            h('div', { class: 'top' }, h('b', {}, L.hm(o.at)), h('span', { class: 'ellipsis grow' }, show.name)),
            r ? h('div', { class: 'what' }, label ? h('span', { class: `badge ${cls}`, style: { marginRight: '4px' } }, label) : null, r.titles?.length ? r.titles.join(' · ') : r.reason || '') : null,
          );
        }) : h('p', { class: 'small muted' }, '—'),
      );
    })),
  );
}

// ── Émissions ────────────────────────────────────────────────────────────────
function showsView() {
  const now = Date.now();
  const v = engine.view();
  return h('div', {},
    h('div', { class: 'head' },
      h('div', {}, h('h1', {}, 'Émissions et sources'), h('p', { class: 'lead' }, 'Émissions, musique, jingles… ce que tu récupères, et quand.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: importOpml }, icon('upload'), 'Importer (OPML)'),
        h('button', { class: 'btn primary', onclick: () => openEditor(null, '', showFilter === 'all' ? 'show' : showFilter) }, icon('plus'), showFilter === 'all' || showFilter === 'show' ? 'Nouvelle émission' : `Nouvelle source · ${L.CATEGORY_LABEL[showFilter]}`),
      ),
    ),
    h('div', { class: 'chips', style: { marginTop: '14px' } },
      [['all', 'Tout'], ...L.CATEGORIES.map((c) => [c, L.CATEGORY_LABEL[c]])].map(([c, label]) => {
        const count = c === 'all' ? state.shows.length : state.shows.filter((x) => x.category === c).length;
        return h('span', { class: `chip ${showFilter === c ? 'on' : ''}`, onclick: () => { showFilter = c; render(); } }, c !== 'all' ? icon(CATEGORY_ICON[c]) : null, label, count ? h('span', { class: 'muted' }, count) : null);
      })),
    state.shows.some((x) => showFilter === 'all' || x.category === showFilter)
      ? h('div', { class: 'grid', style: { marginTop: '16px' } }, state.shows.filter((x) => showFilter === 'all' || x.category === showFilter).map((s) => showCard(s, v, now)))
      : h('div', { class: 'empty' }, h('div', { class: 'big' }, '📻'), h('p', {}, 'Aucune émission pour l’instant.'), h('button', { class: 'btn primary', onclick: () => openEditor() }, icon('plus'), 'Créer la première')),
  );
}

function showCard(s, v, now) {
  const next = v.upcoming.find((o) => o.showId === s.id && o.at > now);
  const w = state.watch[s.id];
  const src = s.source;
  const sources = src.kind === 'folder' ? src.folderName : src.kind === 'voice' ? `« ${src.voice?.text || ''} »` : [...new Set(src.urls.map(L.siteOf))].join(', ');
  const voiceErr = src.kind === 'voice' ? engine.voiceError(s.id) : '';
  return h('article', { class: `show ${s.enabled ? '' : 'off'}`, vars: { '--c': s.color } },
    h('div', { class: 'row' },
      showCover(s, 44),
      h('div', { class: 'name grow ellipsis' }, s.name),
      s.category !== 'show' ? h('span', { class: `badge ${s.category === 'music' ? 'violet' : s.category === 'jingle' ? 'warn' : ''}` }, icon(CATEGORY_ICON[s.category]), L.CATEGORY_LABEL[s.category]) : null,
      h('input', {
        type: 'checkbox',
        class: 'switch',
        checked: s.enabled,
        title: s.enabled ? 'Active' : 'En pause',
        onchange: (ev) => engine.saveShow({ ...s, enabled: ev.target.checked }),
      }),
    ),
    h('div', { class: 'meta' },
      h('div', {}, icon(KIND[src.kind].icon), h('span', { class: 'ellipsis' }, `${KIND[src.kind].label}${src.kind === 'links' && src.urls.length > 1 ? ` (${src.urls.length})` : ''} · ${sources}`)),
      h('div', {}, icon('calendar'), h('span', {}, L.scheduleSummary(s))),
      src.kind === 'voice' ? h('div', {}, icon(voiceErr ? 'alert' : engine.isMakingVoice(s.id) ? 'loader' : 'check', engine.isMakingVoice(s.id) ? 'spin' : ''), h('span', { class: voiceErr ? 'err' : '' }, voiceErr || (engine.isMakingVoice(s.id) ? 'Fabrication du fichier…' : engine.voiceReady(s) ? `Fichier prêt · ${L.clock(engine.voiceReady(s).duration)}` : 'Fichier fabriqué à la première utilisation'))) : src.kind !== 'stream' ? h('div', {}, icon('wand'), h('span', {}, L.pickSummary(src))) : s.record ? h('div', {}, icon('rec'), h('span', {}, `Enregistré ${s.duration} min`)) : null,
      renewalLine(s),
      engine.isPoolShow(s) && src.kind !== 'voice' ? h('div', {}, icon('download'), h('span', {}, src.kind === 'folder' ? 'Lue sur place, au hasard' : `Réserve : ${state.episodes.filter((e) => e.showId === s.id && e.origin === 'pool' && e.status === 'ready' && !e.poolPlays).length} morceau(x) prêts`)) : null,
      src.watch.enabled ? h('div', {}, icon('eye'), h('span', {}, `Surveillé${src.watch.onePerDay && engine.foundToday(s) ? ' · trouvé aujourd’hui, reprise demain' : w?.at ? ` · vu ${L.hm(w.at)}` : ''}${w?.error ? ` · ${w.error}` : ''}`)) : null,
      next ? h('div', {}, icon('clock'), h('span', {}, `Prochain : ${new Date(next.at).toLocaleDateString('fr-FR', { weekday: 'short' })} ${L.hm(next.at)} (${L.untilLabel(next.at, now)})`)) : null,
    ),
    h('footer', {},
      h('button', { class: 'btn sm ghost', onclick: () => openEditor(s) }, icon('edit'), 'Modifier'),
      engine.isPoolShow(s) && src.kind !== 'folder' ? h('button', { class: 'icon-btn', title: 'Remplir la réserve maintenant', onclick: () => { engine.refillPools(true); toast('Récupération de la réserve…'); } }, icon('download')) : null,
      engine.prefetchable(s) && s.scheduled ? h('button', { class: 'icon-btn', title: 'Récupérer maintenant', onclick: () => engine.fetchNow(s.id).then((r) => toast(r.ok ? 'Épisode prêt.' : `Rien trouvé : ${r.error}`)) }, icon('download')) : null,
      src.watch.enabled ? h('button', { class: 'icon-btn', title: 'Chercher les nouveautés maintenant', onclick: () => engine.watchNow(s.id).then(() => toast('Vérification faite.')) }, icon('refresh')) : null,
      h('button', { class: 'icon-btn', title: 'Écouter maintenant', onclick: () => player.playByName(s.name) }, icon('play')),
      h('span', { class: 'grow' }),
      h('button', { class: 'icon-btn danger', title: 'Supprimer', onclick: () => confirmBox(`Supprimer « ${s.name} » ?`) && engine.deleteShow(s.id) }, icon('trash')),
    ),
  );
}

async function importOpml() {
  const res = await call('dialog', 'openText', { title: 'Onda — importer des abonnements', extensions: ['opml', 'xml'] });
  if (!res.ok) return;
  const r = engine.importOpml(res.text);
  toast(`${r.added} podcast${r.added > 1 ? 's' : ''} ajouté${r.added > 1 ? 's' : ''} (en pause : choisis leur heure).`);
  go('shows');
}

// ── Éditeur ──────────────────────────────────────────────────────────────────
// `opts` (depuis le calendrier) : un horaire et une durée déjà choisis, et
// l'onglet où revenir — l'éditeur s'ouvre « dans » la Semaine.
function openEditor(show = null, url = '', category = 'show', preset = null, opts = {}) {
  tab = opts.returnTo || 'shows';
  if (show) draft = JSON.parse(JSON.stringify(show));
  else if (preset) {
    // Un modèle du Studio voix.
    draft = L.normalizeShow({ name: preset.name, category: preset.category || 'jingle', color: '#f59e0b', source: { kind: 'voice', voice: preset } });
    draft.id = '';
  } else {
    const kind = url ? ({ rss: 'rss', stream: 'stream' })[L.classifyUrl(url)] || 'links' : 'links';
    draft = L.normalizeShow({ name: 'Nouvelle émission', category, source: { kind, urls: [url || 'https://example.com'], mode: category === 'show' ? 'new' : 'random' }, schedule: { days: [1, 2, 3, 4, 5], times: ['08:00'] } });
    draft.id = '';
    draft.source.urls = url ? [url] : [''];
    draft.color = COLORS[state.shows.length % COLORS.length];
    draft.name = '';
    if (opts.schedule) draft.schedule = { ...draft.schedule, days: [], times: [], dayTimes: {}, dates: [], once: [], skip: [], ...opts.schedule };
    if (opts.duration) draft.duration = opts.duration;
  }
  draftPreview = null;
  renderEditor();
  root().querySelector('.main')?.scrollTo(0, 0);
  if (url) runPreview();
}

function renderEditor() {
  const main = root().querySelector('.main');
  const top = main?.scrollTop || 0;
  render();
  const m = root().querySelector('.main');
  if (m) m.scrollTop = top;
}

const set = (path, value, rerender = false) => {
  let obj = draft;
  const keys = path.split('.');
  for (const k of keys.slice(0, -1)) obj = obj[k];
  obj[keys.at(-1)] = value;
  if (rerender) renderEditor();
};

function step(n, title, sub, ...body) {
  return h('section', { class: 'step' }, h('header', {}, h('span', { class: 'n' }, n), h('div', {}, h('b', {}, title), sub ? h('small', {}, sub) : null)), ...body);
}

function editorView() {
  const s = draft;
  const src = s.source;
  const isStream = src.kind === 'stream';
  const isVoice = src.kind === 'voice';
  let n = 0;
  const next = () => String((n += 1));
  return h('div', { class: 'editor' },
    h('div', { class: 'head' },
      h('div', {}, h('h1', {}, s.id ? `Modifier « ${s.name} »` : `Nouvelle source · ${L.CATEGORY_LABEL[s.category]}`), h('p', { class: 'lead' }, 'Quoi écouter, comment le choisir, et quand.')),
    ),
    step(next(), 'Catégorie, nom et couleur', CATEGORY_HINT[s.category],
      h('div', { class: 'seg', style: { marginBottom: '14px' } }, L.CATEGORIES.map((c) =>
        h('button', {
          class: s.category === c ? 'on' : '',
          onclick: () => {
            s.category = c;
            if (c === 'show') s.scheduled = true;
            if (c === 'show' && src.kind === 'voice') src.kind = 'links';
            else if (!s.id) s.scheduled = false;
            if (c !== 'show' && src.mode === 'new' && !s.id) src.mode = 'random';
            renderEditor();
          },
        }, icon(CATEGORY_ICON[c]), L.CATEGORY_LABEL[c]))),
      h('label', { class: 'field' }, h('span', {}, 'Nom'), h('input', { class: 'input', value: s.name, placeholder: { show: 'Le journal du matin', music: 'Lofi pour travailler', jingle: 'Mes jingles', other: 'Livre audio' }[s.category], oninput: (e) => set('name', e.target.value) })),
      h('div', { class: 'colors' }, COLORS.map((c) => h('button', { class: s.color === c ? 'on' : '', style: { background: c }, title: c, onclick: () => set('color', c, true) }))),
    ),
    step(next(), 'Source', KIND[src.kind].hint,
      h('div', { class: 'seg', style: { marginBottom: '14px' } }, Object.entries(KIND).filter(([k]) => k !== 'voice' || s.category !== 'show').map(([k, v]) =>
        h('button', {
          class: src.kind === k ? 'on' : '',
          onclick: () => {
            src.kind = k;
            if (k !== 'links') src.urls = src.urls.slice(0, 1);
            if (k === 'voice') {
              src.voice ||= L.normalizeVoiceSpec(L.VOICE_TEMPLATES[0]);
              if (!s.id) s.scheduled = false;
            }
            draftPreview = null;
            renderEditor();
          },
        }, icon(v.icon), v.label))),
      sourceFields(src),
      src.kind === 'links' ? h('label', { class: 'check video-choice', style: { marginTop: '12px' } },
        h('input', { type: 'checkbox', checked: src.video, onchange: (e) => set('source.video', e.target.checked) }),
        h('div', {}, h('b', {}, 'Vidéo par défaut si disponible'), h('small', {}, 'Décoche pour écouter en audio par défaut. La vidéo prend plus de place.')),
      ) : null,
      src.kind === 'links' ? formatFields(src) : null,
      !isStream && !isVoice ? h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { class: 'btn sm', onclick: runPreview, disabled: draftPreview === 'loading' }, icon(draftPreview === 'loading' ? 'loader' : 'eye', draftPreview === 'loading' ? 'spin' : ''), 'Tester la source'),
        h('span', { class: 'small muted' }, 'Montre ce que la source propose et ce qu’Onda choisirait aujourd’hui.'),
      ) : null,
      previewBox(),
    ),
    isVoice || src.kind === 'links' ? null : step(next(), 'Lecture', null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.video, onchange: (e) => set('video', e.target.checked) }), h('div', {}, h('b', {}, 'Afficher la vidéo quand elle est disponible'), h('small', {}, 'Pour les fichiers vidéo du dossier et les flux compatibles.'))),
    ),
    !isStream && !isVoice ? step(next(), 'Quel épisode ?', L.pickSummary(src),
      h('div', { class: 'options' }, MODES.map(([id, label, hint]) => h('button', { class: `option ${src.mode === id ? 'on' : ''}`, onclick: () => set('source.mode', id, true) }, h('b', {}, label), h('small', {}, hint)))),
      modeFields(src),
      h('div', { class: 'cols', style: { marginTop: '14px' } },
        h('label', { class: 'field' }, h('span', {}, 'Combien à chaque passage'),
          h('select', { class: 'input', onchange: (e) => set('source.count', Number(e.target.value)) }, [1, 2, 3, 4, 5, 6].map((c) => h('option', { value: c, selected: src.count === c }, c === 1 ? '1 épisode' : `${c} épisodes à la suite`)))),
        src.mode !== 'date' && src.mode !== 'fixed' ? h('label', { class: 'field' }, h('span', {}, 'Rythme'),
          h('select', { class: 'input', onchange: (e) => set('source.advance', e.target.value, true) },
            h('option', { value: 'each', selected: src.advance === 'each' }, 'Un nouveau à chaque passage'),
            h('option', { value: 'daily', selected: src.advance === 'daily' }, 'Le même toute la journée'),
            h('option', { value: 'every', selected: src.advance === 'every' }, 'Le même plusieurs passages'))) : null,
        src.advance === 'every' && src.mode !== 'date' ? h('label', { class: 'field' }, h('span', {}, 'Nombre de passages'), h('input', { class: 'input', type: 'number', min: 2, max: 50, value: src.advanceEvery, onchange: (e) => set('source.advanceEvery', Number(e.target.value)) })) : null,
        h('label', { class: 'field' }, h('span', {}, 'Si rien ne correspond'),
          h('select', { class: 'input', onchange: (e) => set('source.missing', e.target.value, true) },
            h('option', { value: 'skip', selected: src.missing === 'skip' }, 'Ne rien jouer'),
            h('option', { value: 'newest', selected: src.missing === 'newest' }, 'Prendre le plus récent'),
            h('option', { value: 'random', selected: src.missing === 'random' }, 'En prendre un au hasard'),
            h('option', { value: 'fallback', selected: src.missing === 'fallback' }, 'Jouer un lien de secours'),
            h('option', { value: 'show', selected: src.missing === 'show' }, 'Une autre émission à la place'))),
      ),
      src.missing === 'fallback' ? h('label', { class: 'field' }, h('span', {}, 'Lien de secours'), h('input', { class: 'input mono', value: src.fallbackUrl, placeholder: 'https://…', onchange: (e) => set('source.fallbackUrl', e.target.value) })) : null,
      src.missing === 'show' ? replacementField(s) : null,
      h('details', { class: 'more', open: Boolean(src.filters.include || src.filters.exclude || src.filters.maxAgeDays || src.filters.minMinutes || src.filters.maxMinutes) },
        h('summary', {}, 'Filtres'),
        h('div', { class: 'cols' },
          h('label', { class: 'field' }, h('span', {}, 'Doit contenir'), h('input', { class: 'input', value: src.filters.include, placeholder: 'journal, flash', onchange: (e) => set('source.filters.include', e.target.value) }), h('div', { class: 'hint' }, 'Un des mots (séparés par des virgules).')),
          h('label', { class: 'field' }, h('span', {}, 'Ne doit pas contenir'), h('input', { class: 'input', value: src.filters.exclude, placeholder: 'bande-annonce, extrait', onchange: (e) => set('source.filters.exclude', e.target.value) })),
          h('label', { class: 'field' }, h('span', {}, 'Chercher dans'), h('select', { class: 'input', onchange: (e) => set('source.filters.searchIn', e.target.value) },
            h('option', { value: 'title', selected: src.filters.searchIn === 'title' }, 'Le titre'),
            h('option', { value: 'all', selected: src.filters.searchIn === 'all' }, 'Titre et description'))),
          h('label', { class: 'field' }, h('span', {}, 'Âge maximum'), h('select', { class: 'input', onchange: (e) => set('source.filters.maxAgeDays', Number(e.target.value)) },
            [[0, 'Sans limite'], [1, 'Publié aujourd’hui'], [2, 'Depuis hier'], [7, '7 jours'], [30, '30 jours'], [365, '1 an']].map(([v, l]) => h('option', { value: v, selected: src.filters.maxAgeDays === v }, l)))),
          h('label', { class: 'field' }, h('span', {}, 'Durée minimale (min)'), h('input', { class: 'input', type: 'number', min: 0, value: src.filters.minMinutes || '', placeholder: '—', onchange: (e) => set('source.filters.minMinutes', Number(e.target.value) || 0) })),
          h('label', { class: 'field' }, h('span', {}, 'Durée maximale (min)'), h('input', { class: 'input', type: 'number', min: 0, value: src.filters.maxMinutes || '', placeholder: '—', onchange: (e) => set('source.filters.maxMinutes', Number(e.target.value) || 0) })),
          src.kind === 'links' ? h('label', { class: 'field' }, h('span', {}, 'Éléments examinés par lien'), h('input', { class: 'input', type: 'number', min: 3, max: 50, value: src.filters.scan, onchange: (e) => set('source.filters.scan', Number(e.target.value)) })) : null,
        ),
      ),
    ) : null,
    src.kind === 'links' || src.kind === 'rss' ? step(next(), 'Surveillance', 'Onda regarde la source régulièrement et rapatrie les nouveautés d’elle-même.', watchFields(src.watch)) : null,
    src.kind === 'links' || src.kind === 'rss' ? step(next(), 'Renouvellement', 'Pour ne pas réentendre toujours les mêmes morceaux : après un temps, la sélection est remplacée.', renewFields(src.renew, s)) : null,
    s.category !== 'show' ? step(next(), 'Horaire', null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.scheduled, onchange: (e) => set('scheduled', e.target.checked, true) }), h('div', {}, h('b', {}, 'La jouer aussi à heure fixe'), h('small', {}, s.category === 'music' ? 'Sinon, elle sert seulement entre deux émissions.' : s.category === 'jingle' ? 'Sinon, elle sert seulement juste avant une émission.' : 'Sinon, ses épisodes arrivent dans « À écouter » (avec la surveillance).'))),
    ) : null,
    !s.scheduled ? null : step(next(), 'Horaire', L.scheduleSummary(L.normalizeShow({ ...s, name: s.name || 'x', source: { ...src, urls: src.urls.filter(Boolean).length ? src.urls : ['https://x.y'], folderId: src.folderId || 'd0000000000', voice: src.voice || { text: 'x' } } }) || s), scheduleFields(s.schedule)),
    !s.scheduled ? null : step(next(), 'Au moment venu', null,
      h('div', { class: 'options' }, STARTS.map(([id, label, hint]) => h('button', { class: `option ${s.start === id ? 'on' : ''}`, onclick: () => set('start', id, true) }, h('b', {}, label), h('small', {}, hint)))),
      h('div', { class: 'cols', style: { marginTop: '14px' } },
        h('label', { class: 'field' }, h('span', {}, isStream ? 'Durée du direct (min)' : 'Durée estimée (min)'), h('input', { class: 'input', type: 'number', min: 1, max: 600, value: s.duration, onchange: (e) => set('duration', Number(e.target.value)) }), h('div', { class: 'hint' }, isStream ? 'La lecture s’arrête en fondu à la fin.' : 'Sert à savoir si deux émissions sont assez proches pour être enchaînées.')),
      ),
      isStream && L.liveSite(src.urls[0]) ? h('p', { class: 'small muted' }, 'Un direct YouTube ou Facebook se regarde, il ne s’enregistre pas. Pour le revoir, ajoute la chaîne comme source « Liens » : Onda récupère la vidéo une fois publiée.')
        : isStream ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.record, onchange: (e) => set('record', e.target.checked) }), h('div', {}, h('b', {}, 'Enregistrer le direct au lieu de prévenir'), h('small', {}, 'Le magnétoscope : l’enregistrement t’attend dans « À écouter ».'))) : null,
    ),
    h('div', { class: 'savebar' },
      h('button', { class: 'btn primary', onclick: saveDraft }, icon('check'), 'Enregistrer'),
      h('button', { class: 'btn ghost', onclick: () => { draft = null; render(); } }, 'Annuler'),
      h('span', { class: 'err grow', id: 'save-error' }),
    ),
  );
}

// Remplaçant : une autre source (pas un direct), prise avec SA règle.
function replacementField(s) {
  const options = state.shows.filter((x) => x.id !== s.id && x.source.kind !== 'stream' && !x.record);
  const alt = options.find((x) => x.id === s.source.fallbackShowId);
  return h('label', { class: 'field' }, h('span', {}, 'Émission de remplacement'),
    h('select', { class: 'input', onchange: (e) => set('source.fallbackShowId', e.target.value, true) },
      h('option', { value: '', selected: !alt }, options.length ? '— choisir —' : 'Aucune autre émission'),
      options.map((x) => h('option', { value: x.id, selected: x.id === s.source.fallbackShowId }, `${x.name} · ${L.CATEGORY_LABEL[x.category]}${x.enabled ? '' : ' (en pause)'}`))),
    h('div', { class: 'hint' }, alt
      ? `Rien pour ce passage : Onda prend « ${alt.name} » selon sa propre règle (${L.pickSummary(alt.source)}). Si elle n’a rien non plus, rien ne passe.`
      : 'Elle est prise selon sa propre règle ; si elle n’a rien non plus, rien ne passe. Une émission en pause peut servir de remplaçante.'));
}

function sourceFields(src) {
  if (src.kind === 'voice') return voiceFields(src);
  if (src.kind === 'folder') {
    return h('div', { class: 'row wrap' },
      h('button', {
        class: 'btn',
        onclick: async () => {
          const res = await call('folders', 'pick', { title: 'Onda — dossier de l’émission' });
          if (res.ok) {
            src.folderId = res.id;
            src.folderName = res.name;
            if (!draft.name) draft.name = res.name;
            renderEditor();
            runPreview();
          }
        },
      }, icon('folder'), src.folderName ? 'Changer de dossier' : 'Choisir un dossier'),
      src.folderName ? h('span', { class: 'badge info' }, icon('folder'), src.folderName) : h('span', { class: 'small muted' }, 'Aucun dossier choisi.'),
    );
  }
  const max = src.kind === 'links' ? L.MAX_URLS : 1;
  const urls = src.urls.length ? src.urls : [''];
  return h('div', { class: 'urls' },
    urls.map((u, i) => h('div', { class: 'u' },
      h('input', {
        class: 'input mono',
        value: u,
        placeholder: src.kind === 'rss' ? 'https://…/feed.xml' : src.kind === 'stream' ? 'https://…/live.mp3, https://www.youtube.com/@chaine, https://www.facebook.com/page' : 'https://www.youtube.com/@chaine, https://soundcloud.com/…',
        onchange: (e) => {
          src.urls[i] = e.target.value.trim();
          if (!draft.name && src.urls[i]) draft.name = L.siteOf(src.urls[i]);
          renderEditor();
        },
      }),
      h('span', { class: 'site small muted ellipsis' }, u ? `${L.siteOf(u)}${src.kind === 'links' ? ` · ${{ media: 'vidéos', rss: 'flux', file: 'fichier', stream: 'direct ✗' }[L.classifyUrl(u)] || ''}` : ''}` : ''),
      urls.length > 1 ? h('button', { class: 'icon-btn danger', title: 'Retirer', onclick: () => { src.urls.splice(i, 1); renderEditor(); } }, icon('x')) : null,
    )),
    src.kind === 'links' && urls.length < max ? h('button', { class: 'btn sm ghost', onclick: () => { src.urls.push(''); renderEditor(); } }, icon('plus'), 'Ajouter un lien') : null,
  );
}

function modeFields(src) {
  if (src.mode === 'date') {
    return h('div', { class: 'cols', style: { marginTop: '12px' } },
      h('label', { class: 'field' }, h('span', {}, 'Date cherchée'),
        h('select', { class: 'input', onchange: (e) => set('source.dateOffset', Number(e.target.value)) },
          [[0, 'Le jour même'], [-1, 'La veille (rediffusion)'], [-2, 'Il y a 2 jours'], [-7, 'Il y a une semaine'], [1, 'Le lendemain']].map(([v, l]) => h('option', { value: v, selected: src.dateOffset === v }, l))),
        h('div', { class: 'hint' }, 'Si l’épisode n’est pas encore là, Onda réessaie jusqu’à l’heure.')),
      h('label', { class: 'field' }, h('span', {}, 'Où lire la date'),
        h('select', { class: 'input', onchange: (e) => set('source.dateFrom', e.target.value, true) },
          [
            ['title-first', 'Le titre d’abord, sinon la publication'],
            ['published-first', 'La publication d’abord, sinon le titre'],
            ['title', 'Seulement dans le titre'],
            ['published', 'Seulement la date de publication'],
          ].map(([v, l]) => h('option', { value: v, selected: (src.dateFrom || 'title-first') === v }, l))),
        h('div', { class: 'hint' }, 'Dans le titre ou le nom du fichier, Onda reconnaît 2026-12-05, 05/12/2026, 05/12, 05122026, « 5 décembre », « 5 déc. »… Un titre qui porte une autre date n’écarte pas un épisode publié le jour même : il passe seulement après.')),
    );
  }
  if (src.mode === 'sequence' || src.mode === 'alpha' || src.mode === 'random') {
    const mem = draft.id ? state.memory[draft.id] : null;
    return h('div', { style: { marginTop: '10px' } },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: src.loop, onchange: (e) => set('source.loop', e.target.checked) }), h('div', {}, h('b', {}, 'Recommencer à la fin'), h('small', {}, 'Sinon, plus rien une fois tout écouté.'))),
      mem && (mem.cursor || mem.played?.length) ? h('button', { class: 'btn sm ghost', onclick: () => { engine.resetMemory(draft.id); toast('Repart du début.'); } }, icon('refresh'), 'Repartir du début') : null,
    );
  }
  if (src.mode === 'fixed') {
    const items = Array.isArray(draftPreview?.items) ? draftPreview.items : [];
    return h('label', { class: 'field', style: { marginTop: '12px' } }, h('span', {}, 'Épisode'),
      items.length
        ? h('select', { class: 'input', onchange: (e) => set('source.fixedKey', e.target.value) }, items.map((i) => h('option', { value: i.key, selected: src.fixedKey === i.key }, i.title)))
        : h('div', { class: 'hint' }, 'Teste la source pour choisir l’épisode (sinon : le premier de la liste).'));
  }
  return null;
}

function renewalLine(s) {
  const info = engine.renewalInfo(s);
  if (!info) return null;
  const when = new Date(info.next);
  return h('div', {}, icon('refresh'), h('span', {}, `Renouvelé le ${L.ymd(new Date(info.at))} · tranche : ${info.part} · prochain ${info.next <= Date.now() ? 'bientôt' : `le ${L.ymd(when)} à ${L.hm(info.next)}`}`),
    h('button', { class: 'btn sm ghost', title: 'Passer tout de suite à la tranche suivante', onclick: () => { engine.renewNow(s); toast('Sélection renouvelée.'); } }, 'Renouveler maintenant'));
}

function renewFields(r, s) {
  const from = [['rotate', 'À tour de rôle : début, milieu, puis fin'], ['start', 'Toujours le début de la liste'], ['middle', 'Toujours le milieu'], ['end', 'Toujours la fin'], ['random', 'Une tranche au hasard']];
  const units = [['hours', 'heure(s)'], ['days', 'jour(s)'], ['weeks', 'semaine(s)']];
  return h('div', {},
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: r.enabled, onchange: (e) => { r.enabled = e.target.checked; renderEditor(); } }), h('div', {}, h('b', {}, 'Renouveler la sélection'), h('small', {}, 'Onda garde les morceaux un temps, les supprime, puis refait une requête sur tes liens en piochant ailleurs dans la liste.'))),
    r.enabled ? h('div', { class: 'cols' },
      h('label', { class: 'field' }, h('span', {}, 'Garder pendant'), h('div', { class: 'row' },
        h('input', { class: 'input short', type: 'number', min: 1, max: 365, value: r.every, onchange: (e) => { r.every = Math.max(1, Math.min(365, Number(e.target.value) || 1)); } }),
        h('select', { class: 'input', onchange: (e) => { r.unit = e.target.value; } }, units.map(([v, l]) => h('option', { value: v, selected: r.unit === v }, l))))),
      h('label', { class: 'field' }, h('span', {}, 'Puis piocher'), h('select', { class: 'input', onchange: (e) => { r.from = e.target.value; } }, from.map(([v, l]) => h('option', { value: v, selected: r.from === v }, l))),
        h('div', { class: 'hint' }, 'La liste est coupée en trois, parmi les éléments examinés.')),
      h('label', { class: 'field' }, h('span', {}, 'Éléments examinés par lien'),
        h('select', { class: 'input', onchange: (e) => { r.depth = Number(e.target.value); } }, [50, 100, 200, 300].map((n) => h('option', { value: n, selected: r.depth === n }, `${n}${n > 50 ? ' (Orbit 1.30 ou plus)' : ''}`)))),
    ) : null,
    s?.category === 'music' ? h('label', { class: 'field', style: { marginTop: '12px' } }, h('span', {}, 'Part de cette source dans la musique'),
      h('select', { class: 'input', onchange: (e) => { s.weight = Number(e.target.value); } },
        [[0, 'Au prorata de ses morceaux'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, `Poids ${n}${n === 5 ? ' (normal)' : ''}`])].map(([v, l]) => h('option', { value: v, selected: (s.weight || 0) === v }, l))),
      h('div', { class: 'hint' }, 'Avec plusieurs sources, un poids 7 contre 3 donne environ 70 % / 30 %, quel que soit leur nombre de morceaux.')) : null,
    s && (state.banned[s.id] || []).length ? h('div', { class: 'row', style: { marginTop: '10px' } }, h('span', { class: 'small muted' }, `${state.banned[s.id].length} morceau(x) écarté(s)`),
      h('button', { class: 'btn sm ghost', onclick: () => { engine.unbanAll(s.id); renderEditor(); } }, 'Tout réautoriser')) : null,
  );
}

function watchFields(w) {
  const every = [[0, `Réglage général (${Math.round(state.settings.watchMinutes / 60) || 1} h)`], [30, '30 min'], [60, '1 h'], [180, '3 h'], [360, '6 h'], [720, '12 h'], [1440, '1 jour'], [10080, '1 semaine']];
  return h('div', {},
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: w.enabled, onchange: (e) => { w.enabled = e.target.checked; renderEditor(); } }), h('div', {}, h('b', {}, 'Surveiller cette source'), h('small', {}, 'Les nouveautés arrivent dans « À écouter », même sans passage prévu.'))),
    w.enabled ? h('div', {},
      h('div', { class: 'cols' },
        h('label', { class: 'field' }, h('span', {}, 'Vérifier toutes les'), h('select', { class: 'input', onchange: (e) => { w.everyMinutes = Number(e.target.value); } }, every.map(([v, l]) => h('option', { value: v, selected: w.everyMinutes === v }, l)))),
        h('label', { class: 'field' }, h('span', {}, 'Entre'), h('div', { class: 'row' }, h('input', { class: 'input', type: 'time', value: w.from, onchange: (e) => { w.from = e.target.value; } }), 'et', h('input', { class: 'input', type: 'time', value: w.until, onchange: (e) => { w.until = e.target.value; } }))),
        h('label', { class: 'field' }, h('span', {}, 'Nouveautés par vérification'), h('input', { class: 'input', type: 'number', min: 1, max: 10, value: w.max, onchange: (e) => { w.max = Number(e.target.value); } })),
      ),
      h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'Jours de vérification (aucun = tous)'), dayChips(w.days, (d) => { w.days = d; renderEditor(); })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: w.onePerDay, onchange: (e) => { w.onePerDay = e.target.checked; } }), h('div', {}, h('b', {}, 'Une seule publication par jour'), h('small', {}, 'Dès qu’elle est là, plus de vérification avant demain.'))),
    ) : null,
  );
}

function formatFields(src) {
  const rules = src.formatRules ||= [];
  const update = () => renderEditor();
  return h('div', { class: 'field', style: { marginTop: '14px' } },
    h('b', {}, 'Format selon le jour, l’heure et le contenu'),
    h('small', { class: 'muted' }, 'Onda utilise l’heure du passage prévu. La première règle applicable l’emporte sur le format par défaut.'),
    rules.map((rule, index) => {
      const time = (label, key) => h('label', { class: 'field' }, h('span', {}, label),
        h('input', { class: 'input', type: 'time', value: rule[key], onchange: e => { rule[key] = e.target.value; } }));
      return h('div', { class: 'step' },
        h('div', { class: 'row' }, h('b', {}, `Règle ${index + 1}`),
          h('select', { class: 'input short', 'aria-label': 'Format', onchange: e => { rule.video = e.target.value === 'video'; } },
            h('option', { value: 'video', selected: rule.video }, 'Vidéo'),
            h('option', { value: 'audio', selected: !rule.video }, 'Audio seul')),
          index ? h('button', { class: 'btn sm', onclick: () => {
            rules.splice(index - 1, 0, ...rules.splice(index, 1));
            update();
          } }, 'Monter') : null,
          h('button', { class: 'btn sm', onclick: () => { rules.splice(index, 1); update(); } }, 'Retirer')),
        h('div', { class: 'cols' },
          h('label', { class: 'field' }, h('span', {}, 'Chercher dans'),
            h('select', { class: 'input', onchange: e => { rule.searchIn = e.target.value; } },
              [['title', 'Titre'], ['description', 'Description'], ['all', 'Titre ou description']].map(([value, label]) =>
                h('option', { value, selected: value === (rule.searchIn || 'title') }, label)))),
          h('label', { class: 'field' }, h('span', {}, 'Contient au moins une expression'),
            h('input', { class: 'input', maxlength: 300, placeholder: 'Ex. débat, édition spéciale', value: rule.contains || '',
              oninput: e => { rule.contains = e.target.value; } }))),
        h('small', { class: 'muted' }, 'Sépare les expressions par une virgule. Vide = tous les épisodes. La description dépend de la source.'),
        h('p', { class: 'small muted' }, 'Jours du début de la plage (aucun = tous)'),
        dayChips(rule.days, days => { rule.days = days; update(); }),
        h('div', { class: 'cols' }, time('À partir de', 'from'), time('Jusqu’à (exclu)', 'until')));
    }),
    rules.length ? h('small', { class: 'muted' }, 'Heures vides ou identiques = journée entière. De 22 h à 2 h, la plage se termine le lendemain.') : null,
    rules.length < L.MAX_FORMAT_RULES ? h('button', { class: 'btn sm', onclick: () => {
      rules.push({ days: [], from: '', until: '', video: !src.video });
      update();
    } }, icon('plus'), 'Ajouter une règle') : null);
}

function dayChips(days, onChange) {
  return h('div', { class: 'chips', style: { marginTop: '6px' } }, DAY_ORDER.map((d) =>
    h('span', { class: `chip ${days.includes(d) ? 'on' : ''}`, onclick: () => onChange(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort()) }, DAYS[d])));
}

function timeChips(times, onChange) {
  let input;
  return h('div', { class: 'chips', style: { alignItems: 'center' } },
    times.map((t) => h('span', { class: 'chip on' }, t, h('span', { class: 'x', title: 'Retirer', onclick: () => onChange(times.filter((x) => x !== t)) }, '×'))),
    (input = h('input', { class: 'input short', type: 'time', style: { width: '110px' } })),
    h('button', { class: 'btn sm', onclick: () => { const v = L.toHm(input.value); if (v && !times.includes(v)) onChange([...times, v].sort()); } }, icon('plus'), 'Heure'),
  );
}

function scheduleFields(sc) {
  const perDay = Object.keys(sc.dayTimes || {}).length > 0 || sc._perDay;
  let dateInput;
  return h('div', {},
    h('div', { class: 'seg', style: { marginBottom: '12px' } },
      h('button', { class: perDay ? '' : 'on', onclick: () => { sc.dayTimes = {}; sc._perDay = false; renderEditor(); } }, 'Mêmes heures chaque jour'),
      h('button', { class: perDay ? 'on' : '', onclick: () => { sc._perDay = true; if (!Object.keys(sc.dayTimes).length) for (const d of sc.days) sc.dayTimes[d] = [...sc.times]; renderEditor(); } }, 'Heures selon le jour'),
    ),
    perDay
      ? h('div', { class: 'daytimes' }, DAY_ORDER.map((d) => h('div', { class: 'r' }, h('b', {}, DAYS[d]), timeChips(sc.dayTimes[d] || [], (t) => { if (t.length) sc.dayTimes[d] = t; else delete sc.dayTimes[d]; renderEditor(); }))))
      : h('div', {},
        h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'Jours'), dayChips(sc.days, (d) => { sc.days = d; renderEditor(); })),
        h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'Heures'), timeChips(sc.times, (t) => { sc.times = t; renderEditor(); })),
      ),
    h('details', { class: 'more', open: Boolean(sc.dates.length || sc.from || sc.until) },
      h('summary', {}, 'Dates précises et période de validité'),
      h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'En plus (ou à la place) des jours : des dates précises'),
        h('div', { class: 'chips', style: { alignItems: 'center' } },
          sc.dates.map((d) => h('span', { class: 'chip on' }, new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }), h('span', { class: 'x', onclick: () => { sc.dates = sc.dates.filter((x) => x !== d); renderEditor(); } }, '×'))),
          (dateInput = h('input', { class: 'input short', type: 'date', style: { width: '160px' } })),
          h('button', { class: 'btn sm', onclick: () => { if (dateInput.value && !sc.dates.includes(dateInput.value)) { sc.dates = [...sc.dates, dateInput.value].sort(); renderEditor(); } } }, icon('plus'), 'Date'),
        )),
      h('div', { class: 'cols' },
        h('label', { class: 'field' }, h('span', {}, 'À partir du'), h('input', { class: 'input', type: 'date', value: sc.from, onchange: (e) => { sc.from = e.target.value; } })),
        h('label', { class: 'field' }, h('span', {}, 'Jusqu’au'), h('input', { class: 'input', type: 'date', value: sc.until, onchange: (e) => { sc.until = e.target.value; } })),
      ),
    ),
    // Exceptions posées depuis le calendrier (Semaine) : visibles et effaçables ici.
    (sc.once?.length || sc.skip?.length) ? h('div', { class: 'field', style: { marginTop: '10px' } },
      h('span', { class: 'small muted' }, 'Changements faits dans le calendrier'),
      h('div', { class: 'chips', style: { marginTop: '6px' } },
        (sc.once || []).map((st) => h('span', { class: 'chip on', title: 'Passage ajouté' }, icon('plus'), stampLabel(st), h('span', { class: 'x', onclick: () => { sc.once = sc.once.filter((x) => x !== st); renderEditor(); } }, '×'))),
        (sc.skip || []).map((st) => h('span', { class: 'chip', title: 'Passage retiré', style: { textDecoration: 'line-through' } }, stampLabel(st), h('span', { class: 'x', onclick: () => { sc.skip = sc.skip.filter((x) => x !== st); renderEditor(); } }, '×'))),
      )) : null,
  );
}
const stampLabel = (st) => `${new Date(`${st.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${st.slice(11)}`;

async function runPreview() {
  if (!draft) return;
  draftPreview = 'loading';
  renderEditor();
  const res = await engine.preview({ ...draft.source, urls: draft.source.urls.filter(Boolean) });
  if (!draft) return;
  draftPreview = res;
  if (res.ok && res.title && !draft.name) draft.name = res.title;
  renderEditor();
}

function previewBox() {
  const p = draftPreview;
  if (!p || p === 'loading') return null;
  if (!p.ok) return h('div', { class: 'preview err' }, p.error);
  const picked = new Set((p.picks || []).map((i) => i.key));
  return h('div', { class: 'preview' },
    h('div', { class: 'row wrap' },
      h('b', {}, p.total ? `${p.total} élément${p.total > 1 ? 's' : ''} trouvé${p.total > 1 ? 's' : ''}` : 'Rien trouvé'),
      p.items.length !== p.total ? h('span', { class: 'muted' }, `· ${p.items.length} après filtres`) : null,
      p.picks?.length ? h('span', { class: 'badge ok' }, icon('check'), `Aujourd’hui : ${p.picks.map((i) => i.title).join(' · ')}`) : h('span', { class: 'badge warn' }, icon('alert'), draft.source.mode === 'date' ? 'Aucun épisode daté d’aujourd’hui' : 'Rien ne correspond'),
    ),
    p.errors?.length ? h('div', { class: 'err', style: { marginTop: '6px' } }, p.errors.map((e) => `${L.siteOf(e.url) || e.url} : ${e.error}`).join(' — ')) : null,
    p.items.length ? h('ol', {}, p.items.slice(0, 10).map((i) => {
      // Ce qu'Onda a compris de chaque épisode : la date du titre, celle de la publication.
      const d = L.itemDates(i);
      const fr = (v) => new Date(`${v}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
      const dates = [d.title ? `titre : ${fr(d.title)}` : null, d.published ? `publié : ${fr(d.published)}` : 'sans date de publication'].filter(Boolean).join(' · ');
      return h('li', { class: picked.has(i.key) ? 'picked' : '' }, i.title, h('span', { class: 'muted' }, ` — ${dates}`));
    })) : null,
  );
}

function saveDraft() {
  const raw = { ...draft, source: { ...draft.source, urls: draft.source.urls.filter(Boolean) } };
  if (!raw.name.trim()) raw.name = raw.source.kind === 'folder' ? raw.source.folderName : raw.source.kind === 'voice' ? 'Jingle voix' : L.siteOf(raw.source.urls[0]) || '';
  if (raw.schedule._perDay === false) raw.schedule.dayTimes = {};
  delete raw.schedule._perDay;
  const res = engine.saveShow(raw);
  if (!res.ok) {
    const el = document.getElementById('save-error');
    if (el) el.textContent = res.error;
    return;
  }
  draft = null;
  toast(`« ${res.show.name} » enregistrée.`);
  go(tab);
}

// ── À écouter ────────────────────────────────────────────────────────────────
function queueView() {
  const eps = state.episodes;
  const downloading = eps.filter((e) => e.status === 'downloading');
  const ready = eps.filter((e) => e.status === 'ready' && !e.listenedAt && e.origin !== 'pool');
  const pool = eps.filter((e) => e.status === 'ready' && e.origin === 'pool');
  const listened = eps.filter((e) => e.status === 'ready' && e.listenedAt).slice(0, 15);
  const errors = eps.filter((e) => e.status === 'error');
  return h('div', {},
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'À écouter'), h('p', { class: 'lead' }, 'Ce qui est prêt, ce qui arrive, et la suite de la lecture.'))),
    quickLine(),
    player.ps.queue.length ? [h('h2', {}, 'À suivre'), h('div', { class: 'list' }, player.ps.queue.map((q, i) =>
      h('div', { class: 'item' }, h('span', { class: 'bar' }), h('div', { class: 'grow' }, h('div', { class: 't ellipsis' }, q.title), h('div', { class: 'small muted' }, q.kind === 'filler' ? 'Musique' : q.kind === 'occurrence' ? 'Émission' : q.antenna ? 'Antenne' : q.kind === 'jingle' ? 'Jingle' : 'Épisode')),
        h('div', { class: 'acts' }, h('button', { class: 'icon-btn', title: 'Retirer', onclick: () => { player.removeFromQueue(i); render(); } }, icon('x'))))))] : null,
    downloading.length ? [h('h2', {}, 'En cours de récupération'), h('div', { class: 'list' }, downloading.map(episodeRow))] : null,
    h('h2', {}, 'Prêts', h('span', { class: 'sub' }, ready.length ? String(ready.length) : '')),
    ready.length ? h('div', { class: 'list' }, ready.map(episodeRow)) : h('p', { class: 'muted' }, 'Rien en attente. Les épisodes de tes émissions arrivent ici avant l’heure.'),
    pool.length ? [h('h2', {}, 'Réserve musique et jingles', h('span', { class: 'sub' }, `${pool.length} · renouvelée d’elle-même`)), h('details', { class: 'more' }, h('summary', {}, 'Voir la réserve'), h('div', { class: 'list' }, pool.map(episodeRow)))] : null,
    errors.length ? [h('h2', {}, 'Échecs'), h('div', { class: 'list' }, errors.map(episodeRow))] : null,
    listened.length ? [h('h2', {}, 'Écoutés récemment', h('span', { class: 'sub' }, retentionLabel())), h('div', { class: 'list' }, listened.map(episodeRow))] : null,
  );
}

const retentionLabel = () => ({ listened: 'supprimés une heure après l’écoute', '1d': 'gardés 1 jour', '3d': 'gardés 3 jours', '7d': 'gardés 7 jours', '30d': 'gardés 30 jours' })[state.settings.retention];

function episodeRow(e) {
  const show = engine.showById(e.showId);
  const [originLabel, originCls] = ORIGIN[e.origin] || ['', ''];
  const sub = [show?.name, e.duration ? L.clock(e.duration) : '', e.src?.type === 'folder' ? 'dossier' : e.size ? L.megabytes(e.size) : '', new Date(e.addedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ');
  return h('div', { class: 'item', vars: { '--c': show?.color || 'rgb(var(--border-light))' } },
    h('span', { class: 'bar' }),
    h('div', { class: 'grow' },
      h('div', { class: 'row' }, h('span', { class: 't ellipsis' }, e.title), originLabel ? h('span', { class: `badge ${originCls}` }, originLabel) : null, e.pinned ? h('span', { class: 'badge' }, icon('pin'), 'Gardé') : null),
      h('div', { class: 'small muted ellipsis' }, e.status === 'error' ? h('span', { class: 'err' }, e.error) : e.note ? `${sub} · ${e.note}` : sub),
      e.status === 'downloading' ? h('div', { class: 'progress-thin', style: { marginTop: '6px' } }, h('i', { style: { width: `${Math.round((e.progress || 0) * 100)}%` } })) : null,
    ),
    h('div', { class: 'acts' },
      e.status === 'ready' ? [
        h('button', { class: 'icon-btn', title: 'Ajouter à la suite', onclick: () => { player.enqueueEpisode(e.id); render(); } }, icon('queue')),
        h('button', { class: 'icon-btn', title: e.pinned ? 'Ne plus garder' : 'Garder (jamais supprimé automatiquement)', onclick: () => { e.pinned = !e.pinned; changed(); } }, icon('pin')),
        h('button', { class: 'btn sm primary', onclick: () => player.playEpisode(e.id) }, icon('play'), e.video ? 'Regarder' : 'Écouter'),
      ] : null,
      e.status === 'error' && e.url ? h('button', { class: 'btn sm', onclick: () => engine.retry(e.id) }, icon('refresh'), 'Réessayer') : null,
      h('button', { class: 'icon-btn danger', title: 'Supprimer', onclick: () => engine.removeEpisode(e.id) }, icon('trash')),
    ),
  );
}

// Sources d'une catégorie, avec un raccourci pour en ajouter une.
function sourceList(category, emptyText) {
  const list = state.shows.filter((x) => x.category === category && (category !== 'other' || !x.scheduled));
  return h('div', { class: 'field' },
    h('div', { class: 'chips', style: { alignItems: 'center' } },
      list.length ? list.map((x) => h('span', { class: `chip ${x.enabled ? 'on' : ''}`, title: 'Modifier', onclick: () => { tab = 'shows'; openEditor(x); } }, icon(KIND[x.source.kind].icon), x.name)) : h('span', { class: 'small muted' }, emptyText),
      h('button', { class: 'btn sm', onclick: () => { tab = 'shows'; openEditor(null, '', category); } }, icon('plus'), { music: 'Source de musique', jingle: 'Source de jingles', other: 'Autre source' }[category]),
    ),
  );
}

// ── Réglages ─────────────────────────────────────────────────────────────────
// Une colonne de sections, chacune faite de lignes « libellé et explication à
// gauche, réglage à droite » ; un sommaire à côté pour y sauter, et une
// recherche qui ne garde que les lignes qui correspondent.
const SETTINGS_SECTIONS = [
  ['you', 'sun', 'Toi', '#f59e0b'],
  ['voice', 'volume', 'Voix', '#6366f1'],
  ['clock', 'clock', 'Horloge', '#0ea5e9'],
  ['play', 'play', 'Lecture', '#10b981'],
  ['between', 'music', 'Entre deux émissions', '#a78bfa'],
  ['matinale', 'sun', 'Ma matinale', '#f97316'],
  ['keep', 'download', 'Conservation', '#14b8a6'],
  ['subs', 'rss', 'Abonnements et outils', '#ec4899'],
];
let settingsQuery = '';

// Où Onda range ses épisodes : demandé une fois à Orbit (outil
// `files.location`, Orbit 1.25.9 et plus). Le dossier se change dans
// Réglages d'Orbit → Stockage ; une ancienne version d'Orbit ne connaît pas
// l'outil, on le dit au lieu d'afficher un chemin faux.
let ondaFolder = null; // null | { loading } | { path, custom } | { error }

function loadOndaFolder() {
  if (ondaFolder) return;
  ondaFolder = { loading: true };
  call('files', 'location').then((r) => {
    ondaFolder = r.ok ? { path: r.path, custom: r.custom } : { error: r.error || 'indisponible' };
    render();
  });
}

function ondaFolderRow() {
  loadOndaFolder();
  const f = ondaFolder || {};
  const hint = f.loading
    ? 'Recherche du dossier…'
    : f.error
      ? (f.error === 'unknown-action' ? 'Mets Orbit à jour (1.25.9 ou plus) pour voir et ouvrir ce dossier.' : `Dossier introuvable (${f.error}).`)
      : `${f.path}${f.custom ? ' — dossier choisi' : ''}. Pour le déplacer : Réglages d’Orbit → Stockage.`;
  return row('Dossier d’Onda', hint,
    h('button', {
      class: 'btn sm',
      disabled: !f.path,
      onclick: () => call('files', 'reveal').then((r) => !r.ok && toast(r.error || 'Ouverture impossible')),
    }, icon('folder'), 'Ouvrir le dossier'));
}

// Voix installées dans Orbit (outil `tts.voices`, Orbit 1.27.0 et plus),
// demandées une fois (puis sur « Actualiser la liste »).
let ondaVoices = null; // null | { loading } | { voices, default } | { error }

function loadOndaVoices(force = false) {
  if (ondaVoices && !force) return;
  ondaVoices = { loading: true };
  call('tts', 'voices').then((r) => {
    ondaVoices = r.ok ? { voices: r.voices || [], default: r.default || null } : { error: r.error || 'indisponible' };
    renderEditor(); // garde la position, éditeur ouvert ou non
  });
}

let langNames = null;
function langName(code) {
  try {
    langNames ||= new Intl.DisplayNames(['fr'], { type: 'language' });
    const n = langNames.of(code);
    return n && n !== code ? n.charAt(0).toUpperCase() + n.slice(1) : code;
  } catch {
    return code;
  }
}

// Choix d'une voix : la voix (ou la langue), puis le locuteur si la voix en a
// plusieurs, et un bouton pour l'écouter. `pref` : { voice, lang } ou null
// (= `inherit`, « comme … ») ; `onPick(pref | null)`.
function voicePicker(pref, onPick, { inherit = '', label = 'Voix', fallback = null } = {}) {
  loadOndaVoices();
  const v = ondaVoices || {};
  const voices = v.voices || [];
  const choices = L.voiceChoices(voices, langName);
  const current = pref ? L.normalizeVoicePref(pref) : null;
  const value = current ? L.voiceChoiceValue(current) : 'inherit';
  // Une voix enregistrée qui n'est plus installée reste affichée (Orbit
  // retombe sur sa langue, puis sur sa propre voix).
  if (current && !choices.some((c) => c.value === value)) {
    choices.push({ value, label: current.voice ? `${L.splitVoiceId(current.voice).model} (plus installée)` : langName(current.lang), group: current.voice ? 'Voix précise' : 'Par langue (la voix installée)', pref: current });
  }
  if (inherit) choices.unshift({ value: 'inherit', label: inherit, pref: null });
  const groups = [];
  for (const c of choices) {
    const g = groups.find((x) => x.name === (c.group || ''));
    if (g) g.items.push(c);
    else groups.push({ name: c.group || '', items: [c] });
  }
  const option = (c) => h('option', { value: c.value, selected: c.value === value }, c.label);
  const { model, speaker } = L.splitVoiceId(current?.voice || '');
  const speakers = current?.voice ? L.speakerOptions(voices.find((x) => x.id === model)) : [];
  return h('div', { class: 'row voice-pick' },
    h('select', {
      class: 'input',
      disabled: Boolean(v.loading),
      'aria-label': label,
      onchange: (e) => {
        const c = choices.find((x) => x.value === e.target.value);
        if (c) onPick(c.pref);
      },
    }, groups.map((g) => (g.name ? h('optgroup', { label: g.name }, g.items.map(option)) : g.items.map(option)))),
    speakers.length ? h('select', {
      class: 'input',
      'aria-label': `${label} — locuteur`,
      onchange: (e) => onPick({ ...current, voice: Number(e.target.value) ? `${model}#${e.target.value}` : model }),
    }, speakers.map((o) => h('option', { value: o.value, selected: o.value === (speaker || 0) }, o.label))) : null,
    h('button', { class: 'btn sm', title: 'Écouter cette voix', 'aria-label': `Écouter — ${label}`, onclick: () => player.sayHello(pref || fallback) }, icon('volume')));
}

const VOICE_USAGE_ROWS = [
  ['matinale', 'Ma matinale', 'La date, la météo et l’annonce de tes émissions.'],
  ['announce', 'Annonces de l’antenne', 'L’heure et la météo entre deux morceaux.'],
  ['jingle', 'Jingles voix', 'Les sources « Voix » du Studio ; chacune peut aussi avoir la sienne.'],
];

function voiceRows(save) {
  loadOndaVoices();
  const v = ondaVoices || {};
  const orbitName = v.default?.name ? ` (${v.default.name.replace(/^Orbit — /, '')})` : '';
  const hint = v.loading
    ? 'Recherche des voix d’Orbit…'
    : v.error
      ? (v.error === 'unknown-action' ? 'Mets Orbit à jour (1.27.0 ou plus) pour choisir la voix d’Onda ; en attendant, c’est la voix choisie dans Orbit.' : `Voix d’Orbit introuvables (${v.error}).`)
      : (v.voices || []).length
        ? `Celle qui parle partout, sauf choix ci-dessous. « Voix choisie dans Orbit »${orbitName} suit Réglages d’Orbit → Lecture vocale, quelle qu’en soit la langue.`
        : 'Aucune voix installée dans Orbit (Réglages → Lecture vocale) : la langue choisie est demandée à la voix du système.';
  const vf = state.settings.voiceFor;
  return [
    row('Voix d’Onda', hint, voicePicker(state.settings.voice, (pref) => save({ voice: pref || { voice: '', lang: '' } }), { label: 'Voix d’Onda' })),
    ...VOICE_USAGE_ROWS.map(([usage, title, why]) => row(title, why,
      voicePicker(vf[usage], (pref) => save({ voiceFor: { ...vf, [usage]: pref } }), { inherit: 'Comme la voix d’Onda', label: title, fallback: state.settings.voice }))),
    row('Nouvelle voix installée ?', 'Après en avoir installé une dans Orbit (Réglages → Lecture vocale).',
      h('button', { class: 'btn sm', onclick: () => loadOndaVoices(true) }, icon('refresh'), 'Actualiser la liste')),
  ];
}

function settingsView() {
  const s = state.settings;
  const save = (patch) => {
    engine.saveSettings(patch);
    render();
  };
  const m = s.matinale;
  const setM = (patch) => save({ matinale: { ...m, ...patch } });
  const select = (value, options, onChange) => h('select', { class: 'input', onchange: (e) => onChange(e.target.value) },
    options.map(([v, l]) => h('option', { value: v, selected: String(value) === String(v) }, l)));
  const sw = (checked, onChange, label) => h('input', { type: 'checkbox', class: 'switch', checked, 'aria-label': label, onchange: (e) => onChange(e.target.checked) });
  const toggle = (key, title, hint) => row(title, hint, sw(s[key], (v) => save({ [key]: v }), title));
  const disk = engine.diskBytes();
  const max = s.maxDiskMb * 1048576;

  const body = {
    you: [
      row('Ton prénom', '« Bonsoir Léa » à l’accueil, et dit par la voix d’Onda dans Ma matinale.',
        h('input', { class: 'input', value: s.userName, placeholder: 'Ton prénom', onchange: (e) => save({ userName: e.target.value }) })),
    ],
    voice: voiceRows(save),
    clock: [
      row('Préparer les épisodes', 'Combien de temps avant le passage Onda télécharge l’épisode.',
        select(s.prefetchMinutes, [[15, '15 min avant'], [30, '30 min avant'], [60, '1 h avant'], [180, '3 h avant'], [720, '12 h avant'], [1440, 'la veille']], (v) => save({ prefetchMinutes: Number(v) }))),
      row('Surveillance des liens', 'Rythme par défaut ; chaque source peut avoir le sien.',
        select(s.watchMinutes, [[30, 'toutes les 30 min'], [60, 'toutes les heures'], [180, 'toutes les 3 h'], [360, 'toutes les 6 h'], [1440, 'une fois par jour']], (v) => save({ watchMinutes: Number(v) }))),
      row('Vérifier le lendemain chaque soir', 'Une notification si une émission de demain n’a rien à jouer. Vide : jamais.',
        h('input', { class: 'input', type: 'time', value: s.checkAt, onchange: (e) => save({ checkAt: e.target.value }) })),
      toggle('notify', 'Notifications', '« C’est l’heure », nouveautés, enregistrements prêts.'),
      toggle('missed', 'Émissions manquées', 'Proposer ce qui est passé pendant qu’Orbit était fermé.'),
      toggle('respectFocus', 'Attendre la fin d’un Boost Air Focus', 'Sauf pour les émissions qui se lancent toutes seules.'),
    ],
    play: [
      row('Vitesse de lecture', 'Plus vite pour les émissions parlées, sans changer la voix.',
        select(s.speed, [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => [v, `${v}×`]), (v) => player.setSpeed(Number(v)))),
      toggle('skipSilence', 'Sauter les silences', engine.hasFfmpeg() ? 'Les blancs de plus d’une seconde sont passés.' : 'Demande ffmpeg (Paramètres d’Orbit → Téléchargements).'),
      toggle('normalize', 'Volume égalisé', 'Les épisodes trop forts sont baissés au niveau des autres.'),
    ],
    between: [
      row('Écart maximum', 'Quand deux émissions sont proches, Onda peut mettre de la musique d’ici là. Jamais obligatoire.',
        select(s.gapMinutes, [[0, 'jamais'], [5, '5 min'], [10, '10 min'], [20, '20 min'], [30, '30 min'], [60, '1 h']], (v) => save({ gapMinutes: Number(v) }))),
      row('Musique', 'Ce qui passe entre les deux.',
        select(s.filler, [['ask', 'Me demander à chaque fois'], ['music', 'Mes sources « Musique »'], ['generated', 'Composée par Onda'], ['stream', 'Une webradio'], ['none', 'Rien (silence)']], (v) => save({ filler: v }))),
      s.filler === 'stream' ? row('Webradio', 'L’adresse du flux.', h('input', { class: 'input mono', value: s.fillerStream, placeholder: 'https://…', onchange: (e) => save({ fillerStream: e.target.value }) })) : null,
      row('Sources « Musique »', '', null, sourceList('music', 'Aucune : la musique sera composée par Onda.')),
      toggle('autoChain', 'Lancer l’émission suivante à l’heure', 'Après la musique, sans rien demander.'),
      toggle('jingleBefore', 'Un jingle avant chaque émission', 'Pris au hasard dans tes sources « Jingle ».'),
      s.jingleBefore ? row('Sources « Jingle »', '', null, sourceList('jingle', 'Aucune source « Jingle » pour l’instant.')) : null,
    ],
    matinale: [
      row('Activer Ma matinale', 'La date, la météo, puis tes émissions — lues par la voix d’Onda (Réglages → Voix).', sw(m.enabled, (v) => setM({ enabled: v }), 'Activer Ma matinale')),
      ...(m.enabled ? [
        row('Heure', '', h('input', { class: 'input', type: 'time', value: m.at, onchange: (e) => setM({ at: e.target.value }) })),
        row('Jours', '', null, dayChips(m.days, (d) => setM({ days: d }))),
        row('Ville (météo)', m.lat != null ? 'Trouvée.' : 'Le nom d’une ville : la météo vient d’Open-Meteo.', h('input', {
          class: 'input',
          value: m.city,
          placeholder: 'Antananarivo',
          onchange: async (e) => {
            const r = await engine.geocode(e.target.value);
            if (r.ok) setM({ city: r.city, lat: r.lat, lon: r.lon });
            else {
              toast(r.error || 'Ville introuvable');
              setM({ city: e.target.value, lat: null, lon: null });
            }
          },
        })),
        row('Émissions de la matinale', '8 au plus, dans l’ordre où tu les choisis.', null,
          h('div', { class: 'chips' }, state.shows.length ? state.shows.map((sh) => h('span', { class: `chip ${m.showIds.includes(sh.id) ? 'on' : ''}`, onclick: () => setM({ showIds: m.showIds.includes(sh.id) ? m.showIds.filter((x) => x !== sh.id) : [...m.showIds, sh.id] }) }, sh.name)) : h('span', { class: 'small muted' }, 'Aucune émission pour l’instant.'))),
        row('Musique ensuite', '', select(m.musicMinutes, [[0, 'aucune'], [10, '10 min'], [20, '20 min'], [30, '30 min']], (v) => setM({ musicMinutes: Number(v) }))),
        row('Mode réveil', 'Se lance toute seule, en fondu.', sw(m.autoplay, (v) => setM({ autoplay: v }), 'Mode réveil')),
        row('Essayer', '', h('button', { class: 'btn sm', onclick: () => player.playMatinale() }, icon('play'), 'Écouter maintenant')),
      ] : []),
    ],
    keep: [
      row('Garder les épisodes', 'Les épisodes « gardés » (épingle) et les fichiers de tes dossiers ne sont jamais supprimés.',
        select(s.retention, [['listened', 'jusqu’à l’écoute (+1 h)'], ['1d', '1 jour'], ['3d', '3 jours'], ['7d', '7 jours'], ['30d', '30 jours']], (v) => save({ retention: v }))),
      row('Place maximum', `Utilisée : ${L.megabytes(disk)} (${Math.min(100, Math.round((disk / max) * 100))} %).`,
        select(s.maxDiskMb, [[500, '500 Mo'], [1000, '1 Go'], [2000, '2 Go'], [5000, '5 Go'], [10000, '10 Go'], [20000, '20 Go']], (v) => save({ maxDiskMb: Number(v) }))),
      ondaFolderRow(),
    ],
    subs: [
      row('Podcasts (OPML)', 'Reprendre tes podcasts depuis une autre application, ou les emporter ailleurs.',
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: importOpml }, icon('upload'), 'Importer'),
          h('button', { class: 'btn sm', onclick: () => call('dialog', 'saveText', { title: 'Onda — exporter les podcasts', name: 'onda-podcasts.opml', text: engine.exportOpml(), extensions: ['opml'] }).then((r) => r.ok && toast('Exporté.')) }, icon('download'), 'Exporter'))),
      row('Outils', engine.hasFfmpeg() ? 'Tout est là.' : 'Sans ffmpeg : pas de saut des silences, pas de directs HLS.',
        h('div', { class: 'row small' }, h('span', { class: 'badge ok' }, icon('check'), 'yt-dlp'), h('span', { class: `badge ${engine.hasFfmpeg() ? 'ok' : 'warn'}` }, icon(engine.hasFfmpeg() ? 'check' : 'alert'), 'ffmpeg'))),
    ],
  };
  const summaries = {
    clock: `${s.notify ? 'notifications' : 'sans notification'} · préparés ${({ 15: '15 min', 30: '30 min', 60: '1 h', 180: '3 h', 720: '12 h', 1440: 'la veille' })[s.prefetchMinutes] || ''} avant`,
    play: `${s.speed}×${s.skipSilence ? ' · sans silences' : ''}${s.normalize ? ' · volume égalisé' : ''}`,
    matinale: m.enabled ? `à ${m.at}` : 'désactivée',
    keep: `${L.megabytes(disk)} sur ${L.megabytes(max)}`,
  };

  const filter = (q) => {
    settingsQuery = q;
    const needle = q.trim().toLowerCase();
    for (const sec of root().querySelectorAll('.set-sec')) {
      let any = false;
      for (const r of sec.querySelectorAll('.set-row')) {
        const hit = !needle || r.dataset.q.includes(needle) || sec.dataset.q.includes(needle);
        r.hidden = !hit;
        any ||= hit;
      }
      sec.hidden = !any;
    }
  };
  queueMicrotask(() => {
    if (settingsQuery) filter(settingsQuery);
    // Le sommaire suit la lecture.
    const main = root().querySelector('.main');
    const spy = () => {
      const secs = [...root().querySelectorAll('.set-sec:not([hidden])')];
      const top = main.getBoundingClientRect().top + 90;
      const cur = secs.filter((el) => el.getBoundingClientRect().top <= top).at(-1) || secs[0];
      for (const a of root().querySelectorAll('.set-nav button[data-id]')) a.classList.toggle('on', a.dataset.id === cur?.dataset.id);
    };
    main?.addEventListener('scroll', spy, { passive: true });
    spy();
  });

  return h('div', {},
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Réglages'), h('p', { class: 'lead' }, 'Tout ce qui ne dépend pas d’une émission en particulier.'))),
    h('div', { class: 'settings' },
      h('nav', { class: 'set-nav' },
        h('input', { class: 'input', type: 'search', placeholder: 'Chercher un réglage', value: settingsQuery, 'aria-label': 'Chercher un réglage', oninput: (e) => filter(e.target.value) }),
        SETTINGS_SECTIONS.map(([id, ic, title, color]) => h('button', { 'data-id': id, vars: { '--k': color }, onclick: () => root().querySelector(`.set-sec[data-id="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, h('span', { class: 'set-ic' }, icon(ic)), title))),
      h('div', { class: 'set-body' },
        SETTINGS_SECTIONS.map(([id, ic, title, color]) => h('section', { class: 'set-sec', 'data-id': id, 'data-q': title.toLowerCase(), vars: { '--k': color } },
          h('header', {}, h('span', { class: 'set-ic' }, icon(ic)), h('h2', {}, title), summaries[id] ? h('span', { class: 'small muted set-sum' }, summaries[id]) : null),
          body[id].filter(Boolean)))),
    ),
  );
}

// Une ligne de réglage. `wide` : un contenu sur toute la largeur, sous le libellé.
function row(title, hint, control, wide = null) {
  return h('div', { class: `set-row ${wide ? 'wide' : ''}`, 'data-q': `${title} ${hint || ''}`.toLowerCase() },
    h('div', { class: 'set-label' }, h('b', {}, title), hint ? h('small', {}, hint) : null),
    control ? h('div', { class: 'set-ctl' }, control) : null,
    wide ? h('div', { class: 'set-wide' }, wide) : null);
}

// ── Antenne ──────────────────────────────────────────────────────────────────
const STEP_ICON = { music: 'music', jingle: 'wand', other: 'list', time: 'clock', weather: 'sun' };

const STEP_COLOR = { music: '#a78bfa', jingle: '#f59e0b', other: '#14b8a6', time: '#38bdf8', weather: '#84cc16' };

// La roue : un anneau découpé en créneaux, celui qui joue est allumé.
function rotationWheel(slots, current, size = 196) {
  const n = slots.length;
  const c = size / 2;
  const r = c - 12;
  const gap = n > 1 ? Math.min(0.08, (Math.PI * 2) / n / 5) : 0;
  const pt = (a, rad) => `${(c + rad * Math.sin(a)).toFixed(2)} ${(c - rad * Math.cos(a)).toFixed(2)}`;
  const arcs = slots.map((sl, i) => {
    const a0 = (i / n) * Math.PI * 2 + gap / 2;
    const a1 = ((i + 1) / n) * Math.PI * 2 - gap / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const on = i === current;
    const d = n === 1 ? `M ${pt(0, r)} A ${r} ${r} 0 1 1 ${pt(Math.PI * 1.999, r)}` : `M ${pt(a0, r)} A ${r} ${r} 0 ${large} 1 ${pt(a1, r)}`;
    return `<path d="${d}" fill="none" stroke="${STEP_COLOR[sl.kind] || '#888'}" stroke-width="${on ? 16 : 10}" stroke-linecap="round" opacity="${current < 0 || on ? 1 : 0.38}"/>`;
  }).join('');
  const el = svg(`<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".07" stroke-width="10"/>${arcs}`);
  el.setAttribute('viewBox', `0 0 ${size} ${size}`);
  el.setAttribute('class', 'wheel-ring');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// Replier / déplier : une préférence d'affichage, gardée dans la page
// (localStorage), jamais dans les données d'Onda.
const uiPref = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`onda.ui.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`onda.ui.${key}`, JSON.stringify(value));
    } catch {
      /* rien de grave : l'état revient à son défaut */
    }
  },
};
const chevron = (open) => {
  const mark = svg('<path d="m9 6 6 6-6 6"/>');
  mark.setAttribute('viewBox', '0 0 24 24');
  return h('span', { class: `chev ${open ? 'open' : ''}`, 'aria-hidden': 'true' }, mark);
};
// Une section de page repliable : titre cliquable, actions à droite.
function fold(id, title, sub, actions, body) {
  const open = uiPref.get(`fold.${id}`, true);
  return h('section', { class: `fold ${open ? 'open' : ''}` },
    h('h2', { class: 'fold-head' },
      h('button', { class: 'fold-toggle', 'aria-expanded': String(open), onclick: () => { uiPref.set(`fold.${id}`, !open); render(); } }, chevron(open), title, sub ? h('span', { class: 'sub' }, sub) : null),
      actions ? h('span', { class: 'fold-acts' }, actions) : null),
    open ? body : null);
}

function antennaView() {
  const a = state.settings.antenna;
  const st = player.antennaState(6);
  const saveA = (patch) => {
    engine.saveSettings({ antenna: { ...state.settings.antenna, ...patch } });
    render();
  };
  const setRot = (id, patch) => saveA({ rotations: state.settings.antenna.rotations.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const item = player.ps.item;
  const onAir = item?.antenna;
  const rot = st.rotation;
  const color = rot?.color || '#8b5cf6';
  const kicker = !st.on ? 'Éteinte' : st.idle ? 'En attente d’une plage' : onAir ? 'À l’antenne' : 'Reprend après ce qui joue';
  const counts = Object.fromEntries(['music', 'jingle', 'other'].map((c) => [c, engine.poolSources(c).length]));
  const usesMusic = a.rotations.some((r) => r.steps.some((x) => x.kind === 'music'));
  const nowLabel = onAir ? item.title : st.on && !st.idle ? '…' : '';
  const showName = onAir ? engine.showById(item.showId)?.name : '';
  const now = new Date();
  return h('div', { class: 'antenna-page' },
    h('div', { class: 'head' },
      h('div', {}, h('p', { class: 'eyebrow', style: { color } }, a.station), h('h1', { class: 'display' }, 'Antenne'), h('p', { class: 'lead' }, 'De la musique en continu, selon tes rotations. Les émissions passent à leur heure, puis l’antenne reprend.')),
    ),
    h('section', { class: `hero on-air ${st.on ? 'is-on' : ''}`, vars: { '--c': color } },
      h('div', { class: 'air-grid' },
        h('div', { class: 'wheel' },
          st.slots.length ? rotationWheel(st.slots, st.current) : rotationWheel([{ kind: 'music' }], -1),
          h('div', { class: 'wheel-center' },
            h('b', {}, now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })),
            h('small', {}, st.current >= 0 ? `créneau ${st.current + 1}/${st.slots.length}` : now.toLocaleDateString('fr-FR', { weekday: 'long' }))),
        ),
        h('div', { class: 'air-body' },
          h('div', { class: 'kicker' }, st.on ? h('span', { class: 'air-dot' }) : null, kicker),
          h('div', { class: 'title' }, rot ? rot.name : a.rotations.length ? 'Aucune rotation à cette heure' : 'Pas encore de rotation'),
          nowLabel ? h('div', { class: 'air-now' }, h('span', { class: `eq ${player.ps.playing ? '' : 'still'}` }, h('i'), h('i'), h('i')), h('span', { class: 'ellipsis' }, nowLabel), showName ? h('span', { class: 'muted ellipsis' }, `· ${showName}`) : null)
            : h('div', { class: 'what' }, rot ? L.windowSummary(rot) : a.rotations.length ? 'Les plages de tes rotations ne couvrent pas ce moment.' : 'Crée une rotation : une suite d’étapes rejouée en boucle.'),
          st.next.length ? h('div', { class: 'air-next' }, h('span', { class: 'small muted' }, st.on && !st.idle ? 'Ensuite' : 'Au menu'),
            st.next.map((x) => h('span', { class: 'air-step', vars: { '--k': STEP_COLOR[x.kind] } }, icon(STEP_ICON[x.kind]), x.label))) : null,
          h('div', { class: 'row wrap air-actions' },
            h('button', { class: `btn ${st.on ? '' : 'primary'} big`, disabled: !a.rotations.length, onclick: () => { player.antennaToggle(); render(); } }, icon(st.on ? 'stop' : 'live'), st.on ? 'Éteindre' : 'Allumer l’antenne'),
            onAir ? h('button', { class: 'btn', onclick: () => player.next() }, icon('next'), 'Passer') : null,
            h('label', { class: 'switch-line', title: 'Au début de la plage d’une rotation (une rotation « toujours » : dès qu’Orbit est ouvert). Éteinte à la main, elle attend la plage suivante.' },
              h('input', { type: 'checkbox', class: 'switch', checked: a.auto, onchange: (e) => saveA({ auto: e.target.checked }) }), 'S’allume toute seule'),
          ),
        ),
      ),
    ),
    usesMusic && !counts.music ? h('div', { class: 'banner' }, icon('music'), h('div', { class: 'grow' }, h('b', {}, 'Aucune source « Musique » : '), 'Onda compose la musique elle-même. Ajoute un dossier ou des liens pour jouer la tienne.'),
      h('button', { class: 'btn sm primary', onclick: () => openEditor(null, '', 'music') }, icon('plus'), 'Source de musique')) : null,
    h('div', { class: 'legend air-legend' }, L.STEP_KINDS.map((k) => h('span', {}, h('i', { class: 'dot', style: { background: STEP_COLOR[k] } }), L.STEP_LABEL[k]))),
    fold('rotations', 'Rotations', `${a.rotations.length || 'aucune'} · la plus précise pour l’heure l’emporte`, [
      a.rotations.length > 1 ? h('button', { class: 'btn sm ghost', onclick: () => { rotOpen = rotOpen.size ? new Set() : new Set(a.rotations.map((r) => r.id)); uiPref.set('rotOpen', [...rotOpen]); render(); } }, rotOpen.size ? 'Tout replier' : 'Tout déplier') : null,
      h('button', { class: 'btn sm', disabled: a.rotations.length >= L.MAX_ROTATIONS, onclick: () => { const r = newRotation(a.rotations.length); rotOpen.add(r.id); uiPref.set('rotOpen', [...rotOpen]); saveA({ rotations: [...a.rotations, r] }); } }, icon('plus'), 'Nouvelle rotation'),
    ], a.rotations.length ? h('div', { class: 'rotations' }, a.rotations.map((r) => rotationCard(r, rot?.id === r.id && st.on, setRot, saveA))) : h('p', { class: 'muted' }, 'Aucune rotation. « Nouvelle rotation » en propose une à adapter : jingle, musique ×3, l’heure, musique ×2.')),
    fold('studio', 'Studio voix', 'jingles et messages fabriqués avec la voix d’Orbit', null, studioSection()),
    fold('announce', 'Annonce de l’heure', a.announce.enabled ? `toutes les ${a.announce.every === 60 ? 'heures' : `${a.announce.every} min`}` : 'désactivée', null,
      announceCard(a.announce, (patch) => saveA({ announce: { ...state.settings.antenna.announce, ...patch } }))),
    fold('pools', 'Ce que l’antenne fait tourner', `${counts.music} musique · ${counts.jingle} jingle · ${counts.other} autre`, null,
      h('div', { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' } },
        h('section', { class: 'card' }, h('h2', { style: { marginTop: 0 } }, icon('radio'), 'Nom de l’antenne'),
          h('input', { class: 'input', value: a.station, placeholder: 'Onda', onchange: (e) => saveA({ station: e.target.value }) }),
          h('div', { class: 'hint' }, 'Dit par {station} dans les jingles voix et l’annonce de l’heure.')),
        [['music', 'Musique', 'Aucune : Onda compose.'], ['jingle', 'Jingles (fichiers)', 'Aucun : les jingles voix suffisent.'], ['other', 'Autre (sans horaire)', 'Chroniques, pubs, extraits…']].map(([c, title, empty]) =>
          h('section', { class: 'card' }, h('h2', { style: { marginTop: 0 } }, icon(STEP_ICON[c]), title), sourceList(c, empty))))),
  );
}

// Studio voix : les sources « Voix » (jingles, messages), et les modèles.
function studioSection() {
  const list = state.shows.filter((x) => x.source.kind === 'voice');
  return h('div', {},
    h('div', { class: 'chips', style: { marginBottom: '12px' } },
      h('span', { class: 'small muted', style: { alignSelf: 'center' } }, 'Nouveau, d’après un modèle :'),
      L.VOICE_TEMPLATES.map((t) => h('button', { class: 'chip', onclick: () => openEditor(null, '', t.category || 'jingle', t) }, icon('wand'), t.name)),
      h('button', { class: 'chip', onclick: () => openEditor(null, '', 'jingle', { name: 'Mon jingle', text: '{station}.' }) }, icon('plus'), 'Vierge')),
    list.length ? h('div', { class: 'voice-grid' }, list.map(voiceCard)) : h('p', { class: 'muted' }, 'Aucun jingle voix. Choisis un modèle : Onda le fabrique en fichier audio, et il passe dans les étapes « Jingle », avant l’heure ou avant une émission.'),
  );
}

function voiceCard(x) {
  const spec = x.source.voice;
  const ready = engine.voiceReady(x);
  const err = engine.voiceError(x.id);
  const making = engine.isMakingVoice(x.id);
  const listen = async (e) => {
    const b = e.currentTarget;
    b.classList.add('busy');
    try {
      const ep = await engine.voiceEpisode(x);
      const url = ep ? await call('files', 'url', { file: ep.src.file }) : null;
      if (url?.ok) await player.playTrial(url.url);
      else toast(engine.voiceError(x.id) || 'Fabrication impossible');
    } finally {
      b.classList.remove('busy');
    }
  };
  return h('section', { class: `card voice-card ${x.enabled ? '' : 'off'}` },
    h('div', { class: 'row' },
      h('button', { class: 'voice-play', title: 'Écouter le fichier', onclick: listen }, icon('play')),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('b', { class: 'ellipsis', style: { display: 'block' } }, x.name),
        h('div', { class: 'small muted ellipsis' }, `« ${engine.voiceText(spec)} »`)),
      h('button', { class: 'icon-btn', title: 'Modifier', onclick: () => openEditor(x) }, icon('edit')),
    ),
    h('div', { class: 'voice-tags' },
      h('span', { class: `badge ${err ? 'warn' : ready ? 'ok' : 'info'}`, title: err || '' }, icon(err ? 'alert' : making ? 'loader' : ready ? 'check' : 'clock', making ? 'spin' : ''), err ? 'À voir' : making ? 'Fabrication…' : ready ? `Fichier · ${L.clock(ready.duration)}` : 'À fabriquer'),
      x.category === 'other' ? h('span', { class: 'badge' }, 'Message') : null,
      spec.bed ? h('span', { class: 'badge violet' }, icon('music'), BED_LABEL[spec.bed]) : null,
      spec.fxStart ? h('span', { class: 'badge' }, '▶ ', FX_LABEL[spec.fxStart]) : null,
      spec.fxEnd ? h('span', { class: 'badge' }, FX_LABEL[spec.fxEnd], ' ■') : null),
    err ? h('div', { class: 'small err', style: { marginTop: '8px' } }, err) : null,
  );
}

// Éditeur d'une source « Voix ».
let voiceTry = { busy: false, msg: '' };
const VOICE_VARS = [['{station}', 'nom de l’antenne'], ['{nom}', 'ton prénom'], ['{jour}', 'mardi 9 décembre'], ['{date}', 'avec l’année'], ['{demain}', 'demain'], ['{heure}', 'heure de fabrication']];
function voiceFields(src) {
  const v = src.voice || (src.voice = L.normalizeVoiceSpec(L.VOICE_TEMPLATES[0]));
  let area;
  const insert = (token) => {
    const a = area.selectionStart ?? v.text.length;
    const b = area.selectionEnd ?? a;
    v.text = v.text.slice(0, a) + token + v.text.slice(b);
    area.value = v.text;
    area.focus();
    area.setSelectionRange(a + token.length, a + token.length);
  };
  const fx = (key, label) => h('label', { class: 'field' }, h('span', {}, label), h('select', { class: 'input', onchange: (e) => set(`source.voice.${key}`, e.target.value) },
    L.VOICE_FX.map((f) => h('option', { value: f, selected: v[key] === f }, f ? FX_LABEL[f] : 'Aucun'))));
  const range = (key, label, hint) => h('label', { class: 'field' }, h('span', {}, `${label} : `, h('b', { 'data-out': key }, `${v[key]} %`)),
    h('input', { type: 'range', min: 0, max: 100, value: v[key], oninput: (e) => { v[key] = Number(e.target.value); e.target.closest('.field').querySelector(`[data-out=${key}]`).textContent = `${v[key]} %`; } }),
    hint ? h('div', { class: 'hint' }, hint) : null);
  const trial = async () => {
    voiceTry = { busy: true, msg: '' };
    renderEditor();
    const res = await engine.previewVoice(v);
    voiceTry = { busy: false, msg: res.ok ? `Fabriqué (${L.clock(res.duration)}, voix : ${{ piper: 'Piper', mms: 'MMS', 'mms-tts': 'MMS', elevenlabs: 'ElevenLabs', system: 'système' }[res.engine] || 'Orbit'}).` : res.error };
    renderEditor();
    if (res.ok) player.playTrial(res.url);
  };
  return h('div', { class: 'studio' },
    h('div', { class: 'chips', style: { marginBottom: '12px' } }, L.VOICE_TEMPLATES.map((t) => h('button', {
      class: 'chip',
      title: t.text,
      onclick: () => {
        // Un modèle change le texte et le mixage, pas la voix choisie.
        src.voice = { ...L.normalizeVoiceSpec(t), voice: v.voice || null };
        if (!draft.name) draft.name = t.name;
        renderEditor();
      },
    }, icon('wand'), t.name))),
    h('label', { class: 'field' }, h('span', {}, 'Texte dit par la voix'),
      (area = h('textarea', { class: 'input studio-text', rows: 3, maxlength: 400, oninput: (e) => { v.text = e.target.value; } }, v.text)),
      h('div', { class: 'chips', style: { marginTop: '6px' } }, VOICE_VARS.map(([token, label]) => h('button', { class: 'chip', title: label, onclick: () => insert(token) }, token)))),
    h('div', { class: 'cols' },
      h('label', { class: 'field' }, h('span', {}, 'Fond musical'), h('select', { class: 'input', onchange: (e) => set('source.voice.bed', e.target.value, true) },
        L.VOICE_BEDS.map((b) => h('option', { value: b, selected: v.bed === b }, b ? BED_LABEL[b] : 'Aucun')))),
      fx('fxStart', 'Effet d’ouverture'),
      fx('fxEnd', 'Effet de fin'),
      h('label', { class: 'field' }, h('span', {}, 'Avant la voix (s)'), h('input', { class: 'input', type: 'number', min: 0, max: 8, step: 0.1, value: v.pre, onchange: (e) => set('source.voice.pre', Number(e.target.value)) })),
      h('label', { class: 'field' }, h('span', {}, 'Après la voix (s)'), h('input', { class: 'input', type: 'number', min: 0, max: 8, step: 0.1, value: v.post, onchange: (e) => set('source.voice.post', Number(e.target.value)) })),
    ),
    h('div', { class: 'field' }, h('span', {}, 'Voix de ce jingle'),
      voicePicker(v.voice, (pref) => set('source.voice.voice', pref, true), { inherit: 'Comme les jingles (Réglages → Voix)', label: 'Voix de ce jingle', fallback: L.voiceFor(state.settings, 'jingle') })),
    v.bed ? h('div', { class: 'cols' }, range('bedLevel', 'Volume du fond'), range('duck', 'Fond pendant la voix', 'La musique baisse sous la voix, puis remonte.')) : null,
    h('div', { class: 'row wrap', style: { marginTop: '6px' } },
      h('button', { class: 'btn primary sm', disabled: voiceTry.busy || !v.text.trim(), onclick: trial }, icon(voiceTry.busy ? 'loader' : 'play', voiceTry.busy ? 'spin' : ''), voiceTry.busy ? 'Fabrication…' : 'Fabriquer et écouter'),
      h('span', { class: `small ${voiceTry.msg && !/^Fabriqué/.test(voiceTry.msg) ? 'err' : 'muted'}` }, voiceTry.msg || 'Avec la voix choisie ci-dessus ; une voix Piper donne le plus beau résultat.'),
    ),
  );
}

// La première : « toute la journée » ; les suivantes, une plage à régler.
let rotSeq = 0;
function newRotation(n) {
  const r = L.defaultRotation(() => `r${Date.now().toString(36)}${(rotSeq += 1).toString(36)}`);
  return n ? { ...r, name: `Rotation ${n + 1}`, color: COLORS[(n + 2) % COLORS.length], from: '18:00', until: '23:00' } : r;
}

// Rotations dépliées (les autres ne montrent qu'une ligne résumée).
let rotOpen = new Set(uiPref.get('rotOpen', []));
function rotationCard(r, live, setRot, saveA) {
  const setSteps = (steps) => setRot(r.id, { steps });
  const move = (i, d) => {
    const steps = [...r.steps];
    const [x] = steps.splice(i, 1);
    steps.splice(Math.max(0, Math.min(steps.length, i + d)), 0, x);
    setSteps(steps);
  };
  const total = r.steps.reduce((t, x) => t + x.count, 0);
  const open = rotOpen.has(r.id);
  const toggle = () => {
    if (open) rotOpen.delete(r.id);
    else rotOpen.add(r.id);
    uiPref.set('rotOpen', [...rotOpen]);
    render();
  };
  const remove = () => confirmBox(`Supprimer la rotation « ${r.name} » ?`) && saveA({ rotations: state.settings.antenna.rotations.filter((x) => x.id !== r.id) });
  // La suite des étapes en un coup d'œil : une pastille par étape.
  const strip = h('div', { class: 'rot-strip', title: L.rotationSummary(r, (id) => engine.showById(id)?.name || '') },
    r.steps.map((x) => h('span', { class: 'rot-pill', vars: { '--k': STEP_COLOR[x.kind] } }, icon(STEP_ICON[x.kind]), x.count > 1 ? `×${x.count}` : null)));
  if (!open) {
    return h('section', { class: `card rotation folded ${live ? 'live' : ''}`, vars: { '--c': r.color } },
      h('div', { class: 'rot-line', role: 'button', tabindex: 0, 'aria-expanded': 'false', onclick: (e) => !e.target.closest('.icon-btn') && toggle(), onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle()) },
        chevron(false),
        h('span', { class: 'rot-color' }),
        h('b', { class: 'rot-title ellipsis' }, r.name),
        live ? h('span', { class: 'badge live' }, h('span', { class: 'air-dot' }), 'En cours') : h('span', { class: 'badge' }, icon('clock'), L.windowSummary(r)),
        strip,
        h('span', { class: 'small muted rot-total' }, `${total} créneau${total > 1 ? 'x' : ''}`),
        h('button', { class: 'icon-btn', title: 'Modifier', onclick: toggle }, icon('edit')),
        h('button', { class: 'icon-btn danger', title: 'Supprimer la rotation', onclick: remove }, icon('trash'))));
  }
  return h('section', { class: `card rotation ${live ? 'live' : ''}`, vars: { '--c': r.color } },
    h('div', { class: 'row rot-head' },
      h('button', { class: 'icon-btn', title: 'Replier', 'aria-expanded': 'true', onclick: toggle }, chevron(true)),
      h('span', { class: 'rot-color' }),
      h('input', { class: 'input rot-name', value: r.name, 'aria-label': 'Nom de la rotation', onchange: (e) => setRot(r.id, { name: e.target.value }) }),
      live ? h('span', { class: 'badge live' }, h('span', { class: 'air-dot' }), 'En cours') : h('span', { class: 'badge' }, L.windowSummary(r)),
      h('button', { class: 'icon-btn danger', title: 'Supprimer la rotation', onclick: remove }, icon('trash')),
    ),
    h('div', { class: 'cols rot-window' },
      h('div', { class: 'field' }, h('span', { class: 'small muted' }, 'Jours (aucun : tous)'), dayChips(r.days, (days) => setRot(r.id, { days }))),
      h('div', { class: 'row', style: { gap: '8px', alignItems: 'flex-end' } },
        h('label', { class: 'field' }, h('span', {}, 'De'), h('input', { class: 'input', type: 'time', value: r.from, onchange: (e) => setRot(r.id, { from: e.target.value }) })),
        h('label', { class: 'field' }, h('span', {}, 'À'), h('input', { class: 'input', type: 'time', value: r.until, onchange: (e) => setRot(r.id, { until: e.target.value }) })),
      ),
    ),
    h('div', { class: 'small muted', style: { margin: '2px 0 8px' } }, `${total} créneau${total > 1 ? 'x' : ''}, rejoués en boucle. Heures vides : toute la journée ; « 22:00 → 02:00 » passe minuit.`),
    h('ol', { class: 'steps' }, r.steps.map((x, i) => stepRow(r, x, i, setSteps, move))),
    h('div', { class: 'chips', style: { marginTop: '10px' } },
      L.STEP_KINDS.map((k) => h('button', {
        class: 'chip',
        disabled: r.steps.length >= L.MAX_STEPS,
        onclick: () => setSteps([...r.steps, { kind: k, count: 1, sourceId: '' }]),
      }, icon('plus'), L.STEP_LABEL[k]))),
  );
}

function stepRow(r, x, i, setSteps, move) {
  const spoken = x.kind === 'time' || x.kind === 'weather';
  const update = (patch) => setSteps(r.steps.map((y, j) => (j === i ? { ...y, ...patch } : y)));
  const sources = spoken ? [] : engine.poolSources(x.kind).map((src) => ({ id: src.id, name: src.source.kind === 'voice' ? `${src.name} (voix)` : src.name }));
  const note = x.kind === 'weather' && !engine.hasWeatherCity() ? 'Ville à choisir dans Réglages → Ma matinale' : x.kind === 'time' ? 'Texte de l’annonce ci-dessous' : !sources.length ? (x.kind === 'music' ? 'Aucune source : musique composée' : 'Aucune source : passé') : '';
  return h('li', { class: 'step-row', 'data-kind': x.kind },
    h('span', { class: 'step-ic' }, icon(STEP_ICON[x.kind])),
    h('select', { class: 'input', 'aria-label': 'Étape', onchange: (e) => update({ kind: e.target.value, sourceId: '' }) }, L.STEP_KINDS.map((k) => h('option', { value: k, selected: k === x.kind }, L.STEP_LABEL[k]))),
    !spoken ? h('select', { class: 'input grow', 'aria-label': 'Source', onchange: (e) => update({ sourceId: e.target.value }) },
      h('option', { value: '', selected: !x.sourceId }, sources.length > 1 ? 'N’importe laquelle' : sources.length ? sources[0].name : '—'),
      sources.length > 1 ? sources.map((src) => h('option', { value: src.id, selected: src.id === x.sourceId }, src.name)) : null) : h('span', { class: 'grow' }),
    !spoken ? h('label', { class: 'step-count', title: 'Combien à la suite' }, '×', h('input', { class: 'input', type: 'number', min: 1, max: 10, value: x.count, onchange: (e) => update({ count: Number(e.target.value) || 1 }) })) : null,
    note ? h('span', { class: 'small muted step-note' }, note) : null,
    h('div', { class: 'acts' },
      h('button', { class: 'icon-btn', title: 'Monter', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'icon-btn', title: 'Descendre', disabled: i === r.steps.length - 1, onclick: () => move(i, 1) }, '↓'),
      h('button', { class: 'icon-btn danger', title: 'Retirer', onclick: () => setSteps(r.steps.filter((_, j) => j !== i)) }, icon('x')),
    ),
  );
}

function announceCard(an, save) {
  return h('section', { class: 'card' },
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: an.enabled, onchange: (e) => save({ enabled: e.target.checked }) }),
      h('div', {}, h('b', {}, 'Dire l’heure régulièrement'), h('small', {}, 'Par la voix d’Orbit, quand l’antenne est allumée. Une étape « L’heure » d’une rotation la dit aussi.'))),
    h('div', { class: 'cols' },
      h('label', { class: 'field' }, h('span', {}, 'Quand'), h('select', { class: 'input', onchange: (e) => save({ every: Number(e.target.value) }) },
        [[60, 'à chaque heure pile'], [30, 'toutes les demi-heures'], [15, 'tous les quarts d’heure']].map(([v, l]) => h('option', { value: v, selected: an.every === v }, l)))),
      h('label', { class: 'field' }, h('span', {}, 'Comment'), h('select', { class: 'input', onchange: (e) => save({ mode: e.target.value }) },
        h('option', { value: 'between', selected: an.mode === 'between' }, 'Entre deux morceaux (jusqu’à 10 min après)'),
        h('option', { value: 'over', selected: an.mode === 'over' }, 'À l’heure pile, par-dessus la musique'))),
      h('label', { class: 'field' }, h('span', {}, 'De'), h('input', { class: 'input', type: 'time', value: an.from, onchange: (e) => save({ from: e.target.value }) })),
      h('label', { class: 'field' }, h('span', {}, 'À'), h('input', { class: 'input', type: 'time', value: an.until, onchange: (e) => save({ until: e.target.value }) })),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Texte'), h('input', { class: 'input', value: an.text, placeholder: L.DEFAULT_ANNOUNCE_TEXT, onchange: (e) => save({ text: e.target.value }) }),
      h('div', { class: 'hint' }, '{heure} : « 14 heures 30 » · {nom} : ton prénom · {jour} : « mardi 9 décembre ». Ex. : « Onda, il est {heure}. »')),
    h('div', { class: 'row wrap' },
      h('label', { class: 'check', style: { margin: 0 } }, h('input', { type: 'checkbox', checked: an.jingle, onchange: (e) => save({ jingle: e.target.checked }) }), h('div', {}, h('b', {}, 'Un jingle juste avant'), h('small', {}, 'Entre deux morceaux seulement.'))),
      h('button', { class: 'btn sm', style: { marginLeft: 'auto' }, onclick: () => player.sayTimeNow() }, icon('volume'), 'Écouter un essai'),
    ),
  );
}

const views = { today: todayView, antenna: antennaView, week: weekView, shows: showsView, queue: queueView, settings: settingsView };

// ── Lecteur ──────────────────────────────────────────────────────────────────
let playerEl = null;
function playerBar() {
  const p = player.ps;
  const item = p.item;
  const show = item ? engine.showById(item.showId) : null;
  const isEp = item?.kind === 'episode';
  const s = state.settings;
  const sub = !item ? '' : item.antenna ? `Antenne${show ? ` · ${show.name}` : ''}` : item.kind === 'filler' ? 'Musique d’enchaînement' : item.once ? `${L.siteOf(item.url)} · une seule fois` : item.kind === 'stream' ? `En direct${item.until ? ` jusqu’à ${L.hm(item.until)}` : ''}` : item.kind === 'speech' ? 'Ma matinale' : show?.name || 'Onda';
  const seek = h('input', { type: 'range', min: 0, max: Math.max(1, Math.round(p.duration || 1)), value: Math.round(p.position || 0), disabled: !isEp, oninput: (e) => player.seekTo(Number(e.target.value)) });
  const pos = h('span', {}, L.clock(p.position));
  playerEl = { seek, pos };
  const isVideo = player.isVideoPlaying();
  return h('footer', { class: `player ${item || p.error ? '' : 'hidden'}` },
    h('div', { class: 'now' },
      item?.kind === 'filler' ? cover({ color: '#8b5cf6', icon: 'music' }, 48) : item?.kind === 'speech' && item.antenna ? cover({ color: '#38bdf8', icon: 'clock' }, 48) : item?.kind === 'voice' ? cover({ color: '#f59e0b', icon: 'wand' }, 48) : item?.kind === 'track' ? cover({ image: item.image || state.images[item.showId] || '', color: show?.color || '#8b5cf6', name: show?.name || item.title }, 48) : item?.kind === 'episode' ? episodeCover(engine.episodeById(item.id), 48) : showCover(show || { name: item?.title, color: '#0ea5e9' }, 48),
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis', style: { fontWeight: 600 }, title: item?.title || '' }, item?.title || ''),
        h('div', { class: 'small muted ellipsis' }, p.error ? h('span', { class: 'msg' }, p.error) : `${sub}${p.queue.length ? ` · ensuite : ${p.queue[0].title}` : ''}`),
      ),
    ),
    h('div', { class: 'controls' },
      h('div', { class: 'buttons' },
        h('button', { class: 'icon-btn', title: 'Reculer de 15 s', disabled: !isEp, onclick: () => player.seekBy(-15) }, icon('back15')),
        h('button', { class: 'play', title: p.playing ? 'Pause' : 'Lecture', onclick: () => player.togglePause() }, icon(p.playing ? 'pause' : 'play')),
        h('button', { class: 'icon-btn', title: 'Avancer de 30 s', disabled: !isEp, onclick: () => player.seekBy(30) }, icon('fwd30')),
        h('button', { class: 'icon-btn', title: 'Suivant', onclick: () => player.next() }, icon('next')),
        item?.kind === 'track' && item.key && item.showId ? h('button', { class: 'icon-btn', title: 'Ne plus jamais jouer ce morceau', 'aria-label': 'Ne plus jamais jouer ce morceau', onclick: () => { engine.banTrack(item.showId, item.key); toast('Ce morceau ne passera plus.'); player.next(); } }, icon('ban')) : null,
      ),
      isEp ? h('div', { class: 'seek' }, pos, seek, h('span', {}, L.clock(p.duration))) : null,
    ),
    h('div', { class: 'side' },
      h('select', { class: 'input', title: 'Vitesse', onchange: (e) => player.setSpeed(Number(e.target.value)) }, [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => h('option', { value: v, selected: s.speed === v }, `${v}×`))),
      h('select', {
        class: 'input',
        title: 'Minuterie de sommeil',
        onchange: (e) => player.setSleep(e.target.value === 'end' ? 'end' : Number(e.target.value)),
      },
      h('option', { value: 0 }, p.sleepUntil ? `Sommeil ${L.hm(p.sleepUntil)}` : p.sleepAtEnd ? 'Sommeil : fin' : 'Sommeil'),
      [[15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 h'], ['end', 'Fin de l’épisode'], [0, 'Désactivée']].map(([v, l]) => h('option', { value: v }, l))),
      icon('volume'),
      h('input', { type: 'range', class: 'vol', min: 0, max: 100, value: Math.round(s.volume * 100), oninput: (e) => player.setVolume(Number(e.target.value) / 100) }),
      isVideo ? h('div', { class: 'video-modes', role: 'group', 'aria-label': 'Affichage de la vidéo' },
        [['theater', 'theater', 'Cinéma'], ['pip', 'pip', 'Vignette déplaçable et redimensionnable'], ['hidden', 'eyeOff', 'Masquer l’image (son seul)']].map(([mode, ic, label]) =>
          h('button', { class: `icon-btn ${s.videoMode === mode ? 'on' : ''}`, title: label, 'aria-label': label, 'aria-pressed': s.videoMode === mode ? 'true' : 'false', onclick: () => setVideoMode(mode) }, icon(ic)))) : null,
      h('button', { class: 'icon-btn', title: 'Arrêter', onclick: () => player.stop() }, icon('stop')),
    ),
  );
}

// ── Vidéo : cinéma, vignette déplaçable ou masquée ──────────────────────────
// Le panneau vit hors du rendu (document.body) : redessiner l'interface ne
// coupe pas l'image. Cinéma : il couvre la zone de contenu, au-dessus du
// lecteur. Vignette : une petite fenêtre qu'on déplace où l'on veut. Masquée :
// le son seul.
let dock = null;
function videoDock() {
  if (dock) return dock;
  const video = player.plainVideo();
  const title = h('div', { class: 'vd-title ellipsis' });
  const btn = (ic, label, fn) => h('button', { class: 'vd-btn', title: label, 'aria-label': label, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ic));
  const modeBtn = btn('pip', 'Vignette', () => setVideoMode(state.settings.videoMode === 'pip' ? 'theater' : 'pip'));
  const bar = h('div', { class: 'vd-bar' }, title,
    btn('expand', 'Plein écran', () => (document.fullscreenElement ? document.exitFullscreen() : dock.el.requestFullscreen?.())?.catch?.(() => {})),
    modeBtn,
    btn('eyeOff', 'Masquer l’image', () => setVideoMode('hidden')));
  const el = h('div', { class: 'video-dock', hidden: true }, video, bar);
  video.addEventListener('click', () => player.togglePause());
  video.addEventListener('dblclick', () => setVideoMode(state.settings.videoMode === 'pip' ? 'theater' : 'pip'));
  // Vignette : glisser pour la déplacer (sa place est gardée).
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (!el.classList.contains('pip') || e.button !== 0 || e.target.closest('button')) return;
    const r = el.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, moved: false, pos: null };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const left = Math.min(Math.max(0, e.clientX - drag.dx), innerWidth - drag.w);
    const top = Math.min(Math.max(0, e.clientY - drag.dy), innerHeight - drag.h);
    if (!drag.moved && Math.abs(e.movementX) + Math.abs(e.movementY) < 1) return;
    drag.moved = true;
    el.classList.add('dragging');
    drag.pos = { right: Math.round(innerWidth - left - drag.w), bottom: Math.round(innerHeight - top - drag.h) };
    el.style.right = `${drag.pos.right}px`;
    el.style.bottom = `${drag.pos.bottom}px`;
  });
  const end = (e) => {
    if (!drag) return;
    const { moved, pos } = drag;
    drag = null;
    el.classList.remove('dragging');
    try { el.releasePointerCapture(e.pointerId); } catch { /* déjà relâché */ }
    if (moved && pos) engine.saveSettings({ videoPos: pos });
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  document.body.append(el);
  const width = videoSizer(el, 'onda-pip-width', updateVideoDock);
  dock = { el, title, modeBtn, width };
  return dock;
}

function setVideoMode(mode) {
  engine.saveSettings({ videoMode: mode });
  updateVideoDock();
}

function updateVideoDock() {
  const playing = player.isVideoPlaying();
  if (!playing && !dock) return;
  const d = videoDock();
  const mode = state.settings.videoMode;
  const show = playing && mode !== 'hidden';
  // Le cadre d'un direct s'ajoute une fois pour toutes : le déplacer le recharge.
  const current = playing ? player.videoElement() : null;
  if (current && !current.isConnected) d.el.prepend(current);
  for (const media of d.el.querySelectorAll('.onda-video')) media.hidden = media !== current;
  d.el.hidden = !show;
  if (!show) return;
  d.title.textContent = player.ps.item?.title || '';
  d.el.classList.toggle('theater', mode === 'theater');
  d.el.classList.toggle('pip', mode === 'pip');
  d.modeBtn.title = mode === 'pip' ? 'Agrandir (cinéma)' : 'Vignette';
  d.modeBtn.setAttribute('aria-label', d.modeBtn.title);
  d.modeBtn.replaceChildren(icon(mode === 'pip' ? 'theater' : 'pip'));
  const railRight = Math.round(document.querySelector('.rail')?.getBoundingClientRect().right || 0);
  const playerH = Math.round(document.querySelector('.player:not(.hidden)')?.getBoundingClientRect().height || 0);
  if (mode === 'theater') {
    Object.assign(d.el.style, { left: `${railRight}px`, top: '0px', right: '0px', bottom: `${playerH}px`, width: '', height: '' });
  } else {
    const pos = state.settings.videoPos;
    const w = d.width(Math.min(420, Math.max(240, Math.round(innerWidth * 0.28))));
    const hgt = Math.round((w * 9) / 16);
    const right = Math.min(pos ? pos.right : 20, Math.max(0, innerWidth - w));
    const bottom = Math.min(pos ? pos.bottom : playerH + 20, Math.max(0, innerHeight - hgt));
    Object.assign(d.el.style, { left: 'auto', top: 'auto', right: `${right}px`, bottom: `${bottom}px`, width: `${w}px`, height: `${hgt}px` });
  }
}
window.addEventListener('resize', () => updateVideoDock());

// La position avance sans tout redessiner.
function updatePosition() {
  if (!playerEl) return;
  if (document.activeElement !== playerEl.seek) playerEl.seek.value = Math.round(player.ps.position || 0);
  playerEl.pos.textContent = L.clock(player.ps.position);
}

// ── Commandes d'Orbit (palette, clic droit, automatisations, assistant) ──────
async function onCommand(ev) {
  const { command, args = {}, origin, context } = ev;
  let result;
  try {
    result = await runCommand(command, args, origin, context);
  } catch (err) {
    result = { ok: false, error: String(err?.message || err) };
  }
  call('app', 'reply', { replyId: ev.replyId, result });
}

async function runCommand(command, args, origin, context) {
  if (origin === 'prompt') {
    player.answerPrompt(args.prompt, command);
    return { ok: true };
  }
  switch (command) {
    case 'now': {
      const res = await player.playLink(context?.url || args.url, context?.title || '', { origin });
      if (!res.ok || res.waiting) call('notify', 'show', { title: res.ok ? 'Onda — récupération en cours' : 'Onda — lecture impossible', body: res.ok ? 'La lecture démarre dès que c’est prêt.' : res.error, silent: true, tag: 'now' });
      return res;
    }
    case 'later': {
      const res = await engine.addLink(context?.url || args.url, context?.title || '', { origin });
      call('notify', 'show', {
        title: res.ok ? 'Onda — ajouté à « À écouter »' : 'Onda — ajout impossible',
        body: res.ok ? 'L’audio est récupéré ; il t’attend dans Onda.' : res.error,
        silent: true,
        tag: 'queue',
      });
      return res;
    }
    case 'matinale':
      await player.playMatinale();
      return { ok: true };
    case 'toggle':
      player.togglePause();
      return { ok: true };
    // Commandes pour d'autres extensions (permission `apps`) : Air Focus met
    // Onda en pause pendant un Boost, puis la reprend — seulement si c'est lui.
    case 'pauseIfPlaying':
      if (!player.ps.item || !player.ps.playing) return { ok: true, result: 'idle' };
      player.togglePause();
      return { ok: true, result: 'paused' };
    case 'resumeIfPaused':
      if (!player.ps.item || player.ps.playing) return { ok: true, result: 'idle' };
      player.togglePause();
      return { ok: true, result: 'resumed' };
    case 'next':
      player.next();
      return { ok: true };
    case 'stop':
      player.stop();
      return { ok: true };
    case 'antenna':
      player.antennaToggle();
      return { ok: true, result: player.ps.antennaOn ? 'antenne allumée' : 'antenne éteinte' };
    case 'antennaOn':
      player.antennaOn();
      return { ok: true };
    case 'antennaOff':
      player.antennaOff();
      return { ok: true };
    case 'checkWeek':
      go('week');
      await engine.checkWeek(7);
      return { ok: true };
    case 'onda':
      return assistantTool(args, origin);
    default:
      return { ok: false, error: `commande inconnue : ${command}` };
  }
}

// Outil de l'assistant d'Orbit (déclaré dans le manifeste).
async function assistantTool({ action, name, url, at, days, record, minutes }, origin) {
  if (action === 'list') {
    const v = engine.view();
    return {
      ok: true,
      result: {
        upcoming: v.upcoming.filter((o) => o.at > v.now).slice(0, 15).map((o) => ({ show: engine.showById(o.showId)?.name, at: new Date(o.at).toISOString(), ready: o.episodes.length > 0 })),
        ready: state.episodes.filter((e) => e.status === 'ready' && !e.listenedAt).slice(0, 15).map((e) => e.title),
        shows: state.shows.map((s) => ({ name: s.name, kind: s.source.kind, schedule: L.scheduleSummary(s), rule: s.source.kind === 'stream' ? 'live' : L.pickSummary(s.source) })),
      },
    };
  }
  if (['schedule', 'listen_later', 'play'].includes(action) && url && origin === 'assistant' && L.isLocalAddress(url)) {
    return { ok: false, error: 'local network addresses are not allowed from the assistant; the user can add them in Onda' };
  }
  if (action === 'schedule') {
    if (!name || !url || !L.toHm(at)) return { ok: false, error: 'schedule needs name, url and at (HH:MM)' };
    const kind = { rss: 'rss', stream: 'stream' }[L.classifyUrl(url)] || 'links';
    const res = engine.saveShow({
      name,
      source: { kind, urls: [url], mode: 'new' },
      schedule: { days: Array.isArray(days) && days.length ? days : [0, 1, 2, 3, 4, 5, 6], times: [at] },
      record: record === true,
      duration: minutes || (kind === 'stream' ? 60 : 30),
    });
    return res.ok ? { ok: true, result: `show scheduled: ${res.show.name}, ${L.scheduleSummary(res.show)} (${res.show.source.kind})` } : { ok: false, error: res.error };
  }
  if (action === 'listen_later') {
    if (!url) return { ok: false, error: 'listen_later needs url' };
    const res = await engine.addLink(url, '', { origin });
    return res.ok ? { ok: true, result: 'added to the Onda queue; the audio is being fetched' } : res;
  }
  if (action === 'play') {
    const res = url ? await player.playLink(url, name || '', { origin }) : await player.playByName(name);
    return res.ok ? { ok: true, result: `playing ${res.title}` } : res;
  }
  if (action === 'stop') {
    player.stop();
    return { ok: true, result: 'stopped' };
  }
  if (action === 'antenna_on' || action === 'antenna_off') {
    if (action === 'antenna_on' && !state.settings.antenna.rotations.length) return { ok: false, error: 'no rotation yet: the user creates one in Onda → Antenne' };
    if (action === 'antenna_on') player.antennaOn();
    else player.antennaOff();
    return { ok: true, result: action === 'antenna_on' ? 'antenna on (continuous music from the rotations)' : 'antenna off' };
  }
  return { ok: false, error: 'unknown action' };
}

// ── Démarrage ────────────────────────────────────────────────────────────────
async function boot() {
  if (!inOrbit) {
    root().replaceChildren(h('div', { class: 'empty', style: { margin: '40px' } }, h('div', { class: 'big' }, '📻'), h('p', {}, 'Onda est une app d’Orbit : ouvre-la depuis Orbit.')));
    return;
  }
  on((ev) => {
    if (!ev) return;
    if (ev.type === 'command') onCommand(ev);
    else if (ev.type === 'notification') {
      const tag = String(ev.tag || '');
      if (tag.startsWith('occ:')) {
        const key = tag.slice(4);
        const occ = engine.view().upcoming.find((o) => o.key === key);
        if (occ && !player.ps.item) player.playOccurrence(occ);
      } else if (tag.startsWith('episode:')) player.playEpisode(tag.slice(8));
      else if (tag === 'missed') go('today');
      else if (tag === 'week') go('week');
      else if (tag === 'queue') go('queue');
      else if (tag === 'antenna') go('antenna');
    } else if (ev.type === 'visibility') { player.setAppVisible(ev.visible); if (ev.visible) schedule(); }
    else engine.onHostEvent(ev);
  });
  call('app', 'hello');
  await load();
  engine.setPlayer(player);
  subscribe(schedule);
  player.onPlayer(() => {
    // Position seule : mise à jour sur place ; le reste, un rendu complet.
    const sig = `${player.ps.item?.title}|${player.ps.playing}|${player.ps.queue.length}|${player.ps.error}|${player.ps.duration}|${player.ps.sleepUntil}|${player.ps.sleepAtEnd}|${player.ps.antennaOn}|${player.ps.antennaIdle}`;
    if (sig !== lastSig) {
      lastSig = sig;
      // Sans attendre le rendu, suspendu quand Onda est cachée : le cadre d'un
      // direct ne joue qu'une fois dans la page.
      updateVideoDock();
      if (!draft) schedule();
      else {
        // L'éditeur ne se redessine pas : seul le lecteur change.
        const old = root().querySelector('.player');
        if (old) old.replaceWith(playerBar());
      }
    } else updatePosition();
  });
  render();
  await engine.start();
  player.startAntenna();
  // « Aujourd'hui » suit l'heure qui avance.
  setInterval(schedule, 30_000);
  // Fermeture : la position de lecture est gardée.
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, .rail button')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      player.togglePause();
    } else if (e.key === 'Escape' && draft) {
      draft = null;
      render();
    }
  });
}
let lastSig = '';

boot();
