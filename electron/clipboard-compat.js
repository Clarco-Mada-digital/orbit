// ---------------------------------------------------------------------------
// Presse-papiers du processus principal, compatible Electron 44+.
//
// Electron 44 a réécrit `clipboard` sur l'API Clipboard du W3C :
//   • `writeImage`, `readImage`, `writeHTML`… n'existent plus ;
//   • `readText()` / `writeText()` renvoient des PROMESSES.
// Le second point est piégeux : `clipboard.readText() === valeur` compare une
// promesse à une chaîne, donc vaut toujours `false` — sans erreur. Le coffre
// ne vidait alors plus jamais un mot de passe copié.
//
// Ce module est le seul endroit qui parle au presse-papiers côté principal :
// tout le reste passe par ces fonctions asynchrones.
// ---------------------------------------------------------------------------
import { clipboard, ClipboardItem } from 'electron';

export async function copyText(text) {
  try {
    await clipboard.writeText(String(text ?? ''));
    return true;
  } catch (err) {
    console.error('[orbit] copie de texte impossible :', err.message);
    return false;
  }
}

// Empreintes des secrets copiés par le coffre (mot de passe, TOTP…) : l'historique
// du presse-papiers les reconnaît et ne les garde JAMAIS. Seule l'empreinte est
// conservée, quelques minutes.
const secretMarks = new Map(); // empreinte → horodatage
const SECRET_MEMORY_MS = 10 * 60 * 1000;

function fingerprint(text) {
  // FNV-1a 32 bits : suffisant pour reconnaître une valeur, inutilisable
  // pour la retrouver.
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${s.length}:${h}`;
}

export function markSecret(text) {
  const now = Date.now();
  for (const [key, at] of secretMarks) if (now - at > SECRET_MEMORY_MS) secretMarks.delete(key);
  secretMarks.set(fingerprint(text), now);
}

export function isMarkedSecret(text) {
  const at = secretMarks.get(fingerprint(text));
  return at != null && Date.now() - at <= SECRET_MEMORY_MS;
}

export async function readText() {
  try {
    return String((await clipboard.readText()) ?? '');
  } catch {
    return '';
  }
}

export async function clear() {
  try {
    await clipboard.clear();
  } catch {
    /* presse-papiers indisponible : rien à effacer */
  }
}

// `image` : une NativeImage (capturePage, createFromDataURL…).
export async function copyImage(image) {
  try {
    if (!image || image.isEmpty()) return false;
    // Electron < 44 : l'ancienne API reste la plus directe.
    if (typeof clipboard.writeImage === 'function') {
      clipboard.writeImage(image);
      return true;
    }
    const blob = new Blob([image.toPNG()], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch (err) {
    console.error('[orbit] copie d’image impossible :', err.message);
    return false;
  }
}
