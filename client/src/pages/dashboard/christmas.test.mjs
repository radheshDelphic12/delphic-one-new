import test from 'node:test';
import assert from 'node:assert/strict';
import { isChristmasSeason } from './christmas.js';

test('the Christmas banner runs from 20 December to 23:59 on 25 December 2026, and not a minute outside', () => {
  assert.equal(isChristmasSeason(new Date(2026, 11, 19, 23, 59, 59)), false);
  assert.equal(isChristmasSeason(new Date(2026, 11, 20, 0, 0, 0)), true);
  assert.equal(isChristmasSeason(new Date(2026, 11, 23, 10, 20)), true);
  assert.equal(isChristmasSeason(new Date(2026, 11, 25, 23, 59, 59)), true);
  assert.equal(isChristmasSeason(new Date(2026, 11, 26, 0, 0, 0)), false);
  assert.equal(isChristmasSeason(new Date(2027, 11, 24)), false); // next year it is off until the dates are changed on purpose
});

test('it is for Delphic Global only', async () => {
  const { showChristmas } = await import('./christmas.js');
  const day = new Date(2026, 11, 23, 10, 0);
  assert.equal(showChristmas({ active_org: { slug: 'delphic' } }, day), true);
  assert.equal(showChristmas({ active_org: { slug: 'zephyr' } }, day), false);
  assert.equal(showChristmas({ active_org: null }, day), false);
  assert.equal(showChristmas(null, day), false);
  assert.equal(showChristmas({ active_org: { slug: 'delphic' } }, new Date(2026, 11, 26, 0, 0)), false);
});
