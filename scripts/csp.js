// ---------------------------------------------------------------------------
// Content-Security-Policy de l'interface d'Orbit (index.html, panel.html).
//
// L'interface a accès à tous les canaux internes (fichiers, coffre, réglages) :
// une injection de script y serait bien plus grave que dans une page web. Seul
// le code livré avec Orbit s'y exécute donc.
//
// Posée au BUILD seulement (vite.config.js) : le serveur de développement
// injecte ses propres scripts. Les pages embarquées gardent leur CSP à elles.
//
// Nouvel hôte appelé par `fetch` depuis src/ : l'ajouter à connect-src. Les
// appels faits par le processus principal ne sont pas concernés.
// ---------------------------------------------------------------------------
const LOOPBACK = 'http://127.0.0.1:*'; // modèles et runtime ONNX de l'assistant

export const CSP = Object.entries({
  'default-src': ["'self'"],
  'script-src': ["'self'", "'wasm-unsafe-eval'", 'blob:', LOOPBACK],
  'worker-src': ["'self'", 'blob:'],
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
  // Icônes, fonds et images de documents : adresses choisies par l'utilisateur.
  'img-src': ["'self'", 'file:', 'data:', 'blob:', 'https:', 'http:', 'chrome-extension:'],
  'media-src': ["'self'", 'file:', 'data:', 'blob:', 'https:', 'http:'],
  'connect-src': [
    "'self'", 'data:', 'blob:', LOOPBACK,
    'https://geocoding-api.open-meteo.com',
    'https://api.open-meteo.com',
    'https://open.er-api.com',
  ],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
})
  .map(([name, sources]) => `${name} ${sources.join(' ')}`)
  .join('; ');

export function cspPlugin() {
  return {
    name: 'orbit-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}
