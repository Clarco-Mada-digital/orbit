// ---------------------------------------------------------------------------
// Décors animés DÉCRITS PAR LE THÈME : lecture, validation, choix de la scène.
//
// Un thème peut apporter sa propre animation — neige, feuilles, pluie sur une
// vitre, ciel qui suit la météo, ou n'importe quoi d'autre qu'un membre de la
// communauté invente. Il ne l'apporte pas sous forme de CODE : un thème
// téléchargé qui exécuterait du JavaScript tournerait dans l'application qui
// garde les mots de passe et les sessions. Il la DÉCRIT, en couches :
//
//   particles  des choses qui tombent, montent ou flottent (forme intégrée,
//              tracé SVG, caractère ou petite image fournie par le thème)
//   glow       un halo : soleil, lampe, lueur — avec rayons facultatifs
//   disc       un astre plein : soleil, lune (en croissant si on veut)
//   gradient   un voile de couleur sur la fenêtre
//   clouds     des nuages qui dérivent
//   fog        des bancs de brume
//   stars      un ciel étoilé, étoiles filantes comprises
//   droplets   des gouttes posées sur une vitre, qui grossissent et coulent
//   lightning  des éclairs (espacés : voir LIGHTNING_MIN_GAP_S)
//
// Le dessin vit dans components/AmbientDecor.jsx et ne connaît QUE ces
// couches. Une idée nouvelle se publie donc par le catalogue, sans nouvelle
// version d'Orbit, tant qu'elle se décrit avec elles.
//
// Pourquoi `decor` est au PREMIER NIVEAU du fichier et pas dans `traits` :
// les versions d'Orbit antérieures refusent une clé inconnue dans `traits`
// mais ignorent une clé inconnue à la racine. Un thème animé s'installe donc
// aussi chez elles — avec ses couleurs, sans son animation.
//
// Même principe que customTheme.js : une erreur dit QUOI corriger.
//
// Module SANS DÉPENDANCE, testé par test/ambient.test.js.
// ---------------------------------------------------------------------------

export const LAYER_TYPES = [
  'particles', 'glow', 'disc', 'gradient', 'clouds', 'fog', 'stars', 'droplets', 'lightning',
];

// Formes intégrées des particules. Pour une forme qui n'y est pas : `path`
// (tracé SVG), `glyph` (un caractère, un emoji) ou `image`.
export const SHAPES = [
  'circle', 'snowflake', 'leaf', 'maple', 'petal', 'drop', 'streak', 'spark', 'star', 'heart',
];

// Scènes météo. Codes WMO d'Open-Meteo (voir weather.js) regroupés en huit :
// au-delà, la différence ne se verrait pas à l'écran.
export const SCENES = ['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'storm', 'snow'];

// Bornes. Un thème mal réglé ne doit pas pouvoir mettre la machine à genoux :
// ce sont elles qui garantissent qu'un décor de la communauté reste un décor.
export const LIMITS = {
  layers: 12,
  particlesPerLayer: 320,
  particlesTotal: 700,
  colors: 8,
  images: 8,
  imageBytes: 96 * 1024,
  pathLength: 4000,
};
export const LIGHTNING_MIN_GAP_S = 7;

// Jetons de palette utilisables comme couleur : un décor qui écrit
// « accent » suit le thème ET l'accent choisi par l'utilisateur.
const TOKENS = [
  'accent', 'bgPrimary', 'bgSecondary', 'bgElevated', 'textPrimary', 'textSecondary', 'textMuted', 'border',
];

// --- Petits validateurs -----------------------------------------------------

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8}|[0-9a-f]{3})$/i;

function parseColor(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (TOKENS.includes(v)) return v;
  if (!HEX.test(v)) return null;
  let h = v.slice(1).toLowerCase();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return `#${h}`;
}

// Un tracé SVG ne contient que des commandes et des nombres. Path2D ne sait
// rien faire d'autre que dessiner : c'est ce qui le rend sûr à accepter.
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.eE+-]+$/;

// Images : uniquement des images matricielles encodées dans le fichier. Pas
// d'URL (rien ne doit partir sur le réseau), pas de SVG (un format qui peut
// embarquer du script, même si le canvas ne l'exécuterait pas).
const IMAGE = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

