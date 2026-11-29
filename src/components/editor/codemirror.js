// ---------------------------------------------------------------------------
// Éditeur de texte d'Orbit, bâti sur CodeMirror 6.
//
// Chargé À LA DEMANDE (import dynamique depuis DocumentEditor) : ni le
// démarrage d'Orbit ni la simple lecture d'un document ne le téléchargent.
// Les langages de programmation sont eux aussi chargés un par un, quand un
// fichier de ce langage est ouvert (@codemirror/language-data).
//
// L'apparence suit le thème d'Orbit par ses variables CSS : un thème importé
// ou du catalogue habille l'éditeur sans rien savoir de lui.
// ---------------------------------------------------------------------------
import { EditorState, Compartment, EditorSelection } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  placeholder as placeholderExt,
  highlightSpecialChars,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  HighlightStyle,
  LanguageDescription,
  foldGutter,
  foldKeymap,
} from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { tags } from '@lezer/highlight';
import {
  BLOCKS,
  continueList,
  insertBlock,
  insertLink,
  setHeading,
  toggleList,
  toggleTask,
  toggleWrap,
} from '../../lib/mdEdit.js';

// --- Apparence ---------------------------------------------------------------

const v = (name, alpha) => (alpha === undefined ? `rgb(var(${name}))` : `rgb(var(${name}) / ${alpha})`);

const orbitTheme = EditorView.theme({
  '&': { height: '100%', color: v('--text-primary'), backgroundColor: 'transparent', fontSize: 'var(--editor-font-size, 15px)' },
  '.cm-scroller': { fontFamily: 'var(--editor-font, inherit)', lineHeight: '1.7', overflow: 'auto' },
  '.cm-content': { padding: '18px 0 40vh', caretColor: v('--accent-primary') },
  '.cm-line': { padding: '0 22px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: v('--accent-primary'), borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
    { backgroundColor: `${v('--accent-primary', 0.28)} !important` },
  '.cm-activeLine': { backgroundColor: v('--text-primary', 0.035) },
  '.cm-gutters': { backgroundColor: 'transparent', color: v('--text-muted', 0.7), border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: v('--text-secondary') },
  '.cm-selectionMatch': { backgroundColor: v('--accent-primary', 0.14) },
  '.cm-matchingBracket': { backgroundColor: v('--accent-primary', 0.2), outline: 'none' },
  '.cm-searchMatch': { backgroundColor: 'rgb(250 204 21 / 0.3)', outline: '1px solid rgb(250 204 21 / 0.5)' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgb(250 204 21 / 0.6)' },
  '.cm-panels': { backgroundColor: v('--bg-elevated'), color: v('--text-primary'), borderColor: v('--border') },
  '.cm-panels-top': { borderBottom: `1px solid ${v('--border')}` },
  '.cm-panel.cm-search': { padding: '8px 12px', fontFamily: 'inherit', fontSize: '13px' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': {
    fontFamily: 'inherit', fontSize: '12px', borderRadius: 'var(--radius-control, 6px)',
  },
  '.cm-textfield': { backgroundColor: v('--bg-secondary'), border: `1px solid ${v('--border')}`, color: v('--text-primary'), padding: '3px 8px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: v('--bg-hover'), border: `1px solid ${v('--border')}`, color: v('--text-primary'), padding: '3px 10px' },
  '.cm-panel.cm-search label': { color: v('--text-secondary') },
  '.cm-tooltip': { backgroundColor: v('--bg-elevated'), border: `1px solid ${v('--border')}`, borderRadius: '10px', overflow: 'hidden', boxShadow: '0 12px 32px -8px rgb(0 0 0 / 0.45)' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '5px 12px !important', lineHeight: '1.4' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: v('--accent-primary', 0.22), color: v('--text-primary') },
  '.cm-completionDetail': { color: v('--text-muted'), fontStyle: 'normal', marginLeft: '10px' },
  '.cm-completionIcon': { display: 'none' },
  '.cm-placeholder': { color: v('--text-muted') },
  '.cm-foldPlaceholder': { backgroundColor: v('--bg-hover'), border: 'none', color: v('--text-muted') },
});

// Coloration : le markdown se lit comme il s'affichera (titres plus grands et
// gras, emphases en italique), et les marques (#, **, >) s'effacent un peu.
const orbitHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.6em', fontWeight: '700', color: v('--text-primary') },
  { tag: tags.heading2, fontSize: '1.35em', fontWeight: '700', color: v('--text-primary') },
  { tag: tags.heading3, fontSize: '1.15em', fontWeight: '650', color: v('--text-primary') },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '650', color: v('--text-primary') },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: v('--text-muted') },
  { tag: [tags.link, tags.url], color: v('--accent-primary'), textDecoration: 'underline', textUnderlineOffset: '3px' },
  { tag: tags.monospace, fontFamily: 'JetBrains Mono, ui-monospace, monospace', fontSize: '0.9em', color: v('--accent-primary') },
  { tag: tags.quote, color: v('--text-secondary'), fontStyle: 'italic' },
  // Marques de syntaxe (#, **, -, >, ```) : présentes mais en retrait, pour
  // que le texte lui-même reste au premier plan.
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: v('--text-muted') },
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.operatorKeyword], color: '#c678dd' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: '#98c379' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#d19a66' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: v('--text-muted'), fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#61afef' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: '#e5c07b' },
  { tag: [tags.propertyName, tags.attributeName], color: '#e06c75' },
  { tag: [tags.tagName, tags.angleBracket], color: '#e06c75' },
  { tag: tags.invalid, color: '#ff5c5c' },
]);

