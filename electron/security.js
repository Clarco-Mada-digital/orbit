// ---------------------------------------------------------------------------
// Verrouillage d'Orbit — code de déverrouillage global + par profil
//
// Objectif : quiconque ouvre Orbit ne doit PAS accéder d'emblée à tous les
// comptes connectés. On protège par un code (PIN/passphrase) :
//   • verrou global : demandé au lancement ;
//   • verrou par profil : un profil « perso » reste masqué tant qu'on n'a pas
//     saisi son code.
//
// Sécurité :
//   • le code n'est JAMAIS stocké : on garde une empreinte scrypt (sel aléatoire
//     + coût élevé) et on compare en temps constant ;
//   • le fichier security.json est en plus CHIFFRÉ au repos via le trousseau de
//     l'OS (safeStorage) quand c'est disponible → un code à 4 chiffres n'est pas
//     cassable hors-ligne même si le fichier fuite ;
//   • tout vit dans le process principal : le renderer ne voit jamais les
//     empreintes, seulement « déverrouillé ou non ».
// ---------------------------------------------------------------------------
import * as secureStore from './secure-store.js';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { noteFailure, remainingMs } from './pin-throttle.js';

let configFile = null;

// { appLock: { salt, hash } | null, profileLocks: { [profileId]: { salt, hash } } }
// attempts : essais ratés par verrou (voir pin-throttle.js)
let data = { appLock: null, profileLocks: {}, attempts: {} };

// État de déverrouillage de la SESSION en cours (réinitialisé à chaque
// lancement d'Orbit) — jamais persisté.
const unlocked = { app: false, profiles: new Set() };

// scrypt : dérivation lente (résiste au brute-force d'un PIN court)
function derive(pin, saltHex) {
  return crypto
    .scryptSync(String(pin), Buffer.from(saltHex, 'hex'), 32, { N: 16384, r: 8, p: 1 })
    .toString('hex');
}

function makeEntry(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: derive(pin, salt) };
}

function verifyEntry(entry, pin) {
  if (!entry || !entry.salt || !entry.hash) return false;
  try {
    const h = derive(pin, entry.salt);
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(entry.hash, 'hex'));
  } catch {
    return false;
  }
}

// Vérifie un code en comptant les échecs. `target` : 'app' ou l'id d'un profil.
// Renvoie null si le code est bon, sinon la réponse d'échec à transmettre.
function checkPin(target, entry, pin) {
  const key = target === 'app' ? 'app' : `profile:${target}`;
  const refuse = () => {
    const wait = Math.ceil(remainingMs(data.attempts[key]) / 1000);
    return wait > 0
      ? { success: false, error: `Trop d’essais. Réessayez dans ${wait} s.`, retryAfter: wait }
      : { success: false, error: 'Code incorrect' };
  };
  if (remainingMs(data.attempts[key]) > 0) return refuse();
  // Champ laissé vide : ce n'est pas un essai.
  if (!pin) return refuse();
  if (verifyEntry(entry, pin)) {
    if (data.attempts[key]) {
      delete data.attempts[key];
      persist();
    }
    return null;
  }
  data.attempts[key] = noteFailure(data.attempts[key]);
  persist();
  return refuse();
}

// Écritures en FILE : le chiffrement est asynchrone, deux changements
// rapprochés ne doivent jamais s'écrire dans le désordre. La mémoire (`data`)
// fait foi ; le fichier la suit.
let writeChain = Promise.resolve();
function persist() {
  if (!configFile) return writeChain;
  const json = JSON.stringify(data);
  const file = configFile;
  writeChain = writeChain
    .then(async () => {
      if (await secureStore.isAvailable()) fs.writeFileSync(file, await secureStore.encrypt(json));
      else fs.writeFileSync(file, json, 'utf8');
    })
    .catch((err) => console.error('[security] sauvegarde échouée:', err.message));
  return writeChain;
}

async function load() {
  try {
    const buf = fs.readFileSync(configFile);
    // Ancien fichier en clair (ou safeStorage indisponible) : JSON direct
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      // Sinon : blob chiffré par le trousseau du système
      if (await secureStore.isAvailable()) {
        return JSON.parse(await secureStore.decrypt(buf));
      }
    }
  } catch {
    /* pas de fichier : configuration vierge */
  }
  return { appLock: null, profileLocks: {} };
}

