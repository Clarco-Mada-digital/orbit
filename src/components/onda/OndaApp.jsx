import { useEffect, useMemo, useState } from 'react';
import {
  Radio, X, Play, Pause, SkipForward, Square, Rewind, FastForward, Plus, Trash2, Pin, PinOff, Download,
  CalendarDays, ListMusic, Settings2, Sun, Clock, Disc3, Link2, RefreshCw, AlertTriangle, Music2, Loader2, Moon, Upload, FileDown,
} from 'lucide-react';
import { useOndaStore, ondaCall, refreshOnda } from '../../lib/ondaStore';
import {
  playOccurrence, playEpisode, enqueueEpisode, togglePause, seekBy, seekTo, stop, next, setSpeed, playMatinale, setSleep,
} from '../../lib/ondaPlayer';
import { classifySource } from '../../lib/onda';

const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const SOURCE_LABEL = { rss: 'Podcast', media: 'Vidéo / audio en ligne', stream: 'Radio en direct', file: 'Fichier audio', matinale: 'Ma matinale' };
const PICK_LABEL = { latest: 'Le plus récent', today: 'L’épisode du jour', new: 'Seulement un nouvel épisode' };
const TABS = [
  ['today', 'Aujourd’hui', Sun],
  ['week', 'Semaine', CalendarDays],
  ['shows', 'Émissions', Radio],
  ['library', 'Bibliothèque', ListMusic],
  ['settings', 'Réglages', Settings2],
];

