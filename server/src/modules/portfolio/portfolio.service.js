const { z } = require('zod');
const prisma = require('../../config/db');
const calc = require('./portfolio.calc');
const { GONE } = require('./workspace.service');

// A portfolio workspace's P&L: revenue and expenses entered for a week / month / quarter / year (spread over months), viewed by month,
// quarter or financial year, months locked once final. Acconcy's stake in the company comes from Acconcy > Portfolio companies, and our
// share = the company's figure x that stake. The group (Group Dashboard > Financials) counts our share of the LOCKED months.
const money = z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().min(0).max(1e14).optional());
const entrySchema = z
  .object({
    period: z.enum(calc.PERIODS),
    period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the start date'),
    revenue: money,
    expense: money,
    category: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(120).nullable().optional()),
    notes: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(1000).nullable().optional()),
  })
  .superRefine((v, ctx) => {
    const bad = calc.startProblem(v.period, v.period_start);
    if (bad) ctx.addIssue({ code: 'custom', message: bad, path: ['period_start'] });
    if (!(v.revenue > 0) && !(v.expense > 0)) ctx.addIssue({ code: 'custom', message: 'Enter the revenue or the expenses', path: ['revenue'] });
  });
const entryUpdateSchema = z.object({
  amount: z.coerce.number().min(0).max(1e14).optional(),
  category: entrySchema.innerType().shape.category,
  notes: entrySchema.innerType().shape.notes,
});
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const rangeSchema = z.object({ from: monthStr.optional(), to: monthStr.optional(), granularity: z.enum(['month', 'quarter', 'year']).default('month') });
const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) });

const dayOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const toDate = (s) => new Date(`${s}T00:00:00.000Z`);
// the last day of a month (YYYY-MM)
const endOf = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
const currentMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);

function range(q) {
  const to = q.to || currentMonth();
  const from = q.from || calc.addMonths(to, -11);
  if (from > to) return { error: 'invalid', message: 'The start month is after the end month' };
  if (calc.monthsBetween(from, to).length > 120) return { error: 'invalid', message: 'Pick at most 10 years' };
  return { from, to };
}

async function lockedMonths(orgId) {
  return new Set((await prisma.pfMonthLock.findMany({ where: { org_id: orgId }, select: { month: true } })).map((r) => r.month));
}

/** Acconcy's stake in this company (from Acconcy > Portfolio companies), or null when the workspace is not linked to one. */
async function stakeFor(orgId) {
  const inv = await prisma.axInvestee.findFirst({ where: { portfolio_org_id: orgId }, include: { org: { select: { id: true, name: true } } } });
  if (!inv) return null;
  // lazy: investees.service requires the workspace service, which this file also uses
  const investees = require('../acconcy/investees.service');
  const shaped = inv.deleted_at ? null : (await investees.get(inv.org_id, inv.id, { withWorkspace: false })).investee;
  const gone = GONE.includes(inv.stage) || Boolean(inv.deleted_at);
  const pct = gone ? 0 : Number(inv.stake_pct || 0);
  return {
    investee_id: inv.id,
    holder: inv.org ? { id: inv.org.id, name: inv.org.name } : null,
    stage: inv.stage,
    stake_pct: inv.stake_pct != null ? Number(inv.stake_pct) : null,
    proposed_stake_pct: inv.proposed_stake_pct != null ? Number(inv.proposed_stake_pct) : null,
    proposed_amount: inv.proposed_amount != null ? Number(inv.proposed_amount) : null,
    expected_return_pct: inv.expected_return_pct != null ? Number(inv.expected_return_pct) : null,
    share_pct: pct, // what counts as ours: the stake actually held (0 while only under discussion, exited or dropped)
    invested: shaped ? shaped.invested : 0,
    current_value: shaped ? shaped.current_value : 0,
    amount_received: shaped ? shaped.amount_received : 0,
  };
}