// --- Commandes markdown ------------------------------------------------------

// Applique une commande pure de mdEdit.js à la sélection principale.
export function runCommand(view, fn) {
  const { state } = view;
  const { from, to } = state.selection.main;
  const change = fn(state.doc.toString(), from, to);
  if (!change) return false;
  view.dispatch({
    changes: { from: change.from, to: change.to, insert: change.insert },
    selection: EditorSelection.range(change.selFrom, change.selTo),
    scrollIntoView: true,
    userEvent: 'input.format',
  });
  view.focus();
  return true;
}

export const commands = {
  bold: (view) => runCommand(view, (t, a, b) => toggleWrap(t, a, b, '**', 'gras')),
  italic: (view) => runCommand(view, (t, a, b) => toggleWrap(t, a, b, '*', 'italique')),
  strike: (view) => runCommand(view, (t, a, b) => toggleWrap(t, a, b, '~~', 'barré')),
  code: (view) => runCommand(view, (t, a, b) => toggleWrap(t, a, b, '`', 'code')),
  heading: (level) => (view) => runCommand(view, (t, a, b) => setHeading(t, a, b, level)),
  bullet: (view) => runCommand(view, (t, a, b) => toggleList(t, a, b, 'bullet')),
  number: (view) => runCommand(view, (t, a, b) => toggleList(t, a, b, 'number')),
  task: (view) => runCommand(view, (t, a, b) => toggleList(t, a, b, 'task')),
  quote: (view) => runCommand(view, (t, a, b) => toggleList(t, a, b, 'quote')),
  link: (view) => runCommand(view, (t, a, b) => insertLink(t, a, b)),
  check: (view) => runCommand(view, (t, a) => toggleTask(t, a)),
  table: (view) => runCommand(view, (t, a) => insertBlock(t, a, BLOCKS.table, 2)),
  codeBlock: (view) => runCommand(view, (t, a) => insertBlock(t, a, BLOCKS.code, 4)),
  hr: (view) => runCommand(view, (t, a) => insertBlock(t, a, BLOCKS.hr)),
  math: (view) => runCommand(view, (t, a) => insertBlock(t, a, BLOCKS.math, 3)),
  details: (view) => runCommand(view, (t, a) => insertBlock(t, a, BLOCKS.details, 32)),
  date: (view) => {
    const now = new Date();
    const text = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    view.dispatch(view.state.replaceSelection(text));
    view.focus();
    return true;
  },
  search: (view) => openSearchPanel(view),
};

// Entrée : suite de liste (mdEdit.continueList) avant le comportement normal.
const listEnter = (view) => {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const change = continueList(state.doc.toString(), sel.head);
  if (!change) return false;
  view.dispatch({
    changes: { from: change.from, to: change.to, insert: change.insert },
    selection: EditorSelection.cursor(change.selFrom),
    scrollIntoView: true,
    userEvent: 'input',
  });
  return true;
};

const markdownKeys = [
  { key: 'Enter', run: listEnter },
  { key: 'Mod-b', run: commands.bold },
  { key: 'Mod-i', run: commands.italic },
  { key: 'Mod-Shift-x', run: commands.strike },
  { key: 'Mod-e', run: commands.code },
  { key: 'Mod-k', run: commands.link },
  { key: 'Mod-Enter', run: commands.check },
  { key: 'Mod-1', run: commands.heading(1) },
  { key: 'Mod-2', run: commands.heading(2) },
  { key: 'Mod-3', run: commands.heading(3) },
  { key: 'Mod-Shift-8', run: commands.bullet },
  { key: 'Mod-Shift-7', run: commands.number },
  { key: 'Mod-Shift-9', run: commands.task },
];

