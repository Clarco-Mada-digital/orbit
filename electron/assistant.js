import { app, net } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assistantModelCorsHeaders } from './assistant-cors.js';
import { storageDir } from './storage-locations.js';
import { findOrtAssets, ortAssetDirectory, serveOrtAsset as streamOrtAsset } from './assistant-ort.js';
import {
  assistantModelIntegrityMatches,
  hasValidAssistantModelIntegrityMetadata,
} from './assistant-model-integrity.js';
import {
  discoverCompatibleAssistantModels,
  isValidDiscoveredAssistantModel,
} from './assistant-catalog.js';

// Le dépôt est en `"type": "module"` : `__dirname` n'existe pas dans un module
// ES, et c'est pourtant de lui que part le chemin de `dist/assets`.
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MODEL_FILES = [
  'added_tokens.json',
  'chat_template.jinja',
  'config.json',
  'generation_config.json',
  'merges.txt',
  'special_tokens_map.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'vocab.json',
];

export const ASSISTANT_MODELS = {
  'smollm2-360m': {
    id: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    revision: 'fe7c7db4c8921c9e3fa1c65cfd296fb3b1b1a8f9',
    weight: 'onnx/model_q4.onnx',
    size: 386495938,
    sha256: '77b81bc8d2cb60c23a3399acba67dfa241d073764a4d1bdcce479747fb794aa6',
    label: 'SmolLM2 360M',
    files: [
      'config.json',
      'generation_config.json',
      'merges.txt',
      'special_tokens_map.json',
      'tokenizer.json',
      'tokenizer_config.json',
      'vocab.json',
    ],
    minRamGb: 0.5,
    recommendedRamGb: 1,
    minFreeRamGb: 0.3,
    requiresWebGPU: false,
  },
  'smollm2-135m': {
    id: 'onnx-community/SmolLM2-135M-Instruct-ONNX',
    revision: 'b8a5c0f183b78c55955a5364f610c36668b5e681',
    weight: 'onnx/model_q4.onnx',
    size: 180581125,
    sha256: 'eb0d67c7e3b7d40f42d681b5f2eff4cef78968afe3f76c954f987dd870327a2a',
    label: 'SmolLM2 135M',
    minRamGb: 0.3,
    recommendedRamGb: 0.6,
    minFreeRamGb: 0.2,
    requiresWebGPU: false,
  },
  'qwen3-0.6b': {
    id: 'onnx-community/Qwen3-0.6B-ONNX',
    revision: '558750086ed49d78cb701ed6fa85af33fd16453f',
    weight: 'onnx/model_q4.onnx',
    size: 919096585,
    sha256: 'd43d836fc5e240df9013733ccd214972c5d21bd9ec47e574e4f1e359cf90aed0',
    label: 'Qwen3 0.6B',
    minRamGb: 0.8,
    recommendedRamGb: 1.5,
    minFreeRamGb: 0.5,
    requiresWebGPU: false,
  },
  // --- Modèles d'éditeurs non chinois, poids en DEUX fichiers -------------
  // Le graphe ONNX (`model_q4.onnx`, quelques centaines de Ko) et ses poids
  // (`model_q4.onnx_data`). Les deux sont vérifiés par empreinte SHA-256
  // figée ici, exactement comme le poids unique des autres modèles.
  'gemma3-270m': {
    id: 'onnx-community/gemma-3-270m-it-ONNX',
    revision: '2dbbfdb1b59bd034eb959428c6a7da9dd7ea27f0',
    weight: 'onnx/model_q4.onnx',
    size: 242522,
    sha256: 'cb3615746a988839308507933d4e0501ff695e747a0a0ce15c0ef53083f8ec54',
    externalData: {
      file: 'onnx/model_q4.onnx_data',
      size: 322933248,
      sha256: '25c4a14af32fc1011a90504076024b0e1f65f915e9690b44a5484200d2e20851',
    },
    label: 'Gemma 3 270M',
    minRamGb: 0.5,
    recommendedRamGb: 1,
    minFreeRamGb: 0.3,
    requiresWebGPU: false,
  },
  'lfm2-700m': {
    id: 'onnx-community/LFM2-700M-ONNX',
    revision: 'bdfeecd9300145cc1696702b74234d73f683622f',
    weight: 'onnx/model_q4.onnx',
    size: 183625,
    sha256: '496549029747546240c69a5d11221ef3edce8c6d6f41051c42244ba47aedcefb',
    externalData: {
      file: 'onnx/model_q4.onnx_data',
      size: 559081472,
      sha256: 'c063f8b36e0aa87cf659cd8c15ac23178fc90a2390f708d556d1d12d59cd2715',
    },
    label: 'LFM2 700M',
    minRamGb: 0.8,
    recommendedRamGb: 1.5,
    minFreeRamGb: 0.5,
    requiresWebGPU: false,
  },
  'gemma3-1b': {
    id: 'onnx-community/gemma-3-1b-it-ONNX',
    revision: 'a58439f40017d3b99c7d378ff525e54e0ba08ebf',
    weight: 'onnx/model_q4.onnx',
    size: 347363,
    sha256: '69686023e5892376e38fcbcdd0c77af432c55b3bcd03aee6d561bd1f04507da0',
    externalData: {
      file: 'onnx/model_q4.onnx_data',
      size: 859106816,
      sha256: 'c2370070be257a98d50e17d81be13e18304c39e7e6d9d1416f8f883681d2a17b',
    },
    label: 'Gemma 3 1B',
    minRamGb: 1.2,
    recommendedRamGb: 2,
    minFreeRamGb: 0.8,
    requiresWebGPU: false,
  },
  'qwen2.5-0.5b': {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct-ONNX',
    revision: 'aaabb83c90b732de9a0b4408002d099d92969cd1',
    weight: 'onnx/model_q4.onnx',
    size: 786156820,
    sha256: '02dac8a9a02d49b97c81cc12e90c27e56efae218bfa01513a21fa892a2bdefd3',
    label: 'Qwen2.5 0.5B',
    minRamGb: 1,
    recommendedRamGb: 1.5,
    minFreeRamGb: 0.3,
    requiresWebGPU: false,
  },
};

