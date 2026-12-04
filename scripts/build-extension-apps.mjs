#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Construit les apps d'extension écrites en React (extension-apps/<nom>/) dans
// le dossier de leur extension (electron/extensions/<nom>/app/).
//
// Pourquoi : une app d'extension porte TOUT son code dans son ZIP (voir
// docs/guide-extensions.md §5). Notes, Base de données, API et Téléphone sont
// des interfaces React riches ; plutôt que de les réécrire, on les construit
// avec Vite — mêmes composants, même Tailwind, même thème qu'Orbit — et le
// résultat (HTML + JS + CSS statiques) part dans l'extension.
//
// Usage :
//   node scripts/build-extension-apps.mjs          (toutes)
//   node scripts/build-extension-apps.mjs notes    (une seule)
//
// Le résultat est versionné (electron/extensions/<nom>/app/) : l'export des
// ZIP et sa vérification (`--check`) n'ont pas besoin de reconstruire.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'extension-apps');

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const names = (wanted.length ? wanted : fs.readdirSync(SRC)).filter(
  (n) => n !== 'shared' && fs.existsSync(path.join(SRC, n, 'index.html')),
);

for (const name of names) {
  const outDir = path.join(ROOT, 'electron', 'extensions', name, 'app');
  if (!fs.existsSync(path.join(ROOT, 'electron', 'extensions', name, 'manifest.json'))) {
    console.error(`✗ ${name} : electron/extensions/${name}/manifest.json introuvable`);
    process.exitCode = 1;
    continue;
  }
  await build({
    configFile: false,
    root: path.join(SRC, name),
    base: './',
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': path.join(ROOT, 'src') } },
    define: { 'import.meta.env.ORBIT_EXTENSION_APP': JSON.stringify(name) },
    build: {
      outDir,
      emptyOutDir: true,
      // Noms stables : un ZIP reconstruit sans changement reste identique.
      rollupOptions: {
        // Une app peut avoir plusieurs pages (surface flottante : overlay.html).
        input: Object.fromEntries(
          ['index', 'overlay'].filter((p) => fs.existsSync(path.join(SRC, name, `${p}.html`))).map((p) => [p, path.join(SRC, name, `${p}.html`)]),
        ),
        output: {
          entryFileNames: 'assets/[name].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
      chunkSizeWarningLimit: 4000,
      sourcemap: false,
    },
  });
  const size = fs.readdirSync(path.join(outDir, 'assets')).reduce((s, f) => s + fs.statSync(path.join(outDir, 'assets', f)).size, 0);
  console.log(`✔ ${name} → electron/extensions/${name}/app (${Math.round(size / 1024)} Ko)`);
}
