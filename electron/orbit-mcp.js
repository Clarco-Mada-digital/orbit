// ---------------------------------------------------------------------------
// Serveur MCP d'Orbit — un agent IA extérieur (Claude Desktop, Claude Code,
// Cursor…) pilote Orbit avec les MÊMES outils que l'assistant intégré.
//
// Transport : « Streamable HTTP » de MCP, sans flux SSE (chaque requête
// JSON-RPC reçoit une réponse JSON). Rien d'autre n'est servi.
//
// Garde-fous, dans l'ordre où une requête les rencontre :
//   1. Désactivé par défaut. Activé, il n'écoute que sur 127.0.0.1 — jamais
//      sur le réseau local.
//   2. En-tête Host vérifié (127.0.0.1/localhost) et Origin refusé s'il vient
//      d'un site web : une page ouverte dans un navigateur ne peut pas viser
//      le serveur par « DNS rebinding ».
//   3. Jeton obligatoire (`Authorization: Bearer orbit_…`). Seule son
//      empreinte SHA-256 est enregistrée : le fichier ne permet pas de le
//      reconstituer. Chaque jeton a un nom, des niveaux d'accès, et se révoque.
//   4. Les outils hors des niveaux du jeton n'apparaissent même pas dans
//      `tools/list`, et sont refusés à l'appel.
//   5. Les actions qui changent quelque chose passent par une confirmation
//      dans Orbit (sauf si le jeton a été créé sans), et agir DANS une page
//      est TOUJOURS confirmé.
//   6. Coffre-fort, bases de données, téléphone : aucun outil n'existe pour
//      eux. Ce n'est pas une option.
// ---------------------------------------------------------------------------
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  TOOL_SCOPES,
  SILENT_SCOPES,
  toolScope,
  toolsForScopes,
  toMcpTools,
} from '../src/lib/orbitTools.js';

export const DEFAULT_MCP_PORT = 47821;
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 1024 * 1024;
const MAX_TOKENS = 20;
const LOG_SIZE = 100;
// Préfixe des jetons d'accès (reconnu aussi par le presse-papiers, qui ne les
// garde jamais).
const TOKEN_PREFIX = 'orbit_';

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function sanitizeScopes(scopes) {
  return [...new Set((Array.isArray(scopes) ? scopes : []).filter((s) => TOOL_SCOPES.includes(s)))];
}

// Host autorisé : uniquement la boucle locale, sur NOTRE port.
export function allowedHost(host, port) {
  const value = String(host || '').toLowerCase();
  return value === `127.0.0.1:${port}` || value === `localhost:${port}` || value === `[::1]:${port}`;
}

