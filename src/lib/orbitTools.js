// ---------------------------------------------------------------------------
// Outils d'Orbit pilotables par une IA — CATALOGUE PUR, aucune dépendance.
//
// Un seul catalogue sert deux portes d'entrée :
//   • l'assistant intégré (OrbitAssistant), quand le fournisseur sait appeler
//     des outils (OpenAI, Anthropic, Groq, OpenRouter, Ollama…) ;
//   • le serveur MCP local (electron/orbit-mcp.js), pour un agent extérieur
//     (Claude Desktop, Claude Code, Cursor…) muni d'un jeton.
//
// Chaque outil porte un NIVEAU (`scope`) qui décide de ce qu'il faut demander :
//   read       lire l'état d'Orbit (apps ouvertes, historique) — sans effet ;
//   read_page  lire le texte d'une page — sans effet, mais le contenu quitte
//              la page (vers le fournisseur ou l'agent) ;
//   navigate   ouvrir, ranger, mettre en veille — réversible d'un clic ;
//   modify     créer quelque chose (app, note, automatisation, réglage) ;
//   page       agir DANS une page (cliquer, remplir) — toujours confirmé.
//
// L'exécution vit dans orbitToolExecutor.js ; ce fichier ne fait que décrire
// et valider, ce qui le rend testable sans Electron ni React.
// ---------------------------------------------------------------------------

export const TOOL_SCOPES = ['read', 'read_page', 'navigate', 'modify', 'page'];

// Niveaux qui n'ont jamais besoin d'un clic de confirmation dans l'assistant
// intégré : ils ne changent rien.
export const SILENT_SCOPES = new Set(['read', 'read_page']);

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const bool = (description) => ({ type: 'boolean', description });

