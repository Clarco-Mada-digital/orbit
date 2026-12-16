import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2, Download, Trash2, Play, Square, AudioLines, FolderOpen, Cloud, KeyRound, Search, RefreshCw,
  Check, ExternalLink, Plus, Loader2, Globe2,
} from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useShallow } from 'zustand/react/shallow';
import { useT, resolveLang } from '../lib/i18n';
import { searchModels, rankModels, parseVoiceRef, voiceRef } from '../lib/voiceCatalog.js';

// ---------------------------------------------------------------------------
// Réglages → Lecture vocale
//
// « Tes voix » : la voix du système, les voix neuronales téléchargées (Piper,
// MMS, MG-Voca) et ElevenLabs. « Trouver des voix » : le catalogue découvert
// sur Hugging Face — une nouvelle voix publiée y apparaît sans mise à jour
// d'Orbit. Rien n'est téléchargé sans un clic ; le catalogue est relu au plus
// une fois par jour, à l'ouverture de cet écran, ou sur « Actualiser ».
// ---------------------------------------------------------------------------
const api = () => window.electronAPI?.tts;
const PAGE = 40;
const LOCAL = ['local', 'piper', 'mms-tts'];

// Phrase d'essai dans la langue de la voix.
const TRY_TEXT = {
  fr: 'Bonjour et bienvenue. Voici la voix que vous avez choisie pour Orbit.',
  mg: 'Manao ahoana daholo! Ity no feo nofidinao ho an’i Orbit.',
  en: 'Hello and welcome. This is the voice you picked for Orbit.',
  es: 'Hola y bienvenidos. Esta es la voz que has elegido para Orbit.',
  de: 'Hallo und herzlich willkommen. Das ist die Stimme, die du für Orbit gewählt hast.',
  pt: 'Olá, sejam bem-vindos. Esta é a voz que escolheu para o Orbit.',
  it: 'Ciao e benvenuti. Questa è la voce che hai scelto per Orbit.',
  nl: 'Hallo en welkom. Dit is de stem die je voor Orbit hebt gekozen.',
  ru: 'Здравствуйте! Это голос, который вы выбрали для Orbit.',
  ar: 'مرحباً بكم. هذا هو الصوت الذي اخترته لأوربت.',
  zh: '大家好，这是你为 Orbit 选择的声音。',
  sw: 'Habari na karibu. Hii ndiyo sauti uliyochagua kwa Orbit.',
};

const cap = (v) => (v ? `${v.charAt(0).toUpperCase()}${v.slice(1)}` : v);
const mb = (bytes) => (bytes ? `${Math.max(1, Math.round(bytes / 1048576))} Mo` : '');

function sinceLabel(at, lang) {
  if (!at) return '';
  const min = Math.round((Date.now() - at) / 60000);
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (min < 60) return rtf.format(-min, 'minute');
  if (min < 48 * 60) return rtf.format(-Math.round(min / 60), 'hour');
  return rtf.format(-Math.round(min / 1440), 'day');
}

