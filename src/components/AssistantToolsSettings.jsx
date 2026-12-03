// ---------------------------------------------------------------------------
// Réglages : l'assistant qui agit, l'accès des agents extérieurs (MCP), les
// conseils d'utilisation et l'historique du presse-papiers.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardList, Copy, KeyRound, Lightbulb, Plug, Trash2, Wrench } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../stores/useStore';
import { useT } from '../lib/i18n';
import { TOOL_SCOPES } from '../lib/orbitTools';

const mcpApi = () => window.electronAPI?.mcp;
const DEFAULT_SCOPES = ['read', 'navigate'];

function Toggle({ checked, onChange, label, hint, disabled = false }) {
  return (
    <label className={`flex items-start gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-1" />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-text-muted">{hint}</span>}
      </span>
    </label>
  );
}

export default function AssistantToolsSettings() {
  const t = useT();
  const { settings, updateSettings } = useStore(
    useShallow((s) => ({ settings: s.settings, updateSettings: s.updateSettings })),
  );
  const [mcp, setMcp] = useState(null);
  const [error, setError] = useState('');
  const [portDraft, setPortDraft] = useState('');
  const [tokenName, setTokenName] = useState('');
  const [tokenScopes, setTokenScopes] = useState(DEFAULT_SCOPES);
  const [tokenConfirm, setTokenConfirm] = useState(true);
  const [newToken, setNewToken] = useState('');
  const [copied, setCopied] = useState('');

  const refresh = useCallback(async () => {
    const state = await mcpApi()?.state?.();
    if (state && typeof state.port === 'number') {
      setMcp(state);
      setPortDraft(String(state.port));
    }
  }, []);

  useEffect(() => {
    mcpApi()?.state?.().then((state) => {
      if (state && typeof state.port === 'number') {
        setMcp(state);
        setPortDraft(String(state.port));
      }
    });
    const off = mcpApi()?.onActivity?.(() => refresh());
    return () => {
      if (typeof off === 'function') off();
    };
  }, [refresh]);

  const apply = (res) => {
    if (res?.success) {
      setError('');
      if (res.state) setMcp(res.state);
    } else {
      setError(t(`tools.mcp.error.${res?.error || 'generic'}`));
    }
    return res;
  };

  const copy = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(''), 1500);
    } catch {
      /* presse-papiers refusé */
    }
  };

  const createToken = async (event) => {
    event.preventDefault();
    const res = apply(await mcpApi()?.createToken?.({ name: tokenName, scopes: tokenScopes, confirm: tokenConfirm }));
    if (res?.success) {
      setNewToken(res.token);
      setTokenName('');
    }
  };

  const url = mcp?.url || 'http://127.0.0.1:47821/mcp';
  const claudeCodeCommand = `claude mcp add --transport http orbit ${url} --header "Authorization: Bearer ${newToken || '<jeton>'}"`;
  const jsonConfig = JSON.stringify({
    mcpServers: {
      orbit: {
        command: 'npx',
        args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${newToken || '<jeton>'}`],
      },
    },
  }, null, 2);

  return (
    <div className="space-y-5">
      {/* --- L'assistant agit -------------------------------------------- */}
      <section className="card space-y-3" aria-labelledby="assistant-tools-title">
        <div className="flex items-center gap-2">
          <Wrench size={17} className="text-accent-primary" />
          <h4 id="assistant-tools-title" className="font-semibold">{t('tools.settings.title')}</h4>
        </div>
        <p className="text-sm text-text-muted">{t('tools.settings.description')}</p>
        <Toggle
          checked={settings.assistantToolsEnabled !== false}
          onChange={(v) => updateSettings({ assistantToolsEnabled: v })}
          label={t('tools.settings.enable')}
          hint={t('tools.settings.enableHint')}
        />
        <Toggle
          checked={settings.assistantToolsAutoNavigate === true}
          disabled={settings.assistantToolsEnabled === false}
          onChange={(v) => updateSettings({ assistantToolsAutoNavigate: v })}
          label={t('tools.settings.autoNavigate')}
          hint={t('tools.settings.autoNavigateHint')}
        />
      </section>

      {/* --- Agents extérieurs (MCP) -------------------------------------- */}
      <section className="card space-y-4" aria-labelledby="assistant-mcp-title">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <Plug size={17} className="text-accent-primary" />
            <h4 id="assistant-mcp-title" className="font-semibold">{t('tools.mcp.title')}</h4>
          </div>
          <p className="text-sm text-text-muted">{t('tools.mcp.description')}</p>
        </div>
        {!mcp ? (
          <p className="text-xs text-text-muted">{t('tools.mcp.unavailable')}</p>
        ) : (
          <>
            <Toggle
              checked={mcp.enabled}
              onChange={async (v) => apply(await mcpApi()?.configure?.({ enabled: v }))}
              label={t('tools.mcp.enable')}
              hint={mcp.enabled
                ? mcp.listening
                  ? t('tools.mcp.listening', { url })
                  : t('tools.mcp.notListening', { error: mcp.error || '' })
                : t('tools.mcp.enableHint')}
            />
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-sm">
                <span className="block text-xs text-text-muted">{t('tools.mcp.port')}</span>
                <input
                  className="input w-28"
                  inputMode="numeric"
                  value={portDraft}
                  onChange={(e) => setPortDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!portDraft || Number(portDraft) === mcp.port}
                onClick={async () => apply(await mcpApi()?.configure?.({ port: Number(portDraft) }))}
              >
                {t('tools.mcp.applyPort')}
              </button>
              <code className="ml-auto truncate rounded bg-bg-secondary px-2 py-1 text-xs">{url}</code>
            </div>

            {/* Jetons */}
            <div className="space-y-3 rounded-xl border border-border/70 bg-bg-primary/40 p-4">
              <div className="flex items-center gap-2">
                <KeyRound size={15} className="text-accent-primary" />
                <h5 className="text-sm font-semibold">{t('tools.mcp.tokens')}</h5>
              </div>
              {mcp.tokens.length ? (
                <ul className="space-y-2">
                  {mcp.tokens.map((token) => (
                    <li key={token.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                      <span className="font-medium">{token.name}</span>
                      <code className="text-xs text-text-muted">{token.prefix}…</code>
                      <span className="text-xs text-text-muted">
                        {token.scopes.map((s) => t(`tools.scope.${s}`)).join(' · ')}
                        {token.confirm ? ` · ${t('tools.mcp.confirmShort')}` : ''}
                      </span>
                      <span className="ml-auto text-xs text-text-muted">
                        {token.lastUsedAt
                          ? t('tools.mcp.lastUsed', { when: new Date(token.lastUsedAt).toLocaleString() })
                          : t('tools.mcp.neverUsed')}
                      </span>
                      <button
                        type="button"
                        onClick={async () => apply(await mcpApi()?.revokeToken?.(token.id))}
                        className="rounded p-1 text-text-muted hover:bg-bg-hover hover:text-error"
                        aria-label={t('tools.mcp.revoke', { name: token.name })}
                        title={t('tools.mcp.revoke', { name: token.name })}
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-text-muted">{t('tools.mcp.noTokens')}</p>
              )}

              <form onSubmit={createToken} className="space-y-3 border-t border-border/60 pt-3">
                <input
                  className="input w-full"
                  value={tokenName}
                  maxLength={60}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder={t('tools.mcp.tokenName')}
                />
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {TOOL_SCOPES.map((scope) => (
                    <label key={scope} className="flex items-center gap-1.5 text-sm" title={t(`tools.scope.${scope}.hint`)}>
                      <input
                        type="checkbox"
                        checked={tokenScopes.includes(scope)}
                        onChange={(e) =>
                          setTokenScopes((list) => (e.target.checked ? [...list, scope] : list.filter((s) => s !== scope)))
                        }
                      />
                      {t(`tools.scope.${scope}`)}
                    </label>
                  ))}
                </div>
                <Toggle
                  checked={tokenConfirm}
                  onChange={setTokenConfirm}
                  label={t('tools.mcp.confirm')}
                  hint={t('tools.mcp.confirmHint')}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={!tokenName.trim() || !tokenScopes.length}>
                  <KeyRound size={14} /> {t('tools.mcp.create')}
                </button>
              </form>

              {newToken && (
                <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  <p className="font-medium">{t('tools.mcp.tokenOnce')}</p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded bg-bg-secondary px-2 py-1 text-xs">{newToken}</code>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('token', newToken)}>
                      {copied === 'token' ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Connexion d'un client */}
            <details className="rounded-xl border border-border/70 p-4 text-sm">
              <summary className="cursor-pointer font-medium">{t('tools.mcp.howTo')}</summary>
              <p className="mt-2 text-xs text-text-muted">{t('tools.mcp.howToClaudeCode')}</p>
              <div className="mt-1 flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-bg-secondary px-2 py-1 text-xs">{claudeCodeCommand}</code>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('cc', claudeCodeCommand)}>
                  {copied === 'cc' ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
              <p className="mt-3 text-xs text-text-muted">{t('tools.mcp.howToJson')}</p>
              <div className="mt-1 flex items-start gap-2">
                <pre className="min-w-0 flex-1 overflow-x-auto rounded bg-bg-secondary px-2 py-1 text-xs">{jsonConfig}</pre>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy('json', jsonConfig)}>
                  {copied === 'json' ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
              <p className="mt-3 text-xs text-text-muted">{t('tools.mcp.never')}</p>
            </details>

            {/* Journal */}
            {mcp.log.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h5 className="text-sm font-semibold">{t('tools.mcp.log')}</h5>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={async () => apply(await mcpApi()?.clearLog?.())}>
                    {t('tools.mcp.clearLog')}
                  </button>
                </div>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
                  {mcp.log.map((entry, i) => (
                    <li key={`${entry.at}-${i}`} className="flex gap-2">
                      <span className="text-text-muted">{new Date(entry.at).toLocaleTimeString()}</span>
                      <span className="font-medium">{entry.client}</span>
                      <code>{entry.tool}</code>
                      <span className={entry.ok ? 'text-emerald-500' : 'text-red-400'}>
                        {entry.ok ? '✓' : `✗ ${entry.error || ''}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </section>

      {/* --- Conseils & presse-papiers ------------------------------------ */}
      <section className="card space-y-3" aria-labelledby="assistant-tips-title">
        <div className="flex items-center gap-2">
          <Lightbulb size={17} className="text-amber-400" />
          <h4 id="assistant-tips-title" className="font-semibold">{t('coach.settings.title')}</h4>
        </div>
        <Toggle
          checked={settings.usageTipsEnabled !== false}
          onChange={(v) => updateSettings({ usageTipsEnabled: v })}
          label={t('coach.settings.enable')}
          hint={t('coach.settings.hint')}
        />
        {(settings.usageTipsDismissed || []).length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => updateSettings({ usageTipsDismissed: [] })}>
            {t('coach.settings.reset', { count: settings.usageTipsDismissed.length })}
          </button>
        )}
        <div className="flex items-center gap-2 border-t border-border/60 pt-3">
          <ClipboardList size={17} className="text-teal-500" />
          <h4 className="font-semibold">{t('clipboard.settings.title')}</h4>
        </div>
        <Toggle
          checked={settings.clipboardHistoryEnabled === true}
          onChange={(v) => updateSettings({ clipboardHistoryEnabled: v })}
          label={t('clipboard.settings.enable')}
          hint={t('clipboard.settings.hint')}
        />
      </section>
    </div>
  );
}