export const ORBIT_TOOLS = [
  {
    name: 'list_apps',
    scope: 'read',
    description:
      'List the apps and pages open in Orbit (id, name, address, sleeping state), which one is displayed and the split-screen layout. Call it before acting on an app to get its id.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'read_page',
    scope: 'read_page',
    description:
      'Read the visible text of a page open in Orbit (the displayed app by default): title, address and main text. Use it to answer questions about the page or summarise it.',
    parameters: {
      type: 'object',
      properties: { appId: str('App id from list_apps. Omit for the displayed app.') },
      additionalProperties: false,
    },
  },
  {
    name: 'search_history',
    scope: 'read',
    description: 'Search the pages the user visited in Orbit (title and address).',
    parameters: {
      type: 'object',
      properties: {
        query: str('Words to look for.', { maxLength: 200 }),
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum results (default 8).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_read_later',
    scope: 'read',
    description: 'List the pages the user saved to read later.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'open_app',
    scope: 'navigate',
    description: 'Display an app already present in Orbit (wakes it up if it sleeps).',
    parameters: {
      type: 'object',
      properties: { appId: str('App id from list_apps.') },
      required: ['appId'],
      additionalProperties: false,
    },
  },
  {
    name: 'open_url',
    scope: 'navigate',
    description:
      'Open a web address in Orbit as a temporary page. With beside=true it opens next to the displayed app in split screen.',
    parameters: {
      type: 'object',
      properties: {
        url: str('Full https:// address.', { maxLength: 2000 }),
        beside: bool('Open next to the displayed app (split screen).'),
        private: bool('Private browsing: nothing is kept.'),
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'split_apps',
    scope: 'navigate',
    description: 'Show two to four apps side by side.',
    parameters: {
      type: 'object',
      properties: {
        appIds: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4, description: 'App ids from list_apps.' },
        direction: { type: 'string', enum: ['row', 'col'], description: 'row = side by side, col = stacked.' },
      },
      required: ['appIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'sleep_app',
    scope: 'navigate',
    description: 'Put an app to sleep to free memory (its page is closed, its session is kept).',
    parameters: {
      type: 'object',
      properties: { appId: str('App id from list_apps.') },
      required: ['appId'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_app',
    scope: 'modify',
    description: 'Add a web address to Orbit as a permanent app in the sidebar of the current profile.',
    parameters: {
      type: 'object',
      properties: {
        name: str('Short name shown in the sidebar.', { maxLength: 60 }),
        url: str('https:// address of the app.', { maxLength: 2000 }),
      },
      required: ['name', 'url'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_theme',
    scope: 'modify',
    description: 'Switch Orbit between light, dark and automatic theme.',
    parameters: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['light', 'dark', 'auto'] } },
      required: ['mode'],
      additionalProperties: false,
    },
  },
  {
    name: 'focus_boost',
    scope: 'modify',
    description:
      'Start or stop an Air Focus Boost (focus sounds: binaural beats, ambience, generated music) played by Orbit. ' +
      'Needs the Air Focus extension. Boost ids include focused-calm, beta-focus, deep-work, energized-focus, ' +
      'creativity, deep-relaxation; an unknown id returns the full list. Without boostId, replays the last Boost.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop'] },
        boostId: str('Boost id, e.g. "deep-work".', { maxLength: 40 }),
        minutes: { type: 'integer', minimum: 1, maximum: 240, description: 'Duration; omit for no timer.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'onda',
    scope: 'modify',
    description:
      'Onda (needs the Onda extension): the user’s shows played at a set time. ' +
      'list = upcoming shows and episodes ready; schedule = add a show (podcast RSS, YouTube channel/playlist, ' +
      'live radio stream or audio file) at a time on given days; listen_later = fetch the audio of a link into the queue; ' +
      'play = play now the next occurrence of the show named in name (or Ma matinale with name "matinale").',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'schedule', 'listen_later', 'play'] },
        name: str('Show name.', { maxLength: 80 }),
        url: str('https:// address of the source (schedule, listen_later).', { maxLength: 2000 }),
        at: str('Time HH:MM (schedule).', { maxLength: 5 }),
        days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, maxItems: 7, description: '0 = Sunday … 6 = Saturday; omit for every day.' },
        record: { type: 'boolean', description: 'Live stream only: record it instead of notifying.' },
        minutes: { type: 'integer', minimum: 1, maximum: 600, description: 'Live stream duration.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_read_later',
    scope: 'modify',
    description: 'Save a page to the "read later" list. Without url, saves the displayed page.',
    parameters: {
      type: 'object',
      properties: {
        url: str('https:// address. Omit for the displayed page.', { maxLength: 2000 }),
        title: str('Title to remember.', { maxLength: 200 }),
      },
      additionalProperties: false,
    },
  },
  {
    name: 'create_note',
    scope: 'modify',
    description: 'Create a Markdown note in the user’s Orbit notes library.',
    parameters: {
      type: 'object',
      properties: {
        title: str('Note title.', { maxLength: 120 }),
        content: str('Markdown content.', { maxLength: 50000 }),
      },
      required: ['title', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_automation',
    scope: 'modify',
    description:
      'Create an Orbit automation ("When… then…"). trigger: time (at "HH:MM", optional days 0-6 with 0=Sunday), interval (every N minutes), startup, appOpen (appId). Actions use the same ids as list_apps. Action types: openApp{appId}, openUrl{url}, sleepApp{appId}, wakeApp{appId}, reloadApp{appId}, split{appIds:[a,b],direction}, sleepOthers{}, setThemeMode{mode}, notify{title,body}, wait{seconds}.',
    parameters: {
      type: 'object',
      properties: {
        name: str('Name of the automation.', { maxLength: 80 }),
        trigger: { type: 'string', enum: ['time', 'interval', 'startup', 'appOpen'] },
        at: str('For trigger=time: "HH:MM".'),
        days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'For trigger=time: days of week, 0=Sunday. Omit for every day.' },
        every: { type: 'integer', minimum: 1, maximum: 1440, description: 'For trigger=interval: minutes.' },
        appId: str('For trigger=appOpen: the app that triggers it.'),
        actions: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] },
        },
      },
      required: ['name', 'trigger', 'actions'],
      additionalProperties: false,
    },
  },
  {
    name: 'page_click',
    scope: 'page',
    description:
      'Click a button or link in a page by its visible text (exact or partial). Always asks the user first.',
    parameters: {
      type: 'object',
      properties: {
        appId: str('App id. Omit for the displayed app.'),
        text: str('Visible text of the button or link.', { maxLength: 200 }),
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'page_fill',
    scope: 'page',
    description:
      'Type a value into a form field of a page, found by its label, placeholder or name. Never fills password fields. Always asks the user first.',
    parameters: {
      type: 'object',
      properties: {
        appId: str('App id. Omit for the displayed app.'),
        field: str('Label, placeholder or name of the field.', { maxLength: 200 }),
        value: str('Text to type.', { maxLength: 10000 }),
      },
      required: ['field', 'value'],
      additionalProperties: false,
    },
  },
];

const BY_NAME = new Map(ORBIT_TOOLS.map((tool) => [tool.name, tool]));

export const getOrbitTool = (name) => BY_NAME.get(name) || null;

export function toolScope(name) {
  return BY_NAME.get(name)?.scope || null;
}

// Outils permis pour une liste de niveaux (jeton MCP, réglages de l'assistant).
export function toolsForScopes(scopes) {
  const allowed = new Set(Array.isArray(scopes) ? scopes : []);
  return ORBIT_TOOLS.filter((tool) => allowed.has(tool.scope));
}

// --- Validation des arguments ---------------------------------------------
//
// Volontairement plus stricte qu'un validateur JSON Schema générique : un
// modèle invente parfois des champs ou des types, et c'est ici qu'on l'arrête
// avant qu'il n'atteigne le store. Renvoie { ok, args } ou { ok:false, error }.

function checkValue(schema, value, path) {
  if (schema.type === 'string') {
    if (typeof value !== 'string') return `${path}: string expected`;
    if (schema.maxLength && value.length > schema.maxLength) return `${path}: too long`;
    if (schema.enum && !schema.enum.includes(value)) return `${path}: must be one of ${schema.enum.join(', ')}`;
    return null;
  }
  if (schema.type === 'boolean') return typeof value === 'boolean' ? null : `${path}: boolean expected`;
  if (schema.type === 'integer') {
    if (!Number.isInteger(value)) return `${path}: integer expected`;
    if (schema.minimum != null && value < schema.minimum) return `${path}: too small`;
    if (schema.maximum != null && value > schema.maximum) return `${path}: too large`;
    return null;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path}: array expected`;
    if (schema.minItems != null && value.length < schema.minItems) return `${path}: at least ${schema.minItems} items`;
    if (schema.maxItems != null && value.length > schema.maxItems) return `${path}: at most ${schema.maxItems} items`;
    for (let i = 0; i < value.length; i++) {
      const err = checkValue(schema.items || {}, value[i], `${path}[${i}]`);
      if (err) return err;
    }
    return null;
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}: object expected`;
    for (const key of schema.required || []) {
      if (value[key] === undefined) return `${path}.${key}: required`;
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (value[key] === undefined) continue;
      const err = checkValue(sub, value[key], `${path}.${key}`);
      if (err) return err;
    }
    if (schema.additionalProperties === false) {
      const extra = Object.keys(value).find((key) => !Object.hasOwn(schema.properties || {}, key));
      if (extra) return `${path}.${extra}: unknown field`;
    }
    return null;
  }
  return null;
}

export function validateToolCall(name, rawArgs) {
  const tool = BY_NAME.get(name);
  if (!tool) return { ok: false, error: `unknown tool: ${String(name).slice(0, 60)}` };
  let args = rawArgs;
  if (typeof args === 'string') {
    try {
      args = args.trim() ? JSON.parse(args) : {};
    } catch {
      return { ok: false, error: 'arguments are not valid JSON' };
    }
  }
  if (args == null) args = {};
  const err = checkValue(tool.parameters, args, 'arguments');
  return err ? { ok: false, error: err } : { ok: true, args, tool };
}

// --- Adresses ---------------------------------------------------------------

// Une IA ne doit ouvrir que du web ordinaire : ni `file:`, ni `javascript:`,
// ni identifiants glissés dans l'adresse. http n'est admis qu'en boucle locale.
export function safeWebUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.username || url.password) return null;
  return url.href;
}

