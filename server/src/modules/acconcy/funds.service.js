const crypto = require('crypto');
const { z } = require('zod');
const prisma = require('../../config/db');
const { writeAudit } = require('./audit');
const lock = require('./lock');
const { round2, dayOf } = require('./deal.calc');
const inv = require('./investment.calc');
const calc = require('./fund.calc');

// Funds Acconcy manages for its investors (a VC fund). Investors commit money to a fund; Acconcy calls part of it when it needs it
// (a capital call, split across the investors in proportion to what each still owes); the fund invests in companies (Portfolio
// companies > Fund this company > from this fund, an ax_investments row with fund_id); cash that comes back is distributed to the
// investors in proportion to what each paid in. Every figure is worked out from those rows (fund.calc), nothing is stored twice.
const STATUSES = ['raising', 'investing', 'harvesting', 'closed'];
const INVESTOR_TYPES = ['individual', 'family_office', 'company', 'institution', 'other'];

const text = (max) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());
const optNum = (max) => z.preprocess((v) => (v === '' || v === null ? null : v), z.coerce.number().min(0).max(max).nullable().optional());
const optDate = z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional());
const reqDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const reasonField = z.string().trim().max(500).optional();

const fundFields = {
  name: z.string().trim().min(1, 'Name the fund').max(200),
  code: text(40),
  vintage_year: z.preprocess((v) => (v === '' || v === null ? null : v), z.coerce.number().int().min(1990).max(2100).nullable().optional()),
  target_size: optNum(1e14),
  management_fee_pct: optNum(100),
  carry_pct: optNum(100),
  hurdle_pct: optNum(100),
  status: z.enum(STATUSES),
  description: text(4000),
  notes: text(4000),
  reason: reasonField,
};
const fundCreateSchema = z.object({ ...fundFields, status: fundFields.status.default('raising') });
const fundUpdateSchema = z.object(fundFields).partial();
const investorFields = {
  name: z.string().trim().min(1, 'Name the investor').max(200),
  investor_type: z.enum(INVESTOR_TYPES),
  email: z.preprocess((v) => (v === '' ? null : v), z.string().trim().email().max(200).nullable().optional()),
  phone: text(40),
  commitment: z.coerce.number().positive('Enter the amount committed').max(1e14),
  committed_on: optDate,
  notes: text(4000),
  reason: reasonField,
};
const investorCreateSchema = z.object({ ...investorFields, investor_type: investorFields.investor_type.default('individual') });
const investorUpdateSchema = z.object(investorFields).partial();
const moneyEventSchema = z.object({ date: reqDate, amount: z.coerce.number().positive('Enter an amount').max(1e14), notes: text(1000), reason: reasonField });

const n = (v) => (v == null ? null : Number(v));
const toDate = (s) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const FUND_NUMS = ['target_size', 'management_fee_pct', 'carry_pct', 'hurdle_pct'];
const fundSnap = (f) => ({ name: f.name, status: f.status, target_size: n(f.target_size) });
const investorSnap = (i) => ({ name: i.name, commitment: n(i.commitment) });

const INCLUDE = {
  investors: { where: { deleted_at: null }, orderBy: [{ created_at: 'asc' }] },
  transactions: { where: { deleted_at: null }, orderBy: [{ txn_date: 'asc' }, { created_at: 'asc' }] },
  investments: { where: { deleted_at: null }, include: { realisations: { where: { deleted_at: null } }, investee: { select: { id: true, name: true } } }, orderBy: { investment_date: 'asc' } },
};

