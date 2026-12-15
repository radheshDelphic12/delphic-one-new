const { z } = require('zod');
const prisma = require('../../config/db');
const groupExpenses = require('./groupExpenses.service');

// Group Dashboard > Group Expenses: the money side of the group.
//  - caps: how much of the group revenue (or profit) group expenses may take, overall and per category, with alerts
//  - daily view: the group's revenue, profit and expenses per calendar day against the targets
//  - money check: what the group should hold (opening balance + profit - group expenses) against where the money sits (bank, TDS, receivables ...)

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const asDate = (v) => new Date(`${v}T00:00:00Z`);
const num = (v) => (v == null ? null : Number(v));
const NEAR = 80; // percent of a cap used from which it is shown as "close to the cap"

// Where money can sit. "asset" adds to the group's money, "liability" is money the group still owes.
const KINDS = {
  bank: { label: 'Bank balance', side: 'asset' },
  cash: { label: 'Cash in hand', side: 'asset' },
  tds_receivable: { label: 'TDS to get back', side: 'asset' },
  receivable: { label: 'Money to receive', side: 'asset' },
  invested: { label: 'Invested / lent', side: 'asset' },
  other_asset: { label: 'Other (to get)', side: 'asset' },
  tds_payable: { label: 'TDS / tax to pay', side: 'liability' },
  payable: { label: 'Money to pay', side: 'liability' },
  other_liability: { label: 'Other (to pay)', side: 'liability' },
};

const money = z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().min(0).max(1e12).nullable());
const settingsSchema = z.object({
  cap_pct: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().min(0, 'A cap is 0 to 100 percent').max(100, 'A cap is 0 to 100 percent').nullable()).optional(),
  cap_basis: z.enum(['revenue', 'profit']).optional(),
  daily_profit_target: money.optional(),
  daily_expense_limit: money.optional(),
  opening_month: z.preprocess((v) => (v === '' ? null : v), z.string().regex(MONTH, 'Pick the month').nullable()).optional(),
  opening_date: z.preprocess((v) => (v === '' ? null : v), z.string().regex(DAY, 'Pick the date').nullable()).optional(),
  opening_balance: z.preprocess((v) => (v === '' || v == null ? 0 : Number(v)), z.number().min(-1e12).max(1e12)).optional(),
});
const locationSchema = z.object({
  kind: z.enum(Object.keys(KINDS)),
  name: z.string().trim().min(1, 'Name it (for example the bank account)').max(120),
  amount: z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), z.number({ required_error: 'Enter the amount' }).min(0, 'Enter the amount').max(1e12)),
  as_of: z.string().regex(DAY, 'Pick the date of the balance'),
  notes: z.preprocess((v) => (v == null || String(v).trim() === '' ? null : String(v).trim()), z.string().max(1000).nullable()).optional(),
});
const locationUpdateSchema = locationSchema.partial();

const settingsView = (r) => ({
  cap_pct: num(r?.cap_pct), cap_basis: r?.cap_basis || 'revenue',
  daily_profit_target: num(r?.daily_profit_target), daily_expense_limit: num(r?.daily_expense_limit),
  opening_date: r?.opening_date || (r?.opening_month ? `${r.opening_month}-01` : null),
  opening_month: r?.opening_date ? r.opening_date.slice(0, 7) : r?.opening_month || null, opening_balance: num(r?.opening_balance) || 0,
});

async function getSettings(groupIds) {
  return settingsView(await prisma.groupExpenseSettings.findUnique({ where: { org_group_id: groupIds[0] } }));
}

async function saveSettings(groupIds, actorId, input) {
  const data = {};
  for (const k of ['cap_pct', 'cap_basis', 'daily_profit_target', 'daily_expense_limit', 'opening_month', 'opening_date', 'opening_balance']) if (input[k] !== undefined) data[k] = input[k];
  // the date wins: the month is always the month of the date; an old client sending only a month means the 1st of it
  if (input.opening_date !== undefined) data.opening_month = input.opening_date ? input.opening_date.slice(0, 7) : null;
  else if (input.opening_month !== undefined) data.opening_date = input.opening_month ? `${input.opening_month}-01` : null;
  const row = await prisma.groupExpenseSettings.upsert({ where: { org_group_id: groupIds[0] }, update: { ...data, updated_by: actorId }, create: { ...data, org_group_id: groupIds[0], updated_by: actorId } });
  return settingsView(row);
}