let installPromise = null;
let progressReporter = () => {};
let modelServer;
let modelServerStart;
let discoveredModels;
let discoveredModelsLoaded = false;

export function setAssistantProgressReporter(reporter) {
  if (typeof reporter !== 'function') throw new TypeError('Progress reporter must be a function');
  progressReporter = reporter;
}

// Dossier des modèles : celui de Réglages → Stockage (par défaut sous les
// données d'Orbit), relu à chaque usage.
function modelRoot() {
  return storageDir('assistant');
}

function discoveredModelMap() {
  if (discoveredModelsLoaded) return discoveredModels;
  discoveredModelsLoaded = true;
  discoveredModels = new Map();
  const catalogPath = path.join(app.getPath('userData'), 'orbit-assistant-catalog.json');
  try {
    const saved = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    if (!Array.isArray(saved)) throw new TypeError('Invalid model catalog');
    for (const model of saved) {
      if (isValidDiscoveredAssistantModel(model) && !ASSISTANT_MODELS[model.key]) {
        discoveredModels.set(model.key, model);
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('[orbit] catalogue local des modèles assistant illisible:', error);
    }
  }
  return discoveredModels;
}

function getModel(modelKey) {
  return ASSISTANT_MODELS[modelKey] || discoveredModelMap().get(modelKey);
}

function allModels() {
  return { ...ASSISTANT_MODELS, ...Object.fromEntries(discoveredModelMap()) };
}

function persistDiscoveredModels(models) {
  const catalogPath = path.join(app.getPath('userData'), 'orbit-assistant-catalog.json');
  const temporaryPath = `${catalogPath}.part`;
  fs.writeFileSync(temporaryPath, JSON.stringify([...models.values()]));
  fs.renameSync(temporaryPath, catalogPath);
}

export async function refreshAssistantModelCatalog() {
  const models = discoveredModelMap();
  const excludedIds = Object.values(ASSISTANT_MODELS).map((model) => model.id);
  const discovered = await discoverCompatibleAssistantModels((url, options) => net.fetch(url, options), excludedIds);
  for (const model of discovered) {
    const installedVersion = models.get(model.key);
    if (installedVersion && isModelInstalled(model.key, installedVersion)) continue;
    models.set(model.key, model);
  }
  persistDiscoveredModels(models);
  return getAssistantState();
}

function modelPath(modelKey) {
  const model = getModel(modelKey);
  if (!model) throw new RangeError(`Unknown Orbit assistant model: ${modelKey}`);
  return path.join(modelRoot(), model.id);
}

function markerPath(modelKey) {
  return path.join(modelPath(modelKey), 'orbit-model.json');
}

// Fichiers de poids d'un modèle, chacun avec sa taille et son empreinte.
function weightSpecs(model) {
  const list = [{ file: model.weight, size: model.size, sha256: model.sha256 }];
  if (model.externalData?.file) list.push(model.externalData);
  return list;
}
const weightSpecFor = (model, file) => weightSpecs(model).find((w) => w.file === file) || null;
const downloadSizeOf = (model) => weightSpecs(model).reduce((sum, w) => sum + (w.size || 0), 0);

function isModelInstalled(modelKey, model) {
  try {
    const marker = JSON.parse(fs.readFileSync(markerPath(modelKey), 'utf8'));
    const weights = path.join(modelPath(modelKey), model.weight);
    return marker.revision === model.revision
      && (!marker.sha256 || marker.sha256 === model.sha256)
      && fs.statSync(weights).size === model.size
      && (!model.externalData || fs.statSync(path.join(modelPath(modelKey), model.externalData.file)).size === model.externalData.size);
  } catch {
    return false;
  }
}

export function getAssistantState() {
  const cpus = os.cpus();
  const models = allModels();
  return {
    success: true,
    models: Object.fromEntries(
      Object.entries(models).map(([key, model]) => {
        const installed = isModelInstalled(key, model);
        return [key, {
          id: model.id,
          label: model.label,
          size: downloadSizeOf(model),
          externalData: Boolean(model.externalData),
          installed,
          minRamGb: model.minRamGb,
          recommendedRamGb: model.recommendedRamGb,
          minFreeRamGb: model.minFreeRamGb,
          requiresWebGPU: model.requiresWebGPU,
        }];
      })
    ),
    hardware: {
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      cpuCores: cpus.length,
      cpuModel: cpus[0]?.model || '',
      platform: process.platform,
      arch: process.arch,
    },
    downloading: Boolean(installPromise),
  };
}

function serveModelFile(request, response) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Accept-Ranges': 'bytes',
    ...assistantModelCorsHeaders(request.headers.origin),
  };
  if (request.method === 'OPTIONS') {
    response.writeHead(204, headers).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, headers).end();
    return;
  }

  let segments;
  try {
    segments = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
      .split('/')
      .filter(Boolean);
  } catch {
    response.writeHead(400, headers).end();
    return;
  }
  // Runtime WASM d'ONNX Runtime : servi ici pour la même raison que les poids
  // — la page en `file://` ne peut ni récupérer ni importer un fichier local.
  if (segments[0] === 'ort') {
    streamOrtAsset(segments[1], ortAssetDirectory(__dirname), request, response, headers);
    return;
  }

  const [modelKey, ...requested] = segments;
  const model = getModel(modelKey);
  if (!model) {
    response.writeHead(404, headers).end();
    return;
  }
  const modelPrefix = model.id.split('/');
  if (modelPrefix.some((part, index) => requested[index] !== part)) {
    response.writeHead(404, headers).end();
    return;
  }
  const file = requested.slice(modelPrefix.length).join('/');
  if (![...(model.files || MODEL_FILES), ...weightSpecs(model).map((w) => w.file)].includes(file) || !getAssistantState().models[modelKey].installed) {
    response.writeHead(404, headers).end();
    return;
  }

  const directory = modelPath(modelKey);
  const filePath = path.resolve(directory, file);
  if (!filePath.startsWith(`${directory}${path.sep}`)) {
    response.writeHead(404, headers).end();
    return;
  }
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      response.writeHead(404, headers).end();
      return;
    }

    if (request.method === 'HEAD') {
      response.writeHead(200, { ...headers, 'Content-Length': stat.size }).end();
      return;
    }

    const range = request.headers.range;
    let start = 0;
    let end = stat.size - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) {
        response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }).end();
        return;
      }
      if (match[1]) {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : end;
      } else {
        const suffixLength = Number(match[2]);
        start = Math.max(0, stat.size - suffixLength);
      }
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        start >= stat.size
      ) {
        response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }).end();
        return;
      }
      end = Math.min(end, stat.size - 1);
      response.writeHead(206, {
        ...headers,
        'Content-Length': end - start + 1,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      });
    } else {
      response.writeHead(200, { ...headers, 'Content-Length': stat.size });
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', (error) => {
      if (!['EPIPE', 'ECONNRESET'].includes(error.code)) {
        console.error('[orbit] lecture du fichier de modèle local échouée:', error);
      }
      response.destroy(error);
    });
    stream.pipe(response);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('[orbit] accès au fichier de modèle local échoué:', error);
    }
    if (!response.headersSent) response.writeHead(404, headers).end();
    else response.destroy(error);
  }
}

