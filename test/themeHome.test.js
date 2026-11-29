import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  homeAppsLayout,
  homeBackgroundCss,
  parseHome,
  themeBackgroundApplies,
} from '../src/lib/themeHome.js';
import { SKIN_META } from '../src/lib/themes.js';

// src/lib/themeHome.js : ce qu'un thème peut décrire de la page d'accueil.

test('parseHome : absent → rien, sans erreur', () => {
  assert.deepEqual(parseHome(undefined), { home: null, errors: [] });
});

test('parseHome : disposition et fond valides', () => {
  const { home, errors } = parseHome({
    apps: 'dock',
    background: { colors: ['#0a1626', '#1d4a6e'], angle: 160, spots: [{ color: '#9fd8ff40', x: 0.8, y: 0 }] },
  });
  assert.deepEqual(errors, []);
  assert.equal(home.apps, 'dock');
  assert.equal(home.background.spots.length, 1);
});

test('parseHome : disposition inconnue et clé inconnue refusées, en les nommant', () => {
  const { home, errors } = parseHome({ apps: 'carousel', widgets: true });
  assert.equal(home, null);
  assert.ok(errors.some((e) => e.startsWith('home.apps')));
  assert.ok(errors.some((e) => e.startsWith('home.widgets')));
});

test('parseHome : un fond trop clair pour le texte blanc est refusé, avec son rapport', () => {
  const { errors } = parseHome({ background: { colors: ['#0a1626', '#f5f5f5'] } });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /#f5f5f5.*:1/);
});

test('parseHome : une tache vive passe si elle est assez transparente', () => {
  const bg = (color) => ({ background: { colors: ['#0a0a12', '#141420'], spots: [{ color }] } });
  assert.ok(parseHome(bg('#ffffffff')).errors.length, 'blanc opaque refusé');
  assert.deepEqual(parseHome(bg('#ffd27a33')).errors, []);
});

test('parseHome : rien qui puisse sortir du CSS', () => {
  const { errors } = parseHome({ background: { colors: ['red);background:url(x', '#000000'] } });
  assert.ok(errors.length);
});

test('homeBackgroundCss : taches puis dégradé, positions en pourcentage', () => {
  const css = homeBackgroundCss({
    colors: ['#000000', '#111111'],
    angle: 90,
    spots: [{ color: '#ffffff22', x: 0.2, y: 0.1, size: 0.5 }],
  });
  assert.match(css, /^radial-gradient\(50vmax 35vmax at 20% 10%, #ffffff22, transparent 65%\), linear-gradient\(90deg, #000000 0%, #111111 100%\)$/);
  assert.equal(homeBackgroundCss(null), null);
});

test('homeAppsLayout : le thème décide, Tech garde son orbite, sinon la rangée', () => {
  assert.equal(homeAppsLayout({ skin: 'x', home: { apps: 'tiles' } }), 'tiles');
  assert.equal(homeAppsLayout({ skin: 'tech' }), 'orbit');
  assert.equal(homeAppsLayout({ skin: 'nord', traits: { texture: 'grid' } }), 'orbit');
  assert.equal(homeAppsLayout({ skin: 'orbit' }), 'row');
});

test('themeBackgroundApplies : seulement si l’utilisateur a gardé le fond par défaut', () => {
  const theme = { home: { background: { colors: ['#000000', '#111111'] } } };
  // Réglage absent (installation existante) ou fond par défaut
  assert.equal(themeBackgroundApplies(undefined, theme), true);
  assert.equal(themeBackgroundApplies({ background: 'accent' }, theme), true);
  // Un choix explicite l'emporte
  assert.equal(themeBackgroundApplies({ background: 'ocean' }, theme), false);
  assert.equal(themeBackgroundApplies({ background: 'accent', imageUrl: 'data:x' }, theme), false);
  // Thème sans fond d'accueil
  assert.equal(themeBackgroundApplies({}, { home: { apps: 'dock' } }), false);
});

test('les thèmes livrés qui ont un décor animé sont signalés comme tels', () => {
  const animated = SKIN_META.filter((m) => m.animated).map((m) => m.id).sort();
  assert.deepEqual(animated, ['aurore', 'noel', 'tech']);
});
