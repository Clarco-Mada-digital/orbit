// ---------------------------------------------------------------------------
// Commandes d'édition markdown — LOGIQUE PURE, sans éditeur ni DOM.
//
// Chaque commande reçoit le texte et la sélection, et rend la MODIFICATION à
// appliquer : { from, to, insert, selFrom, selTo }. L'éditeur
// (components/editor/codemirror.js) n'a plus qu'à l'appliquer en une seule
// transaction — donc annulable d'un seul Ctrl+Z.
//
// Pourquoi à part : « mettre en gras » paraît trivial, mais les cas qui
// fâchent sont nombreux (sélection vide, déjà en gras, sélection qui déborde
// sur plusieurs lignes, liste numérotée à renuméroter). Ils se vérifient dans
// un test, pas en relisant du code d'interface. Testé par test/mdEdit.test.js.
// ---------------------------------------------------------------------------

const lineStart = (text, pos) => text.lastIndexOf('\n', pos - 1) + 1;
const lineEnd = (text, pos) => {
  const i = text.indexOf('\n', pos);
  return i === -1 ? text.length : i;
};

// Gras, italique, barré, code : entoure la sélection, ou la libère si elle
// l'est déjà. Sans sélection, on entoure le MOT sous le curseur ; sans mot,
// on pose les marques et le curseur entre les deux.
export function toggleWrap(text, from, to, mark, placeholder = '') {
  if (from === to) {
    const word = wordAt(text, from);
    if (word) [from, to] = word;
  }
  const before = text.slice(from - mark.length, from);
  const after = text.slice(to, to + mark.length);
  if (before === mark && after === mark) {
    return {
      from: from - mark.length,
      to: to + mark.length,
      insert: text.slice(from, to),
      selFrom: from - mark.length,
      selTo: to - mark.length,
    };
  }
  const inner = text.slice(from, to);
  if (inner.length >= mark.length * 2 && inner.startsWith(mark) && inner.endsWith(mark)) {
    const unwrapped = inner.slice(mark.length, inner.length - mark.length);
    return { from, to, insert: unwrapped, selFrom: from, selTo: from + unwrapped.length };
  }
  const body = inner || placeholder;
  return {
    from,
    to,
    insert: `${mark}${body}${mark}`,
    selFrom: from + mark.length,
    selTo: from + mark.length + body.length,
  };
}

function wordAt(text, pos) {
  const isWord = (c) => /[\p{L}\p{N}_'-]/u.test(c || '');
  if (!isWord(text[pos]) && !isWord(text[pos - 1])) return null;
  let a = pos;
  let b = pos;
  while (a > 0 && isWord(text[a - 1])) a -= 1;
  while (b < text.length && isWord(text[b])) b += 1;
  return a === b ? null : [a, b];
}

// Préfixes de ligne reconnus, du plus spécifique au plus général. Changer de
// liste (puces → tâches) REMPLACE le préfixe au lieu de l'empiler.
const LINE_PREFIX = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

function mapLines(text, from, to, fn) {
  const start = lineStart(text, from);
  const end = lineEnd(text, Math.max(from, to - (to > from && text[to - 1] === '\n' ? 1 : 0)));
  const lines = text.slice(start, end).split('\n');
  const out = lines.map(fn);
  const insert = out.join('\n');
  return { from: start, to: end, insert, selFrom: start, selTo: start + insert.length };
}

// Titre : « ## » sur la ligne, ou retiré s'il y était déjà à ce niveau.
export function setHeading(text, from, to, level) {
  return mapLines(text, from, to, (line) => {
    const m = LINE_PREFIX.exec(line);
    const rest = line.slice(m[0].length);
    const current = /^#{1,6}\s+$/.test(m[2] || '') ? m[2].trim().length : 0;
    if (current === level) return `${m[1]}${rest}`;
    return `${m[1]}${'#'.repeat(level)} ${rest}`;
  });
}

// Listes et citation. `kind` : 'bullet' | 'number' | 'task' | 'quote'.
// Toutes les lignes ont déjà ce préfixe → on le retire (bascule).
export function toggleList(text, from, to, kind) {
  const lines = text.slice(lineStart(text, from), lineEnd(text, to)).split('\n');
  const has = (line) => {
    const p = LINE_PREFIX.exec(line)[2] || '';
    if (kind === 'task') return /^[-*+]\s+\[[ xX]\]\s+$/.test(p);
    if (kind === 'bullet') return /^[-*+]\s+$/.test(p);
    if (kind === 'number') return /^\d+[.)]\s+$/.test(p);
    return /^>\s?$/.test(p);
  };
  const all = lines.filter((l) => l.trim()).every(has);
  let n = 0;
  return mapLines(text, from, to, (line) => {
    const m = LINE_PREFIX.exec(line);
    const rest = line.slice(m[0].length);
    if (all) return `${m[1]}${rest}`;
    if (!line.trim() && lines.length > 1) return line;
    n += 1;
    const prefix = { bullet: '- ', number: `${n}. `, task: '- [ ] ', quote: '> ' }[kind];
    return `${m[1]}${prefix}${rest}`;
  });
}

