import test from 'node:test';
import assert from 'node:assert/strict';
import { isAv1Type } from '../src/lib/av1Codec.js';

test('isAv1Type : reconnaît l’AV1 sous toutes ses écritures', () => {
  assert.equal(isAv1Type('video/mp4; codecs="av01.0.08M.08"'), true);
  assert.equal(isAv1Type('video/webm; codecs="av01.0.05M.08, opus"'), true);
  assert.equal(isAv1Type('VIDEO/MP4;CODECS=AV01.0.09M.10'), true);
  assert.equal(isAv1Type('video/av1'), true);
  assert.equal(isAv1Type('video/mp4; codecs="mp4a.40.2, av01.0.04M.08"'), true);
});

test('isAv1Type : laisse passer les autres formats', () => {
  for (const type of [
    'video/mp4; codecs="avc1.64001f"',
    'video/webm; codecs="vp09.00.30.08"',
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'audio/mp4; codecs="mp4a.40.2"',
    'video/mp4',
    '',
    null,
    'video/mp4; codecs="av010"',
  ]) assert.equal(isAv1Type(type), false, String(type));
});
