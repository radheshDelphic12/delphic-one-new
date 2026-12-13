// What the group earns per day, hour, minute and second over a period (a range of whole months, in India time).
// A period that has not ended yet is counted up to now, so the rate is what has really been earned so far.

const IST_MS = 330 * 60 * 1000; // India time is UTC+5:30 all year
const monthStartMs = (ym) => Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1) - IST_MS;

/** The first instant of `from` and the first instant after `to`, in ms. */
export function periodBounds(from, to) {
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  const end = Date.UTC(Number(hi.slice(0, 4)), Number(hi.slice(5)), 1) - IST_MS; // day 1 of the month after `hi`
  return { start: monthStartMs(lo), end };
}

/** Rates for an amount earned in the period. Null when the period has not started or the amount is not a number. */
export function earningRate({ amount, from, to, now = Date.now() }) {
  const value = Number(amount);
  if (!Number.isFinite(value) || !from || !to) return null;
  const { start, end } = periodBounds(from, to);
  const stop = Math.min(now, end);
  const seconds = (stop - start) / 1000;
  if (!(seconds > 0)) return null;
  const perSecond = value / seconds;
  return {
    seconds, days: seconds / 86400, complete: now >= end,
    per_day: perSecond * 86400, per_hour: perSecond * 3600, per_minute: perSecond * 60, per_second: perSecond,
  };
}

/** A rate for people: whole rupees for big values, two decimals for small ones (a second of earning is often a few rupees). */
export function formatRate(n, symbol = '') {
  if (n == null || !Number.isFinite(n)) return '-';
  const sign = n < 0 ? '-' : '';
  const v = Math.abs(n);
  const digits = v >= 1000 ? 0 : 2;
  return `${sign}${symbol}${v.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