// Constructeur de validateurs liés à un emplacement : chaque message dit où.
function reader(where, errors) {
  const fail = (key, expected) => {
    errors.push(`${where}.${key} : ${expected}`);
    return undefined;
  };
  return {
    number(raw, key, min, max, fallback) {
      const value = raw[key];
      if (value === undefined) return fallback;
      const n = Number(value);
      if (typeof value === 'boolean' || !Number.isFinite(n) || n < min || n > max) {
        return fail(key, `nombre de ${min} à ${max}`) ?? fallback;
      }
      return n;
    },
    // [min, max] ou un nombre seul (min = max).
    range(raw, key, min, max, fallback) {
      const value = raw[key];
      if (value === undefined) return fallback;
      const pair = Array.isArray(value) ? value : [value, value];
      const nums = pair.map(Number);
      if (
        pair.length !== 2 ||
        nums.some((n, i) => typeof pair[i] === 'boolean' || !Number.isFinite(n) || n < min || n > max) ||
        nums[0] > nums[1]
      ) {
        return fail(key, `nombre ou intervalle [min, max] compris entre ${min} et ${max}`) ?? fallback;
      }
      return nums;
    },
    bool(raw, key, fallback) {
      const value = raw[key];
      if (value === undefined) return fallback;
      if (typeof value !== 'boolean') return fail(key, 'true ou false') ?? fallback;
      return value;
    },
    color(raw, key, fallback) {
      const value = raw[key];
      if (value === undefined) return fallback;
      const c = parseColor(value);
      if (!c) return fail(key, `couleur #RRGGBB, #RRGGBBAA ou jeton (${TOKENS.join(', ')})`) ?? fallback;
      return c;
    },
    colors(raw, key, fallback) {
      const value = raw[key] ?? (raw.color !== undefined ? [raw.color] : undefined);
      if (value === undefined) return fallback;
      const list = Array.isArray(value) ? value : [value];
      if (!list.length || list.length > LIMITS.colors) {
        return fail(key, `liste de 1 à ${LIMITS.colors} couleurs`) ?? fallback;
      }
      const out = list.map(parseColor);
      if (out.some((c) => !c)) {
        return fail(key, `couleurs #RRGGBB, #RRGGBBAA ou jetons (${TOKENS.join(', ')})`) ?? fallback;
      }
      return out;
    },
  };
}

// --- Couches ----------------------------------------------------------------

