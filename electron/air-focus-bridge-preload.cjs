// ---------------------------------------------------------------------------
// Pont Air Focus : la page (extension) ↔ Orbit, qui joue le son.
//
// L'extension Air Focus vit dans les pages (content script). Son son, lui,
// mourait avec la page : app mise en veille, rechargée, fermée. Avec ce pont,
// c'est Orbit qui joue (src/lib/airFocusHost.js), avec le même moteur.
//
// Le content script et ce preload sont deux mondes isolés différents ; seul le
// DOM est commun. Messages (détails en CHAÎNES JSON, comme le pont vocal) :
//   page → Orbit : CustomEvent 'orbit:airfocus-out' { op, … }
//   Orbit → page : CustomEvent 'orbit:airfocus-in'  { type, … }
//
// Le site lui-même voit aussi le DOM, donc peut émettre ces événements. D'où :
//   • rien ne passe si l'extension Air Focus n'est pas active (vérifié dans
//     main.js) ;
//   • lancer un Boost ou ouvrir le sélecteur de fichiers exige un geste récent
//     de l'utilisateur dans la page ;
//   • rien de ce qui revient n'est sensible (nom du Boost, minuteur, noms des
//     fichiers choisis pour « Ma musique »).
// ---------------------------------------------------------------------------
const { ipcRenderer } = require('electron');

const OPS = new Set(['hello', 'start', 'stop', 'config', 'beat', 'timer', 'claim', 'pickMusic', 'clearMusic']);
const NEEDS_GESTURE = new Set(['start', 'pickMusic']);
const MAX_DETAIL = 4000;

if (window.top === window.self) {
  const emit = (msg) => {
    try {
      document.documentElement?.dispatchEvent(new CustomEvent('orbit:airfocus-in', { detail: JSON.stringify(msg) }));
    } catch {
      /* page déchargée */
    }
  };

  // Au plus 20 messages par seconde : un curseur qu'on fait glisser en envoie
  // beaucoup, un site qui s'amuse n'ira pas plus loin.
  let windowStart = 0;
  let count = 0;
  const allowRate = () => {
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= 20;
  };

  // Écoute en phase de CAPTURE sur window : elle existe dès le preload (bien
  // avant <html>), et la capture voit aussi les événements qui ne remontent
  // pas (CustomEvent sans `bubbles`).
  window.addEventListener(
    'orbit:airfocus-out',
    (event) => {
      const raw = event.detail;
      if (typeof raw !== 'string' || raw.length > MAX_DETAIL || !allowRate()) return;
      let msg = null;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || !OPS.has(msg.op)) return;
      if (NEEDS_GESTURE.has(msg.op) && !navigator.userActivation?.isActive) {
        if (msg.op === 'start') emit({ type: 'ack', id: String(msg.id || ''), ok: false });
        return;
      }
      ipcRenderer.send('air-focus:page', msg);
    },
    true,
  );

  ipcRenderer.on('orbit:airfocus', (_event, msg) => {
    if (msg && typeof msg === 'object') emit(msg);
  });
}