/** Calendar days in an inclusive month range (the whole of both end months). */
function calendarDays(from, to) {
  const start = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5)) - 1, 1);
  const end = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5)), 1);
  return Math.round((end - start) / 86400000);
}

const status = (usedPct) => (usedPct == null ? 'none' : usedPct > 100 ? 'over' : usedPct >= NEAR ? 'near' : 'ok');

/** How much of a cap (pct of base) an amount uses. No cap: nothing to compare. A cap with a base of nothing (or a loss) is used up by any spending. */
function capUse(base, amount, pct) {
  if (pct == null) return { limit_amount: null, used_pct: null, status: 'none' };
  const limit = round2((base * pct) / 100);
  const usedPct = limit > 0 ? round2((amount / limit) * 100) : amount > 0 ? Infinity : 0;
  return { limit_amount: limit, used_pct: Number.isFinite(usedPct) ? usedPct : null, status: Number.isFinite(usedPct) ? status(usedPct) : 'over' };
}

/**
 * The caps, daily figures and alerts of a period. Pure: everything it needs is passed in.
 * totals: the companies' revenue/profit of the period; expenses: the group-expense summary; categories: the group's categories (with cap_pct).
 */
function buildPosition({ settings, totals, expenses, categories, from, to, tdsProfit = 0 }) {
  const cur = totals.currency;
  if (totals.mixed_currency || (cur && cur !== 'INR')) {
    return { available: false, reason: 'The companies report in more than one currency (or not in INR), so the group figures cannot be compared with the INR group expenses.', settings, expenses: { total: expenses.total, other_currencies: expenses.other_currencies } };
  }
  const basis = settings.cap_basis === 'profit' ? 'profit' : 'revenue';
  const base = Number(totals[basis]) || 0;
  const spent = expenses.total || 0;
  const days = calendarDays(from, to);
  const perDay = (v) => (days ? round2(v / days) : null);
  const alerts = [];

  const used = (amount, pct) => capUse(base, amount, pct);
  const overall = { pct: settings.cap_pct, basis, base, ...used(spent, settings.cap_pct) };
  if (overall.status === 'over') alerts.push({ code: 'cap_over', level: 'danger', message: `Group expenses are over the ${settings.cap_pct}% cap of group ${basis}` });
  else if (overall.status === 'near') alerts.push({ code: 'cap_near', level: 'warn', message: `Group expenses have used ${overall.used_pct}% of the ${settings.cap_pct}% cap of group ${basis}` });

  const spentBy = new Map(expenses.by_category.map((c) => [c.id, c.total]));
  const category_caps = categories.filter((c) => c.cap_pct != null && c.active).map((c) => {
    const amount = spentBy.get(c.id) || 0;
    const u = used(amount, c.cap_pct);
    if (u.status === 'over') alerts.push({ code: 'category_over', level: 'danger', message: `${c.name} is over its ${c.cap_pct}% cap of group ${basis}` });
    else if (u.status === 'near') alerts.push({ code: 'category_near', level: 'warn', message: `${c.name} has used ${u.used_pct}% of its ${c.cap_pct}% cap` });
    return { id: c.id, name: c.name, cap_pct: c.cap_pct, spent: amount, share_pct: base > 0 ? round2((amount / base) * 100) : null, ...u };
  });

  // TDS the group keeps until it is deposited and counts as its own profit (marked on GST & TDS > TDS payable)
  const profitAfter = round2(totals.profit - spent + tdsProfit);
  const daily = {
    days, revenue: perDay(totals.revenue), profit: perDay(totals.profit), expenses: perDay(spent), profit_after_expenses: perDay(profitAfter),
    profit_target: settings.daily_profit_target,
    expense_limit: settings.daily_expense_limit,
  };
  daily.profit_status = settings.daily_profit_target == null || daily.profit_after_expenses == null ? 'none' : daily.profit_after_expenses >= settings.daily_profit_target ? 'met' : 'short';
  daily.expense_status = settings.daily_expense_limit == null || daily.expenses == null ? 'none' : daily.expenses <= settings.daily_expense_limit ? 'ok' : 'over';
  if (daily.profit_status === 'short') alerts.push({ code: 'daily_profit_short', level: 'warn', message: `Daily profit after group expenses is below the target (${daily.profit_after_expenses} a day against ${settings.daily_profit_target})` });
  if (daily.expense_status === 'over') alerts.push({ code: 'daily_expense_over', level: 'warn', message: `Daily group expenses are above the limit (${daily.expenses} a day against ${settings.daily_expense_limit})` });

  return {
    available: true, from, to, settings,
    expenses_total: spent, other_currencies: expenses.other_currencies,
    profit_before_expenses: round2(totals.profit), tds_profit: round2(tdsProfit), profit_after_expenses: profitAfter,
    expense_pct_of_revenue: totals.revenue > 0 ? round2((spent / totals.revenue) * 100) : null,
    expense_pct_of_profit: totals.profit > 0 ? round2((spent / totals.profit) * 100) : null,
    overall_cap: overall, category_caps, daily, alerts,
  };
}

