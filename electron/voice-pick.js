// ---------------------------------------------------------------------------
// Code de langue court d'une page ou d'un texte — LOGIQUE PURE.
// (Le choix d'une voix selon la langue vit dans src/lib/voiceCatalog.js.)
// ---------------------------------------------------------------------------

// Code de langue normalisé à 2-3 lettres (« en-US » → « en »), ou ''.
export function baseLang(lang) {
  const m = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/i.exec(String(lang || '').trim());
  return m ? m[1].toLowerCase() : '';
}
