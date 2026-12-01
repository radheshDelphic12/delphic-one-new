// Pure period arithmetic for portfolio workspaces (no database here). Figures are entered for a week, a month, a quarter or a year and
// every one is spread over the months it covers, so monthly, quarterly and yearly views and month locks all work on one unit: the month.
// Quarters and years follow the Indian financial year (April - March), like the rest of the group.
const PERIODS = ['week', 'month', 'quarter', 'year'];

const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.toISOString().slice(0, 10);
const parse = (s) => new Date(`${s}T00:00:00.000Z`);
const addDays = (s, n) => ymd(new Date(parse(s).getTime() + n * 86400000));
const monthOf = (s) => s.slice(0, 7);

function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Every month from `from` to `to` (YYYY-MM, inclusive). */
function monthsBetween(from, to) {
  const out = [];
  for (let m = from; m <= to && out.length < 240; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Why a period start is not valid for its period, or null. */
function startProblem(period, start) {
  if (!PERIODS.includes(period)) return 'Pick week, month, quarter or year';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) return 'Pick the start date';
  const d = parse(start);
  if (Number.isNaN(d.getTime()) || ymd(d) !== start) return 'Pick a valid date';
  const day = d.getUTCDate();
  const month = d.getUTCMonth() + 1;
  if (period === 'week' && d.getUTCDay() !== 1) return 'A week starts on a Monday';
  if (period !== 'week' && day !== 1) return 'A month, quarter or year starts on the 1st';
  if (period === 'quarter' && ![1, 4, 7, 10].includes(month)) return 'A quarter starts in April, July, October or January';
  if (period === 'year' && month !== 4) return 'A financial year starts on 1 April';
  return null;
}

/** The months a period covers, each with its weight (share of the period). */
function periodMonths(period, start) {
  if (period === 'month') return [{ month: monthOf(start), weight: 1 }];
  if (period === 'quarter' || period === 'year') {
    const n = period === 'quarter' ? 3 : 12;
    return Array.from({ length: n }, (_, i) => ({ month: addMonths(monthOf(start), i), weight: 1 / n }));
  }
  // a week: split by the days that fall in each month (a week across a month end is shared)
  const days = Array.from({ length: 7 }, (_, i) => monthOf(addDays(start, i)));
  const counts = new Map();
  for (const m of days) counts.set(m, (counts.get(m) || 0) + 1);
  return [...counts.entries()].map(([month, c]) => ({ month, weight: c / 7 }));
}

/** An amount over the months of its period, in rupees and paise, the rounding left on the last month so the parts add up exactly. */
function spread(period, start, amount) {
  const parts = periodMonths(period, start);
  const out = parts.map((p) => ({ month: p.month, amount: round2(Number(amount) * p.weight) }));
  const diff = round2(Number(amount) - out.reduce((a, p) => a + p.amount, 0));
  if (diff !== 0) out[out.length - 1].amount = round2(out[out.length - 1].amount + diff);
  return out;
}

/** Revenue, expenses and profit per month from the entries (each spread over its months). */
function monthly(entries, months) {
  const map = new Map(months.map((m) => [m, { month: m, revenue: 0, expenses: 0 }]));
  for (const e of entries) {
    for (const part of spread(e.period, e.period_start, e.amount)) {
      const row = map.get(part.month);
      if (!row) continue;
      if (e.kind === 'revenue') row.revenue = round2(row.revenue + part.amount);
      else row.expenses = round2(row.expenses + part.amount);
    }
  }
  return months.map((m) => {
    const r = map.get(m);
    return { ...r, profit: round2(r.revenue - r.expenses) };
  });
}

/** The financial-year bucket of a month: itself, its quarter (FY2026-27 Q1 = Apr-Jun) or its year. */
function bucketOf(month, granularity) {
  if (granularity === 'month') return { key: month, label: month };
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  const fy = m >= 4 ? y : y - 1;
  const fyLabel = `FY${fy}-${String(fy + 1).slice(2)}`;
  if (granularity === 'year') return { key: String(fy), label: fyLabel };
  const q = Math.floor(((m + 8) % 12) / 3) + 1;
  return { key: `${fy}-Q${q}`, label: `${fyLabel} Q${q}` };
}

/** Months rolled up into quarters or years; a bucket is locked only when every month in it is. */
function buckets(rows, granularity) {
  const out = new Map();
  for (const r of rows) {
    const b = bucketOf(r.month, granularity);
    if (!out.has(b.key)) out.set(b.key, { key: b.key, label: b.label, months: [], revenue: 0, expenses: 0, profit: 0, our_revenue: 0, our_profit: 0, locked: true });
    const o = out.get(b.key);
    o.months.push(r.month);
    for (const k of ['revenue', 'expenses', 'profit', 'our_revenue', 'our_profit']) o[k] = round2(o[k] + (r[k] || 0));
    o.locked = o.locked && Boolean(r.locked);
  }
  return [...out.values()];
}

module.exports = { PERIODS, round2, addMonths, monthsBetween, startProblem, periodMonths, spread, monthly, bucketOf, buckets, monthOf };
