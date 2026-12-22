import test from 'node:test';
import assert from 'node:assert/strict';

// Onda parle à Air Focus par l'outil générique `focus` d'Orbit. Si Air Focus
// n'est pas installé (ou si l'outil échoue), Onda doit continuer sans erreur.
test('un outil absent ou en échec ne fait jamais lever Onda', async () => {
  globalThis.orbit = {
    call: async (cap) => {
      if (cap === 'focus') throw new Error('aucun fournisseur');
      return null;
    },
    on: () => () => {},
  };
  const { call } = await import('../electron/extensions/onda/host.js');
  const res = await call('focus', 'state');
  assert.equal(res.ok, false);
  const empty = await call('files', 'list');
  assert.equal(empty.ok, false);
  delete globalThis.orbit;
});
