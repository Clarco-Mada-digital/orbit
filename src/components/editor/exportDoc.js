// ---------------------------------------------------------------------------
// Export d'un document : HTML autonome, PDF, impression.
//
// On ne réécrit PAS un convertisseur markdown → HTML : on reprend le rendu de
// l'aperçu (MarkdownView), qui est déjà nettoyé (schéma GitHub, aucun HTML
// actif). Il est monté hors écran, on en lit le résultat, on retire ce qui
// n'a de sens qu'à l'écran (boutons « copier », sommaire), et on l'habille
// des règles CSS de l'aperçu en version claire, faite pour le papier.
//
// Chargé à la demande, seulement quand on exporte.
// ---------------------------------------------------------------------------
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

// Couleurs « papier » pour les variables utilisées par l'aperçu.
const PAPER = {
  text: '#1f2328',
  secondary: '#1f2328',
  muted: '#59636e',
  border: '#d1d9e0',
  bg: '#f6f8fa',
  accent: '#0969da',
};
function paperValue(name) {
  if (/accent/.test(name)) return PAPER.accent;
  if (/muted/.test(name)) return PAPER.muted;
  if (/text-secondary/.test(name)) return PAPER.secondary;
  if (/text/.test(name)) return PAPER.text;
  if (/border/.test(name)) return PAPER.border;
  if (/bg|background|surface|elevated/.test(name)) return PAPER.bg;
  return null;
}

// Règles CSS de l'aperçu (et de la coloration du code, des formules) prises
// dans les feuilles déjà chargées : l'export ressemble à ce qu'on voit.
function collectCss() {
  const out = [];
  for (const sheet of [...document.styleSheets]) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of [...rules]) {
      const text = rule.cssText || '';
      if (/orbit-md|hljs|katex/.test(text) && !/@font-face/.test(text)) out.push(text);
    }
  }
  return out.join('\n');
}

function variablesFor(css) {
  const names = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  const root = getComputedStyle(document.documentElement);
  const lines = [];
  for (const name of names) {
    const value = paperValue(name);
    if (value) {
      // Les variables « triplet » d'Orbit (`rgb(var(--x))`) attendent « R G B ».
      const raw = root.getPropertyValue(name).trim();
      lines.push(`${name}: ${/^\d+\s+\d+\s+\d+$/.test(raw) ? hexToTriplet(value) : value};`);
    } else {
      const raw = root.getPropertyValue(name).trim();
      if (raw) lines.push(`${name}: ${raw};`);
    }
  }
  return `:root { ${lines.join(' ')} }`;
}

const hexToTriplet = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Rend le markdown avec le composant de l'aperçu et renvoie le HTML du corps.
async function renderBody(text, doc) {
  const { default: MarkdownView } = await import('../docviewer/MarkdownView');
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;visibility:hidden;';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(MarkdownView, { text, doc: doc || {}, showToc: false })));
    // Coloration du code et formules : posées après le premier rendu.
    await new Promise((r) => setTimeout(r, 120));
    const body = host.querySelector('.orbit-md') || host;
    const clone = body.cloneNode(true);
    clone.querySelectorAll('button, [data-export-skip], [aria-hidden="true"].orbit-md-toc').forEach((el) => el.remove());
    return clone.outerHTML;
  } finally {
    root.unmount();
    host.remove();
  }
}

// Document HTML complet, autonome (aucune ressource externe).
export async function toHtml({ text, kind, title, doc }) {
  const body =
    kind === 'markdown'
      ? await renderBody(text, doc)
      : `<pre class="orbit-plain">${escapeHtml(text)}</pre>`;
  const css = collectCss();
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Orbit">
<title>${escapeHtml(title || 'Document')}</title>
<style>
${variablesFor(css)}
html { background: #fff; }
body { margin: 0 auto; max-width: 820px; padding: 48px 40px; color: ${PAPER.text};
  font-family: Inter, -apple-system, "Segoe UI", Roboto, sans-serif; }
.orbit-md { color: ${PAPER.text}; }
.orbit-plain { white-space: pre-wrap; font: 13px/1.6 "JetBrains Mono", ui-monospace, monospace; }
${css}
@media print { body { padding: 0; } a { color: inherit; } pre, table, img { break-inside: avoid; } }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

// Télécharge un texte comme fichier (export .md/.txt/.html sans boîte de
// dialogue d'Orbit : le navigateur intégré l'enregistre dans Téléchargements).
export function download(name, content, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Texte brut d'un document markdown : ce qu'on lit, sans la syntaxe.
export function toPlainText(markdown) {
  return String(markdown || '')
    .replace(/^```[^\n]*\n([\s\S]*?)```/gm, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*+]\s+\[([ xX])\]\s+/gm, (_, c) => (c === ' ' ? '☐ ' : '☑ '))
    .replace(/^\s*[-*+]\s+/gm, '• ');
}