// Menu « / » en début de ligne : insérer un bloc sans connaître la syntaxe.
const SLASH = [
  { label: 'Titre 1', detail: '#', run: commands.heading(1) },
  { label: 'Titre 2', detail: '##', run: commands.heading(2) },
  { label: 'Titre 3', detail: '###', run: commands.heading(3) },
  { label: 'Liste à puces', detail: '-', run: commands.bullet },
  { label: 'Liste numérotée', detail: '1.', run: commands.number },
  { label: 'Liste de tâches', detail: '- [ ]', run: commands.task },
  { label: 'Citation', detail: '>', run: commands.quote },
  { label: 'Tableau', detail: '| |', run: commands.table },
  { label: 'Bloc de code', detail: '```', run: commands.codeBlock },
  { label: 'Formule', detail: '$$', run: commands.math },
  { label: 'Section repliable', detail: 'details', run: commands.details },
  { label: 'Séparateur', detail: '---', run: commands.hr },
  { label: 'Date du jour', detail: 'aujourd’hui', run: commands.date },
];

function slashSource(context) {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const m = /^\s*\/([\p{L} ]*)$/u.exec(before);
  if (!m) return null;
  const start = line.from + before.lastIndexOf('/');
  return {
    from: start,
    filter: true,
    options: SLASH.map((item) => ({
      label: item.label,
      detail: item.detail,
      apply: (view, _completion, from, to) => {
        view.dispatch({ changes: { from, to, insert: '' } });
        item.run(view);
      },
    })),
  };
}

// --- Construction ------------------------------------------------------------

// Langage d'un fichier de code, chargé à la demande d'après son nom.
async function codeLanguage(fileName) {
  const desc = LanguageDescription.matchFilename(languages, String(fileName || ''));
  if (!desc) return [];
  try {
    return [await desc.load()];
  } catch {
    return [];
  }
}

// Crée l'éditeur dans `parent`. `mode` : 'markdown' | 'text' | 'code'.
// Rend { view, setWrap, setText, destroy }.
export async function createEditor(parent, { text = '', mode = 'markdown', fileName = '', onChange, onSave, onSaveAs, wrap = true, placeholder = '', spellcheck = true, cursorAtEnd = false } = {}) {
  const wrapCompartment = new Compartment();
  const language =
    mode === 'markdown'
      ? [markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }), autocompletion({ override: [slashSource], icons: false })]
      : mode === 'code'
        ? await codeLanguage(fileName)
        : [];

  const saveKeys = [
    { key: 'Mod-s', preventDefault: true, run: () => (onSave?.(), true) },
    { key: 'Mod-Shift-s', preventDefault: true, run: () => (onSaveAs?.(), true) },
  ];

  const state = EditorState.create({
    doc: text,
    // Note neuve (« # ») : on écrit à la suite, pas devant.
    selection: cursorAtEnd ? EditorSelection.cursor(text.length) : undefined,
    extensions: [
      mode === 'code' ? [lineNumbers(), foldGutter(), highlightActiveLineGutter()] : [],
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      syntaxHighlighting(orbitHighlight),
      orbitTheme,
      language,
      wrapCompartment.of(wrap ? EditorView.lineWrapping : []),
      placeholder ? placeholderExt(placeholder) : [],
      // Correcteur orthographique de Chromium (déjà actif dans Orbit) : utile
      // pour du texte, du bruit pour du code.
      EditorView.contentAttributes.of({ spellcheck: spellcheck && mode !== 'code' ? 'true' : 'false' }),
      keymap.of([
        ...saveKeys,
        ...(mode === 'markdown' ? markdownKeys : []),
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange?.(update.state.doc.toString(), update);
        else if (update.selectionSet) onChange?.(null, update);
      }),
    ],
  });

  const view = new EditorView({ state, parent });
  return {
    view,
    setWrap: (on) => view.dispatch({ effects: wrapCompartment.reconfigure(on ? EditorView.lineWrapping : []) }),
    // Remplace tout le texte (document rechargé depuis le disque) sans
    // l'inscrire dans l'historique d'annulation de l'utilisateur.
    setText: (next) => {
      if (next === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next }, userEvent: 'reload' });
    },
    jumpTo: (pos) => {
      const at = Math.max(0, Math.min(pos, view.state.doc.length));
      view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 24 }) });
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}
