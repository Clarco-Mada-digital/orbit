import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sanitizeHostConfig, pickLegacyCopy } from '../src/lib/airFocusConfig.js';
import { ORBIT_TOOLS, validateToolCall, describeToolCall } from '../src/lib/orbitTools.js';
import { createOrbitToolExecutor } from '../src/lib/orbitToolExecutor.js';
import { fr, en } from '../src/lib/i18n.dict.js';

test('config venue d’une page : bornée, types forcés', () => {
  const cfg = sanitizeHostConfig({
    levels: { binaural: 9, ambient: -1, music: 'x' },
    masterVolume: 0.5,
    beatMode: 'laser',
    orbitDnd: 'yes',
    orbitDim: true,
    lastBoost: '../../etc',
  });
  assert.deepEqual(cfg.levels, { binaural: 1, ambient: 0, music: 0.45 });
  assert.equal(cfg.masterVolume, 0.5);
  assert.equal(cfg.beatMode, 'binaural');
  assert.equal(cfg.orbitDnd, true); // valeur invalide → défaut
  assert.equal(cfg.orbitDim, true);
  assert.equal(cfg.lastBoost, 'focused-calm');
  assert.equal(sanitizeHostConfig({ beatMode: 'speakers' }).beatMode, 'speakers');
});

test('outil focus_boost : schéma, description traduite, exécution', async () => {
  const tool = ORBIT_TOOLS.find((t) => t.name === 'focus_boost');
  assert.equal(tool.scope, 'modify');
  assert.equal(validateToolCall('focus_boost', { action: 'start', minutes: 30 }).ok, true);
  assert.equal(validateToolCall('focus_boost', { action: 'pause' }).ok, false);
  assert.equal(validateToolCall('focus_boost', { action: 'start', minutes: 999 }).ok, false);
  for (const args of [{ action: 'stop' }, { action: 'start' }, { action: 'start', minutes: 5 }]) {
    const { key } = describeToolCall('focus_boost', args, {});
    assert.ok(key in fr && key in en, key);
  }

  const calls = [];
  const api = {
    getState: () => ({ apps: [], profiles: [] }),
    focusBoost: {
      start: async (args) => {
        calls.push(args);
        if (args.boostId === 'nope') return { ok: false, error: 'unknown-boost' };
        return { ok: true, boost: { id: 'deep-work', name: 'Travail profond', hz: 16 }, minutes: 30 };
      },
      stop: () => true,
      list: async () => [{ id: 'deep-work', name: 'Travail profond', hz: 16 }],
    },
  };
  const exec = createOrbitToolExecutor(api);
  const ok = await exec.call('focus_boost', { action: 'start', boostId: 'deep-work', minutes: 30 });
  assert.equal(ok.ok, true);
  assert.deepEqual(calls[0], { boostId: 'deep-work', minutes: 30 });
  const bad = await exec.call('focus_boost', { action: 'start', boostId: 'nope' });
  assert.match(bad.error, /deep-work/);
  assert.equal((await exec.call('focus_boost', { action: 'stop' })).ok, true);
  const none = createOrbitToolExecutor({ getState: api.getState });
  assert.equal((await none.call('focus_boost', { action: 'stop' })).ok, false);
});

test('pont : seules les opérations connues passent, lancer exige un geste', () => {
  const src = fs.readFileSync(new URL('../electron/air-focus-bridge-preload.cjs', import.meta.url), 'utf8');
  assert.match(src, /NEEDS_GESTURE = new Set\(\['start', 'pickMusic'\]\)/);
  assert.match(src, /window\.top === window\.self/);
  const main = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  // Rien ne passe sans l'extension active.
  assert.match(main, /if \(fromOrbitUi\(event\) \|\| !airFocusEnabled \|\| panicActive\) return;/);
});

test('extension v2 : rien dans les pages, un seul panneau dessiné par Orbit', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../electron/extensions/air-focus/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.orbit.launcher, 'airFocus');
  assert.equal(manifest.orbit.panel, 'orbit');
  // La page qui sert à relire les données de la v1 doit exister.
  assert.ok(fs.existsSync(new URL('../electron/extensions/air-focus/legacy.html', import.meta.url)));
  // Orbit charge le moteur AVANT l'interface (content.js lit leurs globales).
  const panel = fs.readFileSync(new URL('../src/lib/airFocusPanel.js', import.meta.url), 'utf8');
  const order = ['lib.js', 'engine.js', 'content.js'].map((f) => panel.indexOf(`import('../../electron/extensions/air-focus/${f}')`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2]);
  // Alt+A n'est pris aux pages que si ce panneau existe.
  const main = fs.readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(action === 'air-focus' && !airFocusPanel\) return;/);
});

test('reprise des données v1 : la copie la plus fournie, jamais une somme', () => {
  assert.equal(pickLegacyCopy([]), null);
  assert.equal(pickLegacyCopy(null), null);
  const a = { 'airFocus.stats': { focusSeconds: 600, boosts: 1, breaks: 0 }, 'airFocus.config': { a: 1 } };
  const b = { 'airFocus.stats': { focusSeconds: 7200, boosts: 4, breaks: 2 }, 'airFocus.config': { b: 1 } };
  const c = { 'airFocus.config': { c: 1 } };
  assert.equal(pickLegacyCopy([a, c, b, null, 'x']), b);
  assert.equal(pickLegacyCopy([c]), c);
});
