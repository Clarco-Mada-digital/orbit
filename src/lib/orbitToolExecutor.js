// ---------------------------------------------------------------------------
// Exécution des outils d'Orbit (voir orbitTools.js pour le catalogue).
//
// Comme automationRunner.js, l'exécuteur ne connaît Orbit qu'à travers `api`,
// ce qui permet de le tester sans Electron ni React :
//
//   api = {
//     getState(),                       // état zustand, actions comprises
//     getWebview(appId),                // <webview> montée, ou null
//     openBeside(url, options),         // page volante à côté de l'app active
//     historyEntries(),                 // historique de navigation
//     createNote({ title, text }),      // → { ok, reason? }
//     setThemeMode(mode),
//     isPrivateNetwork(app),            // app passant par Tor : on n'y lit rien
//     canAccessProfile?(profileId),     // profil verrouillé → refus
//   }
//
// Chaque appel renvoie { ok: true, result } ou { ok: false, error } — jamais
// d'exception : le résultat repart vers un modèle, qui doit pouvoir lire
// l'échec et se corriger.
// ---------------------------------------------------------------------------
import { validateToolCall, safeWebUrl } from './orbitTools.js';
import { readPageScript, clickScript, fillScript } from './pageActions.js';
import { validateAutomation } from './automations.js';
import { searchHistory } from './historySearch.js';
import { isLocalAddress } from './onda.js';

const fail = (error) => ({ ok: false, error });
const done = (result) => ({ ok: true, result });

