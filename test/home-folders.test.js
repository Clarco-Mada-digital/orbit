import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHomeFolderStore } from '../electron/home-folders.js';

const twelveHours = 12 * 60 * 60 * 1000;
const interval = { order: 'sequence', rotateMinutes: 720 };
const image = (name) => `data:image/png;base64,${Buffer.from(name).toString('base64')}`;

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-home-folders-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const images = path.join(root, 'photos');
  const settings = path.join(root, 'settings');
  await fs.mkdir(images);
  await fs.mkdir(settings);
  await Promise.all(['1.png', '2.png', '10.png'].map((name) => fs.writeFile(path.join(images, name), name)));
  return { images, settings };
}

test('la même image reste affichée jusqu’à l’échéance, y compris après redémarrage', async (t) => {
  const { images, settings } = await fixture(t);
  await fs.writeFile(path.join(settings, 'folders.json'), JSON.stringify({ work: images }));
  let now = 1_000_000;
  const clock = () => now;
  const store = createHomeFolderStore(settings, clock);
  assert.equal((await store.getFolder('work')).folderPath, images);
  const first = await store.getImage('work', interval);
  assert.equal(first.imageUrl, image('1.png'));

  now = first.nextAt - 1;
  assert.deepEqual(await store.getImage('work', interval), first);
  const restarted = createHomeFolderStore(settings, clock);
  assert.deepEqual(await restarted.getImage('work', interval), first);

  now += 1;
  const simultaneous = await Promise.all([
    restarted.getImage('work', interval),
    restarted.getImage('work', interval),
  ]);
  assert.deepEqual(simultaneous, Array(2).fill({
    success: true, imageUrl: image('2.png'), nextAt: now + twelveHours,
  }));

  now += twelveHours * 3;
  assert.equal((await restarted.getImage('work', interval)).imageUrl, image('10.png'));
});

test('le changement à l’ouverture est explicite et chaque profil garde sa rotation', async (t) => {
  const { images, settings } = await fixture(t);
  const store = createHomeFolderStore(settings);
  await Promise.all([store.setFolder('work', images), store.setFolder('personal', images)]);
  assert.equal((await store.getImage('work', interval)).imageUrl, image('1.png'));
  assert.equal((await store.getImage('personal', interval)).imageUrl, image('1.png'));
  const next = await store.getImage('work', { ...interval, rotateOnOpen: true });
  assert.equal(next.imageUrl, image('2.png'));
  assert.deepEqual(await store.getImage('work', interval), next);
  assert.equal((await store.getImage('personal', interval)).imageUrl, image('1.png'));
});

test('un dossier changé ou une image supprimée ne bloque pas l’accueil', async (t) => {
  const { images, settings } = await fixture(t);
  const store = createHomeFolderStore(settings);
  const other = path.join(settings, 'other');
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, 'new.png'), 'new.png');
  assert.equal((await store.setFolder('work', images)).success, true);
  assert.equal((await store.getImage('work', interval)).imageUrl, image('1.png'));
  await fs.unlink(path.join(images, '1.png'));
  assert.equal((await store.getImage('work', interval)).imageUrl, image('2.png'));
  assert.equal((await store.setFolder('work', other)).success, true);
  assert.equal((await store.getImage('work', interval)).imageUrl, image('new.png'));
});
