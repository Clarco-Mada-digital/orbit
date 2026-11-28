// ---------------------------------------------------------------------------
// Météo — source unique de vérité, partagée par le widget de l'en-tête
// (components/topbar/WeatherWidget.jsx) et la carte de la page d'accueil
// (components/HomeDashboard.jsx). Open-Meteo : API publique, sans clé ni
// compte. La position vient de la ville saisie dans les réglages (géocodage
// Open-Meteo) — jamais de géolocalisation silencieuse.
// ---------------------------------------------------------------------------

export const WEATHER_CACHE_KEY = 'orbit.weather.cache';

// Durée de validité du relevé — et donc le rythme réel des appels à l'API.
//
// C'était 15 minutes, DOUBLÉES d'un minuteur qui rappelait l'API en forçant le
// cache : 96 requêtes par jour tant qu'Orbit restait ouvert, pour un widget que
// personne ne regarde en continu. Le minuteur a disparu (voir WeatherWidget) ;
// il ne reste qu'une lecture quand le cache est périmé, plus le bouton
// « Actualiser ».
//
// Pourquoi 12 heures et pas une semaine : la même requête ramène les 7 jours de
// prévision ET la température du moment, et c'est cette dernière qui s'affiche
// en grand. Un relevé vieux d'une semaine afficherait une température fausse
// présentée comme actuelle. À 12 heures, on passe de 96 appels par jour à 2 —
// l'économie est déjà faite, et descendre plus bas ne gagnerait que quelques
// kilo-octets par semaine au prix d'un chiffre erroné.
export const WEATHER_REFRESH_MS = 12 * 60 * 60 * 1000;

// Codes météo WMO → emoji + libellé
export const WMO = {
  0: ['☀️', 'Ciel dégagé'],
  1: ['🌤️', 'Plutôt dégagé'],
  2: ['⛅', 'Partiellement nuageux'],
  3: ['☁️', 'Couvert'],
  45: ['🌫️', 'Brouillard'],
  48: ['🌫️', 'Brouillard givrant'],
  51: ['🌦️', 'Bruine légère'],
  53: ['🌦️', 'Bruine'],
  55: ['🌦️', 'Bruine dense'],
  61: ['🌧️', 'Pluie faible'],
  63: ['🌧️', 'Pluie'],
  65: ['🌧️', 'Pluie forte'],
  66: ['🌧️', 'Pluie verglaçante'],
  67: ['🌧️', 'Pluie verglaçante forte'],
  71: ['🌨️', 'Neige faible'],
  73: ['🌨️', 'Neige'],
  75: ['❄️', 'Neige forte'],
  77: ['🌨️', 'Grains de neige'],
  80: ['🌦️', 'Averses'],
  81: ['🌧️', 'Averses'],
  82: ['⛈️', 'Fortes averses'],
  85: ['🌨️', 'Averses de neige'],
  86: ['❄️', 'Fortes averses de neige'],
  95: ['⛈️', 'Orage'],
  96: ['⛈️', 'Orage et grêle'],
  99: ['⛈️', 'Orage violent'],
};
export const describeWeather = (code) => WMO[code] || ['🌡️', '—'];

// 'metric' | 'imperial' → unité attendue par l'API Open-Meteo
export const weatherUnit = (units) => (units === 'imperial' ? 'fahrenheit' : 'celsius');

// Clé de cache : la ville ET l'unité, sinon changer d'unité afficherait
// l'ancienne valeur.
const cacheKey = (city, units) => `${city}|${weatherUnit(units)}`;

// Météo en cache si elle est encore fraîche, sinon null.
export function readWeatherCache(city, units) {
  if (!city) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
    if (raw && raw.key === cacheKey(city, units) && Date.now() - raw.at < WEATHER_REFRESH_MS) {
      return raw.data;
    }
  } catch {
    /* cache illisible : on retapera l'API */
  }
  return null;
}

export function writeWeatherCache(city, units, data) {
  try {
    localStorage.setItem(
      WEATHER_CACHE_KEY,
      JSON.stringify({ key: cacheKey(city, units), at: Date.now(), data })
    );
  } catch {
    /* quota : tant pis, on reviendra à l'API */
  }
  // Prévient les autres lecteurs de la même fenêtre (le décor des thèmes
  // météo) : l'événement `storage` ne part que vers les AUTRES fenêtres.
  try {
    globalThis.dispatchEvent?.(new Event(WEATHER_EVENT));
  } catch {
    /* hors navigateur (tests) : personne à prévenir */
  }
}

export const WEATHER_EVENT = 'orbit-weather';

// Dernier relevé connu pour cette ville, QUEL QUE SOIT son âge. Le widget
// veut un relevé frais (readWeatherCache) ; un décor de thème préfère un ciel
// d'hier à pas de ciel du tout, le temps qu'un nouveau relevé arrive.
export function readLastWeather(city, units) {
  if (!city) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
    if (raw && raw.key === cacheKey(city, units) && raw.data) return raw.data;
  } catch {
    /* cache illisible */
  }
  return null;
}

// Relevé frais si le cache le permet, sinon un appel — UN SEUL à la fois
// pour une même ville : le widget de l'en-tête et le décor du thème météo
// démarrent ensemble, ils ne doivent pas doubler la requête.
const inFlight = new Map();
export function loadWeather(city, units, { force = false } = {}) {
  if (!city) return Promise.resolve(null);
  if (!force) {
    const cached = readWeatherCache(city, units);
    if (cached) return Promise.resolve(cached);
  }
  const key = cacheKey(city, units);
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = fetchWeather(city, units)
    .then((payload) => {
      writeWeatherCache(city, units, payload);
      return payload;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

// Va chercher la météo. Lève une erreur si la ville est introuvable ou si
// l'API ne répond rien — l'appelant décide quoi afficher.
export async function fetchWeather(city, units) {
  const unit = weatherUnit(units);
  const geo = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=fr&format=json`
  ).then((r) => r.json());
  const place = geo?.results?.[0];
  if (!place) throw new Error('ville introuvable');
  const w = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto` +
      // Heure par heure sur 48 h (≈ 1 Ko) : le décor des thèmes météo y lit
      // le temps de L'HEURE EN COURS, alors que le relevé n'est renouvelé
      // que toutes les 12 heures (voir conditionsAt dans ambient.js).
      `&hourly=weather_code,is_day&forecast_hours=48` +
      `&temperature_unit=${unit}&wind_speed_unit=${unit === 'fahrenheit' ? 'mph' : 'kmh'}`
  ).then((r) => r.json());
  if (!w?.current) throw new Error('météo indisponible');
  return {
    place: `${place.name}${place.country_code ? `, ${place.country_code}` : ''}`,
    current: w.current,
    daily: w.daily,
    hourly: w.hourly,
    utcOffset: w.utc_offset_seconds,
    windUnit: unit === 'fahrenheit' ? 'mph' : 'km/h',
    tempUnit: unit === 'fahrenheit' ? '°F' : '°C',
  };
}
