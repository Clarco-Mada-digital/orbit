import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORBIT_TOOLS,
  validateToolCall,
  safeWebUrl,
  toolsForScopes,
  toMcpTools,
  describeToolCall,
} from '../src/lib/orbitTools.js';
import { createOrbitToolExecutor, toolResultText } from '../src/lib/orbitToolExecutor.js';
import { validateToolTurns } from '../src/lib/aiProviders.js';
import { parseToolResponse } from '../electron/ai-provider-client.js';
import { fr } from '../src/lib/i18n.dict.js';

test('chaque outil a un niveau connu et un schéma objet', () => {
  for (const tool of ORBIT_TOOLS) {
    assert.ok(['read', 'read_page', 'navigate', 'modify', 'page'].includes(tool.scope), tool.name);
    assert.equal(tool.parameters.type, 'object');
    assert.match(tool.name, /^[a-z_]+$/);
  }
});

test('validation : champs inconnus, types et requis', () => {
  assert.equal(validateToolCall('open_app', {}).ok, false);
  assert.equal(validateToolCall('open_app', { appId: 'a', extra: 1 }).ok, false);
  assert.equal(validateToolCall('open_app', { appId: 3 }).ok, false);
  assert.equal(validateToolCall('open_app', '{"appId":"x"}').ok, true);
  assert.equal(validateToolCall('open_app', '{bad json').ok, false);
  assert.equal(validateToolCall('nope', {}).ok, false);
  assert.equal(validateToolCall('set_theme', { mode: 'pink' }).ok, false);
  assert.equal(validateToolCall('split_apps', { appIds: ['a'] }).ok, false);
});

test('adresses : https seulement, http en boucle locale, sans identifiants', () => {
  assert.equal(safeWebUrl('https://example.com/x'), 'https://example.com/x');
  assert.equal(safeWebUrl('http://localhost:3000/'), 'http://localhost:3000/');
  assert.equal(safeWebUrl('http://example.com'), null);
  assert.equal(safeWebUrl('javascript:alert(1)'), null);
  assert.equal(safeWebUrl('file:///etc/passwd'), null);
  assert.equal(safeWebUrl('https://user:pw@example.com'), null);
});

test('niveaux : un jeton « read » ne voit que la lecture', () => {
  const names = toolsForScopes(['read']).map((t) => t.name);
  assert.ok(names.includes('list_apps'));
  assert.ok(!names.includes('open_app'));
  assert.ok(!names.includes('page_click'));
  const mcp = toMcpTools(toolsForScopes(['read']));
  assert.ok(mcp.every((t) => t.annotations.readOnlyHint));
});

test('chaque description d’outil a sa traduction', () => {
  for (const tool of ORBIT_TOOLS) {
    const { key } = describeToolCall(tool.name, {}, {});
    assert.ok(key in fr, `${tool.name} → ${key}`);
  }
});

function fakeApi(overrides = {}) {
  const state = {
    activeProfile: 'work',
    activeApp: 'a1',
    profiles: [{ id: 'work', name: 'Travail' }],
    apps: [
      { id: 'a1', name: 'Gmail', url: 'https://mail.google.com', profileId: 'work' },
      { id: 'a2', name: 'Slack', url: 'https://app.slack.com', profileId: 'work', sleeping: true },
      { id: 'a3', name: 'Secret', url: 'https://x.test', profileId: 'locked' },
    ],
    flyPages: [],
    rules: [],
    readLater: [],
    splitView: null,
    setActiveApp(id) { state.activeApp = id; },
    setActiveProfile(id) { state.activeProfile = id; },
    toggleAppSleep(id) {
      state.apps = state.apps.map((a) => (a.id === id ? { ...a, sleeping: !a.sleeping } : a));
    },
    setSplitView(v) { state.splitView = v; },
    addApp(app) { state.apps = [...state.apps, { id: `new-${state.apps.length}`, ...app }]; },
    addRule(rule) { state.rules = [...state.rules, rule]; },
    addReadLater(item) { state.readLater = [item, ...state.readLater]; return true; },
    openFlyPage() { return 'fly-1'; },
  };
  return {
    state,
    api: {
      getState: () => state,
      getWebview: () => null,
      openBeside: () => 'fly-2',
      historyEntries: () => [{ url: 'https://docs.example.com/a', title: 'Guide Orbit', at: 1 }],
      createNote: async () => ({ ok: true }),
      setThemeMode: () => {},
      canAccessProfile: (pid) => pid !== 'locked',
      ...overrides,
    },
  };
}

