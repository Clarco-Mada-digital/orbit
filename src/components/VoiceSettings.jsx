import { useCallback, useEffect, useState } from 'react';
import { Volume2, Download, Trash2, Play, Square, AudioLines, HardDrive, FolderOpen, Cloud, KeyRound } from 'lucide-react';
import { useStore } from '../stores/useStore';
import { useShallow } from 'zustand/react/shallow';
import { useT } from '../lib/i18n';

// ---------------------------------------------------------------------------
// Réglages → Lecture vocale
//
// Deux moteurs : celui du système (immédiat, déjà là, robotique) et Piper
// (voix neuronales hors ligne, nettement plus naturelles, mais ~26 Mo de moteur
// et 28 à 120 Mo par voix).
//
// Rien n'est téléchargé, lancé ni même chargé sans un clic explicite : cet
// écran est le seul endroit d'où Piper peut être installé, et tant qu'il ne
// l'est pas, Orbit ne le touche jamais.
// ---------------------------------------------------------------------------
const api = () => window.electronAPI?.tts;

export default function VoiceSettings() {
  const t = useT();
  const { settings, updateSettings } = useStore(
    useShallow((s) => ({ settings: s.settings, updateSettings: s.updateSettings })),
  );
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');

  const cfg = settings.tts || { engine: 'system', voiceId: '' };

  const refresh = useCallback(async () => {
    const res = await api()?.state();
    if (res?.success) setState(res);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => api()?.onProgress?.(setProgress), []);

  const withBusy = async (key, fn) => {
    setBusy(key);
    setError('');
    setProgress(null);
    const res = await fn();
    setBusy('');
    setProgress(null);
    if (res && res.success === false) setError(res.error || t('vs.failed'));
    await refresh();
    return res;
  };

  const pct = progress?.total ? Math.round((progress.received / progress.total) * 100) : null;

  const setEngine = (engine) => updateSettings({ tts: { ...cfg, engine } });
  const setVoice = (voiceId) => updateSettings({ tts: { ...cfg, engine: 'piper', voiceId } });

  const installed = state?.piper?.voices || [];
  const catalog = state?.piper?.catalog || [];
  // Voix présentes dans le dossier (partagé avec un autre programme, par
  // exemple) mais absentes du catalogue d'Orbit : utilisables telles quelles.
  const extraVoices = installed.filter((id) => !catalog.some((v) => v.id === id));
  const eleven = state?.eleven || { configured: false, voices: [], models: [] };
  const [keyDraft, setKeyDraft] = useState('');
  const systemEngine = state?.system?.engine;
  const mmsInstalled = state?.mms?.installed || false;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold mb-1 flex items-center gap-2">
          <AudioLines size={18} /> {t('vs.title')}
        </h3>
        <p className="text-sm text-text-muted">{t('vs.desc')}</p>
      </div>

      {/* Moteur du système */}
      <label className="card flex items-start gap-3 cursor-pointer">
        <input
          type="radio"
          checked={!['piper', 'mms-tts', 'elevenlabs'].includes(cfg.engine)}
          onChange={() => setEngine('system')}
          className="mt-1"
        />
        <div className="flex-1">
          <div className="font-medium">{t('vs.system')}</div>
          <div className="text-sm text-text-muted mt-0.5">
            {systemEngine
              ? t('vs.systemFound', { engine: systemEngine })
              : state?.system?.hint || t('vs.systemMissing')}
          </div>
        </div>
      </label>

      {/* MMS-TTS Malagasy */}
      <div className="card space-y-3">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="radio"
            checked={cfg.engine === 'mms-tts'}
            onChange={() => setEngine('mms-tts')}
            className="mt-1"
          />
          <div className="flex-1">
            <div className="font-medium">MMS-TTS — Malagasy 🇲🇬</div>
            <div className="text-sm text-text-muted mt-0.5">
              {t('vs.mmsDesc')}
            </div>
          </div>
        </label>

        {!mmsInstalled ? (
          <div className="pl-7 space-y-2">
            <p className="text-xs text-text-muted">{t('vs.mmsNotInstalled')}</p>
            <button
              onClick={() => withBusy('mms', () => api().installMms())}
              disabled={busy === 'mms'}
              className="btn btn-primary btn-sm"
            >
              <Download size={14} />
              {busy === 'mms'
                ? pct !== null
                  ? `${pct} %`
                  : t('vs.installing')
                : t('vs.installMms')}
            </button>
          </div>
        ) : (
          <div className="pl-7 space-y-2">
            <p className="text-xs text-green-500">✓ {t('vs.mmsReady')}</p>
            <button
              onClick={() => api().uninstallMms().then(refresh)}
              className="text-xs text-error hover:underline"
            >
              {t('vs.uninstallMms')}
            </button>
          </div>
        )}
      </div>

      {/* Piper */}
      <div className="card space-y-3">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="radio"
            checked={cfg.engine === 'piper'}
            onChange={() => setEngine('piper')}
            disabled={!state?.piper?.installed || installed.length === 0}
            className="mt-1"
          />
          <div className="flex-1">
            <div className="font-medium">{t('vs.piper')}</div>
            <div className="text-sm text-text-muted mt-0.5">{t('vs.piperDesc')}</div>
          </div>
        </label>

        {!state?.piper?.installed ? (
          <div className="pl-7 space-y-2">
            <p className="text-xs text-text-muted">{t('vs.piperNotInstalled')}</p>
            <button
              onClick={() => withBusy('engine', () => api().installEngine())}
              disabled={busy === 'engine'}
              className="btn btn-primary btn-sm"
            >
              <Download size={14} />
              {busy === 'engine'
                ? pct !== null
                  ? `${pct} %`
                  : t('vs.installing')
                : t('vs.installEngine')}
            </button>
          </div>
        ) : (
          <div className="pl-7 space-y-3">
            <div>
              <div className="text-xs font-semibold text-text-muted uppercase mb-2">
                {t('vs.voices')}
              </div>
              <div className="space-y-1.5">
                {catalog.map((voice) => {
                  const here = installed.includes(voice.id);
                  const active = cfg.engine === 'piper' && cfg.voiceId === voice.id;
                  return (
                    <div
                      key={voice.id}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors ${
                        active ? 'border-accent-primary bg-accent-primary/10' : 'border-border'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{voice.label}</div>
                        <div className="text-xs text-text-muted flex items-center gap-1">
                          <HardDrive size={11} /> {voice.sizeMb} Mo
                        </div>
                      </div>
                      {here ? (
                        <>
                          {!active && (
                            <button onClick={() => setVoice(voice.id)} className="btn btn-secondary btn-sm">
                              {t('vs.use')}
                            </button>
                          )}
                          <button
                            onClick={() => api().removeVoice(voice.id).then(refresh)}
                            className="btn-icon text-error"
                            title={t('vs.removeVoice')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => withBusy(voice.id, () => api().installVoice(voice.id))}
                          disabled={Boolean(busy)}
                          className="btn btn-secondary btn-sm"
                        >
                          <Download size={13} />
                          {busy === voice.id ? (pct !== null ? `${pct} %` : '…') : t('vs.download')}
                        </button>
                      )}
                    </div>
                  );
                })}
                {extraVoices.map((id) => {
                  const active = cfg.engine === 'piper' && cfg.voiceId === id;
                  return (
                    <div
                      key={id}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors ${
                        active ? 'border-accent-primary bg-accent-primary/10' : 'border-border'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{id}</div>
                        <div className="text-xs text-text-muted">{t('vs.foundInFolder')}</div>
                      </div>
                      {!active && (
                        <button onClick={() => setVoice(id)} className="btn btn-secondary btn-sm">
                          {t('vs.use')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="text-xs text-text-muted flex flex-wrap items-center gap-2">
              <span>{t('vs.voicesDir')}</span>
              <span className="font-mono truncate max-w-full" title={state?.piper?.voicesDir}>
                {state?.piper?.voicesDir}
              </span>
              <button
                type="button"
                className="text-accent-primary hover:underline inline-flex items-center gap-1"
                onClick={() => window.electronAPI?.storage?.open('piper-voices')}
              >
                <FolderOpen size={12} /> {t('vs.openFolder')}
              </button>
              <span>· {t('vs.changeInStorage')}</span>
            </div>

            <button
              onClick={() => withBusy('uninstall', () => api().uninstall())}
              className="text-xs text-error hover:underline"
            >
              {t('vs.uninstall')}
            </button>
          </div>
        )}
      </div>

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

      {error && <div className="text-sm text-error">{t(`vs.err.${error}`) !== `vs.err.${error}` ? t(`vs.err.${error}`) : error}</div>}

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