async function ensureModelServer() {
  if (modelServer?.listening) {
    const address = modelServer.address();
    return `http://127.0.0.1:${address.port}/`;
  }
  if (!modelServerStart) {
    modelServerStart = new Promise((resolve, reject) => {
      const server = createServer(serveModelFile);
      modelServer = server;
      server.once('error', (error) => {
        modelServer = null;
        modelServerStart = null;
        reject(error);
      });
      server.listen(0, '127.0.0.1', () => {
        server.unref();
        const address = server.address();
        resolve(`http://127.0.0.1:${address.port}/`);
      });
    });
  }
  return modelServerStart;
}

export async function getAssistantModelBaseUrl(modelKey) {
  if (!getModel(modelKey)) return { success: false, error: 'unknown-model' };
  if (!getAssistantState().models[modelKey].installed) {
    return { success: false, error: 'model-not-installed' };
  }
  try {
    const baseUrl = await ensureModelServer();
    return { success: true, url: `${baseUrl}${encodeURIComponent(modelKey)}/` };
  } catch (error) {
    console.error('[orbit] serveur local du modèle assistant indisponible:', error);
    return { success: false, error: 'model-server-unavailable' };
  }
}

// URL des deux fichiers du runtime, sur le serveur de boucle locale. Échoue
// proprement quand l'application n'est pas empaquetée (en développement, la
// page vient de Vite en http:// et les URL du bundler conviennent) ou quand le
// dossier produit ne les contient pas.
export async function getAssistantOrtAssets() {
  if (!app.isPackaged) return { success: false, error: 'not-packaged' };
  const assets = findOrtAssets(ortAssetDirectory(__dirname));
  if (!assets) return { success: false, error: 'ort-assets-missing' };
  try {
    const baseUrl = await ensureModelServer();
    return {
      success: true,
      wasm: `${baseUrl}ort/${assets.wasm}`,
      mjs: `${baseUrl}ort/${assets.mjs}`,
    };
  } catch (error) {
    console.error('[orbit] serveur local du runtime ONNX indisponible:', error);
    return { success: false, error: 'model-server-unavailable' };
  }
}