// À ATTENDRE avant d'ouvrir la fenêtre : sans la configuration, Orbit ne
// saurait pas qu'il doit démarrer verrouillé.
export async function init(userDataPath) {
  configFile = path.join(userDataPath, 'security.json');
  data = await load();
  if (!data || typeof data !== 'object') data = { appLock: null, profileLocks: {} };
  if (!data.profileLocks) data.profileLocks = {};
  if (!data.attempts || typeof data.attempts !== 'object') data.attempts = {};
  // Au lancement : « déverrouillé » d'emblée seulement s'il n'y a pas de verrou.
  unlocked.app = !data.appLock;
}

export function getState() {
  return {
    appLockEnabled: Boolean(data.appLock),
    appUnlocked: unlocked.app,
    lockedProfileIds: Object.keys(data.profileLocks),
    unlockedProfileIds: [...unlocked.profiles],
  };
}

// --- Verrou global ---------------------------------------------------------
export function setAppLock(pin) {
  if (!pin || String(pin).length < 4) {
    return { success: false, error: 'Code trop court (4 caractères minimum)' };
  }
  // Changer un code exige d'être déverrouillé : sinon le remplacer suffirait
  // à contourner l'écran de verrouillage.
  if (data.appLock && !unlocked.app) return { success: false, error: 'Déverrouillez d’abord Orbit' };
  data.appLock = makeEntry(pin);
  unlocked.app = true; // définir un code déverrouille la session courante
  persist();
  return { success: true };
}

export function removeAppLock(currentPin) {
  const refused = checkPin('app', data.appLock, currentPin);
  if (refused) return refused;
  data.appLock = null;
  unlocked.app = true;
  persist();
  return { success: true };
}

export function unlockApp(pin) {
  if (!data.appLock) {
    unlocked.app = true;
    return { success: true };
  }
  const refused = checkPin('app', data.appLock, pin);
  if (refused) return refused;
  unlocked.app = true;
  return { success: true };
}

export function lockApp() {
  if (data.appLock) unlocked.app = false;
  return { success: true };
}

// Vérifie le code d'Orbit sans changer l'état (actions sensibles : supprimer
// un coffre dont on a oublié le mot de passe). Sans code défini : null.
export function checkAppPin(pin) {
  if (!data.appLock) return null;
  return checkPin('app', data.appLock, pin) === null;
}

// --- Verrou par profil -----------------------------------------------------
export function setProfileLock(profileId, pin) {
  if (!profileId) return { success: false, error: 'Profil introuvable' };
  if (!pin || String(pin).length < 4) {
    return { success: false, error: 'Code trop court (4 caractères minimum)' };
  }
  if (data.profileLocks[profileId] && !unlocked.profiles.has(profileId)) {
    return { success: false, error: 'Déverrouillez d’abord ce profil' };
  }
  data.profileLocks[profileId] = makeEntry(pin);
  unlocked.profiles.add(profileId);
  persist();
  return { success: true };
}

export function removeProfileLock(profileId, currentPin) {
  const refused = checkPin(profileId, data.profileLocks[profileId], currentPin);
  if (refused) return refused;
  delete data.profileLocks[profileId];
  unlocked.profiles.add(profileId);
  persist();
  return { success: true };
}

export function unlockProfile(profileId, pin) {
  if (!data.profileLocks[profileId]) {
    unlocked.profiles.add(profileId);
    return { success: true };
  }
  const refused = checkPin(profileId, data.profileLocks[profileId], pin);
  if (refused) return refused;
  unlocked.profiles.add(profileId);
  return { success: true };
}

export function lockProfile(profileId) {
  unlocked.profiles.delete(profileId);
  return { success: true };
}

// Mode panique : referme d'un coup tous les profils protégés par un code.
// Renvoie le nombre de profils effectivement refermés.
export function lockAllProfiles() {
  let count = 0;
  for (const id of Object.keys(data.profileLocks)) {
    if (unlocked.profiles.delete(id)) count += 1;
  }
  return count;
}

// Un verrou (Orbit ou profil) sera-t-il demandé au retour ?
export function hasPendingLock() {
  if (data.appLock && !unlocked.app) return true;
  return Object.keys(data.profileLocks).some((id) => !unlocked.profiles.has(id));
}

// Nettoyage si un profil est supprimé
export function dropProfile(profileId) {
  delete data.profileLocks[profileId];
  unlocked.profiles.delete(profileId);
  persist();
  return { success: true };
}
