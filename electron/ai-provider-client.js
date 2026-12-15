import {
  normalizeAiProviderText,
  validateAiMessages,
  validateToolTurns,
} from '../src/lib/aiProviders.js';
import { getOrbitTool, toOpenAiTools, toAnthropicTools } from '../src/lib/orbitTools.js';

const MAX_RESPONSE_BYTES = 8_000_000;
const REQUEST_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_TOKENS = 4096;

function requestHeaders(provider, apiKey, { geminiNative = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider.kind === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (apiKey) headers['x-api-key'] = apiKey;
  } else if (apiKey) {
    if (provider.id === 'gemini' && geminiNative) {
      headers['x-goog-api-key'] = apiKey;
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
    }
  }
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://clarco-mada-digital.github.io/orbit/';
    headers['X-OpenRouter-Title'] = 'Orbit';
  }
  return headers;
}

function modelUrl(provider, baseUrl) {
  if (provider.id === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta/models';
  if (provider.id === 'ollama') return `${baseUrl.replace(/\/v1\/?$/, '')}/api/tags`;
  return `${baseUrl.replace(/\/+$/, '')}/models`;
}

function parseModels(data, provider) {
  const entries = provider.id === 'gemini'
    ? data.models
      ?.filter((model) => model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => ({
        id: String(model.name || '').replace(/^models\//, ''),
        label: model.displayName || model.name,
      }))
    : provider.id === 'ollama'
      ? data.models?.map((model) => ({ id: model.name, label: model.name }))
      : (data.data || data.models)?.map((model) => ({
        id: model.id || model.name,
        label: model.name || model.id,
      }));
  if (!Array.isArray(entries)) throw new Error('provider-invalid-model-list');
  return entries
    .filter((model) => typeof model.id === 'string' && model.id.length > 0 && model.id.length <= 200)
    .slice(0, 500);
}

export function createAiProviderClient(fetch) {
  async function requestJson(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(error?.name === 'TimeoutError' ? 'provider-timeout' : 'provider-unreachable');
    }
    if (!response.ok) throw new Error(`provider-http-${response.status}`);

    const reader = response.body?.getReader();
    if (!reader) return {};
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('provider-response-too-large');
      }
      chunks.push(Buffer.from(value));
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('provider-invalid-response');
    }
  }

  async function listModels(provider, baseUrl, apiKey) {
    const headers = requestHeaders(provider, apiKey, { geminiNative: provider.id === 'gemini' });
    const data = await requestJson(modelUrl(provider, baseUrl), { headers });
    return parseModels(data, provider);
  }

  async function complete(provider, baseUrl, apiKey, { model, messages, maxTokens = 128 } = {}) {
    if (
      typeof model !== 'string' ||
      !model.trim() ||
      model.length > 200 ||
      [...model].some((character) => character.codePointAt(0) < 0x20 || character.codePointAt(0) === 0x7f) ||
      !validateAiMessages(messages) ||
      !Number.isInteger(maxTokens) ||
      maxTokens < 16 ||
      maxTokens > MAX_OUTPUT_TOKENS
    ) {
      throw new Error('invalid-request');
    }
    const endpoint = provider.kind === 'anthropic'
      ? `${baseUrl.replace(/\/+$/, '')}/messages`
      : `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    let body;
    if (provider.kind === 'anthropic') {
      const system = messages.filter((message) => message.role === 'system')
        .map((message) => message.content).join('\n\n');
      body = {
        model: model.trim(),
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: messages
          .filter((message) => message.role !== 'system')
          .map(({ role, content }) => ({ role, content })),
      };
    } else {
      body = {
        model: model.trim(),
        messages,
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false,
      };
    }

    const data = await requestJson(endpoint, {
      method: 'POST',
      headers: requestHeaders(provider, apiKey),
      body: JSON.stringify(body),
    });
    const text = normalizeAiProviderText(data, provider.kind);
    if (!text) throw new Error('provider-empty-response');
    return text;
  }

  // Génération avec outils. `toolNames` : noms pris dans le catalogue d'Orbit
  // (les schémas viennent du catalogue, jamais du renderer). `turns` : tours
  // déjà joués, au format neutre { text, calls: [{ id, name, arguments }],
  // results: [{ id, content, isError }] }.
  // Renvoie { text, calls } — `calls` vide quand le modèle a fini.
  async function completeWithTools(provider, baseUrl, apiKey, {
    model,
    messages,
    toolNames = [],
    turns = [],
    maxTokens = 1024,
  } = {}) {
    const tools = (Array.isArray(toolNames) ? toolNames : []).map(getOrbitTool).filter(Boolean);
    if (
      typeof model !== 'string' ||
      !model.trim() ||
      model.length > 200 ||
      !validateAiMessages(messages) ||
      !validateToolTurns(turns) ||
      !tools.length ||
      !Number.isInteger(maxTokens) ||
      maxTokens < 16 ||
      maxTokens > MAX_OUTPUT_TOKENS
    ) {
      throw new Error('invalid-request');
    }
    const root = baseUrl.replace(/\/+$/, '');
    let body;
    let endpoint;
    if (provider.kind === 'anthropic') {
      endpoint = `${root}/messages`;
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const history = messages
        .filter((m) => m.role !== 'system')
        .map(({ role, content }) => ({ role, content }));
      for (const turn of turns) {
        history.push({
          role: 'assistant',
          content: [
            ...(turn.text ? [{ type: 'text', text: turn.text }] : []),
            ...turn.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments || {} })),
          ],
        });
        history.push({
          role: 'user',
          content: turn.results.map((r) => ({
            type: 'tool_result',
            tool_use_id: r.id,
            content: r.content,
            ...(r.isError ? { is_error: true } : {}),
          })),
        });
      }
      body = {
        model: model.trim(),
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: history,
        tools: toAnthropicTools(tools),
      };
    } else {
      endpoint = `${root}/chat/completions`;
      const history = [...messages];
      for (const turn of turns) {
        history.push({
          role: 'assistant',
          content: turn.text || null,
          tool_calls: turn.calls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) },
          })),
        });
        for (const r of turn.results) {
          history.push({ role: 'tool', tool_call_id: r.id, content: r.content });
        }
      }
      body = {
        model: model.trim(),
        messages: history,
        tools: toOpenAiTools(tools),
        tool_choice: 'auto',
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false,
      };
    }
    const data = await requestJson(endpoint, {
      method: 'POST',
      headers: requestHeaders(provider, apiKey),
      body: JSON.stringify(body),
    });
    return parseToolResponse(data, provider.kind);
  }

  return { listModels, complete, completeWithTools };
}

// Réponse du fournisseur → { text, calls }. Les arguments mal formés restent
// en chaîne : le validateur d'outils renverra une erreur lisible au modèle.
export function parseToolResponse(data, kind) {
  const calls = [];
  if (kind === 'anthropic') {
    for (const part of Array.isArray(data?.content) ? data.content : []) {
      if (part?.type === 'tool_use' && typeof part.name === 'string') {
        calls.push({ id: String(part.id || `call-${calls.length}`), name: part.name, arguments: part.input ?? {} });
      }
    }
  } else {
    const toolCalls = data?.choices?.[0]?.message?.tool_calls;
    for (const call of Array.isArray(toolCalls) ? toolCalls : []) {
      const fn = call?.function;
      if (!fn || typeof fn.name !== 'string') continue;
      let args = fn.arguments;
      if (typeof args === 'string') {
        try {
          args = args.trim() ? JSON.parse(args) : {};
        } catch {
          /* gardé tel quel */
        }
      }
      calls.push({ id: String(call.id || `call-${calls.length}`), name: fn.name, arguments: args ?? {} });
    }
  }
  const text = normalizeAiProviderText(data, kind);
  if (!text && !calls.length) throw new Error('provider-empty-response');
  return { text, calls: calls.slice(0, 8) };
}