// --- Formats des fournisseurs ----------------------------------------------

export function toOpenAiTools(tools) {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

export function toAnthropicTools(tools) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}

// Pour MCP (`tools/list`).
export function toMcpTools(tools) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
    annotations: {
      readOnlyHint: SILENT_SCOPES.has(tool.scope),
      destructiveHint: false,
      openWorldHint: tool.scope === 'page',
    },
  }));
}

// Résumé lisible d'un appel, pour la carte de confirmation. Renvoie une clé
// i18n et ses variables ; l'appelant traduit.
export function describeToolCall(name, args = {}, names = {}) {
  // `names.__active` : nom de l'app affichée, pour un outil sans appId.
  const appName = (id) => (id ? names[id] || id : names.__active || '');
  switch (name) {
    case 'open_app':
      return { key: 'tools.describe.open_app', vars: { app: appName(args.appId) } };
    case 'open_url':
      return {
        key: args.beside ? 'tools.describe.open_url_beside' : 'tools.describe.open_url',
        vars: { url: String(args.url || '') },
      };
    case 'split_apps':
      return { key: 'tools.describe.split_apps', vars: { apps: (args.appIds || []).map(appName).join(' · ') } };
    case 'sleep_app':
      return { key: 'tools.describe.sleep_app', vars: { app: appName(args.appId) } };
    case 'create_app':
      return { key: 'tools.describe.create_app', vars: { name: String(args.name || ''), url: String(args.url || '') } };
    case 'set_theme':
      return { key: 'tools.describe.set_theme', vars: { mode: String(args.mode || '') } };
    case 'add_read_later':
      return { key: 'tools.describe.add_read_later', vars: { title: String(args.title || args.url || '') } };
    case 'create_note':
      return { key: 'tools.describe.create_note', vars: { title: String(args.title || '') } };
    case 'onda':
      if (args.action === 'schedule') return { key: 'tools.describe.onda_schedule', vars: { name: String(args.name || ''), at: String(args.at || '') } };
      if (args.action === 'listen_later') return { key: 'tools.describe.onda_later', vars: { url: String(args.url || '') } };
      if (args.action === 'play') return { key: 'tools.describe.onda_play', vars: { name: String(args.name || '') } };
      return { key: 'tools.describe.onda_list', vars: {} };
    case 'focus_boost':
      if (args.action === 'stop') return { key: 'tools.describe.focus_boost_stop', vars: {} };
      return args.minutes
        ? { key: 'tools.describe.focus_boost_timed', vars: { boost: String(args.boostId || '—'), minutes: Number(args.minutes) } }
        : { key: 'tools.describe.focus_boost', vars: { boost: String(args.boostId || '—') } };
    case 'create_automation':
      return { key: 'tools.describe.create_automation', vars: { name: String(args.name || '') } };
    case 'page_click':
      return { key: 'tools.describe.page_click', vars: { text: String(args.text || ''), app: appName(args.appId) } };
    case 'page_fill':
      return { key: 'tools.describe.page_fill', vars: { field: String(args.field || ''), app: appName(args.appId) } };
    case 'read_page':
      return { key: 'tools.describe.read_page', vars: { app: appName(args.appId) } };
    case 'list_apps':
      return { key: 'tools.describe.list_apps', vars: {} };
    case 'search_history':
      return { key: 'tools.describe.search_history', vars: { query: String(args.query || '') } };
    case 'list_read_later':
      return { key: 'tools.describe.list_read_later', vars: {} };
    default:
      return { key: 'tools.describe.generic', vars: { name } };
  }
}