/** Each month of [from, to]: the company's revenue, expenses, profit, our share and whether it is locked. */
async function months(orgId, from, to, sharePct) {
  const list = calc.monthsBetween(from, to);
  // entries whose period can reach into the window (a year starts up to 11 months before it)
  const entries = await prisma.pfEntry.findMany({
    where: { org_id: orgId, deleted_at: null, period_start: { gte: toDate(`${calc.addMonths(from, -12)}-01`), lte: endOf(to) } },
  });
  const rows = calc.monthly(entries.map((e) => ({ period: e.period, period_start: dayOf(e.period_start), kind: e.kind, amount: Number(e.amount) })), list);
  const locks = await lockedMonths(orgId);
  const share = (v) => calc.round2((v * (sharePct || 0)) / 100);
  return rows.map((r) => ({ ...r, locked: locks.has(r.month), our_revenue: share(r.revenue), our_expenses: share(r.expenses), our_profit: share(r.profit) }));
}

async function summary(orgId, rawQuery = {}) {
  const q = rangeSchema.parse(rawQuery);
  const r = range(q);
  if (r.error) return r;
  const stake = await stakeFor(orgId);
  const rows = await months(orgId, r.from, r.to, stake?.share_pct || 0);
  const sum = (k, only) => calc.round2(rows.filter((x) => !only || x.locked).reduce((a, x) => a + x[k], 0));
  const totals = {
    revenue: sum('revenue'), expenses: sum('expenses'), profit: sum('profit'), our_revenue: sum('our_revenue'), our_profit: sum('our_profit'),
    locked_revenue: sum('revenue', true), locked_profit: sum('profit', true), our_locked_profit: sum('our_profit', true),
    locked_months: rows.filter((x) => x.locked).length, months: rows.length,
  };
  // what the proposal expected a year on the amount invested, beside what has come in for the window
  const expected = stake && stake.expected_return_pct != null ? calc.round2(((stake.invested || stake.proposed_amount || 0) * stake.expected_return_pct) / 100) : null;
  return {
    from: r.from, to: r.to, granularity: q.granularity,
    stake: stake ? { ...stake, expected_yearly_return: expected } : null,
    rows: q.granularity === 'month' ? rows : calc.buckets(rows, q.granularity),
    totals,
  };
}

async function listEntries(orgId, rawQuery = {}) {
  const q = rangeSchema.parse(rawQuery);
  const r = range(q);
  if (r.error) return r;
  const rows = await prisma.pfEntry.findMany({
    where: { org_id: orgId, deleted_at: null, period_start: { gte: toDate(`${calc.addMonths(r.from, -12)}-01`), lte: endOf(r.to) } },
    orderBy: [{ period_start: 'desc' }, { created_at: 'desc' }],
    take: 1000,
  });
  const locks = await lockedMonths(orgId);
  const inWindow = (e) => calc.periodMonths(e.period, dayOf(e.period_start)).some((p) => p.month >= r.from && p.month <= r.to);
  return rows.filter(inWindow).map((e) => {
    const touched = calc.periodMonths(e.period, dayOf(e.period_start)).map((p) => p.month);
    return { id: e.id, period: e.period, period_start: dayOf(e.period_start), kind: e.kind, category: e.category, amount: Number(e.amount), notes: e.notes, months: touched, locked: touched.some((m) => locks.has(m)), created_at: e.created_at };
  });
}

async function lockedIn(orgId, period, start) {
  const locks = await lockedMonths(orgId);
  return calc.periodMonths(period, start).map((p) => p.month).filter((m) => locks.has(m));
}

async function audit(orgId, actorId, action, entityId, snapshot, reason) {
  // audit_logs needs an entity id and a reason: a month lock is logged against the workspace itself
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: actorId, action, entity_type: 'portfolio_pnl', entity_id: entityId || orgId, reason: reason || action.replace(/_/g, ' '), snapshot: snapshot || {} } });
}

