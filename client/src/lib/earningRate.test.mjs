import test from 'node:test';
import assert from 'node:assert/strict';
import { earningRate, formatRate, periodBounds } from './earningRate.js';

const at = (iso) => Date.parse(iso);

test('a finished month: the amount divided by its calendar days', () => {
  // November has 30 days: 3,000,000 in the month is 100,000 a day
  const r = earningRate({ amount: 3000000, from: '2026-11', to: '2026-11', now: at('2026-12-13T00:00:00Z') });
  assert.equal(r.complete, true);
  assert.equal(Math.round(r.per_day), 100000);
  assert.equal(Math.round(r.per_hour), Math.round(100000 / 24));
  assert.equal(Math.round(r.per_minute * 100) / 100, Math.round((100000 / 1440) * 100) / 100);
  assert.ok(Math.abs(r.per_second - 100000 / 86400) < 1e-9);
});

test('a range of months counts all of them (Oct + Nov = 61 days)', () => {
  const r = earningRate({ amount: 6100000, from: '2026-10', to: '2026-11', now: at('2027-01-01T00:00:00Z') });
  assert.equal(Math.round(r.per_day), 100000);
});

test('an unfinished month is counted up to now, in India time', () => {
  // 10 days into December (India midnight is 18:30 UTC the day before)
  const r = earningRate({ amount: 1000000, from: '2026-12', to: '2026-12', now: at('2026-12-10T18:30:00Z') });
  assert.equal(r.complete, false);
  assert.equal(Math.round(r.days * 100) / 100, 10);
  assert.equal(Math.round(r.per_day), 100000);
});

test('a period that has not started has no rate; a bad amount has none', () => {
  assert.equal(earningRate({ amount: 5, from: '2027-01', to: '2027-01', now: at('2026-12-13T00:00:00Z') }), null);
  assert.equal(earningRate({ amount: 'x', from: '2026-11', to: '2026-11' }), null);
});

test('from and to the wrong way round are handled', () => {
  assert.deepEqual(periodBounds('2026-11', '2026-10'), periodBounds('2026-10', '2026-11'));
});

test('rates are formatted for people', () => {
  assert.equal(formatRate(123456.7, '₹'), '₹1,23,457');
  assert.equal(formatRate(1.157, '₹'), '₹1.16');
  assert.equal(formatRate(-2500), '-2,500');
  assert.equal(formatRate(null), '-');
});