function parseLayer(raw, where, errors, images) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push(`${where} : une couche est un objet { "type": … }`);
    return null;
  }
  if (!LAYER_TYPES.includes(raw.type)) {
    errors.push(`${where}.type : au choix ${LAYER_TYPES.join(', ')}`);
    return null;
  }
  const r = reader(where, errors);
  const layer = { type: raw.type, opacity: r.number(raw, 'opacity', 0, 1, 1) };

  // Couche réservée à une ambiance : un soleil éclatant peut n'avoir sa
  // place que sur le fond sombre, une neige blanche que sur le sombre, etc.
  if (raw.modes !== undefined) {
    const modes = Array.isArray(raw.modes) ? raw.modes : [raw.modes];
    if (!modes.length || modes.some((m) => m !== 'dark' && m !== 'light')) {
      errors.push(`${where}.modes : ["dark"], ["light"] ou les deux`);
    } else {
      layer.modes = [...new Set(modes)];
    }
  }

  switch (raw.type) {
    case 'particles': {
      const sources = ['shape', 'path', 'glyph', 'image'].filter((k) => raw[k] !== undefined);
      if (sources.length > 1) errors.push(`${where} : une seule forme parmi shape, path, glyph, image`);
      if (raw.path !== undefined) {
        if (typeof raw.path !== 'string' || !raw.path.trim() || raw.path.length > LIMITS.pathLength || !PATH.test(raw.path)) {
          errors.push(`${where}.path : tracé SVG (commandes M L C Q A Z… et nombres, ${LIMITS.pathLength} caractères au plus)`);
        } else {
          layer.path = raw.path.trim();
          // Taille de la boîte où le tracé est dessiné (viewBox carrée).
          layer.pathSize = r.number(raw, 'pathSize', 1, 1000, 24);
        }
      } else if (raw.glyph !== undefined) {
        if (typeof raw.glyph !== 'string' || !raw.glyph.trim() || [...raw.glyph].length > 4) {
          errors.push(`${where}.glyph : un caractère ou un emoji (4 au plus)`);
        } else {
          layer.glyph = raw.glyph;
        }
      } else if (raw.image !== undefined) {
        if (typeof raw.image !== 'string' || !images[raw.image]) {
          errors.push(`${where}.image : nom d’une image déclarée dans « decor.images »`);
        } else {
          layer.image = raw.image;
        }
      } else {
        const shape = raw.shape ?? 'circle';
        if (!SHAPES.includes(shape)) errors.push(`${where}.shape : au choix ${SHAPES.join(', ')}`);
        else layer.shape = shape;
      }
      layer.colors = r.colors(raw, 'colors', ['#ffffff']);
      // Densité : particules pour 100 000 px² (une fenêtre 1366×768 en fait
      // ~10 fois plus). Le total est borné par LIMITS, quoi qu'on écrive.
      layer.density = r.number(raw, 'density', 0.05, 30, 2);
      layer.size = r.range(raw, 'size', 0.5, 120, [3, 6]);
      layer.speed = r.range(raw, 'speed', 0, 900, [30, 60]);
      // Direction du mouvement en degrés : 90 = vers le bas, -90 = vers le
      // haut, 0 = vers la droite.
      layer.angle = r.number(raw, 'angle', -360, 360, 90);
      layer.spread = r.number(raw, 'spread', 0, 180, 10);
      layer.sway = r.number(raw, 'sway', 0, 200, 0);
      layer.swayPeriod = r.range(raw, 'swayPeriod', 0.5, 60, [3, 6]);
      layer.spin = r.range(raw, 'spin', -720, 720, [0, 0]);
      layer.tumble = r.bool(raw, 'tumble', false);
      layer.twinkle = r.bool(raw, 'twinkle', false);
      layer.depth = r.bool(raw, 'depth', false);
      layer.glow = r.number(raw, 'glow', 0, 1, 0);
      layer.alpha = r.range(raw, 'alpha', 0, 1, [1, 1]);
      // Une particule qui ne se déplace pas (vitesse 0) flotte sur place :
      // lucioles, poussière dans un rayon de soleil.
      layer.fade = r.bool(raw, 'fade', false);
      // Orientées dans le sens du mouvement : traits de pluie, comètes.
      layer.align = r.bool(raw, 'align', raw.shape === 'streak');
      break;
    }
    case 'glow':
      layer.x = r.number(raw, 'x', -1, 2, 0.5);
      layer.y = r.number(raw, 'y', -1, 2, 0);
      // Rayon en fraction de la plus grande dimension de la fenêtre.
      layer.radius = r.number(raw, 'radius', 0.02, 2, 0.5);
      layer.color = r.color(raw, 'color', 'accent');
      layer.pulse = r.number(raw, 'pulse', 0, 120, 0);
      layer.rays = Math.round(r.number(raw, 'rays', 0, 32, 0));
      layer.raySpin = r.number(raw, 'raySpin', -90, 90, 2);
      break;
    case 'disc':
      layer.x = r.number(raw, 'x', -1, 2, 0.85);
      layer.y = r.number(raw, 'y', -1, 2, 0.15);
      layer.radius = r.number(raw, 'radius', 2, 400, 40);
      layer.color = r.color(raw, 'color', '#ffffff');
      layer.halo = r.number(raw, 'halo', 0, 10, 2);
      // Croissant : 0 = astre plein, 1 = croissant très fin.
      layer.crescent = r.number(raw, 'crescent', 0, 1, 0);
      layer.bob = r.number(raw, 'bob', 0, 60, 0);
      break;
    case 'gradient':
      layer.colors = r.colors(raw, 'colors', ['#00000000', '#00000000']);
      if (layer.colors.length < 2) errors.push(`${where}.colors : au moins deux couleurs pour un dégradé`);
      layer.angle = r.number(raw, 'angle', -360, 360, 180);
      break;
    case 'clouds':
      layer.count = Math.round(r.number(raw, 'count', 1, 24, 5));
      layer.color = r.color(raw, 'color', '#ffffff');
      layer.y = r.range(raw, 'y', -0.5, 1.5, [0, 0.35]);
      layer.size = r.range(raw, 'size', 40, 1200, [180, 340]);
      layer.speed = r.number(raw, 'speed', -200, 200, 8);
      layer.alpha = r.range(raw, 'alpha', 0, 1, [0.5, 0.85]);
      break;
    case 'fog':
      layer.bands = Math.round(r.number(raw, 'bands', 1, 10, 4));
      layer.color = r.color(raw, 'color', '#ffffff');
      layer.y = r.range(raw, 'y', -0.5, 1.5, [0.3, 1]);
      layer.speed = r.number(raw, 'speed', -200, 200, 6);
      break;
    case 'stars':
      layer.density = r.number(raw, 'density', 0.05, 30, 3);
      layer.color = r.color(raw, 'color', '#ffffff');
      layer.size = r.range(raw, 'size', 0.3, 8, [0.8, 2.2]);
      layer.twinkle = r.bool(raw, 'twinkle', true);
      layer.shooting = r.number(raw, 'shooting', 0, 12, 0);
      layer.y = r.range(raw, 'y', 0, 1, [0, 1]);
      break;
    case 'droplets':
      layer.density = r.number(raw, 'density', 0.05, 30, 3);
      layer.size = r.range(raw, 'size', 1, 40, [2, 9]);
      layer.color = r.color(raw, 'color', '#ffffff');
      // Fraction des grosses gouttes qui finissent par couler (0 à 1).
      layer.slide = r.number(raw, 'slide', 0, 1, 0.4);
      // Essuie-glace : un passage toutes les N secondes (0 = jamais).
      layer.wiper = r.number(raw, 'wiper', 0, 600, 0);
      layer.wiperColor = r.color(raw, 'wiperColor', '#11141a');
      break;
    case 'lightning':
      layer.every = r.range(raw, 'every', LIGHTNING_MIN_GAP_S, 600, [8, 18]);
      layer.color = r.color(raw, 'color', '#dfe8ff');
      // Le flash qui illumine la fenêtre : borné bas, par confort visuel.
      layer.flash = r.number(raw, 'flash', 0, 0.35, 0.18);
      layer.bolt = r.bool(raw, 'bolt', true);
      break;
    default:
      break;
  }
  return layer;
}