test('exécuteur : ouvrir réveille, profil verrouillé refusé', async () => {
  const { api, state } = fakeApi();
  const exec = createOrbitToolExecutor(api);
  assert.equal((await exec.call('open_app', { appId: 'a2' })).ok, true);
  assert.equal(state.activeApp, 'a2');
  assert.equal(state.apps.find((a) => a.id === 'a2').sleeping, false);
  const locked = await exec.call('open_app', { appId: 'a3' });
  assert.equal(locked.ok, false);
  assert.match(locked.error, /locked/);
});

test('exécuteur : refuse une URL non https et une app sans nom', async () => {
  const { api } = fakeApi();
  const exec = createOrbitToolExecutor(api);
  assert.equal((await exec.call('open_url', { url: 'ftp://x' })).ok, false);
  assert.equal((await exec.call('create_app', { name: ' ', url: 'https://x.test' })).ok, false);
  assert.equal((await exec.call('open_url', { url: 'https://x.test', beside: true })).ok, true);
});

test('exécuteur : la lecture de page exige une page chargée et non privée', async () => {
  const { api, state } = fakeApi();
  const exec = createOrbitToolExecutor(api);
  assert.equal((await exec.call('read_page', {})).ok, false);
  state.apps[0].private = true;
  const res = await exec.call('read_page', {});
  assert.match(res.error, /private/);
});

test('exécuteur : automatisation validée et ids vérifiés', async () => {
  const { api, state } = fakeApi();
  const exec = createOrbitToolExecutor(api);
  const bad = await exec.call('create_automation', {
    name: 'Matin', trigger: 'time', at: '09:00', actions: [{ type: 'openApp', appId: 'ghost' }],
  });
  assert.equal(bad.ok, false);
  const good = await exec.call('create_automation', {
    name: 'Matin', trigger: 'time', at: '09:00', days: [1, 2, 3], actions: [{ type: 'openApp', appId: 'a1' }],
  });
  assert.equal(good.ok, true, good.error);
  assert.equal(state.rules.length, 1);
  assert.deepEqual(state.rules[0].days, [1, 2, 3]);
});

test('exécuteur : historique et liste des apps', async () => {
  const { api } = fakeApi();
  const exec = createOrbitToolExecutor(api);
  const hist = await exec.call('search_history', { query: 'guide' });
  assert.equal(hist.result.length, 1);
  const list = await exec.call('list_apps', {});
  assert.equal(list.result.apps.length, 2); // l'app du profil verrouillé n'est pas listée
  assert.ok(toolResultText(list).includes('Gmail'));
  assert.ok(toolResultText({ ok: false, error: 'x' }).startsWith('Error'));
});

test('tours d’outils : bornés et cohérents', () => {
  const turn = { text: '', calls: [{ id: 'c1', name: 'list_apps', arguments: {} }], results: [{ id: 'c1', content: '[]' }] };
  assert.equal(validateToolTurns([turn]), true);
  assert.equal(validateToolTurns([{ ...turn, results: [] }]), false);
  assert.equal(validateToolTurns(Array(9).fill(turn)), false);
  assert.equal(validateToolTurns('x'), false);
});

test('réponses des fournisseurs : appels OpenAI et Anthropic', () => {
  const openai = parseToolResponse({
    choices: [{ message: { content: null, tool_calls: [{ id: 'x', function: { name: 'open_app', arguments: '{"appId":"a1"}' } }] } }],
  }, 'openai');
  assert.deepEqual(openai.calls, [{ id: 'x', name: 'open_app', arguments: { appId: 'a1' } }]);
  const anthropic = parseToolResponse({
    content: [{ type: 'text', text: 'Ok' }, { type: 'tool_use', id: 't', name: 'list_apps', input: {} }],
  }, 'anthropic');
  assert.equal(anthropic.text, 'Ok');
  assert.equal(anthropic.calls[0].name, 'list_apps');
  assert.throws(() => parseToolResponse({ choices: [{ message: { content: '' } }] }, 'openai'));
});