export default function VoiceSettings() {
  const t = useT();
  const { settings, updateSettings } = useStore(
    useShallow((s) => ({ settings: s.settings, updateSettings: s.updateSettings })),
  );
  const uiLang = resolveLang(settings.language);
  const [state, setState] = useState(null);
  const [cat, setCat] = useState({ items: [], checked: 0, errors: [] });
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState('');
  const [engineFilter, setEngineFilter] = useState('');
  const [commercial, setCommercial] = useState(false);
  // Nombre de résultats affichés, remis à une page quand la recherche change.
  const [page, setPage] = useState({ key: '', n: PAGE });
  const [repoDraft, setRepoDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [playing, setPlaying] = useState('');
  const audio = useRef(null);

  const cfg = settings.tts || { engine: 'system', voiceId: '' };
  const localChosen = LOCAL.includes(cfg.engine) && cfg.voiceId;
  const chosenRef = parseVoiceRef(cfg.engine === 'mms-tts' ? 'mms-mlg-legacy' : cfg.voiceId);

  const refresh = useCallback(async () => {
    const res = await api()?.state();
    if (res?.success) setState(res);
  }, []);
  const loadCatalog = useCallback(async () => {
    const res = await api()?.catalog?.();
    if (res?.success) setCat(res);
  }, []);
  const refreshCatalog = useCallback(async (force) => {
    setRefreshing(true);
    const res = await api()?.refreshCatalog?.(force);
    setRefreshing(false);
    if (res && !res.skipped) await loadCatalog();
    if (force && res?.success && res.errors?.length) setNotice(t('vs.partial'));
  }, [loadCatalog, t]);

  // Au premier affichage : l'état, le catalogue en cache, puis sa relecture
  // (au plus une fois par jour) — chacun à son arrivée.
  useEffect(() => {
    Promise.resolve().then(refresh);
    Promise.resolve().then(loadCatalog).then(() => refreshCatalog(false));
  }, [refresh, loadCatalog, refreshCatalog]);
  useEffect(() => api()?.onProgress?.(setProgress), []);
  useEffect(() => () => audio.current?.pause(), []);

  const withBusy = async (key, fn) => {
    setBusy(key);
    setError('');
    setNotice('');
    setProgress(null);
    const res = await fn();
    setBusy('');
    setProgress(null);
    if (res && res.success === false) setError(res.error || t('vs.failed'));
    await refresh();
    await loadCatalog();
    return res;
  };

  const setEngine = (engine) => updateSettings({ tts: { ...cfg, engine } });
  const chooseVoice = (ref) => updateSettings({ tts: { ...cfg, engine: 'local', voiceId: ref } });

  // Noms des langues dans la langue de l'interface.
  const names = useMemo(() => {
    let dn = null;
    try {
      dn = new Intl.DisplayNames([uiLang], { type: 'language' });
    } catch {
      dn = null;
    }
    const out = {};
    for (const m of cat.items) {
      if (!m.lang || out[m.lang]) continue;
      let n = '';
      try {
        n = dn?.of(m.lang) || '';
      } catch {
        n = '';
      }
      out[m.lang] = n && n.toLowerCase() !== m.lang ? n : m.langName || m.lang;
    }
    return out;
  }, [cat.items, uiLang]);
  const langLabel = (m) => {
    const n = names[m.lang] || m.langName || m.lang || '?';
    return `${n.charAt(0).toUpperCase()}${n.slice(1)}${m.country ? ` · ${m.country}` : ''}`;
  };

  const preferred = useMemo(() => {
    const nav = (navigator.languages || []).map((l) => l.slice(0, 2).toLowerCase());
    return [...new Set([uiLang, ...nav, 'mg'])];
  }, [uiLang]);

  const langs = useMemo(() => {
    const count = {};
    for (const m of cat.items) if (m.lang) count[m.lang] = (count[m.lang] || 0) + 1;
    return Object.entries(count)
      .map(([code, n]) => ({ code, n, name: names[code] || code }))
      .sort((a, b) => (preferred.includes(b.code) ? 1 : 0) - (preferred.includes(a.code) ? 1 : 0) || a.name.localeCompare(b.name, uiLang));
  }, [cat.items, names, preferred, uiLang]);

  const results = useMemo(
    () => rankModels(searchModels(cat.items, { query, lang: langFilter, engine: engineFilter, commercial, names }), preferred),
    [cat.items, query, langFilter, engineFilter, commercial, names, preferred],
  );
  const filterKey = JSON.stringify([query, langFilter, engineFilter, commercial]);
  const shown = page.key === filterKey ? page.n : PAGE;
  const showMore = () => setPage({ key: filterKey, n: shown + PAGE });

  const installed = state?.voices || [];
  const eleven = state?.eleven || { configured: false, voices: [], models: [] };
  const [keyDraft, setKeyDraft] = useState('');
  const systemEngine = state?.system?.engine;

  const stopSample = () => {
    audio.current?.pause();
    audio.current = null;
    setPlaying('');
  };
  const playSample = async (m) => {
    if (playing === m.id) return stopSample();
    stopSample();
    setPlaying(m.id);
    const res = await api()?.sample?.(m.id);
    if (!res?.success) {
      setPlaying('');
      setError(t('vs.noSample'));
      return;
    }
    const a = new Audio(res.url);
    audio.current = a;
    a.onended = stopSample;
    a.play().catch(stopSample);
  };
  const tryVoice = (m, speaker) => {
    stopSample();
    api()?.tryVoice?.(voiceRef(m.id, m.speakers > 1 ? speaker : null), TRY_TEXT[m.lang] || TRY_TEXT[uiLang] || TRY_TEXT.en);
  };

  const pct = progress?.total ? Math.round((progress.received / progress.total) * 100) : null;
  const busyLabel = progress?.phase === 'engine' ? t('vs.phaseEngine', { pct: pct ?? '…' }) : progress?.phase === 'check' ? t('vs.phaseCheck') : pct !== null ? `${pct} %` : '…';

  const badge = (cls, text, title) => (
    <span className={`text-[11px] px-1.5 py-0.5 rounded-md whitespace-nowrap ${cls}`} title={title}>{text}</span>
  );
  const engineBadge = (m) => badge('bg-bg-hover text-text-secondary', t(`vs.engine.${m.engine}`));
  const ncBadge = (m) => (m.nonCommercial ? badge('bg-warning/15 text-warning', t('vs.nc'), m.license || '') : null);
  // MMS : nettement plus lent à calculer (≈ 5 s de calcul par seconde de voix
  // sur un ordinateur modeste) — parfait pour un fichier, haché en lecture.
  const slowBadge = (m) => (m.engine === 'mms' ? badge('bg-bg-hover text-text-muted', t('vs.slow'), t('vs.slowHint')) : null);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <AudioLines size={18} /> {t('vs.title')}
        </h3>
        <p className="text-sm text-text-muted">{t('vs.desc')}</p>
      </div>

      {/* ── Tes voix ───────────────────────────────────────────────────── */}
      <section className="space-y-2">
        <div className="text-xs font-semibold text-text-muted uppercase">{t('vs.myVoices')}</div>

        <label className={`card flex items-start gap-3 cursor-pointer ${!LOCAL.includes(cfg.engine) && cfg.engine !== 'elevenlabs' ? 'ring-1 ring-accent-primary' : ''}`}>
          <input
            type="radio"
            checked={!LOCAL.includes(cfg.engine) && cfg.engine !== 'elevenlabs'}
            onChange={() => setEngine('system')}
            className="mt-1"
          />
          <div className="flex-1">
            <div className="font-medium">{t('vs.system')}</div>
            <div className="text-sm text-text-muted mt-0.5">
              {systemEngine ? t('vs.systemFound', { engine: systemEngine }) : state?.system?.hint || t('vs.systemMissing')}
            </div>
          </div>
        </label>

        {installed.length === 0 ? (
          <div className="card text-sm text-text-muted">{t('vs.noLocal')}</div>
        ) : (
          installed.map((m) => {
            const active = localChosen && chosenRef?.model === m.id;
            const speaker = active ? chosenRef?.speaker ?? 0 : 0;
            return (
              <div key={m.id} className={`card flex flex-wrap items-center gap-3 ${active ? 'ring-1 ring-accent-primary' : ''}`}>
                <input type="radio" checked={Boolean(active)} onChange={() => chooseVoice(voiceRef(m.id, m.speakers > 1 ? 0 : null))} />
                <div className="flex-1 min-w-[12rem]">
                  <div className="font-medium flex items-center gap-2 flex-wrap">
                    {cap(m.name)}
                    {engineBadge(m)}
                    {m.quality && badge('bg-bg-hover text-text-muted', m.quality)}
                    {ncBadge(m)}
                    {slowBadge(m)}
                    {m.legacy && badge('bg-bg-hover text-text-muted', t('vs.legacy'))}
                  </div>
                  <div className="text-xs text-text-muted mt-0.5">{langLabel(m)}</div>
                </div>
                {m.speakers > 1 && (
                  <select
                    className="input text-sm max-w-[14rem]"
                    title={t('vs.speaker')}
                    value={speaker}
                    onChange={(e) => chooseVoice(voiceRef(m.id, Number(e.target.value)))}
                  >
                    {Array.from({ length: Math.min(m.speakers, 1000) }, (_, i) => (
                      <option key={i} value={i}>{m.speakerNames?.[i] ? `${i + 1}. ${m.speakerNames[i]}` : `${t('vs.speaker')} ${i + 1}`}</option>
                    ))}
                  </select>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => tryVoice(m, active ? speaker : 0)}>
                  <Play size={13} /> {t('vs.try')}
                </button>
                <button
                  className="btn-icon text-error"
                  title={t('vs.removeVoice')}
                  onClick={() => {
                    if (active) updateSettings({ tts: { ...cfg, engine: 'system', voiceId: '' } });
                    withBusy(`rm:${m.id}`, () => api().removeVoice(m.id));
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })
        )}

        {/* ElevenLabs (nuage, clé personnelle) */}
      <div className="card space-y-3">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="radio"
            checked={cfg.engine === 'elevenlabs'}
            onChange={() => setEngine('elevenlabs')}
            disabled={!eleven.configured || !cfg.elevenVoiceId}
            className="mt-1"
          />
          <div className="flex-1">
            <div className="font-medium flex items-center gap-2">
              <Cloud size={15} /> ElevenLabs
            </div>
            <div className="text-sm text-text-muted mt-0.5">{t('vs.elevenDesc')}</div>
          </div>
        </label>

        {!eleven.configured ? (
          <form
            className="pl-7 space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await withBusy('eleven', () => api().elevenSetKey(keyDraft));
              if (res?.success) setKeyDraft('');
            }}
          >
            <p className="text-xs text-text-muted">{t('vs.elevenKeyHint')}</p>
            <div className="flex gap-2">
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder={t('vs.elevenKeyPlaceholder')}
                autoComplete="off"
                className="input flex-1"
              />
              <button type="submit" disabled={!keyDraft.trim() || busy === 'eleven'} className="btn btn-primary btn-sm">
                <KeyRound size={14} /> {busy === 'eleven' ? t('vs.elevenChecking') : t('vs.elevenSave')}
              </button>
            </div>
          </form>
        ) : (
          <div className="pl-7 space-y-3">
            {eleven.error && <p className="text-xs text-error">{t('vs.elevenError', { error: eleven.error })}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t('vs.elevenVoice')}</span>
                <select
                  value={cfg.elevenVoiceId || ''}
                  onChange={(e) =>
                    updateSettings({ tts: { ...cfg, elevenVoiceId: e.target.value, engine: e.target.value ? 'elevenlabs' : cfg.engine } })
                  }
                  className="input w-full"
                >
                  <option value="">{t('vs.elevenPickVoice')}</option>
                  {eleven.voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.detail ? `${v.name} — ${v.detail}` : v.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="block font-medium">{t('vs.elevenModel')}</span>
                <select
                  value={cfg.elevenModelId || 'eleven_multilingual_v2'}
                  onChange={(e) => updateSettings({ tts: { ...cfg, elevenModelId: e.target.value } })}
                  className="input w-full"
                >
                  {(eleven.models.length ? eleven.models : [{ id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2' }]).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {eleven.usage && eleven.usage.limit > 0 && (
              <p className="text-xs text-text-muted">
                {t('vs.elevenUsage', {
                  used: eleven.usage.used.toLocaleString(),
                  limit: eleven.usage.limit.toLocaleString(),
                })}
              </p>
            )}
            <p className="text-xs text-text-muted">{t('vs.elevenPrivacy')}</p>
            <button
              onClick={() => {
                if (cfg.engine === 'elevenlabs') setEngine('system');
                api().elevenClearKey().then(refresh);
              }}
              className="text-xs text-error hover:underline"
            >
              {t('vs.elevenForget')}
            </button>
          </div>
        )}
      </div>


        {state?.piper?.voicesDir && (
          <div className="text-xs text-text-muted flex flex-wrap items-center gap-2 px-1">
            <span>{t('vs.voicesDir')}</span>
            <span className="font-mono truncate max-w-full" title={state.piper.voicesDir}>{state.piper.voicesDir}</span>
            <button
              type="button"
              className="text-accent-primary hover:underline inline-flex items-center gap-1"
              onClick={() => window.electronAPI?.storage?.open('piper-voices')}
            >
              <FolderOpen size={12} /> {t('vs.openFolder')}
            </button>
            <span>· {t('vs.changeInStorage')}</span>
          </div>
        )}
      </section>

      {error && <div className="text-sm text-error">{t(`vs.err.${error}`) !== `vs.err.${error}` ? t(`vs.err.${error}`) : error}</div>}
      {notice && <div className="text-sm text-text-muted">{notice}</div>}

      {/* ── Trouver des voix ───────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xs font-semibold text-text-muted uppercase flex items-center gap-1.5"><Globe2 size={13} /> {t('vs.find')}</div>
            <div className="text-xs text-text-muted mt-1">
              {cat.checked ? t('vs.checked', { n: cat.items.length.toLocaleString(uiLang), when: sinceLabel(cat.checked, uiLang) }) : refreshing ? t('vs.refreshing') : t('vs.never')}
            </div>
          </div>
          <button className="btn btn-secondary btn-sm" disabled={refreshing} onClick={() => refreshCatalog(true)}>
            {refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} {refreshing ? t('vs.refreshing') : t('vs.refresh')}
          </button>
        </div>

        <div className="card space-y-3">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              className="input w-full pl-9"
              placeholder={t('vs.searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select className="input text-sm max-w-[16rem]" value={langFilter} onChange={(e) => setLangFilter(e.target.value)}>
              <option value="">{t('vs.allLangs', { n: langs.length })}</option>
              {langs.map((l) => (
                <option key={l.code} value={l.code}>{`${l.name.charAt(0).toUpperCase()}${l.name.slice(1)} (${l.n})`}</option>
              ))}
            </select>
            <div className="flex gap-1">
              {['', 'piper', 'mms', 'mgvoca'].map((e) => (
                <button
                  key={e || 'all'}
                  className={`px-2.5 py-1 rounded-lg text-xs border ${engineFilter === e ? 'border-accent-primary bg-accent-primary/10 text-accent-primary' : 'border-border text-text-secondary hover:bg-bg-hover'}`}
                  onClick={() => setEngineFilter(e)}
                >
                  {e ? t(`vs.engine.${e}`) : t('vs.allEngines')}
                </button>
              ))}
            </div>
            <label className="text-xs text-text-secondary flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={commercial} onChange={(e) => setCommercial(e.target.checked)} />
              {t('vs.commercial')}
            </label>
            <span className="text-xs text-text-muted ml-auto">{t('vs.results', { n: results.length.toLocaleString(uiLang) })}</span>
          </div>

          <div className="space-y-1.5">
            {results.length === 0 && (
              <div className="text-sm text-text-muted py-4 text-center">{cat.items.length ? t('vs.noResult') : refreshing ? t('vs.refreshing') : t('vs.never')}</div>
            )}
            {results.slice(0, shown).map((m) => {
              const isBusy = busy === m.id;
              return (
                <div key={m.id} className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg border border-border">
                  <div className="flex-1 min-w-[12rem]">
                    <div className="text-sm font-medium flex items-center gap-1.5 flex-wrap">
                      {cap(m.name)}
                      {engineBadge(m)}
                      {m.official && m.engine === 'piper' && badge('bg-accent-primary/10 text-accent-primary', t('vs.official'))}
                      {m.quality && badge('bg-bg-hover text-text-muted', m.quality)}
                      {m.speakers > 1 && badge('bg-bg-hover text-text-muted', t('vs.speakers', { n: m.speakers }))}
                      {ncBadge(m)}
                      {slowBadge(m)}
                    </div>
                    <div className="text-xs text-text-muted mt-0.5 flex flex-wrap gap-x-2">
                      <span>{langLabel(m)}</span>
                      <span>{m.size ? mb(m.size) : t('vs.sizeLater')}</span>
                      {!m.official && m.repo && <span className="truncate max-w-[16rem]">{m.repo}</span>}
                    </div>
                  </div>
                  {m.sample && (
                    <button className="btn btn-secondary btn-sm" onClick={() => playSample(m)} title={t('vs.sampleHint')}>
                      {playing === m.id ? <Square size={12} /> : <Play size={12} />} {t('vs.sample')}
                    </button>
                  )}
                  {m.link && (
                    <a className="btn-icon text-text-muted" href={m.link} target="_blank" rel="noopener noreferrer" title={t('vs.card')}>
                      <ExternalLink size={13} />
                    </a>
                  )}
                  {m.installed ? (
                    <span className="text-xs text-success flex items-center gap-1 px-2"><Check size={13} /> {t('vs.installed')}</span>
                  ) : (
                    <button
                      className="btn btn-primary btn-sm min-w-[7.5rem]"
                      disabled={Boolean(busy)}
                      onClick={async () => {
                        const res = await withBusy(m.id, () => api().installVoice(m.id));
                        if (res?.success && !localChosen) chooseVoice(voiceRef(res.id || m.id, m.speakers > 1 ? 0 : null));
                      }}
                    >
                      {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                      {isBusy ? busyLabel : t('vs.download')}
                    </button>
                  )}
                </div>
              );
            })}
            {results.length > shown && (
              <button className="btn btn-secondary btn-sm w-full" onClick={showMore}>
                {t('vs.more', { n: (results.length - shown).toLocaleString(uiLang) })}
              </button>
            )}
          </div>

          <form
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-border"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await withBusy('repo', () => api().addRepo(repoDraft));
              if (res?.success) {
                setRepoDraft('');
                setNotice(t('vs.added', { n: res.added }));
              }
            }}
          >
            <span className="text-xs text-text-muted">{t('vs.addRepo')}</span>
            <input className="input text-sm flex-1 min-w-[12rem]" placeholder="auteur/modele" value={repoDraft} onChange={(e) => setRepoDraft(e.target.value)} />
            <button className="btn btn-secondary btn-sm" disabled={!repoDraft.trim() || busy === 'repo'}>
              <Plus size={13} /> {t('vs.add')}
            </button>
          </form>
          <p className="text-xs text-text-muted">{t('vs.privacy')}</p>
        </div>
      </section>

      {/* Vitesse de lecture (toutes les lectures, sites compris) */}
      <div className="card space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-medium">{t('vs.rate')}</span>
          <span className="text-sm tabular-nums text-text-muted">× {(cfg.rate || 1).toFixed(2).replace(/0$/, '')}</span>
        </div>
        <input
          type="range"
          min="0.5"
          max="2"
          step="0.05"
          value={cfg.rate || 1}
          onChange={(e) => updateSettings({ tts: { ...cfg, rate: Number(e.target.value) } })}
          className="w-full accent-accent-primary"
        />
        <div className="text-xs text-text-muted">{t('vs.rateDesc')}</div>
      </div>

      {/* Voix d'Orbit pour la synthèse vocale des sites */}
      <label className="card flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={cfg.pages !== false}
          onChange={(e) => updateSettings({ tts: { ...cfg, pages: e.target.checked } })}
          className="mt-1"
        />
        <div className="flex-1">
          <div className="font-medium">{t('vs.pages')}</div>
          <div className="text-sm text-text-muted mt-0.5">{t('vs.pagesDesc')}</div>
        </div>
      </label>

      <div className="flex gap-2">
        <button onClick={() => api()?.preview?.()} className="btn btn-secondary btn-sm">
          <Play size={14} /> {t('vs.preview')}
        </button>
        <button onClick={() => api()?.stop?.()} className="btn btn-secondary btn-sm">
          <Square size={14} /> {t('vs.stop')}
        </button>
      </div>

      <p className="text-xs text-text-muted flex items-start gap-2">
        <Volume2 size={13} className="mt-0.5 flex-shrink-0" />
        {t('vs.note')}
      </p>
    </div>
  );
}