/** Revenue and / or expenses for one period: one entry each. Refused when any month the period covers is locked. */
async function createEntry(orgId, actorId, rawBody) {
  const b = entrySchema.parse(rawBody);
  const locked = await lockedIn(orgId, b.period, b.period_start);
  if (locked.length) return { error: 'month_locked', months: locked };
  const made = [];
  for (const [kind, amount] of [['revenue', b.revenue], ['expense', b.expense]]) {
    if (!(amount > 0)) continue;
    const row = await prisma.pfEntry.create({ data: { org_id: orgId, period: b.period, period_start: toDate(b.period_start), kind, amount, category: b.category ?? null, notes: b.notes ?? null, created_by: actorId } });
    made.push(row.id);
    await audit(orgId, actorId, 'portfolio_entry_create', row.id, { period: b.period, period_start: b.period_start, kind, amount });
  }
  return { ids: made };
}

async function updateEntry(orgId, actorId, id, rawBody) {
  if (!z.string().uuid().safeParse(id).success) return { error: 'not_found' };
  const b = entryUpdateSchema.parse(rawBody);
  const e = await prisma.pfEntry.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!e) return { error: 'not_found' };
  const locked = await lockedIn(orgId, e.period, dayOf(e.period_start));
  if (locked.length) return { error: 'month_locked', months: locked };
  const row = await prisma.pfEntry.update({ where: { id }, data: b });
  await audit(orgId, actorId, 'portfolio_entry_update', id, { before: Number(e.amount), after: Number(row.amount) });
  return { ok: true };
}

async function removeEntry(orgId, actorId, id) {
  if (!z.string().uuid().safeParse(id).success) return { error: 'not_found' };
  const e = await prisma.pfEntry.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!e) return { error: 'not_found' };
  const locked = await lockedIn(orgId, e.period, dayOf(e.period_start));
  if (locked.length) return { error: 'month_locked', months: locked };
  await prisma.pfEntry.update({ where: { id }, data: { deleted_at: new Date() } });
  await audit(orgId, actorId, 'portfolio_entry_delete', id, { kind: e.kind, amount: Number(e.amount) });
  return { ok: true };
}

/** Lock a month (final: it counts in the group and cannot change). Only a month that has started can be locked. */
async function lock(orgId, actorId, month) {
  monthStr.parse(month);
  if (month > currentMonth()) return { error: 'future_month' };
  try {
    await prisma.pfMonthLock.create({ data: { org_id: orgId, month, locked_by: actorId } });
  } catch (err) {
    if (err.code === 'P2002') return { error: 'already_locked' };
    throw err;
  }
  await audit(orgId, actorId, 'portfolio_month_lock', null, { month });
  return { ok: true, month };
}

async function unlock(orgId, actorId, month, rawBody) {
  monthStr.parse(month);
  const { reason } = reasonSchema.parse(rawBody || {});
  const row = await prisma.pfMonthLock.findUnique({ where: { org_id_month: { org_id: orgId, month } } });
  if (!row) return { error: 'not_locked' };
  await prisma.pfMonthLock.delete({ where: { id: row.id } });
  await audit(orgId, actorId, 'portfolio_month_unlock', null, { month }, reason);
  return { ok: true, month };
}

/**
 * Months for the Group Dashboard (the same shape as the other companies): OUR share of revenue, expenses and profit (company figure x the
 * stake held), the stake's current value as the asset value and the valuation. state = locked: locked months only (the default view of
 * group financials), unlocked: open months only, all: both.
 */
async function valuationTrend(orgId, { from, to, state = 'all' } = {}) {
  const stake = await stakeFor(orgId);
  const rows = await months(orgId, from, to, stake?.share_pct || 0);
  const value = stake ? calc.round2(stake.current_value || 0) : 0;
  return {
    months: rows.map((r) => {
      const counts = state === 'locked' ? r.locked : state === 'unlocked' ? !r.locked : true;
      return {
        month: r.month,
        revenue: counts ? r.our_revenue : 0,
        expenses: counts ? r.our_expenses : 0,
        profit: counts ? r.our_profit : 0,
        asset_value: value,
        valuation: value,
        closed: r.locked,
      };
    }),
  };
}

module.exports = { entrySchema, summary, listEntries, createEntry, updateEntry, removeEntry, lock, unlock, valuationTrend, stakeFor };
