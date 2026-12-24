import test from 'node:test';
import assert from 'node:assert/strict';
import { optionalImportAll, missingDepsReason } from './helpers/optional-dep.js';

const loaded = await optionalImportAll([
  'unified', 'remark-parse', 'remark-gfm', 'remark-rehype', 'rehype-raw', 'rehype-sanitize', 'rehype-stringify',
  new URL('../src/lib/markdownDoc.js', import.meta.url).href,
]);
const skip = !loaded && missingDepsReason('unified / remark / rehype');
const [{ unified }, remarkParse, remarkGfm, remarkRehype, rehypeRaw, rehypeSanitize, rehypeStringify] =
  (loaded || Array(8).fill({})).map((m, i) => (i === 0 || i === 7 ? m : m.default));
const { SANITIZE_SCHEMA, countRemoteImages, extractFrontMatter, linkKind, remarkAlerts, resolveAgainst } = loaded?.[7] || {};

// Même chaîne que la visionneuse (sans React) : on vérifie ce qui SURVIT au
// nettoyage.
async function render(md) {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkAlerts)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, SANITIZE_SCHEMA)
    .use(rehypeStringify)
    .process(md);
  return String(file);
}

test('HTML des README : gardé, mais nettoyé', { skip }, async () => {
  const html = await render(`<div align="center">
<img src="assets/logo.png" alt="Logo" width="112">

<kbd>Ctrl</kbd> <sub>légende</sub>
</div>

<details><summary>Linux</summary>

\`\`\`bash
make
\`\`\`
</details>

<script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">x</a><iframe src="https://evil"></iframe>
<p style="color:red" onclick="x()">texte</p>`);
  assert.match(html, /<div align="center">/);
  assert.match(html, /<img src="assets\/logo.png" alt="Logo" width="112">/);
  assert.match(html, /<kbd>Ctrl<\/kbd>/);
  assert.match(html, /<details><summary>Linux<\/summary>/);
  assert.doesNotMatch(html, /<script|onerror|onclick|javascript:|<iframe|style=/);
});

test('alertes GitHub', { skip }, async () => {
  const html = await render('> [!WARNING]\n> Attention au chat.');
  assert.match(html, /<blockquote class="markdown-alert markdown-alert-warning">/);
  assert.doesNotMatch(html, /\[!WARNING\]/);
  assert.match(html, /Attention au chat/);
});

test('en-tête YAML, liens, images distantes', { skip }, () => {
  const fm = extractFrontMatter('---\ntitle: "Guide"\ntags:\n  - a\n  - b\n---\n# Corps');
  assert.deepEqual(fm.data, [['title', 'Guide'], ['tags', 'a, b']]);
  assert.equal(fm.body, '# Corps');
  assert.equal(extractFrontMatter('# Pas d’en-tête').data.length, 0);
  assert.equal(linkKind('#install'), 'anchor');
  assert.equal(linkKind('https://x.io'), 'web');
  assert.equal(linkKind('docs/guide.md'), 'relative');
  assert.equal(linkKind('javascript:alert(1)'), 'blocked');
  assert.equal(linkKind('file:///etc/passwd'), 'blocked');
  assert.equal(resolveAgainst('img/a.png', 'https://x.io/docs/readme.md'), 'https://x.io/docs/img/a.png');
  assert.equal(countRemoteImages('![a](https://x/a.png) <img src="https://x/b.png"> ![c](local.png)'), 2);
});

