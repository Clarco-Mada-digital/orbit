import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_WAIT_MS, FREE_ATTEMPTS, MAX_WAIT_MS, noteFailure, remainingMs, waitFor } from '../electron/pin-throttle.js';

test('les premiers essais sont libres', () => {
  assert.equal(remainingMs(undefined), 0);
  let entry;
  for (let i = 1; i < FREE_ATTEMPTS; i += 1) entry = noteFailure(entry, 1000);
  assert.equal(remainingMs(entry, 1000), 0);
});

test('puis l’attente double, avec un plafond', () => {
  assert.equal(waitFor(FREE_ATTEMPTS), FIRST_WAIT_MS);
  assert.equal(waitFor(FREE_ATTEMPTS + 1), FIRST_WAIT_MS * 2);
  assert.equal(waitFor(10_000), MAX_WAIT_MS);
});

test('l’attente s’écoule, et une horloge reculée ne la rallonge pas', () => {
  const entry = { fails: FREE_ATTEMPTS, at: 1_000_000 };
  assert.equal(remainingMs(entry, 1_000_000), FIRST_WAIT_MS);
  assert.equal(remainingMs(entry, 1_000_000 + FIRST_WAIT_MS), 0);
  assert.equal(remainingMs(entry, 0), FIRST_WAIT_MS);
});