function reportProgress(modelKey, phase, file, fileIndex, fileCount, received, total) {
  progressReporter({ modelKey, phase, file, fileIndex, fileCount, received, total });
}

async function downloadFile(modelKey, model, file, fileIndex, fileCount) {
  const url = `https://huggingface.co/${model.id}/resolve/${model.revision}/${file}?download=true`;
  const destination = path.join(modelPath(modelKey), file);
  const temporary = `${destination}.part`;
  fs.mkdirSync(path.dirname(destination), { recursive: true });

  const response = await net.fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    // Pour les fichiers non-critiques, on ignore les erreurs 401/404
    if (!weightSpecFor(model, file) && (response.status === 401 || response.status === 404)) {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
      return;
    }
    throw new Error(`HTTP ${response.status} — ${file}`);
  }
  const contentLength = Number(response.headers.get('content-length')) || 0;
  // Fichier de poids (graphe ou données externes) : taille et empreinte
  // figées dans Orbit, vérifiées pendant et après le téléchargement.
  const spec = weightSpecFor(model, file);
  if (spec && contentLength && contentLength !== spec.size) {
    throw new Error(`Unexpected model size for ${model.label}`);
  }
  if (spec && !hasValidAssistantModelIntegrityMetadata(spec)) {
    throw new Error(`Invalid model integrity metadata for ${model.label}`);
  }

  const output = fs.createWriteStream(temporary);
  const hash = spec ? crypto.createHash('sha256') : null;
  let received = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      received += chunk.length;
      if (spec && received > spec.size) {
        throw new Error(`Unexpected model size for ${model.label}`);
      }
      hash?.update(chunk);
      if (!output.write(chunk)) await new Promise((resolve, reject) => {
        output.once('drain', resolve);
        output.once('error', reject);
      });
      reportProgress(modelKey, 'download', file, fileIndex, fileCount, received, contentLength);
    }
    await new Promise((resolve, reject) => {
      output.once('error', reject);
      output.end(resolve);
    });

    if (spec) {
      if (!assistantModelIntegrityMatches(spec, received, hash.digest('hex'))) {
        throw new Error(`Model integrity check failed for ${model.label}`);
      }
    }
    fs.renameSync(temporary, destination);
  } catch (error) {
    response.body?.cancel().catch(() => {});
    output.destroy();
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    throw error;
  }
}