// Coche / décoche la tâche de la ligne du curseur (Ctrl+Entrée).
export function toggleTask(text, pos) {
  const start = lineStart(text, pos);
  const end = lineEnd(text, pos);
  const line = text.slice(start, end);
  const m = /^(\s*[-*+]\s+\[)([ xX])(\])/.exec(line);
  if (!m) return null;
  const at = start + m[1].length;
  return { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ', selFrom: pos, selTo: pos };
}

// Lien : la sélection devient le texte du lien ; une URL sélectionnée devient
// l'adresse. Le curseur se pose là où il reste à écrire.
export function insertLink(text, from, to) {
  const sel = text.slice(from, to);
  if (/^https?:\/\/\S+$/.test(sel)) {
    const insert = `[texte](${sel})`;
    return { from, to, insert, selFrom: from + 1, selTo: from + 6 };
  }
  const label = sel || 'texte';
  const insert = `[${label}](https://)`;
  const urlAt = from + label.length + 3;
  return { from, to, insert, selFrom: urlAt, selTo: urlAt + 8 };
}

// Blocs insérés sur leur propre ligne (tableau, code, séparateur…), avec une
// ligne vide avant et après si besoin : sinon le markdown les colle au
// paragraphe voisin et ils ne s'affichent pas.
export function insertBlock(text, pos, block, cursorOffset = block.length) {
  const start = lineStart(text, pos);
  const end = lineEnd(text, pos);
  const lineEmpty = !text.slice(start, end).trim();
  const at = lineEmpty ? start : end;
  const before = at === 0 || (lineEmpty && (start === 0 || text[start - 2] === '\n')) ? '' : lineEmpty ? '\n' : '\n\n';
  const after = text.slice(at).startsWith('\n\n') || at >= text.length ? '\n' : '\n\n';
  const insert = `${before}${block}${after}`;
  const cursor = at + before.length + cursorOffset;
  return { from: at, to: lineEmpty ? end : at, insert, selFrom: cursor, selTo: cursor };
}

export const BLOCKS = {
  table: '| Colonne 1 | Colonne 2 | Colonne 3 |\n| --- | --- | --- |\n|  |  |  |',
  code: '```\n\n```',
  hr: '---',
  math: '$$\n\n$$',
  details: '<details>\n<summary>Titre</summary>\n\n\n</details>',
};

// Suite d'une liste à l'Entrée : « - » appelle « - », « 3. » appelle « 4. »,
// « - [x] » appelle « - [ ] ». Sur un élément VIDE, l'Entrée termine la
// liste (comme dans tous les traitements de texte). Rend null si la ligne
// n'est pas un élément de liste ou de citation.
export function continueList(text, pos) {
  const start = lineStart(text, pos);
  const line = text.slice(start, pos);
  const m = /^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)([.)])\s+|>\s?)(.*)$/.exec(line);
  if (!m) return null;
  const [, indent, marker, num, punct, content] = m;
  if (!content.trim() && pos === lineEnd(text, pos)) {
    return { from: start, to: pos, insert: '', selFrom: start, selTo: start };
  }
  let next = marker;
  if (num) next = `${Number(num) + 1}${punct} `;
  else if (/\[[ xX]\]/.test(marker)) next = marker.replace(/\[[ xX]\]/, '[ ]');
  const insert = `\n${indent}${next}`;
  return { from: pos, to: pos, insert, selFrom: pos + insert.length, selTo: pos + insert.length };
}

// Plan du document : les titres, avec leur position (pour y sauter) et leur
// niveau. Les « # » d'un bloc de code ne sont pas des titres.
export function outline(text) {
  const items = [];
  let inFence = false;
  let pos = 0;
  for (const line of String(text).split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) items.push({ level: m[1].length, title: m[2], pos });
    pos += line.length + 1;
  }
  return items;
}

// Statistiques affichées sous l'éditeur. Lecture à 230 mots par minute, la
// moyenne d'un adulte en français ; « < 1 min » plutôt que « 0 min ».
export function writingStats(text) {
  const s = String(text || '');
  const words = (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  return {
    words,
    chars: s.length,
    charsNoSpaces: s.replace(/\s/g, '').length,
    lines: s ? s.split('\n').length : 0,
    paragraphs: s.split(/\n\s*\n/).filter((p) => p.trim()).length,
    readingMinutes: words ? Math.max(1, Math.round(words / 230)) : 0,
  };
}

// Nom de fichier proposé pour un document : son premier titre, sinon le
// début du texte, sinon « Sans titre ».
export function suggestedName(text, kind = 'markdown') {
  const ext = kind === 'text' ? '.txt' : '.md';
  const first = outline(text)[0]?.title || String(text || '').trim().split('\n')[0] || '';
  const base = first
    .replace(/[\\/:*?"<>|#`*_[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${base || 'Sans titre'}${ext}`;
}