function shape(row, { detail = false } = {}) {
  const holdings = row.investments.map((i) => ({ i, h: inv.holding(i, i.realisations || []) }));
  const m = calc.fundMetrics({ investors: row.investors, transactions: row.transactions, holdings: holdings.map(({ h }) => h), fund: row });
  const out = {
    id: row.id, code: row.code, name: row.name, vintage_year: row.vintage_year, status: row.status, description: row.description, notes: row.notes,
    created_at: row.created_at, updated_at: row.updated_at,
    ...Object.fromEntries(FUND_NUMS.map((k) => [k, n(row[k])])),
    investors_count: row.investors.length,
    companies_count: new Set(row.investments.map((i) => i.investee_id || i.id)).size,
    metrics: { ...m, investors: undefined },
  };
  if (!detail) return out;
  const share = new Map(m.investors.map((x) => [x.investor_id, x]));
  const investorName = new Map(row.investors.map((i) => [i.id, i.name]));
  // one line per call / distribution (its investor rows grouped), newest first
  const events = new Map();
  for (const t of row.transactions) {
    if (!events.has(t.event_id)) events.set(t.event_id, { event_id: t.event_id, kind: t.kind, date: dayOf(t.txn_date), notes: t.notes, amount: 0, parts: [] });
    const e = events.get(t.event_id);
    e.amount = round2(e.amount + Number(t.amount));
    e.parts.push({ investor_id: t.investor_id, investor: investorName.get(t.investor_id) || 'Removed investor', amount: Number(t.amount) });
  }
  return {
    ...out,
    investors: row.investors.map((i) => ({ id: i.id, name: i.name, investor_type: i.investor_type, email: i.email, phone: i.phone, committed_on: dayOf(i.committed_on), notes: i.notes, ...share.get(i.id) })),
    events: [...events.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    portfolio: holdings.map(({ i, h }) => ({
      id: i.id, code: i.code, name: i.name, investee: i.investee ? { id: i.investee.id, name: i.investee.name } : null, investment_date: dayOf(i.investment_date),
      equity_pct: n(i.equity_pct), status: i.status, amount: h.amount, current_value: h.current_value, amount_received: h.amount_received, gain_loss: h.gain_loss, gain_loss_pct: h.gain_loss_pct,
    })),
  };
}

async function load(orgId, id) {
  return prisma.axFund.findFirst({ where: { id, org_id: orgId, deleted_at: null }, include: INCLUDE });
}

async function list(orgId) {
  const rows = await prisma.axFund.findMany({ where: { org_id: orgId, deleted_at: null }, include: INCLUDE, orderBy: [{ created_at: 'desc' }], take: 200 });
  const data = rows.map((r) => shape(r));
  const sum = (k) => round2(data.reduce((a, f) => a + (f.metrics[k] || 0), 0));
  const called = sum('called');
  const distributed = sum('distributed');
  const nav = sum('nav');
  return {
    data,
    totals: {
      funds: data.length, committed: sum('committed'), called, uncalled: sum('uncalled'), invested: sum('invested'), current_value: sum('current_value'),
      distributed, cash: sum('cash'), nav, tvpi: called > 0 ? Math.round(((distributed + nav) / called) * 100) / 100 : null,
      investors: data.reduce((a, f) => a + f.investors_count, 0),
    },
  };
}

async function get(orgId, id) {
  const row = await load(orgId, id);
  return row ? { fund: shape(row, { detail: true }) } : { error: 'not_found' };
}

/** What a fund holds in cash right now (to check an investment it is about to make). */
async function cashOf(orgId, id) {
  const row = await load(orgId, id);
  return row ? shape(row).metrics.cash : null;
}

async function create(orgId, actorId, input) {
  const { reason, ...rest } = input;
  const row = await prisma.axFund.create({ data: { org_id: orgId, created_by: actorId, ...rest } });
  await writeAudit(null, { orgId, actorId, entity: 'fund', entityId: row.id, action: 'create', after: fundSnap(row), reason });
  return get(orgId, row.id);
}

async function update(orgId, actorId, id, input) {
  const before = await prisma.axFund.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  const { reason, ...rest } = input;
  const after = await prisma.axFund.update({ where: { id }, data: rest });
  await writeAudit(null, { orgId, actorId, entity: 'fund', entityId: id, action: 'update', before: fundSnap(before), after: fundSnap(after), reason });
  return get(orgId, id);
}

async function remove(orgId, actorId, id, reason) {
  const row = await load(orgId, id);
  if (!row) return { error: 'not_found' };
  if (row.transactions.length || row.investments.length) return { error: 'fund_has_activity' };
  await prisma.axFund.update({ where: { id }, data: { deleted_at: new Date() } });
  await prisma.axFundInvestor.updateMany({ where: { fund_id: id, deleted_at: null }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'fund', entityId: id, action: 'delete', before: fundSnap(row), reason });
  return { ok: true };
}

// ---- investors ----

async function addInvestor(orgId, actorId, fundId, input) {
  const fund = await prisma.axFund.findFirst({ where: { id: fundId, org_id: orgId, deleted_at: null }, select: { id: true } });
  if (!fund) return { error: 'not_found' };
  const { reason, committed_on, ...rest } = input;
  const row = await prisma.axFundInvestor.create({ data: { org_id: orgId, fund_id: fundId, created_by: actorId, ...rest, committed_on: toDate(committed_on) } });
  await writeAudit(null, { orgId, actorId, entity: 'fund_investor', entityId: row.id, action: 'create', after: investorSnap(row), reason });
  return get(orgId, fundId);
}

async function updateInvestor(orgId, actorId, fundId, investorId, input) {
  const before = await prisma.axFundInvestor.findFirst({ where: { id: investorId, fund_id: fundId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  // a commitment cannot drop below what this investor has already paid in
  if (input.commitment !== undefined) {
    const paid = await prisma.axFundTransaction.aggregate({ where: { investor_id: investorId, kind: 'call', deleted_at: null }, _sum: { amount: true } });
    if (input.commitment < Number(paid._sum.amount || 0)) return { error: 'commitment_below_called' };
  }
  const { reason, committed_on, ...rest } = input;
  const after = await prisma.axFundInvestor.update({ where: { id: investorId }, data: { ...rest, ...(committed_on !== undefined ? { committed_on: toDate(committed_on) } : {}) } });
  await writeAudit(null, { orgId, actorId, entity: 'fund_investor', entityId: investorId, action: 'update', before: investorSnap(before), after: investorSnap(after), reason });
  return get(orgId, fundId);
}

async function removeInvestor(orgId, actorId, fundId, investorId, reason) {
  const before = await prisma.axFundInvestor.findFirst({ where: { id: investorId, fund_id: fundId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  if (await prisma.axFundTransaction.count({ where: { investor_id: investorId, deleted_at: null } })) return { error: 'investor_has_activity' };
  await prisma.axFundInvestor.update({ where: { id: investorId }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'fund_investor', entityId: investorId, action: 'delete', before: investorSnap(before), reason });
  return get(orgId, fundId);
}

// ---- capital calls and distributions ----

async function writeEvent(orgId, actorId, fundId, kind, input, parts, investors) {
  const eventId = crypto.randomUUID();
  await prisma.axFundTransaction.createMany({
    data: investors.map((i, k) => ({ org_id: orgId, fund_id: fundId, investor_id: i.id, kind, event_id: eventId, txn_date: toDate(input.date), amount: parts[k], notes: input.notes ?? null, created_by: actorId }))
      .filter((r) => r.amount > 0),
  });
  await lock.touch(orgId, [input.date]);
  await writeAudit(null, { orgId, actorId, entity: 'fund', entityId: fundId, action: kind === 'call' ? 'capital_call' : 'distribution', after: { event_id: eventId, date: input.date, amount: input.amount }, reason: input.reason });
}

/** Call capital: split across the investors in proportion to what each still owes (their uncalled commitment). */
async function capitalCall(orgId, actorId, ctx, fundId, input) {
  const row = await load(orgId, fundId);
  if (!row) return { error: 'not_found' };
  if (!row.investors.length) return { error: 'fund_no_investors' };
  const blocked = await lock.guard(orgId, [input.date], ctx);
  if (blocked) return blocked;
  const m = shape(row).metrics;
  if (round2(input.amount) > m.uncalled) return { error: 'call_exceeds_uncalled' };
  const share = calc.fundMetrics({ investors: row.investors, transactions: row.transactions }).investors;
  const uncalledOf = new Map(share.map((s) => [s.investor_id, s.uncalled]));
  const parts = calc.splitProRata(round2(input.amount), row.investors, (i) => uncalledOf.get(i.id));
  await writeEvent(orgId, actorId, fundId, 'call', input, parts, row.investors);
  return get(orgId, fundId);
}

/** Pay cash out to the investors, in proportion to what each has paid in. It cannot be more than the cash the fund holds. */
async function distribute(orgId, actorId, ctx, fundId, input) {
  const row = await load(orgId, fundId);
  if (!row) return { error: 'not_found' };
  const blocked = await lock.guard(orgId, [input.date], ctx);
  if (blocked) return blocked;
  const m = shape(row).metrics;
  if (!(m.called > 0)) return { error: 'fund_nothing_called' };
  if (round2(input.amount) > m.cash) return { error: 'distribution_exceeds_cash' };
  const share = calc.fundMetrics({ investors: row.investors, transactions: row.transactions }).investors;
  const calledOf = new Map(share.map((s) => [s.investor_id, s.called]));
  const parts = calc.splitProRata(round2(input.amount), row.investors, (i) => calledOf.get(i.id));
  await writeEvent(orgId, actorId, fundId, 'distribution', input, parts, row.investors);
  return get(orgId, fundId);
}

/** Undo one capital call or distribution (all its investor rows). A call the fund has already spent cannot be undone. */
async function removeEvent(orgId, actorId, ctx, fundId, eventId, reason) {
  const row = await load(orgId, fundId);
  if (!row) return { error: 'not_found' };
  const rows = row.transactions.filter((t) => t.event_id === eventId);
  if (!rows.length) return { error: 'not_found' };
  const date = dayOf(rows[0].txn_date);
  const blocked = await lock.guard(orgId, [date], { ...ctx, reason: ctx.reason || reason });
  if (blocked) return blocked;
  const amount = round2(rows.reduce((a, t) => a + Number(t.amount), 0));
  if (rows[0].kind === 'call' && amount > shape(row).metrics.cash) return { error: 'call_already_spent' };
  await prisma.axFundTransaction.updateMany({ where: { event_id: eventId, fund_id: fundId, deleted_at: null }, data: { deleted_at: new Date() } });
  await lock.touch(orgId, [date]);
  await writeAudit(null, { orgId, actorId, entity: 'fund', entityId: fundId, action: rows[0].kind === 'call' ? 'capital_call_undo' : 'distribution_undo', before: { event_id: eventId, date, amount }, reason });
  return get(orgId, fundId);
}

/** Funds a new investment can come from, with the cash each holds (for the Fund this company form). */
async function options(orgId) {
  const { data } = await list(orgId);
  return data.filter((f) => f.status !== 'closed').map((f) => ({ id: f.id, name: f.name, code: f.code, cash: f.metrics.cash, uncalled: f.metrics.uncalled }));
}

module.exports = {
  STATUSES, INVESTOR_TYPES, fundCreateSchema, fundUpdateSchema, investorCreateSchema, investorUpdateSchema, moneyEventSchema,
  list, get, create, update, remove, addInvestor, updateInvestor, removeInvestor, capitalCall, distribute, removeEvent, options, cashOf,
};