/** For Group Dashboard > Group Finance: expenses summary + position for the month range it shows. */
async function forOverview(groupIds, { from, to, totals, monthly = [] }) {
  const groupTax = require('../groupTax/groupTax.service'); // loaded here: it is a sibling module that also reads the group
  const [settings, summary, categories, tdsRows] = await Promise.all([
    getSettings(groupIds),
    groupExpenses.summaryFor(groupIds, { from, to }),
    groupExpenses.readCategories(groupIds),
    groupTax.tdsProfitByMonth(groupIds, { from, to }),
  ]);
  const tdsProfit = round2(tdsRows.reduce((a, r) => a + r.amount, 0));
  const position = buildPosition({ settings, totals, expenses: summary, categories, from, to, tdsProfit });
  const rows = position.available ? monthlyTable({ monthly, expenses: summary, tdsRows }) : [];
  const month_caps = position.available ? monthlyCaps({ settings, rows, expenses: summary, categories, position }) : null;
  if (month_caps) position.alerts.push(...month_caps.alerts);
  return { summary, position, monthly: rows, month_caps };
}

/** One row per month: revenue, profit before group expenses, group expenses, TDS counted as profit, and the profit after both. */
function monthlyTable({ monthly, expenses, tdsRows }) {
  const spent = new Map(expenses.by_month.map((m) => [m.month, m.total]));
  const tds = new Map(tdsRows.map((r) => [r.month, r.amount]));
  const keys = new Set([...monthly.map((m) => m.month), ...spent.keys(), ...tds.keys()]);
  const by = new Map(monthly.map((m) => [m.month, m]));
  return [...keys].sort().map((month) => {
    const profit = by.get(month)?.profit || 0;
    const group = spent.get(month) || 0;
    const kept = tds.get(month) || 0;
    return { month, revenue: round2(by.get(month)?.revenue || 0), profit_before: round2(profit), group_expenses: round2(group), tds_profit: round2(kept), profit_after: round2(profit - group + kept) };
  });
}

const monthText = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
// growth against the month before; from nothing or from a loss a percentage means nothing, so none is given
const changePct = (now, before) => (before > 0 ? round2(((now - before) / before) * 100) : null);

/**
 * The caps month by month. A cap is a share (%) of the month's own revenue or profit, so one month can be over it while the whole period
 * averages out below it. Each month gets the overall cap and every category cap; `period` is the whole period for comparison, and
 * `alerts` names the months over a cap when the period as a whole is not. Pure.
 */
