// Kit pour créateurs d'extensions, en ligne de commande :
//   npm run extension -- create "Mon extension" [--app] [--dir=dossier]
//   npm run extension -- check <dossier>
import path from 'node:path';
import { checkExtension, createExtension } from '../electron/extension-kit.js';

const args = process.argv.slice(2);
const [command, target] = args.filter((a) => !a.startsWith('--'));
const usage = () => {
  console.error('Usage : npm run extension -- create "Mon extension" [--app] [--dir=dossier]\n        npm run extension -- check <dossier>');
  process.exit(2);
};
if (!target) usage();

function check(dir) {
  const { ok, errors, warnings } = checkExtension(path.resolve(dir));
  errors.forEach((e) => console.error(`✗ ${e}`));
  warnings.forEach((w) => console.warn(`! ${w}`));
  if (ok) console.log('✓ Aucune erreur.');
  else process.exitCode = 1;
}

if (command === 'create') {
  const parent = args.find((a) => a.startsWith('--dir='))?.slice(6) || '.';
  try {
    const dir = createExtension(path.resolve(parent), { name: target, kind: args.includes('--app') ? 'app' : 'page' });
    console.log(`✓ Créée dans ${dir}`);
    check(dir);
    console.log('Dans Orbit : Réglages → Extensions → Depuis un dossier… puis cochez « Recharger à chaque modification ».');
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exitCode = 1;
  }
} else if (command === 'check') check(target);
else usage();