export function createOrbitToolExecutor(api) {
  const allApps = (st) => [...(st.apps || []), ...(st.flyPages || [])];
  const findApp = (st, id) => (id ? allApps(st).find((a) => a.id === id) || null : null);

  // App visée par un outil de page : celle demandée, sinon l'app affichée.
  function pageTarget(st, appId) {
    const app = findApp(st, appId || st.activeApp);
    if (!app) return { error: appId ? 'app not found' : 'no app is displayed' };
    if (app.native) return { error: 'this is an Orbit built-in tool, not a web page' };
    if (app.sleeping) return { error: 'the app is asleep: open it first (open_app)' };
    if (app.private || api.isPrivateNetwork?.(app)) {
      return { error: 'this page is private (private browsing or Tor): Orbit does not share its content' };
    }
    const webview = api.getWebview(app.id);
    if (!webview?.executeJavaScript) return { error: 'the page is not loaded yet' };
    return { app, webview };
  }

  const handlers = {
    list_apps() {
      const st = api.getState();
      const describe = (a, kind) => ({
        id: a.id,
        name: a.name,
        kind,
        url: a.native ? undefined : a.url || a.homeUrl,
        sleeping: Boolean(a.sleeping) || undefined,
        displayed: a.id === st.activeApp || undefined,
      });
      return done({
        activeProfile: (st.profiles || []).find((p) => p.id === st.activeProfile)?.name,
        displayedApp: st.activeApp || null,
        split: st.splitView?.appIds || null,
        apps: (st.apps || [])
          .filter((a) => !a.deleted && !a.trashed && (a.scope === 'all' || a.profileId === st.activeProfile))
          .map((a) => describe(a, a.native ? 'orbit-tool' : 'app')),
        pages: (st.flyPages || []).filter((p) => !p.private).map((p) => describe(p, 'page')),
      });
    },

    async read_page({ appId }) {
      const st = api.getState();
      const target = pageTarget(st, appId);
      if (target.error) return fail(target.error);
      try {
        const res = await target.webview.executeJavaScript(readPageScript());
        if (!res?.ok) return fail(`could not read the page (${res?.reason || 'error'})`);
        return done({
          app: target.app.name,
          title: res.title,
          url: res.url,
          selection: res.selection || undefined,
          text: res.text,
          truncated: res.truncated || undefined,
        });
      } catch (err) {
        return fail(`could not read the page: ${String(err?.message || err).slice(0, 120)}`);
      }
    },

    search_history({ query, limit = 8 }) {
      const hits = searchHistory(api.historyEntries?.() || [], query, { limit });
      return done(hits.map((e) => ({ title: e.title, url: e.url, app: e.appName, visitedAt: e.at ? new Date(e.at).toISOString() : undefined })));
    },

    list_read_later() {
      const items = api.getState().readLater || [];
      return done(items.map((i) => ({ id: i.id, title: i.title, url: i.url, read: Boolean(i.read) || undefined })));
    },

    open_app({ appId }) {
      const st = api.getState();
      const app = findApp(st, appId);
      if (!app) return fail('app not found: call list_apps to get valid ids');
      if (app.scope !== 'all' && app.profileId && api.canAccessProfile && !api.canAccessProfile(app.profileId)) {
        return fail('this app belongs to a locked profile');
      }
      if (app.sleeping) st.toggleAppSleep(app.id);
      if (app.scope !== 'all' && app.profileId && app.profileId !== st.activeProfile) {
        st.setActiveProfile(app.profileId);
      }
      api.getState().setActiveApp(app.id);
      return done(`"${app.name}" is now displayed`);
    },

    open_url({ url, beside = false, private: isPrivate = false }) {
      const href = safeWebUrl(url);
      if (!href) return fail('only https:// addresses can be opened');
      if (beside) {
        const id = api.openBeside(href, { private: isPrivate });
        return id ? done('opened next to the displayed app') : fail('could not open the address');
      }
      const id = api.getState().openFlyPage(href, { private: isPrivate });
      return id ? done('opened') : fail('could not open the address');
    },

    split_apps({ appIds, direction = 'row' }) {
      const st = api.getState();
      const ids = [...new Set(appIds)].filter((id) => findApp(st, id));
      if (ids.length < 2) return fail('need at least two existing, different app ids');
      for (const id of ids) {
        const app = findApp(st, id);
        if (app?.sleeping) st.toggleAppSleep(id);
      }
      st.setSplitView({ appIds: ids, direction: direction === 'col' ? 'col' : 'row', sizes: ids.map(() => 1 / ids.length) });
      api.getState().setActiveApp(ids[0]);
      return done('split screen applied');
    },

    sleep_app({ appId }) {
      const st = api.getState();
      const app = (st.apps || []).find((a) => a.id === appId);
      if (!app) return fail('app not found (temporary pages cannot sleep)');
      if (!app.sleeping) st.toggleAppSleep(app.id);
      return done(`"${app.name}" is asleep`);
    },

    create_app({ name, url }) {
      const href = safeWebUrl(url);
      const label = String(name || '').trim().slice(0, 60);
      if (!href) return fail('only https:// addresses can become apps');
      if (!label) return fail('a name is required');
      const st = api.getState();
      st.addApp({
        profileId: st.activeProfile,
        recipeId: null,
        name: label,
        url: href,
        homeUrl: href,
        icon: '🌐',
        color: '#6366f1',
        unread: 0,
        sleeping: false,
      });
      const created = api.getState().apps.at(-1);
      if (created) api.getState().setActiveApp(created.id);
      return done({ id: created?.id, name: label });
    },

    set_theme({ mode }) {
      api.setThemeMode(mode);
      return done(`theme set to ${mode}`);
    },

    add_read_later({ url, title }) {
      const st = api.getState();
      let href = url ? safeWebUrl(url) : null;
      let label = title;
      if (!url) {
        const app = findApp(st, st.activeApp);
        if (!app || app.native || app.private) return fail('no web page is displayed');
        const wv = api.getWebview(app.id);
        let current = '';
        try {
          current = wv?.getURL?.() || '';
        } catch {
          current = '';
        }
        href = safeWebUrl(current || app.url);
        if (!label) {
          try {
            label = wv?.getTitle?.() || app.name;
          } catch {
            label = app.name;
          }
        }
      }
      if (!href) return fail('only https:// pages can be saved');
      const added = st.addReadLater({ url: href, title: label });
      return added ? done('saved to read later') : done('already in the read later list');
    },

    async create_note({ title, content }) {
      const res = await api.createNote({ title: String(title).slice(0, 120), text: String(content) });
      if (!res?.ok) {
        return fail(res?.reason === 'extension-missing'
          ? 'the Notes extension is not installed in Orbit'
          : `the note could not be created (${res?.reason || 'error'})`);
      }
      return done('note created');
    },

    async onda({ action, name, url, at, days, record, minutes }) {
      if (!api.onda) return fail('the Onda extension is not enabled in Orbit');
      if (action === 'list') {
        const st = await api.onda.call('state');
        if (!st || st.reason) return fail(st?.reason === 'disabled' ? 'the Onda extension is not enabled in Orbit' : 'Onda is not available');
        const showName = (id) => (id === 'matinale' ? 'Ma matinale' : st.shows.find((s) => s.id === id)?.name || id);
        return done({
          upcoming: st.upcoming.slice(0, 15).map((o) => ({ show: showName(o.showId), at: new Date(o.at).toISOString() })),
          ready: st.episodes.filter((e) => e.status === 'ready' && !e.listenedAt).slice(0, 15).map((e) => e.title),
          shows: st.shows.map((s) => ({ name: s.name, type: s.source.type, at: s.at, days: s.days })),
        });
      }
      if ((action === 'schedule' || action === 'listen_later') && url && isLocalAddress(url)) {
        return fail('local network addresses are not allowed from the assistant; the user can add them in Onda');
      }
      if (action === 'schedule') {
        if (!name || !url || !/^\d{1,2}:\d{2}$/.test(String(at || ''))) return fail('schedule needs name, url and at (HH:MM)');
        const res = await api.onda.call('saveShow', {
          show: { name, source: { url }, at, days: Array.isArray(days) && days.length ? days : [0, 1, 2, 3, 4, 5, 6], record: record === true, duration: minutes || 60 },
        });
        if (res?.reason === 'disabled') return fail('the Onda extension is not enabled in Orbit');
        return res?.ok ? done(`show scheduled: ${res.show.name} at ${res.show.at} (${res.show.source.type})`) : fail(`could not schedule: ${res?.reason || 'invalid'}`);
      }
      if (action === 'listen_later') {
        if (!url) return fail('listen_later needs url');
        const res = await api.onda.call('addLink', { url });
        return res?.ok ? done('added to the Onda queue; the audio is being fetched') : fail(res?.reason === 'stream' ? 'this is a live stream: schedule it instead' : `could not add: ${res?.reason || 'invalid'}`);
      }
      if (action === 'play') {
        const res = await api.onda.play(String(name || ''));
        return res?.ok ? done(`playing ${res.title}`) : fail(res?.reason || 'no show with that name');
      }
      return fail('unknown action');
    },

    async focus_boost({ action, boostId, minutes }) {
      if (!api.focusBoost) return fail('Air Focus is not available in this Orbit window');
      if (action === 'stop') {
        return api.focusBoost.stop() ? done('Boost stopped') : done('no Boost was playing');
      }
      const res = await api.focusBoost.start({ boostId, minutes });
      if (res?.ok) return done({ playing: res.boost, minutes: res.minutes });
      if (res?.error === 'air-focus-disabled') return fail('the Air Focus extension is not enabled in Orbit');
      if (res?.error === 'unknown-boost') {
        const list = await api.focusBoost.list();
        return fail(`unknown boostId; valid ids: ${list.map((b) => `${b.id} (${b.name}, ${b.hz} Hz)`).join(', ')}`);
      }
      return fail('audio could not start');
    },

    create_automation({ name, trigger, at, days, every, appId, actions }) {
      const rule = {
        name: String(name).trim().slice(0, 80),
        trigger,
        ...(trigger === 'time' ? { at, ...(Array.isArray(days) && days.length ? { days } : {}) } : {}),
        ...(trigger === 'interval' ? { every } : {}),
        ...(trigger === 'appOpen' ? { appId } : {}),
        actions: actions.map((a) => ({ ...a })),
      };
      const errors = validateAutomation(rule);
      if (errors.length) return fail(`invalid automation: ${errors.join(', ')}`);
      const st = api.getState();
      const known = new Set(allApps(st).map((a) => a.id));
      const unknown = rule.actions.flatMap((a) => [a.appId, ...(a.appIds || [])]).find((id) => id && id !== '@active' && !known.has(id));
      if (unknown || (trigger === 'appOpen' && !known.has(appId))) {
        return fail('unknown app id in the automation: call list_apps first');
      }
      st.addRule(rule);
      return done('automation created (Settings → Automations to review it)');
    },

    async page_click({ appId, text }) {
      const target = pageTarget(api.getState(), appId);
      if (target.error) return fail(target.error);
      try {
        const res = await target.webview.executeJavaScript(clickScript(text), true);
        if (!res?.ok) {
          return fail(res?.reason === 'not-found'
            ? `no visible button or link with the text "${text}"`
            : res?.reason === 'login-form'
              ? 'Orbit does not submit login forms on your behalf'
              : `click failed (${res?.reason || 'error'})`);
        }
        return done(`clicked "${res.label || text}"`);
      } catch (err) {
        return fail(`click failed: ${String(err?.message || err).slice(0, 120)}`);
      }
    },

    async page_fill({ appId, field, value }) {
      const target = pageTarget(api.getState(), appId);
      if (target.error) return fail(target.error);
      try {
        const res = await target.webview.executeJavaScript(fillScript(field, value), true);
        if (!res?.ok) {
          return fail(res?.reason === 'not-found'
            ? `no visible field matching "${field}"`
            : res?.reason === 'sensitive-field'
              ? 'Orbit never fills passwords, card numbers or one-time codes'
              : `fill failed (${res?.reason || 'error'})`);
        }
        return done('field filled');
      } catch (err) {
        return fail(`fill failed: ${String(err?.message || err).slice(0, 120)}`);
      }
    },
  };

  async function call(name, rawArgs) {
    const checked = validateToolCall(name, rawArgs);
    if (!checked.ok) return fail(checked.error);
    try {
      return await handlers[name](checked.args);
    } catch (err) {
      return fail(`internal error: ${String(err?.message || err).slice(0, 160)}`);
    }
  }

  return { call };
}

// Résultat → texte renvoyé au modèle (borné : un historique énorme ne doit pas
// remplir tout le contexte).
export function toolResultText(outcome, max = 24_000) {
  const body = outcome?.ok
    ? typeof outcome.result === 'string'
      ? outcome.result
      : JSON.stringify(outcome.result)
    : `Error: ${outcome?.error || 'unknown error'}`;
  return body.length > max ? `${body.slice(0, max)}…[truncated]` : body;
}