// Origin : absent (client natif) ou boucle locale. Un site web est refusé.
export function allowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  try {
    const url = new URL(origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {string} options.dir         dossier de stockage (userData)
 * @param {string} options.version     version d'Orbit (serverInfo)
 * @param {(call: {name, args, client, confirm}) => Promise<{ok, result?, error?}>} options.relay
 *        exécute l'outil dans l'interface d'Orbit (et y demande confirmation)
 * @param {(entry) => void} [options.onLog]
 */
export function createOrbitMcp({ dir, version = '0.0.0', relay, onLog = () => {} }) {
  const configFile = path.join(dir, 'mcp.json');
  const tokensFile = path.join(dir, 'mcp-tokens.json');
  let config = { enabled: false, port: DEFAULT_MCP_PORT, ...readJson(configFile, {}) };
  let tokens = Array.isArray(readJson(tokensFile, [])) ? readJson(tokensFile, []) : [];
  let server = null;
  let listening = false;
  let lastError = '';
  const log = [];

  const publicToken = (t) => ({
    id: t.id,
    name: t.name,
    scopes: t.scopes,
    confirm: t.confirm !== false,
    createdAt: t.createdAt,
    lastUsedAt: t.lastUsedAt || 0,
    prefix: t.prefix,
  });

  function state() {
    return {
      enabled: Boolean(config.enabled),
      port: config.port,
      listening,
      error: lastError,
      url: `http://127.0.0.1:${config.port}/mcp`,
      tokens: tokens.map(publicToken),
      log: log.slice(),
    };
  }

  function pushLog(entry) {
    log.unshift({ at: Date.now(), ...entry });
    log.length = Math.min(log.length, LOG_SIZE);
    onLog(entry);
  }

  function findToken(header) {
    const match = /^Bearer\s+(\S+)$/i.exec(String(header || ''));
    if (!match) return null;
    const digest = Buffer.from(hashToken(match[1]), 'hex');
    for (const token of tokens) {
      const stored = Buffer.from(token.hash, 'hex');
      if (stored.length === digest.length && crypto.timingSafeEqual(stored, digest)) return token;
    }
    return null;
  }

  // --- JSON-RPC -------------------------------------------------------------

  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

  async function handleRpc(message, token) {
    const { id, method, params } = message || {};
    if (message?.jsonrpc !== '2.0' || typeof method !== 'string') {
      return rpcError(id, -32600, 'Invalid Request');
    }
    // Notifications : pas de réponse.
    if (id === undefined || id === null) return null;

    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return rpcResult(id, {
          protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'orbit', title: 'Orbit', version },
          instructions:
            'Orbit is a desktop hub that groups web apps. Call list_apps first to learn app ids. Actions that change something may wait for the user to confirm in Orbit.',
        });
      }
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, { tools: toMcpTools(toolsForScopes(token.scopes)) });
      case 'tools/call': {
        const name = String(params?.name || '');
        const scope = toolScope(name);
        if (!scope) return rpcError(id, -32602, `Unknown tool: ${name.slice(0, 60)}`);
        if (!token.scopes.includes(scope)) {
          pushLog({ client: token.name, tool: name, ok: false, error: 'scope' });
          return rpcResult(id, {
            content: [{ type: 'text', text: `The Orbit token "${token.name}" is not allowed to use ${name}.` }],
            isError: true,
          });
        }
        const confirm = scope === 'page' || (!SILENT_SCOPES.has(scope) && token.confirm !== false);
        let outcome;
        try {
          outcome = await relay({ name, args: params?.arguments ?? {}, client: token.name, confirm });
        } catch (err) {
          outcome = { ok: false, error: String(err?.message || err) };
        }
        pushLog({ client: token.name, tool: name, ok: Boolean(outcome?.ok), error: outcome?.ok ? undefined : outcome?.error });
        const text = outcome?.ok
          ? typeof outcome.result === 'string'
            ? outcome.result
            : JSON.stringify(outcome.result)
          : `Error: ${outcome?.error || 'unknown error'}`;
        return rpcResult(id, { content: [{ type: 'text', text }], isError: !outcome?.ok });
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method.slice(0, 60)}`);
    }
  }

  // --- HTTP -----------------------------------------------------------------

  function send(res, status, body, headers = {}) {
    const payload = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, {
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(payload);
  }

  async function onRequest(req, res) {
    if (!allowedHost(req.headers.host, config.port) || !allowedOrigin(req.headers.origin)) {
      send(res, 403, rpcError(null, -32000, 'Forbidden'));
      return;
    }
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/mcp') {
      send(res, 404, rpcError(null, -32000, 'Not found'));
      return;
    }
    if (req.method !== 'POST') {
      send(res, 405, undefined, { Allow: 'POST' });
      return;
    }
    const token = findToken(req.headers.authorization);
    if (!token) {
      send(res, 401, rpcError(null, -32001, 'Missing or invalid Orbit token'), {
        'WWW-Authenticate': 'Bearer realm="orbit"',
      });
      return;
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) {
        send(res, 413, rpcError(null, -32000, 'Request too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    }
    let message;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      send(res, 400, rpcError(null, -32700, 'Parse error'));
      return;
    }
    if (Array.isArray(message)) {
      send(res, 400, rpcError(null, -32600, 'Batches are not supported'));
      return;
    }
    // « Dernière utilisation » : écrite au plus une fois par minute.
    const previousUse = token.lastUsedAt || 0;
    token.lastUsedAt = Date.now();
    if (token.lastUsedAt - previousUse > 60_000) {
      try {
        writeJson(tokensFile, tokens);
      } catch {
        /* simple information : un échec d'écriture n'empêche pas l'appel */
      }
    }
    const reply = await handleRpc(message, token);
    if (!reply) {
      send(res, 202, undefined);
      return;
    }
    send(res, 200, reply);
  }

  // --- Cycle de vie ---------------------------------------------------------

  function stop() {
    return new Promise((resolve) => {
      if (!server) {
        listening = false;
        resolve();
        return;
      }
      const current = server;
      server = null;
      listening = false;
      current.close(() => resolve());
      current.closeAllConnections?.();
    });
  }

  function start() {
    return new Promise((resolve) => {
      if (server) {
        resolve(state());
        return;
      }
      lastError = '';
      const srv = http.createServer((req, res) => {
        onRequest(req, res).catch((err) => {
          console.error('[orbit] requête MCP échouée:', err);
          if (!res.headersSent) send(res, 500, rpcError(null, -32603, 'Internal error'));
        });
      });
      srv.on('error', (err) => {
        lastError = err?.code === 'EADDRINUSE' ? 'port-in-use' : String(err?.code || err?.message || 'error');
        listening = false;
        server = null;
        resolve(state());
      });
      srv.listen(config.port, '127.0.0.1', () => {
        server = srv;
        listening = true;
        resolve(state());
      });
    });
  }

  async function setConfig({ enabled, port } = {}) {
    const next = { ...config };
    if (typeof enabled === 'boolean') next.enabled = enabled;
    if (port !== undefined) {
      const p = Number(port);
      if (!Number.isInteger(p) || p < 1024 || p > 65535) return { success: false, error: 'invalid-port' };
      next.port = p;
    }
    const restart = next.port !== config.port || next.enabled !== config.enabled;
    config = next;
    writeJson(configFile, config);
    if (restart) {
      await stop();
      if (config.enabled) await start();
    }
    return { success: true, state: state() };
  }

  function createToken({ name, scopes, confirm = true } = {}) {
    const label = String(name || '').trim().slice(0, 60);
    const allowed = sanitizeScopes(scopes);
    if (!label) return { success: false, error: 'name-required' };
    if (!allowed.length) return { success: false, error: 'scope-required' };
    if (tokens.length >= MAX_TOKENS) return { success: false, error: 'too-many-tokens' };
    const issued = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
    const entry = {
      id: crypto.randomUUID(),
      name: label,
      hash: hashToken(issued),
      prefix: issued.slice(0, 10),
      scopes: allowed,
      confirm: confirm !== false,
      createdAt: Date.now(),
      lastUsedAt: 0,
    };
    tokens = [...tokens, entry];
    writeJson(tokensFile, tokens);
    // Le secret n'est renvoyé QU'UNE fois : il n'est stocké nulle part.
    return { success: true, token: issued, state: state() };
  }

  function revokeToken(id) {
    const before = tokens.length;
    tokens = tokens.filter((t) => t.id !== id);
    if (tokens.length === before) return { success: false, error: 'unknown-token' };
    writeJson(tokensFile, tokens);
    return { success: true, state: state() };
  }

  function clearLog() {
    log.length = 0;
    return { success: true, state: state() };
  }

  return {
    state,
    start,
    stop,
    setConfig,
    createToken,
    revokeToken,
    clearLog,
    autostart: () => (config.enabled ? start() : Promise.resolve(state())),
    // Pour les tests.
    _handleRpc: handleRpc,
  };
}
