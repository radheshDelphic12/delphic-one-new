import assert from 'node:assert/strict';
import { addDaysIso, DATE_SHORTCUT_DAYS } from './dateShortcuts.js';

assert.deepEqual(DATE_SHORTCUT_DAYS, [7, 15, 30, 45, 60]);
const now = new Date(2026, 11, 7, 23, 50); // 7 Dec 2026, late evening: still the 7th
assert.equal(addDaysIso(7, undefined, now), '2026-12-14');
assert.equal(addDaysIso(15, '', now), '2026-12-22');
assert.equal(addDaysIso(30, null, now), '2027-01-06'); // crosses the year
assert.equal(addDaysIso(45, undefined, now), '2027-01-21');
assert.equal(addDaysIso(60, undefined, now), '2027-02-05');
// from a given date, month ends and leap years
assert.equal(addDaysIso(30, '2028-01-30'), '2028-02-29');
assert.equal(addDaysIso(60, '2026-12-31'), '2027-03-01');
assert.equal(addDaysIso(7, '2026-03-26'), '2026-04-02'); // clocks change in many places around here: the date still moves 7 days
console.log('dateShortcuts ok');
