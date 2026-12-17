// ---------------------------------------------------------------------------
// Code de langue court d'une page ou d'un texte — LOGIQUE PURE.
// (Le choix d'une voix selon la langue vit dans src/lib/voiceCatalog.js.)
// ---------------------------------------------------------------------------

// Code de langue normalisé à 2-3 lettres (« en-US » → « en »), ou ''.
export function baseLang(lang) {
  const m = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/i.exec(String(lang || '').trim());
  return m ? m[1].toLowerCase() : '';
}

// ── Langue d'un texte (outil `tts`, `lang: 'auto'`) ─────────────────────────
// Mots-outils fréquents, propres à chaque langue : un mot commun à deux
// langues (« no », « an », « io »…) n'apparaît dans aucune liste.
const FUNCTION_WORDS = {
  fr: 'le la les des une est et dans pour que qui pas sur avec nous vous ce cette mais aussi tout être sont ont je tu il elle ils elles du au aux ou où très bien fait comme leur mon ton son ses mes',
  en: 'the and is are was were of to in that this with for you have has not but they from what which will would there their your can be been it its our my we he she',
  mg: 'ny sy dia ary amin tsy aho ianao isika izahay ianareo izy izay ireo ao eto misy mba satria raha rehefa efa koa ka izao ity ilay azy nefa hoe manao tamin hono androany fotoana tena mandeha',
  es: 'el los las del una es y en para que con por como pero muy está están su sus tiene también nosotros usted ellos esto esta',
  de: 'der die das und ist nicht mit ein eine ich du wir sie auf für von zu den dem auch sind wird haben noch nach',
  it: 'il gli della che è non con per una sono anche questo questa come più loro hanno essere',
  pt: 'os das uma não com para que por como mais mas você também são está isso ele ela eles',
};
const WORD_SETS = Object.fromEntries(Object.entries(FUNCTION_WORDS).map(([l, w]) => [l, new Set(w.split(' '))]));
export const GUESSABLE_LANGS = Object.keys(WORD_SETS);

// Langue la plus probable d'un texte, ou '' si l'on ne sait pas (texte trop
// court, ex aequo, rien de reconnu). `candidates` : limiter le choix à ces
// langues (vide : toutes). LOGIQUE PURE.
export function guessTextLang(text, candidates = []) {
  const words = String(text || '').slice(0, 4000).toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 3) return '';
  const langs = (candidates.length ? candidates.map(baseLang) : GUESSABLE_LANGS).filter((l) => WORD_SETS[l]);
  const scores = langs.map((l) => [l, words.reduce((n, w) => n + (WORD_SETS[l].has(w) ? 1 : 0), 0)]).sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < 2) return '';
  if (second && best[1] - second[1] < Math.max(2, Math.ceil(best[1] * 0.25))) return '';
  return best[0];
}
