// ---------------------------------------------------------------------------
// Historique du presse-papiers (palette Alt+K, préfixe « cb »).
//
// • Désactivé par défaut ; activé, il lit le presse-papiers toutes les 1,5 s
//   (Electron n'émet aucun événement de changement). Lecture de texte seule :
//   une opération de quelques microsecondes.
// • EN MÉMOIRE uniquement : rien n'est écrit sur le disque, tout disparaît à
//   la fermeture d'Orbit ou quand on désactive la fonction.
// • Jamais de secret : ce que le coffre a copié (marqué par markSecret) est
//   ignoré, ainsi que ce qui ressemble à un mot de passe ou à une clé d'API.
// ---------------------------------------------------------------------------
// Les accès au presse-papiers sont INJECTÉS (voir main.js) : le module reste
// testable sans Electron.

const POLL_MS = 1500;
const MAX_ITEMS = 50;
const MAX_LENGTH = 20_000;

// Un « mot » unique, sans espace, mêlant au moins trois familles de
// caractères : très probablement un mot de passe ou un jeton.
export function looksLikeSecret(text) {
  const value = String(text || '').trim();
  if (!value || /\s/.test(value)) return false;
  if (/^(sk|pk|ghp|gho|github_pat|xox[abp]|orbit|AKIA|eyJ)[-_A-Za-z0-9]{12,}/.test(value)) return true;
  if (value.length < 8 || value.length > 128) return false;
  if (/^https?:\/\//i.test(value)) return false;
  const families = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  return families >= 3 && !/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(value);
}

export function createClipboardHistory({ read, write, isSecret = () => false }) {
  let items = []; // [{ id, text, at }] — le plus récent d'abord
  let timer = null;
  let last = null;
  let seq = 0;

  async function poll() {
    const text = await read();
    if (text === last) return;
    last = text;
    const value = String(text || '');
    if (!value.trim() || value.length > MAX_LENGTH) return;
    if (isSecret(value) || looksLikeSecret(value)) return;
    seq += 1;
    items = [{ id: `cb-${seq}`, text: value, at: Date.now() }, ...items.filter((i) => i.text !== value)].slice(0, MAX_ITEMS);
  }

  function setEnabled(on) {
    if (on && !timer) {
      // On ne reprend pas ce qui est DÉJÀ dans le presse-papiers à
      // l'activation : il a pu être copié bien avant, ailleurs.
      read().then((text) => {
        last = text;
      });
      timer = setInterval(() => {
        poll().catch(() => {});
      }, POLL_MS);
      timer.unref?.();
    } else if (!on && timer) {
      clearInterval(timer);
      timer = null;
      items = [];
      last = null;
    }
    return { success: true, enabled: Boolean(timer) };
  }

  return {
    setEnabled,
    poll,
    enabled: () => Boolean(timer),
    list: () => items.map((i) => ({ ...i })),
    clear: () => {
      items = [];
      return { success: true };
    },
    remove: (id) => {
      items = items.filter((i) => i.id !== id);
      return { success: true };
    },
    async copy(id) {
      const item = items.find((i) => i.id === id);
      if (!item) return { success: false, error: 'unknown-item' };
      last = item.text; // ne pas le ré-enregistrer comme une nouvelle copie
      items = [item, ...items.filter((i) => i.id !== id)];
      return { success: await write(item.text) };
    },
  };
}