function parseLayers(raw, where, errors, images) {
  if (!Array.isArray(raw)) {
    errors.push(`${where} : liste de couches attendue`);
    return [];
  }
  if (raw.length > LIMITS.layers) {
    errors.push(`${where} : ${LIMITS.layers} couches au maximum`);
    return [];
  }
  return raw.map((layer, i) => parseLayer(layer, `${where}[${i}]`, errors, images)).filter(Boolean);
}

// Une clé de scène météo : « rain », « clear-night »… ou « default ».
const SCENE_KEY = new RegExp(`^(${SCENES.join('|')})(-night)?$|^default$`);

// --- Point d'entrée ---------------------------------------------------------
//
// Rend { decor, errors, warnings }. `decor` vaut null si le thème n'en a pas,
// ou si le décor est refusé.
export function parseDecor(raw) {
  const errors = [];
  const warnings = [];
  if (raw === undefined || raw === null) return { decor: null, errors, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { decor: null, errors: ['decor : doit être un objet { "layers": […] } ou { "weather": {…} }'], warnings };
  }

  // Images fournies par le thème, référencées par leur nom dans les couches.
  const images = {};
  if (raw.images !== undefined) {
    if (!raw.images || typeof raw.images !== 'object' || Array.isArray(raw.images)) {
      errors.push('decor.images : objet { "nom": "data:image/png;base64,…" }');
    } else {
      const names = Object.keys(raw.images);
      if (names.length > LIMITS.images) errors.push(`decor.images : ${LIMITS.images} images au maximum`);
      for (const name of names.slice(0, LIMITS.images)) {
        const value = raw.images[name];
        if (!/^[a-z0-9][a-z0-9-]{0,31}$/i.test(name)) {
          errors.push(`decor.images.${name} : nom court, lettres, chiffres et tirets`);
        } else if (typeof value !== 'string' || !IMAGE.test(value)) {
          errors.push(`decor.images.${name} : image PNG, WebP ou JPEG encodée (data:image/png;base64,…)`);
        } else if (value.length > LIMITS.imageBytes) {
          errors.push(`decor.images.${name} : ${Math.round(LIMITS.imageBytes / 1024)} Ko au maximum une fois encodée`);
        } else {
          images[name] = value;
        }
      }
    }
  }

  const decor = {};
  if (Object.keys(images).length) decor.images = images;

  if (raw.layers !== undefined) decor.layers = parseLayers(raw.layers, 'decor.layers', errors, images);

  if (raw.weather !== undefined) {
    if (!raw.weather || typeof raw.weather !== 'object' || Array.isArray(raw.weather)) {
      errors.push('decor.weather : objet { "clear": […], "rain": […], "default": […] }');
    } else {
      decor.weather = {};
      for (const [key, value] of Object.entries(raw.weather)) {
        if (!SCENE_KEY.test(key)) {
          errors.push(
            `decor.weather.${key} : scène inconnue (au choix ${SCENES.join(', ')}, suivies ou non de « -night », ou « default »)`
          );
          continue;
        }
        decor.weather[key] = parseLayers(value, `decor.weather.${key}`, errors, images);
      }
      if (!decor.weather.default && !decor.weather.clear) {
        warnings.push('decor.weather : sans scène « default » ni « clear », un temps non décrit n’affichera aucun décor');
      }
    }
  }

  if (decor.layers === undefined && decor.weather === undefined) {
    errors.push('decor : il faut « layers » (décor fixe) ou « weather » (décor qui suit la météo)');
  }

  if (errors.length) return { decor: null, errors, warnings };
  return { decor, errors, warnings };
}

