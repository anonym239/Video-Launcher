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

test('Von YouTube gesperrte Clients werden übersprungen, aber nie alle', async () => {
  const { markClientBlocked, clientOrder, isClientBlocked } = await import('../server/stream.js');
  const now = Date.now();
  const all = ['ANDROID_VR', 'TV', 'IOS', 'WEB'];
  // c-Parameter der Video-URL: iOS heißt dort "IOS", TV "TVHTML5".
  markClientBlocked('IOS', now);
  markClientBlocked('TVHTML5', now);
  assert.equal(isClientBlocked('IOS', now), true);
  assert.equal(isClientBlocked('TV', now), true);
  assert.deepEqual(clientOrder(all, now), ['ANDROID_VR', 'WEB']);
  // Nach 6 Stunden wieder erlaubt.
  assert.deepEqual(clientOrder(all, now + 7 * 60 * 60 * 1000), all);
  // Alle gesperrt → trotzdem alle versuchen statt gar nichts abzuspielen.
  markClientBlocked('ANDROID_VR', now);
  markClientBlocked('WEB', now);
  assert.deepEqual(clientOrder(all, now), all);
});