const hm = (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (at) => new Date(at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const clock = (s) => {
  const t = Math.max(0, Math.round(s || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const mb = (b) => `${Math.round((b || 0) / 1048576)} Mo`;

export default function OndaApp({ onClose }) {
  const tab = useOndaStore((s) => s.tab);
  const data = useOndaStore((s) => s.data);
  const setTab = useOndaStore((s) => s.setTab);

  // Rafraîchi chaque minute : « Aujourd'hui » suit l'heure qui avance.
  useEffect(() => {
    refreshOnda();
    const id = setInterval(refreshOnda, 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-border px-4 py-2">
        <Radio size={18} className="text-sky-400" />
        <h1 className="text-base font-semibold text-text-primary">Onda</h1>
        <span className="hidden text-xs text-text-muted sm:inline">Tes émissions, à l’heure</span>
        <nav className="ml-4 flex gap-1 overflow-x-auto" role="tablist">
          {TABS.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm ${tab === id ? 'bg-accent-primary/15 text-accent-primary' : 'text-text-secondary hover:bg-bg-hover'}`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </nav>
        <button type="button" onClick={onClose} className="ml-auto rounded-lg p-1.5 text-text-muted hover:bg-bg-hover" aria-label="Fermer Onda">
          <X size={16} />
        </button>
      </header>
      <PlayerBar />
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!data ? (
          <div className="flex items-center gap-2 text-sm text-text-muted"><Loader2 size={14} className="animate-spin" /> Chargement…</div>
        ) : tab === 'today' ? (
          <Today data={data} />
        ) : tab === 'week' ? (
          <Week data={data} />
        ) : tab === 'shows' ? (
          <Shows data={data} />
        ) : tab === 'library' ? (
          <Library data={data} />
        ) : (
          <SettingsTab data={data} />
        )}
      </main>
    </div>
  );
}

// ── Lecteur ──────────────────────────────────────────────────────────────────
function PlayerBar() {
  const player = useOndaStore((s) => s.player);
  const data = useOndaStore((s) => s.data);
  if (!player.item && !player.error) return null;
  const isEpisode = player.item?.kind === 'episode';
  const speed = data?.settings?.speed || 1;
  return (
    <div className="border-b border-border bg-bg-secondary/60 px-4 py-2">
      {player.error && <div className="mb-1 text-xs text-amber-400">{player.error}</div>}
      {player.item && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-text-primary">{player.item.title}</div>
            <div className="text-xs text-text-muted">
              {player.item.kind === 'filler' ? 'Musique d’enchaînement' : player.item.kind === 'stream' ? 'En direct' : player.item.kind === 'speech' ? 'Lecture vocale' : `${clock(player.position)} / ${clock(player.duration)}`}
              {player.queue?.length ? ` · ensuite : ${player.queue.map((q) => q.title).join(', ')}` : ''}
            </div>
          </div>
          {isEpisode && (
            <button type="button" onClick={() => seekBy(-15)} className="btn-icon" aria-label="Reculer de 15 s"><Rewind size={15} /></button>
          )}
          <button type="button" onClick={togglePause} className="btn btn-primary btn-sm" aria-label={player.playing ? 'Pause' : 'Lecture'}>
            {player.playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          {isEpisode && (
            <button type="button" onClick={() => seekBy(30)} className="btn-icon" aria-label="Avancer de 30 s"><FastForward size={15} /></button>
          )}
          <button type="button" onClick={next} className="btn-icon" aria-label="Suivant"><SkipForward size={15} /></button>
          <button type="button" onClick={stop} className="btn-icon" aria-label="Arrêter"><Square size={14} /></button>
          <label className={`flex items-center gap-1 text-xs ${player.sleepUntil || player.sleepAtEnd ? 'text-accent-primary' : 'text-text-muted'}`} title="Minuterie de sommeil">
            <Moon size={13} />
            <select
              aria-label="Minuterie de sommeil"
              className="input w-auto py-0.5 text-xs"
              value={player.sleepAtEnd ? 'end' : player.sleepUntil ? 'on' : ''}
              onChange={(e) => setSleep(e.target.value === 'on' ? null : e.target.value)}
            >
              <option value="">—</option>
              {player.sleepUntil && <option value="on">{`jusqu’à ${hm(player.sleepUntil)}`}</option>}
              {[15, 30, 45, 60, 90].map((v) => <option key={v} value={v}>{v} min</option>)}
              <option value="end">fin de l’épisode</option>
            </select>
          </label>
          {isEpisode && (
            <select
              aria-label="Vitesse"
              className="input w-auto py-0.5 text-xs"
              value={speed}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSpeed(v);
                ondaCall('saveSettings', { settings: { speed: v } }).then(refreshOnda);
              }}
            >
              {[0.8, 1, 1.1, 1.25, 1.5, 1.75, 2].map((v) => <option key={v} value={v}>{v}×</option>)}
            </select>
          )}
        </div>
      )}
      {isEpisode && player.duration > 0 && (
        <input
          type="range"
          aria-label="Position"
          className="mt-1 w-full"
          min={0}
          max={Math.round(player.duration)}
          value={Math.round(player.position)}
          onChange={(e) => seekTo(Number(e.target.value))}
        />
      )}
    </div>
  );
}

// ── Aujourd'hui ──────────────────────────────────────────────────────────────
function showOf(data, id) {
  if (id === 'matinale') return data.matinale;
  return data.shows.find((s) => s.id === id);
}

function OccurrenceRow({ data, occ }) {
  const show = showOf(data, occ.showId);
  const ep = data.episodes.find((e) => e.id === occ.episodeId);
  if (!show) return null;
  const past = occ.at < data.now;
  let status = '';
  if (show.record) status = occ.recording ? 'Enregistrement en cours…' : past ? 'Enregistré' : 'Sera enregistrée';
  else if (show.source.type === 'stream') status = 'En direct';
  else if (show.id === 'matinale') status = 'Météo + tes émissions';
  else if (occ.fetching || ep?.status === 'downloading') status = 'Récupération…';
  else if (ep?.status === 'ready') status = ep.title;
  else if (ep?.status === 'error') status = `Échec : ${ep.error}`;
  else status = `Récupéré ${data.settings.prefetchMinutes} min avant`;
  return (
    <li className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
      <span className="w-12 shrink-0 text-sm font-semibold tabular-nums text-text-primary">{hm(occ.at)}</span>
      <span className="h-8 w-1 shrink-0 rounded" style={{ background: show.color }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-text-primary">{show.name}{show.autoplay ? ' · réveil' : ''}</div>
        <div className={`truncate text-xs ${ep?.status === 'error' ? 'text-amber-400' : 'text-text-muted'}`}>{status}</div>
      </div>
      {!show.record && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => playOccurrence(occ)}>
          <Play size={13} /> Écouter
        </button>
      )}
    </li>
  );
}

function Today({ data }) {
  const now = data.now;
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const today = data.upcoming.filter((o) => o.at <= end.getTime() && o.at > now - 3 * 3600_000);
  const queue = data.episodes.filter((e) => e.origin === 'link' && !e.listenedAt);
  const recordings = data.episodes.filter((e) => e.origin === 'recording' && e.status === 'ready' && !e.listenedAt);
  const missed = data.missed || [];
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {missed.length > 0 && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-text-primary">
            <AlertTriangle size={15} className="text-amber-400" /> Manqué pendant l’absence d’Orbit
            <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => ondaCall('dismissMissed', {}).then(refreshOnda)}>Tout ignorer</button>
          </div>
          <ul className="space-y-1">
            {missed.map((m) => {
              const show = showOf(data, m.showId);
              const ep = data.episodes.find((e) => e.occurrence === m.key && e.status === 'ready');
              return (
                <li key={m.key} className="flex items-center gap-2 text-sm">
                  <span className="text-text-muted">{dayLabel(m.at)} {hm(m.at)}</span>
                  <span className="flex-1 truncate text-text-primary">{show?.name || 'Émission supprimée'}</span>
                  {show && !show.record && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        if (ep) playEpisode(ep.id);
                        else playOccurrence({ ...m, episodeId: null });
                        ondaCall('dismissMissed', { key: m.key }).then(refreshOnda);
                      }}
                    >
                      <Play size={13} /> Écouter
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-2 flex items-center gap-2">
          <h2 className="text-sm font-semibold text-text-primary">Aujourd’hui</h2>
          {data.matinale && (
            <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => playMatinale()}>
              <Sun size={13} /> Ma matinale maintenant
            </button>
          )}
        </div>
        {today.length ? (
          <ul className="space-y-2">{today.map((o) => <OccurrenceRow key={o.key} data={data} occ={o} />)}</ul>
        ) : (
          <Empty>
            {data.shows.length ? 'Plus rien de prévu aujourd’hui.' : 'Aucune émission pour l’instant : ajoute un podcast, une chaîne ou une radio dans « Émissions ».'}
          </Empty>
        )}
      </section>

      {recordings.length > 0 && (
        <EpisodeSection title="Enregistrements à écouter" icon={Disc3} episodes={recordings} data={data} />
      )}
      <EpisodeSection title="Ma file « écouter plus tard »" icon={Link2} episodes={queue} data={data} empty="Clic droit sur un lien (YouTube, podcast…) → « Onda — écouter plus tard », ou colle une adresse dans la Bibliothèque." />
    </div>
  );
}

function Empty({ children }) {
  return <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-text-muted">{children}</p>;
}

function EpisodeSection({ title, icon: Icon, episodes, data, empty }) {
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-text-primary"><Icon size={14} /> {title}</h2>
      {episodes.length ? <ul className="space-y-1.5">{episodes.map((e) => <EpisodeRow key={e.id} ep={e} data={data} />)}</ul> : empty ? <Empty>{empty}</Empty> : null}
    </section>
  );
}

function EpisodeRow({ ep, data }) {
  const show = data.shows.find((s) => s.id === ep.showId);
  const ready = ep.status === 'ready';
  return (
    <li className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm text-text-primary">{ep.title}</div>
        <div className={`truncate text-xs ${ep.status === 'error' ? 'text-amber-400' : 'text-text-muted'}`}>
          {show ? `${show.name} · ` : ''}
          {ep.status === 'downloading' ? 'Récupération…' : ep.status === 'error' ? `Échec : ${ep.error}` : [
            ep.duration ? clock(ep.duration) : null,
            ep.position > 5 ? `reprise à ${clock(ep.position)}` : null,
            ep.listenedAt ? 'écouté' : null,
            mb(ep.size),
          ].filter(Boolean).join(' · ')}
        </div>
      </div>
      {ready && (
        <>
          <button type="button" className="btn-icon" onClick={() => playEpisode(ep.id)} aria-label="Écouter"><Play size={14} /></button>
          <button type="button" className="btn-icon" onClick={() => enqueueEpisode(ep.id)} aria-label="Ajouter à la suite"><ListMusic size={14} /></button>
        </>
      )}
      <button type="button" className="btn-icon" onClick={() => ondaCall('pinEpisode', { id: ep.id, pinned: !ep.pinned }).then(refreshOnda)} aria-label={ep.pinned ? 'Ne plus garder' : 'Garder'} title={ep.pinned ? 'Gardé : jamais supprimé automatiquement' : 'Garder (jamais supprimé automatiquement)'}>
        {ep.pinned ? <Pin size={14} className="text-accent-primary" /> : <PinOff size={14} />}
      </button>
      <button type="button" className="btn-icon" onClick={() => ondaCall('deleteEpisode', { id: ep.id }).then(refreshOnda)} aria-label="Supprimer"><Trash2 size={14} /></button>
    </li>
  );
}

// ── Semaine ──────────────────────────────────────────────────────────────────
function Week({ data }) {
  const byDay = useMemo(() => {
    const groups = new Map();
    for (const o of data.upcoming.filter((x) => x.at > data.now - 3600_000)) {
      const k = new Date(o.at).toDateString();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(o);
    }
    return [...groups.values()];
  }, [data.upcoming, data.now]);
  const pairAfter = (key) => data.pairs.find((p) => p.from.key === key);
  const broken = data.episodes.filter((e) => e.status === 'error' && e.occurrence);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <p className="text-xs text-text-muted">
        Les 7 prochains jours. Quand deux émissions se suivent à moins de {data.settings.gapMinutes} min, Onda peut mettre de la musique entre les deux pour enchaîner, comme à la radio.
      </p>
      {broken.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
          {broken.length} récupération{broken.length > 1 ? 's' : ''} en échec : vérifie la source dans « Émissions » ({broken.map((e) => e.error).slice(0, 2).join(' ; ')}).
        </div>
      )}
      {byDay.length === 0 && <Empty>Rien de prévu dans les 7 prochains jours.</Empty>}
      {byDay.map((list) => (
        <section key={list[0].key}>
          <h2 className="mb-2 text-sm font-semibold capitalize text-text-primary">{dayLabel(list[0].at)}</h2>
          <ul className="space-y-2">
            {list.map((o) => {
              const pair = pairAfter(o.key);
              const chain = pair ? data.settings.chains?.[pair.chainKey] : undefined;
              return (
                <div key={o.key}>
                  <OccurrenceRow data={data} occ={o} />
                  {pair && (
                    <div className="ml-14 mt-1 flex items-center gap-2 text-xs text-text-muted">
                      <Music2 size={12} />
                      {Math.round(pair.gapMs / 60000)} min avant « {showOf(data, pair.to.showId)?.name} » —
                      <select
                        aria-label="Enchaînement"
                        className="input w-auto py-0 text-xs"
                        value={chain === true ? 'yes' : chain === false ? 'no' : 'ask'}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'ask') {
                            const chains = { ...data.settings.chains };
                            delete chains[pair.chainKey];
                            ondaCall('saveSettings', { settings: { chains } }).then(refreshOnda);
                          } else ondaCall('chain', { chainKey: pair.chainKey, value: v === 'yes' }).then(refreshOnda);
                        }}
                      >
                        <option value="ask">me demander</option>
                        <option value="yes">enchaîner avec de la musique</option>
                        <option value="no">ne pas enchaîner</option>
                      </select>
                    </div>
                  )}
                </div>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ── Émissions ────────────────────────────────────────────────────────────────
const EMPTY_SHOW = { name: '', url: '', type: '', pick: 'latest', days: [1, 2, 3, 4, 5], date: '', at: '08:00', duration: 30, autoplay: false, record: false, color: '#0ea5e9', enabled: true };

function Shows({ data }) {
  const [editing, setEditing] = useState(null);
  const [info, setInfo] = useState('');
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-text-muted">Un podcast, une chaîne YouTube, une page Facebook, une radio en direct… et l’heure où tu veux l’écouter.</p>
        <button type="button" className="btn btn-ghost btn-sm ml-auto" title="Importer les abonnements d’une autre app de podcasts (OPML)" onClick={async () => {
          const res = await ondaCall('importOpmlFile');
          if (res?.ok) setInfo(res.added ? `${res.added} podcast(s) importé(s), en pause : choisis l’heure de chacun.` : 'Rien de nouveau dans ce fichier.');
          else if (res?.reason !== 'cancelled') setInfo(`Import impossible : ${res?.reason || 'fichier illisible'}`);
          refreshOnda();
        }}>
          <Upload size={14} /> Importer OPML
        </button>
        {data.shows.some((s) => s.source.type === 'rss') && (
          <button type="button" className="btn btn-ghost btn-sm" title="Exporter tes podcasts (OPML)" onClick={() => ondaCall('exportOpmlFile')}>
            <FileDown size={14} /> Exporter
          </button>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing({ ...EMPTY_SHOW })}>
          <Plus size={14} /> Nouvelle émission
        </button>
      </div>
      {info && <div className="text-xs text-text-muted">{info}</div>}
      {editing && <ShowForm initial={editing} onDone={() => setEditing(null)} />}
      {data.shows.length === 0 && !editing && <Empty>Aucune émission. Commence par « Nouvelle émission ».</Empty>}
      <ul className="space-y-2">
        {data.shows.map((s) => (
          <li key={s.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
            <span className="h-8 w-1 shrink-0 rounded" style={{ background: s.color }} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-text-primary">{s.name}{!s.enabled && <span className="text-text-muted"> (en pause)</span>}</div>
              <div className="truncate text-xs text-text-muted">
                {SOURCE_LABEL[s.source.type]} · {s.date ? new Date(s.date).toLocaleDateString('fr-FR') : DAY_ORDER.filter((d) => s.days.includes(d)).map((d) => DAYS[d]).join(' ')} à {s.at}
                {s.record ? ' · enregistrée' : ''}{s.autoplay ? ' · réveil' : ''}
              </div>
            </div>
            {['rss', 'media', 'file'].includes(s.source.type) && (
              <button type="button" className="btn-icon" title="Récupérer maintenant" aria-label="Récupérer maintenant" onClick={() => ondaCall('fetchNow', { showId: s.id }).then(refreshOnda)}>
                <Download size={14} />
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing({ ...s, url: s.source.url, type: s.source.type, date: s.date || '' })}>Modifier</button>
            <button type="button" className="btn-icon" aria-label="Supprimer" onClick={() => ondaCall('deleteShow', { id: s.id }).then(refreshOnda)}><Trash2 size={14} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ShowForm({ initial, onDone }) {
  const [f, setF] = useState(initial);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const type = f.type || classifySource(f.url) || '';
  const once = Boolean(f.date);

  const test = async () => {
    setBusy(true);
    setPreview(null);
    const res = await ondaCall('preview', { url: f.url, type: f.type || undefined });
    setBusy(false);
    setPreview(res);
    if (res?.type) set({ type: res.type, name: f.name || res.title || '' });
  };

  const save = async () => {
    setError('');
    const res = await ondaCall('saveShow', {
      show: { ...f, source: { type, url: f.url }, date: f.date || null, days: once ? [] : f.days },
    });
    if (!res?.ok) {
      setError(res?.reason === 'invalid' ? 'Il manque le nom, une adresse valide ou au moins un jour.' : res?.reason || 'Enregistrement impossible.');
      return;
    }
    await refreshOnda();
    onDone();
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-bg-secondary/40 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-text-muted">Adresse (podcast, chaîne, playlist, radio…)
          <div className="mt-1 flex gap-2">
            <input className="input flex-1" value={f.url} onChange={(e) => set({ url: e.target.value, type: '' })} placeholder="https://…" />
            <button type="button" className="btn btn-secondary btn-sm" onClick={test} disabled={!f.url || busy}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Tester
            </button>
          </div>
        </label>
        <label className="text-xs text-text-muted">Nom
          <input className="input mt-1 w-full" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Journal de 13 h" />
        </label>
      </div>
      {preview && (
        <div className={`rounded-lg px-3 py-2 text-xs ${preview.ok ? 'bg-bg-hover text-text-secondary' : 'bg-amber-500/10 text-amber-300'}`}>
          {preview.ok ? (
            <>
              <div className="font-medium">{SOURCE_LABEL[preview.type]}{preview.title ? ` — ${preview.title}` : ''}</div>
              {preview.items?.length ? (
                <ul className="mt-1 list-disc pl-4">{preview.items.map((i, n) => <li key={n}>{i.title}{i.published ? ` (${new Date(i.published).toLocaleDateString('fr-FR')})` : ''}</li>)}</ul>
              ) : preview.type === 'stream' ? <div>Direct : lu (ou enregistré) à l’heure prévue.</div> : null}
            </>
          ) : `Source illisible : ${preview.reason}`}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-text-muted">Type
          <select className="input mt-1 w-full" value={type} onChange={(e) => set({ type: e.target.value })}>
            {Object.entries(SOURCE_LABEL).filter(([k]) => k !== 'matinale').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {type !== 'stream' ? (
          <label className="text-xs text-text-muted">Quel épisode
            <select className="input mt-1 w-full" value={f.pick} onChange={(e) => set({ pick: e.target.value })}>
              {Object.entries(PICK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        ) : (
          <label className="text-xs text-text-muted">Durée du direct (min)
            <input type="number" min={1} max={600} className="input mt-1 w-full" value={f.duration} onChange={(e) => set({ duration: Number(e.target.value) })} />
          </label>
        )}
        <label className="text-xs text-text-muted">Heure
          <input type="time" className="input mt-1 w-full" value={f.at} onChange={(e) => set({ at: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={once} onChange={(e) => set({ date: e.target.checked ? new Date().toISOString().slice(0, 10) : '' })} /> Une seule fois, le
        </label>
        {once ? (
          <input type="date" aria-label="Date" className="input w-auto" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        ) : (
          DAY_ORDER.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => set({ days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] })}
              className={`rounded-full border px-2 py-0.5 ${f.days.includes(d) ? 'border-accent-primary bg-accent-primary/15 text-accent-primary' : 'border-border'}`}
            >
              {DAYS[d]}
            </button>
          ))
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
        {type === 'stream' && (
          <label className="flex items-center gap-1.5" title="Le direct est enregistré pendant sa durée, pour l'écouter plus tard">
            <input type="checkbox" checked={f.record} onChange={(e) => set({ record: e.target.checked })} /> Magnétoscope : enregistrer au lieu de prévenir
          </label>
        )}
        {!f.record && (
          <label className="flex items-center gap-1.5" title="La lecture démarre seule, le volume monte doucement">
            <input type="checkbox" checked={f.autoplay} onChange={(e) => set({ autoplay: e.target.checked })} /> Mode réveil : lancer tout seul
          </label>
        )}
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={f.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} /> Active
        </label>
        <label className="flex items-center gap-1.5">Couleur
          <input type="color" aria-label="Couleur" value={f.color} onChange={(e) => set({ color: e.target.value })} className="h-5 w-8 bg-transparent" />
        </label>
      </div>
      {error && <div className="text-xs text-amber-400">{error}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Annuler</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={save}>Enregistrer</button>
      </div>
    </div>
  );
}

// ── Bibliothèque ─────────────────────────────────────────────────────────────
function Library({ data }) {
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState('');
  const add = async () => {
    setMsg('');
    const res = await ondaCall('addLink', { url });
    if (res?.ok) {
      setUrl('');
      setMsg('Ajouté : l’audio est en cours de récupération.');
      refreshOnda();
    } else setMsg(res?.reason === 'stream' ? 'C’est un direct : crée plutôt une émission (avec magnétoscope si tu veux l’enregistrer).' : `Impossible : ${res?.reason || 'adresse invalide'}`);
  };
  const ready = data.episodes.filter((e) => e.status !== 'error');
  const failed = data.episodes.filter((e) => e.status === 'error');
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex gap-2">
        <input className="input flex-1" aria-label="Adresse à écouter plus tard" placeholder="Coller une adresse (YouTube, podcast, fichier audio…) pour l’écouter plus tard" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && url && add()} />
        <button type="button" className="btn btn-primary btn-sm" disabled={!url} onClick={add}><Plus size={14} /> Ajouter</button>
      </div>
      {msg && <div className="text-xs text-text-muted">{msg}</div>}
      <div className="text-xs text-text-muted">
        {data.episodes.length} épisode{data.episodes.length > 1 ? 's' : ''} · {mb(data.diskBytes)} sur {data.settings.maxDiskMb} Mo · conservation : {RETENTION_LABEL[data.settings.retention]}
      </div>
      <EpisodeSection title="Épisodes" icon={ListMusic} episodes={ready} data={data} empty="Rien pour l’instant." />
      {failed.length > 0 && <EpisodeSection title="Échecs" icon={AlertTriangle} episodes={failed} data={data} />}
    </div>
  );
}

const RETENTION_LABEL = { listened: 'supprimé après écoute', '1d': '1 jour', '3d': '3 jours', '7d': '7 jours', '30d': '30 jours' };
const FILLER_LABEL = { ask: 'Me demander', generated: 'Musique générée (style Air Focus)', folder: 'Mon dossier de musique', stream: 'Une webradio', none: 'Jamais' };

// ── Réglages ─────────────────────────────────────────────────────────────────
function SettingsTab({ data }) {
  const s = data.settings;
  const m = s.matinale;
  const [city, setCity] = useState(m.city);
  const [cityMsg, setCityMsg] = useState('');
  const save = (patch) => ondaCall('saveSettings', { settings: patch }).then(refreshOnda);
  const saveM = (patch) => save({ matinale: { ...m, ...patch } });
  const toggle = (key, label, hint) => (
    <label className="flex items-start gap-2 py-1.5 text-sm text-text-primary">
      <input type="checkbox" className="mt-1" checked={s[key] === true} onChange={(e) => save({ [key]: e.target.checked })} />
      <span>{label}{hint && <span className="block text-xs text-text-muted">{hint}</span>}</span>
    </label>
  );
  const findCity = async () => {
    setCityMsg('');
    const res = await ondaCall('geocode', { city });
    if (!res?.ok) {
      setCityMsg('Ville introuvable.');
      return;
    }
    setCityMsg(`${res.city}${res.country ? `, ${res.country}` : ''}`);
    saveM({ city: res.city, lat: res.lat, lon: res.lon });
  };
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Section title="À l’heure">
        {toggle('notify', 'Me prévenir à l’heure de chaque émission', 'Une notification « C’est l’heure » ; un clic lance la lecture.')}
        {toggle('respectFocus', 'Attendre la fin d’un Boost Air Focus', 'Pendant un Boost, la notification patiente (3 h au plus).')}
        {toggle('missed', 'Signaler les émissions manquées', 'Orbit était fermé à l’heure prévue : elles t’attendent à l’ouverture.')}
        <Row label="Récupérer les épisodes">
          <select className="input w-auto" value={s.prefetchMinutes} onChange={(e) => save({ prefetchMinutes: Number(e.target.value) })}>
            {[15, 30, 60, 120, 360, 720].map((v) => <option key={v} value={v}>{v < 60 ? `${v} min` : `${v / 60} h`} avant</option>)}
          </select>
        </Row>
      </Section>

      <Section title="Enchaîner comme à la radio">
        <Row label="Écart maximal entre deux émissions">
          <select className="input w-auto" value={s.gapMinutes} onChange={(e) => save({ gapMinutes: Number(e.target.value) })}>
            {[0, 5, 10, 15, 20, 30, 45, 60].map((v) => <option key={v} value={v}>{v ? `${v} min` : 'jamais'}</option>)}
          </select>
        </Row>
        <Row label="Musique entre les deux">
          <select className="input w-auto" value={s.filler} onChange={(e) => save({ filler: e.target.value })}>
            {Object.entries(FILLER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Row>
        <Row label="Dossier de musique">
          <span className="truncate text-xs text-text-muted">{s.musicFolder ? `${data.musicCount} fichier(s)` : 'aucun'}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => ondaCall('pickMusicFolder').then(refreshOnda)}>Choisir…</button>
        </Row>
        <Row label="Webradio d’enchaînement">
          <input className="input w-64" placeholder="https://… (flux ou .m3u)" defaultValue={s.fillerStream} onBlur={(e) => save({ fillerStream: e.target.value })} />
        </Row>
        {toggle('autoChain', 'Lancer l’émission suivante toute seule après la musique')}
      </Section>

      <Section title="Lecture">
        {toggle('skipSilence', 'Sauter les silences', data.tools.ffmpeg ? 'Les blancs de plus d’une seconde sont passés.' : 'Demande ffmpeg (absent de cet ordinateur).')}
        {toggle('normalize', 'Égaliser le volume entre épisodes', data.tools.ffmpeg ? null : 'Demande ffmpeg (absent de cet ordinateur).')}
        <Row label="Volume">
          <input type="range" aria-label="Volume" min={0} max={1} step={0.05} defaultValue={s.volume} onChange={(e) => save({ volume: Number(e.target.value) })} />
        </Row>
      </Section>

      <Section title="Conservation (ce n’est pas une radio)">
        <Row label="Garder les épisodes">
          <select className="input w-auto" value={s.retention} onChange={(e) => save({ retention: e.target.value })}>
            {Object.entries(RETENTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Row>
        <Row label="Place maximale">
          <select className="input w-auto" value={s.maxDiskMb} onChange={(e) => save({ maxDiskMb: Number(e.target.value) })}>
            {[500, 1000, 2000, 5000, 10000].map((v) => <option key={v} value={v}>{v >= 1000 ? `${v / 1000} Go` : `${v} Mo`}</option>)}
          </select>
        </Row>
        <p className="text-xs text-text-muted">Un épisode épinglé n’est jamais supprimé. Les épisodes attendus dans les prochaines 24 h non plus.</p>
      </Section>

      <Section title="Ma matinale">
        <label className="flex items-center gap-2 py-1.5 text-sm text-text-primary">
          <input type="checkbox" checked={m.enabled} onChange={(e) => saveM({ enabled: e.target.checked })} /> Composer ma matinale
        </label>
        <p className="text-xs text-text-muted">Un bonjour, la date et la météo lus par la voix d’Orbit, puis tes émissions, puis un peu de musique.</p>
        <Row label="Heure">
          <input type="time" className="input w-auto" value={m.at} onChange={(e) => saveM({ at: e.target.value })} />
        </Row>
        <Row label="Jours">
          <div className="flex flex-wrap gap-1">
            {DAY_ORDER.map((d) => (
              <button key={d} type="button" onClick={() => saveM({ days: m.days.includes(d) ? m.days.filter((x) => x !== d) : [...m.days, d] })} className={`rounded-full border px-2 py-0.5 text-xs ${m.days.includes(d) ? 'border-accent-primary bg-accent-primary/15 text-accent-primary' : 'border-border text-text-muted'}`}>
                {DAYS[d]}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Ville (météo Open-Meteo)">
          <input className="input w-40" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Antananarivo" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={findCity} disabled={!city}>Valider</button>
          {cityMsg && <span className="text-xs text-text-muted">{cityMsg}</span>}
        </Row>
        <div className="py-1.5 text-sm text-text-primary">
          Émissions au programme
          <div className="mt-1 flex flex-wrap gap-1">
            {data.shows.filter((x) => x.source.type !== 'stream' || !x.record).map((x) => (
              <button key={x.id} type="button" onClick={() => saveM({ showIds: m.showIds.includes(x.id) ? m.showIds.filter((y) => y !== x.id) : [...m.showIds, x.id] })} className={`rounded-full border px-2 py-0.5 text-xs ${m.showIds.includes(x.id) ? 'border-accent-primary bg-accent-primary/15 text-accent-primary' : 'border-border text-text-muted'}`}>
                {x.name}
              </button>
            ))}
            {!data.shows.length && <span className="text-xs text-text-muted">Ajoute d’abord des émissions.</span>}
          </div>
        </div>
        <Row label="Musique à la fin">
          <select className="input w-auto" value={m.musicMinutes} onChange={(e) => saveM({ musicMinutes: Number(e.target.value) })}>
            {[0, 5, 10, 15, 20, 30].map((v) => <option key={v} value={v}>{v ? `${v} min` : 'aucune'}</option>)}
          </select>
        </Row>
        <label className="flex items-center gap-2 py-1.5 text-sm text-text-primary">
          <input type="checkbox" checked={m.autoplay} onChange={(e) => saveM({ autoplay: e.target.checked })} /> Mode réveil : la lancer toute seule
        </label>
        <p className="text-xs text-text-muted"><Clock size={11} className="mr-1 inline" />La météo vient d’Open-Meteo : seuls le nom de la ville puis ses coordonnées lui sont envoyés.</p>
      </Section>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="rounded-xl border border-border p-4">
      <h2 className="mb-2 text-sm font-semibold text-text-primary">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-1.5 text-sm text-text-primary">
      <span className="min-w-[12rem] flex-1">{label}</span>
      {children}
    </div>
  );
}
