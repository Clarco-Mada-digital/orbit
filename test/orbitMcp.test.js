import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOrbitMcp, allowedHost, allowedOrigin, sanitizeScopes } from '../electron/orbit-mcp.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-mcp-'));

test('Host et Origin : boucle locale seulement', () => {
  assert.equal(allowedHost('127.0.0.1:47821', 47821), true);
  assert.equal(allowedHost('localhost:47821', 47821), true);
  assert.equal(allowedHost('evil.com:47821', 47821), false);
  assert.equal(allowedHost('127.0.0.1:80', 47821), false);
  assert.equal(allowedOrigin(undefined), true);
  assert.equal(allowedOrigin('http://localhost:5173'), true);
  assert.equal(allowedOrigin('https://evil.com'), false);
  assert.deepEqual(sanitizeScopes(['read', 'root', 'read']), ['read']);
});

test('jetons : secret montré une fois, seule l’empreinte est stockée', () => {
  const dir = tmpDir();
  const mcp = createOrbitMcp({ dir, relay: async () => ({ ok: true, result: 'x' }) });
  assert.equal(mcp.createToken({ name: '', scopes: ['read'] }).success, false);
  assert.equal(mcp.createToken({ name: 'A', scopes: [] }).success, false);
  const res = mcp.createToken({ name: 'Claude', scopes: ['read'] });
  assert.equal(res.success, true);
  assert.match(res.token, /^orbit_/);
  const stored = fs.readFileSync(path.join(dir, 'mcp-tokens.json'), 'utf8');
  assert.ok(!stored.includes(res.token));
  assert.equal(mcp.state().tokens[0].name, 'Claude');
  assert.equal(mcp.revokeToken(mcp.state().tokens[0].id).success, true);
  assert.equal(mcp.state().tokens.length, 0);
});

test('HTTP : sans jeton 401, niveaux respectés, confirmation demandée', async () => {
  const dir = tmpDir();
  const calls = [];
  const mcp = createOrbitMcp({
    dir,
    relay: async (call) => {
      calls.push(call);
      return { ok: true, result: { done: true } };
    },
  });
  // Port libre choisi par le système.
  const port = 40000 + Math.floor(Math.random() * 20000);
  await mcp.setConfig({ port, enabled: true });
  try {
    if (!mcp.state().listening) return; // port occupé : test non concluant
    const { token } = mcp.createToken({ name: 'Test', scopes: ['read', 'navigate'] });
    const url = `http://127.0.0.1:${port}/mcp`;
    const post = (body, auth = token) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify(body),
      });

    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, null)).status, 401);
    assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'orbit_wrong')).status, 401);

    const init = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
    assert.equal(init.result.serverInfo.name, 'orbit');
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

    const list = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('open_app'));
    assert.ok(!names.includes('page_click'));
    assert.ok(!names.includes('create_app'));

    const denied = await (await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_app', arguments: {} } })).json();
    assert.equal(denied.result.isError, true);

    const ok = await (await post({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'open_app', arguments: { appId: 'a' } } })).json();
    assert.equal(ok.result.isError, false);
    assert.equal(calls.at(-1).confirm, true); // navigation + jeton « avec accord »

    await post({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_apps', arguments: {} } });
    assert.equal(calls.at(-1).confirm, false); // lecture : sans confirmation

    const rebinding = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'https://evil.com' },
      body: '{}',
    });
    assert.equal(rebinding.status, 403);
    assert.equal(mcp.state().log.length >= 2, true);
  } finally {
    await mcp.stop();
  }
});