function monthlyCaps({ settings, rows, expenses, categories, position }) {
  const basis = settings.cap_basis === 'profit' ? 'profit' : 'revenue';
  const baseOf = (r) => (basis === 'profit' ? r.profit_before : r.revenue);
  const spentIn = new Map(expenses.by_category_month.map((c) => [`${c.month}|${c.category_id}`, c.total]));
  const caps = categories.filter((c) => c.cap_pct != null && c.active);
  const months = rows.map((r, i) => {
    const prev = rows[i - 1];
    return {
      month: r.month, revenue: r.revenue, profit_before: r.profit_before, group_expenses: r.group_expenses, profit_after: r.profit_after,
      revenue_change_pct: prev ? changePct(r.revenue, prev.revenue) : null,
      profit_change_pct: prev ? changePct(r.profit_before, prev.profit_before) : null,
      base: baseOf(r),
      overall: settings.cap_pct == null ? null : { spent: r.group_expenses, ...capUse(baseOf(r), r.group_expenses, settings.cap_pct) },
      categories: caps.map((c) => ({ id: c.id, spent: spentIn.get(`${r.month}|${c.id}`) || 0, ...capUse(baseOf(r), spentIn.get(`${r.month}|${c.id}`) || 0, c.cap_pct) })),
    };
  });
  const period = {
    overall: settings.cap_pct == null ? null : { spent: position.expenses_total, ...position.overall_cap },
    categories: position.category_caps.map((c) => ({ id: c.id, spent: c.spent, limit_amount: c.limit_amount, used_pct: c.used_pct, status: c.status })),
  };
  const alerts = [];
  const over = (pick) => months.filter((m) => pick(m)?.status === 'over');
  const note = (list, pick, label, pct, periodStatus, periodPct) => {
    if (!list.length || periodStatus === 'over') return; // the whole-period alert already says it
    const where = list.slice(0, 4).map((m) => `${monthText(m.month)} ${pick(m).used_pct == null ? 'no ' + basis : `${pick(m).used_pct}%`}`).join(', ');
    alerts.push({ code: 'month_cap_over', level: 'warn', message: `${label} crossed the ${pct}% cap of ${basis} in ${list.length} ${list.length === 1 ? 'month' : 'months'} (${where}${list.length > 4 ? ', ...' : ''}), although the period as a whole is ${periodPct == null ? 'within it' : `at ${periodPct}% of it`}` });
  };
  if (settings.cap_pct != null) note(over((m) => m.overall), (m) => m.overall, 'Group expenses', settings.cap_pct, period.overall.status, period.overall.used_pct);
  caps.forEach((c, i) => note(over((m) => m.categories[i]), (m) => m.categories[i], c.name, c.cap_pct, period.categories[i]?.status, period.categories[i]?.used_pct));
  return {
    basis, cap_pct: settings.cap_pct, categories: caps.map((c) => ({ id: c.id, name: c.name, cap_pct: c.cap_pct })), months, period,
    months_over: settings.cap_pct == null ? 0 : over((m) => m.overall).length, alerts,
  };
}

const locView = (r) => ({ id: r.id, kind: r.kind, kind_label: KINDS[r.kind]?.label || r.kind, side: KINDS[r.kind]?.side || 'asset', name: r.name, amount: Number(r.amount), as_of: r.as_of.toISOString().slice(0, 10), notes: r.notes });

