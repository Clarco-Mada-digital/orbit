import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripFramingHeaders } from '../electron/frame-headers.js';

test('seul ce qui interdit l’encadrement est retiré', () => {
  const headers = {
    'X-Frame-Options': ['DENY'],
    'Content-Security-Policy': ["script-src 'self'; frame-ancestors 'none'; img-src *", "frame-ancestors 'self'"],
    'content-security-policy-report-only': ["frame-ancestors 'none'"],
    'Content-Type': ['text/html'],
  };
  stripFramingHeaders(headers);
  assert.deepEqual(headers, {
    'Content-Security-Policy': ["script-src 'self'; img-src *"],
    'Content-Type': ['text/html'],
  });
});
