// ---------------------------------------------------------------------------
// Lecture à voix haute d'une note — LOGIQUE PURE (testée par node --test).
// La voix est celle d'Orbit (outil `tts`) ; `lang: 'auto'` lui demande de
// reconnaître la langue de la note (Orbit 1.28.0 et plus — avant : la voix
// choisie dans Orbit).
// ---------------------------------------------------------------------------

// Markdown → texte à dire : sans code, adresses, balises ni ponctuation de mise
// en forme. Le texte brut (.txt) passe aussi par ici, sans dommage.
export function speakableText(source) {
  return String(source || '')
    .replace(/^```[^\n]*\n[\s\S]*?(?:\n```|(?![\s\S]))/gm, ' ')
    .replace(/<[^>\n]{1,200}>/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>+|[-*+]\s+\[[ xX]\]|[-*+]|\d{1,3}[.)])\s+/gm, '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, ' ')
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, ' ')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)[*_](\S[^*_\n]*?)[*_](?=\s|[.,;:!?]|$)/g, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Morceaux d'au plus `max` caractères (l'outil `tts` en lit 5000), coupés
// entre deux paragraphes, sinon entre deux phrases, sinon entre deux mots.
export function speechChunks(text, max = 4500) {
  const out = [];
  let rest = String(text || '').trim();
  while (rest.length > max) {
    const part = rest.slice(0, max);
    let cut = part.lastIndexOf('\n\n');
    if (cut < max / 3) cut = Math.max(part.lastIndexOf('. '), part.lastIndexOf('! '), part.lastIndexOf('? '), part.lastIndexOf('\n')) + 1;
    if (cut < max / 3) cut = part.lastIndexOf(' ');
    if (cut < max / 3) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}