export async function installAssistantModel(modelKey) {
  if (installPromise) return { success: false, error: 'busy' };
  const model = getModel(modelKey);
  if (!model) return { success: false, error: 'unknown-model' };
  if (getAssistantState().models[modelKey].installed) return { success: true, alreadyInstalled: true };

  installPromise = (async () => {
    try {
      const files = [...(model.files || MODEL_FILES), ...weightSpecs(model).map((w) => w.file)];
      for (let index = 0; index < files.length; index += 1) {
        await downloadFile(modelKey, model, files[index], index + 1, files.length);
      }
      if (modelKey === 'qwen3-0.6b') {
        try {
          fs.unlinkSync(path.join(modelPath(modelKey), 'onnx/model_q4f16.onnx'));
        } catch (error) {
          if (error.code !== 'ENOENT') {
            console.error('[orbit] nettoyage de l’ancien fichier de modèle échoué:', error);
          }
        }
      }
      fs.writeFileSync(
        markerPath(modelKey),
        JSON.stringify({
          modelKey,
          revision: model.revision,
          sha256: model.sha256,
          installedAt: new Date().toISOString(),
        })
      );
      return { success: true };
    } catch (error) {
      console.error('[orbit] téléchargement du modèle local échoué:', error);
      return { success: false, error: String(error.message || error) };
    } finally {
      installPromise = null;
    }
  })();

  return installPromise;
}

export async function removeAssistantModel(modelKey) {
  const model = getModel(modelKey);
  if (!model) return { success: false, error: 'unknown-model' };
  if (installPromise) return { success: false, error: 'busy' };

  const destination = modelPath(modelKey);
  const parent = modelRoot();
  if (path.dirname(destination) !== path.join(parent, path.dirname(model.id))) {
    return { success: false, error: 'unsafe-path' };
  }
  try {
    if (fs.existsSync(destination)) {
      const stat = fs.lstatSync(destination);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return { success: false, error: 'unsafe-path' };
      fs.rmSync(destination, { recursive: true });
    }
    return { success: true };
  } catch (error) {
    console.error('[orbit] suppression du modèle local échouée:', error);
    return { success: false, error: String(error.message || error) };
  }
}