// Un décor qui suit la météo demande qu'une ville soit réglée.
export const decorUsesWeather = (decor) => Boolean(decor && decor.weather);

// Les couches à dessiner pour une scène. Ordre de recherche : la variante de
// nuit, la scène, puis « default », puis « clear ». Un thème n'a donc pas à
// décrire les seize combinaisons : il décrit ce qui l'intéresse.
export function layersForScene(decor, scene, isDay) {
  if (!decor) return [];
  if (!decor.weather) return decor.layers || [];
  const w = decor.weather;
  const keys = [];
  if (!isDay) keys.push(`${scene}-night`);
  keys.push(scene);
  if (!isDay) keys.push('default-night');
  keys.push('default');
  if (!isDay) keys.push('clear-night');
  keys.push('clear');
  for (const key of keys) if (w[key]) return w[key];
  return decor.layers || [];
}

// Couches de l'ambiance courante seulement.
export const layersForMode = (layers, mode) =>
  (layers || []).filter((l) => !l.modes || l.modes.includes(mode));

// --- Météo → scène ----------------------------------------------------------

export function weatherScene(code) {
  const c = Number(code);
  if (code === null || code === undefined || !Number.isFinite(c)) return 'clear';
  if (c === 0) return 'clear';
  if (c === 1 || c === 2) return 'partly';
  if (c === 3) return 'cloudy';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 95) return 'storm';
  return 'cloudy';
}

// Jour ou nuit à défaut d'information de l'API : l'horloge suffit à ne pas
// dessiner un soleil à minuit.
export function guessIsDay(date = new Date()) {
  const h = date.getHours();
  return h >= 7 && h < 19;
}