async function listLocations(groupIds) {
  const rows = await prisma.groupFundLocation.findMany({ where: { org_group_id: { in: groupIds }, deleted_at: null }, orderBy: [{ kind: 'asc' }, { name: 'asc' }] });
  return rows.map(locView);
}
async function createLocation(groupIds, actorId, input) {
  const row = await prisma.groupFundLocation.create({ data: { ...input, as_of: asDate(input.as_of), org_group_id: groupIds[0], created_by: actorId, updated_by: actorId } });
  return { location: locView(row) };
}
async function updateLocation(groupIds, actorId, id, input) {
  const cur = await prisma.groupFundLocation.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null }, select: { id: true } });
  if (!cur) return { error: 'not_found' };
  const { as_of, ...rest } = input;
  const row = await prisma.groupFundLocation.update({ where: { id }, data: { ...rest, ...(as_of ? { as_of: asDate(as_of) } : {}), updated_by: actorId } });
  return { location: locView(row) };
}
async function removeLocation(groupIds, actorId, id) {
  const cur = await prisma.groupFundLocation.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null }, select: { id: true } });
  if (!cur) return { error: 'not_found' };
  await prisma.groupFundLocation.update({ where: { id }, data: { deleted_at: new Date() } });
  return { removed: true };
}

/**
 * The monthly rows from the opening date on. The opening balance is true at the START of the opening date, so a date inside a month counts
 * that month's figures only for the days from it on (pro rata: the books are monthly). The 1st of a month counts the whole month. Pure.
 */
function fromOpeningDate(rows, openingDate) {
  if (!openingDate) return rows;
  const [y, m, d] = openingDate.split('-').map(Number);
  const first = openingDate.slice(0, 7);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const share = (days - d + 1) / days;
  return rows.filter((r) => r.month >= first).map((r) => {
    if (r.month !== first || share >= 1) return r;
    const cut = { ...r, prorated: round2(share * 100) };
    for (const k of ['revenue', 'profit', 'profit_before', 'group_expenses', 'tds_profit', 'profit_after']) if (typeof r[k] === 'number') cut[k] = round2(r[k] * share);
    return cut;
  });
}

/** What the group should hold against where the money is. Pure. */
function reconcile({ settings, profit, expensesTotal, locations }) {
  const expected = round2(settings.opening_balance + profit - expensesTotal);
  const sum = (side) => round2(locations.filter((l) => l.side === side).reduce((a, l) => a + l.amount, 0));
  const assets = sum('asset');
  const liabilities = sum('liability');
  const accounted = round2(assets - liabilities);
  const difference = round2(expected - accounted);
  return {
    opening_balance: settings.opening_balance, profit, expenses: expensesTotal, expected,
    assets, liabilities, accounted, difference,
    status: Math.abs(difference) < 1 ? 'matched' : difference > 0 ? 'unexplained_short' : 'unexplained_extra',
  };
}

/** Group Expenses > Money check: opening balance + profit - group expenses from the opening month to now, against where the money sits. */
async function reconciliation(groupIds) {
  const settings = await getSettings(groupIds);
  const locations = await listLocations(groupIds);
  if (!settings.opening_date) return { needs_opening: true, settings, locations, kinds: KINDS };
  const groupFinance = require('../superDashboard/groupFinance.service'); // loaded here: it needs this module for its own overview
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());
  const overview = await groupFinance.overview(groupIds, { from: settings.opening_month, to: now });
  const t = overview.totals;
  if (t.mixed_currency || (t.currency && t.currency !== 'INR')) {
    return { available: false, reason: 'The companies report in more than one currency (or not in INR), so the money check is not available.', settings, locations, kinds: KINDS };
  }
  // month by month (profit before group expenses, group expenses, TDS counted as profit), cut at the opening date
  const rows = fromOpeningDate(overview.group_money?.monthly || [], settings.opening_date);
  const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const tdsKept = sum('tds_profit');
  return { available: true, from: overview.filters.from, to: overview.filters.to, since: settings.opening_date, settings, locations, kinds: KINDS, tds_profit: round2(tdsKept), ...reconcile({ settings, profit: sum('profit_before') + tdsKept, expensesTotal: sum('group_expenses'), locations }) };
}

module.exports = {
  KINDS, settingsSchema, locationSchema, locationUpdateSchema,
  getSettings, saveSettings, forOverview, buildPosition, monthlyTable, monthlyCaps, capUse, calendarDays,
  listLocations, createLocation, updateLocation, removeLocation, reconcile, reconciliation, fromOpeningDate,
};
