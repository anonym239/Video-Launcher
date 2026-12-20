import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cappedRange } from '../server/stream.js';

test('Offene und große Range-Anfragen werden auf 10 MB begrenzt', () => {
  const MB = 1024 * 1024;
  assert.equal(cappedRange('bytes=0-'), `bytes=0-${10 * MB - 1}`);
  assert.equal(cappedRange(`bytes=${5 * MB}-`), `bytes=${5 * MB}-${15 * MB - 1}`);
  assert.equal(cappedRange(`bytes=0-${50 * MB}`), `bytes=0-${10 * MB - 1}`);
  // Kleine Anfragen (DASH-Segmente) bleiben unverändert.
  assert.equal(cappedRange('bytes=1000-2000'), 'bytes=1000-2000');
  assert.equal(cappedRange(undefined), undefined);
  assert.equal(cappedRange('bytes=-500'), 'bytes=-500');
});