// Conditions à l'instant `now`, à partir d'un relevé de fetchWeather.
//
// Le relevé n'est demandé que deux fois par jour (WEATHER_REFRESH_MS, choix
// fait pour la consommation de données) : son `current` peut dater de onze
// heures, et dessiner l'averse du matin sous le soleil de l'après-midi serait
// faux. La même requête ramène la prévision HEURE PAR HEURE : on y prend
// l'heure en cours. Un relevé plus ancien, sans `hourly`, retombe sur
// `current` — mieux vaut une scène un peu datée qu'aucune.
//
// Rend { scene, isDay, source } — `source` vaut 'hourly', 'current' ou
// 'default' (aucun relevé : ciel dégagé, jour ou nuit selon l'horloge).
export function conditionsAt(data, now = Date.now()) {
  const fallbackDay = guessIsDay(new Date(now));
  const hourly = data?.hourly;
  if (hourly && Array.isArray(hourly.time) && Array.isArray(hourly.weather_code)) {
    const offset = Number.isFinite(Number(data.utcOffset)) && data.utcOffset !== null ? Number(data.utcOffset) : null;
    let best = -1;
    let bestAt = 0;
    for (let i = 0; i < hourly.time.length; i += 1) {
      const at = hourInstant(hourly.time[i], offset);
      if (at === null) continue;
      if (at > now) break;
      best = i;
      bestAt = at;
    }
    // Au-delà de la prévision (relevé de plus de 48 h) : l'heure la plus
    // proche est trop loin pour être crédible, on passe à `current`.
    if (best >= 0 && now - bestAt < 2 * 60 * 60 * 1000) {
      const day = hourly.is_day?.[best];
      return {
        scene: weatherScene(hourly.weather_code[best]),
        isDay: day === 0 || day === 1 ? day === 1 : fallbackDay,
        source: 'hourly',
      };
    }
  }
  const current = data?.current;
  if (current && current.weather_code !== undefined) {
    const day = current.is_day;
    return {
      scene: weatherScene(current.weather_code),
      isDay: day === 0 || day === 1 ? day === 1 : fallbackDay,
      source: 'current',
    };
  }
  return { scene: 'clear', isDay: fallbackDay, source: 'default' };
}

// « 2026-11-28T14:00 » est l'heure LOCALE du lieu. Avec le décalage UTC
// renvoyé par l'API, on obtient l'instant exact ; sans lui (vieux relevé), on
// la lit comme une heure locale de la machine — juste dans le cas courant.
function hourInstant(text, offsetSeconds) {
  if (typeof text !== 'string') return null;
  if (offsetSeconds === null) {
    const local = Date.parse(text);
    return Number.isFinite(local) ? local : null;
  }
  const utc = Date.parse(`${text}Z`);
  return Number.isFinite(utc) ? utc - offsetSeconds * 1000 : null;
}

// --- Aides au dessin, testables ---------------------------------------------

// Hasard reproductible : deux lancements donnent le même décor.
export function seededRandom(seed = 0x9e3779b9) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Nombre de particules d'une couche pour une surface : densité pour
// 100 000 px², bornée par couche. `budget` est ce qu'il reste sur le total.
export function particleCount(width, height, density, budget = LIMITS.particlesTotal) {
  const area = Math.max(0, width) * Math.max(0, height);
  const wanted = Math.round((area / 100000) * density);
  return Math.max(0, Math.min(LIMITS.particlesPerLayer, budget, Math.max(1, wanted)));
}

// Une couleur de décor en [r, g, b, a] (a de 0 à 1), avec les variables du
// thème pour les jetons. `vars` : { accent: '99 102 241', … } (triplets).
export function colorChannels(color, vars) {
  if (typeof color !== 'string' || !color) return [255, 255, 255, 1];
  if (color[0] !== '#') {
    const t = String(vars?.[color] || '255 255 255').split(/\s+/).map(Number);
    return [t[0] || 0, t[1] || 0, t[2] || 0, 1];
  }
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  const a = color.length === 9 ? parseInt(color.slice(7, 9), 16) / 255 : 1;
  return [r, g, b, a];
}

// La même, en rgba() prête pour le canvas, opacité multipliée par `alpha`.
export function resolveColor(color, vars, alpha = 1) {
  const [r, g, b, a] = colorChannels(color, vars);
  return `rgba(${r}, ${g}, ${b}, ${round(a * alpha)})`;
}
const round = (n) => Math.round(n * 1000) / 1000;
