const { z } = require('zod');
const prisma = require('../../config/db');
const crypto = require('crypto');
const { writeAudit } = require('./audit');
const posting = require('./ledgerPosting');
const calc = require('./property.calc');

const PROPERTY_TYPES = ['plot', 'house', 'building', 'shops', 'office', 'commercial_complex', 'other'];
const PROPERTY_STATUSES = ['active', 'under_construction', 'under_renovation', 'held', 'sold', 'inactive'];
const UNIT_STATUSES = ['available', 'rented', 'sold', 'held', 'under_construction', 'under_renovation', 'vacant'];
// Builder projects Zephyr lists (not owns): what is on offer, and whether Zephyr earns a commission or trades it as its own stock.
const LISTING_TYPES = ['own', 'sale', 'purchase', 'rent'];
const DEAL_MODES = ['own_inventory', 'commission'];
const FINANCING_TYPES = ['bank_loan', 'private_loan', 'other'];
const EMI_FREQUENCIES = ['monthly', 'quarterly', 'yearly'];
const EVENT_KINDS = ['purchase', 'construction', 'renovation', 'valuation', 'rent', 'sale', 'loan', 'status', 'note'];
// Money fields and valuation are finance data: admin / finance only.
const FINANCE_FIELDS = [...calc.COST_FIELDS];

const text = (max) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());
const dateOnly = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable());
const money = z.preprocess((v) => (v === '' || v === null ? 0 : v), z.coerce.number().min(0).max(1e13));
const moneyOrNull = z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(1e13).nullable().optional());

const propertyFields = {
  name: z.string().trim().min(1).max(200),
  property_type: z.enum(PROPERTY_TYPES),
  address: text(500),
  city: text(120),
  state: text(120),
  location: text(200),
  area_value: moneyOrNull,
  area_unit: z.string().trim().min(1).max(20),
  current_use: text(120),
  status: z.enum(PROPERTY_STATUSES),
  notes: text(4000),
  purchase_date: dateOnly.optional(),
  purchase_cost: money,
  brokerage: money,
  documentation_cost: money,
  registration_cost: money,
  construction_cost: money,
  renovation_cost: money,
  other_cost: money,
  builder_party_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  listing_type: z.enum(LISTING_TYPES),
  deal_mode: z.enum(DEAL_MODES),
  commission_pct: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(100).nullable().optional()),
  rera_number: text(100),
  possession_date: dateOnly.optional(),
};
const createPropertySchema = z.object({
  ...propertyFields,
  property_type: propertyFields.property_type.default('other'),
  status: propertyFields.status.default('active'),
  area_unit: propertyFields.area_unit.default('sqft'),
  listing_type: propertyFields.listing_type.default('own'),
  deal_mode: propertyFields.deal_mode.default('own_inventory'),
  ...Object.fromEntries(FINANCE_FIELDS.map((f) => [f, propertyFields[f].optional()])),
});
const updatePropertySchema = z.object(propertyFields).partial();
const listQuerySchema = z.object({
  property_type: z.enum(PROPERTY_TYPES).optional(),
  status: z.enum(PROPERTY_STATUSES).optional(),
  city: z.string().trim().max(100).optional(),
  current_use: z.string().trim().max(100).optional(),
  tenant: z.string().trim().max(100).optional(),
  listing_type: z.enum(LISTING_TYPES).optional(),
  deal_mode: z.enum(DEAL_MODES).optional(),
  builder_party_id: z.string().uuid().optional(),
  builders_only: z.enum(['yes']).optional(),
  min_valuation: z.coerce.number().min(0).optional(),
  max_valuation: z.coerce.number().min(0).optional(),
  q: z.string().trim().max(100).optional(),
});
const unitFields = {
  name: z.string().trim().min(1).max(120),
  building: text(120),
  floor: text(60),
  unit_type: text(60),
  area_value: moneyOrNull,
  status: z.enum(UNIT_STATUSES),
  ownership: z.enum(['zephyr', 'third_party']),
  allocated_cost: moneyOrNull,
  list_price: moneyOrNull,
  list_rent: moneyOrNull,
  notes: text(2000),
};
const vendorLinkSchema = z.object({ vendor_party_id: z.string().uuid(), role: text(120), notes: text(500) });
const unitCreateSchema = z.object({ ...unitFields, status: unitFields.status.default('available'), ownership: unitFields.ownership.default('zephyr') });
const unitUpdateSchema = z.object(unitFields).partial();
const loanFields = {
  financing_type: z.enum(FINANCING_TYPES),
  lender: text(200),
  loan_amount: money,
  outstanding_amount: money,
  emi_amount: money,
  emi_frequency: z.enum(EMI_FREQUENCIES),
  interest_rate: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(100).nullable().optional()),
  start_date: dateOnly.optional(),
  end_date: dateOnly.optional(),
  status: z.enum(['active', 'closed']),
  notes: text(1000),
};
const loanCreateSchema = z.object({ ...loanFields, loan_amount: loanFields.loan_amount.default(0), outstanding_amount: loanFields.outstanding_amount.default(0), emi_amount: loanFields.emi_amount.default(0), financing_type: loanFields.financing_type.default('bank_loan'), emi_frequency: loanFields.emi_frequency.default('monthly'), status: loanFields.status.default('active') });
const loanUpdateSchema = z.object(loanFields).partial();
const valuationSchema = z.object({ value: z.coerce.number().min(0).max(1e13), as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), unit_id: z.string().uuid().nullable().optional(), notes: text(500) });
// Acquisition costs are the money spent to get or build a property. Each one is an expense in the books
// (category "Property acquisition (investment)") and also counts toward the property's total investment.
const ACQUISITION_FIELD = { purchase: 'purchase_cost', brokerage: 'brokerage', documentation: 'documentation_cost', registration: 'registration_cost', construction: 'construction_cost', renovation: 'renovation_cost', other: 'other_cost' };
const ACQUISITION_CATEGORY = 'Property acquisition (investment)';
const acquisitionSchema = z.object({
  cost_type: z.enum(Object.keys(ACQUISITION_FIELD)),
  amount: z.coerce.number().positive().max(1e13),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment_mode: z.preprocess((v) => (v === '' ? null : v), z.enum(['cash', 'bank', 'upi', 'cheque', 'card', 'other']).nullable().optional()),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: text(500),
});
const eventSchema = z.object({ kind: z.enum(EVENT_KINDS).default('note'), event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), title: z.string().trim().min(1).max(200), amount: moneyOrNull, notes: text(1000), unit_id: z.string().uuid().nullable().optional() });

const toDate = (s) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const dayOf = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
const todayStr = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const snapshot = (p) => ({ code: p.code, name: p.name, property_type: p.property_type, status: p.status, purchase_cost: num(p.purchase_cost), construction_cost: num(p.construction_cost), valuation: num(p.valuation) });

async function nextCode(tx, orgId) {
  await tx.zxSetting.upsert({ where: { org_id: orgId }, update: {}, create: { org_id: orgId } });
  const s = await tx.zxSetting.update({ where: { org_id: orgId }, data: { property_seq: { increment: 1 } } });
  return `${s.property_prefix}-${String(s.property_seq).padStart(3, '0')}`;
}

async function addEvent(client, orgId, actorId, e) {
  return client.zxPropertyEvent.create({
    data: { org_id: orgId, created_by: actorId, property_id: e.property_id, unit_id: e.unit_id || null, kind: e.kind, event_date: toDate(e.event_date || todayStr()), title: e.title, amount: e.amount ?? null, notes: e.notes || null, source_type: e.source_type || null, source_id: e.source_id || null },
  });
}

function propertyOut(p, ctx, extra = {}) {
  const base = {
    id: p.id, code: p.code, name: p.name, property_type: p.property_type, address: p.address, city: p.city, state: p.state, location: p.location,
    area_value: num(p.area_value), area_unit: p.area_unit, current_use: p.current_use, status: p.status, notes: p.notes, purchase_date: p.purchase_date, created_at: p.created_at, updated_at: p.updated_at,
    builder_party_id: p.builder_party_id, listing_type: p.listing_type, deal_mode: p.deal_mode, commission_pct: num(p.commission_pct), rera_number: p.rera_number, possession_date: p.possession_date,
    ...extra,
  };
  if (!ctx.canFinance) return base;
  const invested = calc.totalInvestment(p);
  const val = num(p.valuation);
  const app = calc.appreciation(invested, val);
  return {
    ...base,
    ...Object.fromEntries(FINANCE_FIELDS.map((f) => [f, num(p[f])])),
    total_invested: invested,
    valuation: val,
    valuation_date: p.valuation_date,
    valuation_notes: p.valuation_notes,
    appreciation: app.amount,
    appreciation_pct: app.pct,
  };
}

async function unitCounts(orgId, ids) {
  if (ids.length === 0) return new Map();
  const rows = await prisma.zxPropertyUnit.groupBy({ by: ['property_id', 'status'], where: { org_id: orgId, property_id: { in: ids }, deleted_at: null }, _count: { _all: true } });
  const map = new Map();
  for (const r of rows) {
    const cur = map.get(r.property_id) || { total: 0 };
    cur[r.status] = r._count._all;
    cur.total += r._count._all;
    map.set(r.property_id, cur);
  }
  return map;
}

async function list(orgId, ctx, query) {
  const and = [];
  if (query.q) and.push({ OR: ['name', 'code', 'address', 'location', 'city'].map((f) => ({ [f]: { contains: query.q, mode: 'insensitive' } })) });
  if (query.tenant) and.push({ units: { some: { deleted_at: null, leases: { some: { deleted_at: null, status: 'active', tenant: { name: { contains: query.tenant, mode: 'insensitive' } } } } } } });
  if (ctx.canFinance && query.min_valuation !== undefined) and.push({ valuation: { gte: query.min_valuation } });
  if (ctx.canFinance && query.max_valuation !== undefined) and.push({ valuation: { lte: query.max_valuation } });
  const where = {
    org_id: orgId,
    deleted_at: null,
    ...(query.property_type ? { property_type: query.property_type } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.listing_type ? { listing_type: query.listing_type } : {}),
    ...(query.deal_mode ? { deal_mode: query.deal_mode } : {}),
    ...(query.builder_party_id ? { builder_party_id: query.builder_party_id } : {}),
    ...(query.builders_only ? { listing_type: { not: 'own' } } : {}),
    ...(query.city ? { city: { contains: query.city, mode: 'insensitive' } } : {}),
    ...(query.current_use ? { current_use: { contains: query.current_use, mode: 'insensitive' } } : {}),
    ...(and.length ? { AND: and } : {}),
  };
  const rows = await prisma.zxProperty.findMany({ where, orderBy: [{ created_at: 'desc' }], take: 300 });
  const counts = await unitCounts(orgId, rows.map((r) => r.id));
  const builders = await partyNames(orgId, rows.map((r) => r.builder_party_id));
  const loans = ctx.canFinance && rows.length ? await prisma.zxPropertyLoan.findMany({ where: { org_id: orgId, property_id: { in: rows.map((r) => r.id) }, deleted_at: null } }) : [];
  // loans entered under Group Dashboard > Debt Management against a property count on that property too
  const linked = ctx.canFinance && rows.length ? await groupLoansFor(orgId, rows.map((r) => r.id)) : new Map();
  return rows.map((r) => {
    const mine = loans.filter((l) => l.property_id === r.id);
    const gd = linked.get(r.id) || [];
    return propertyOut(r, ctx, {
      builder: builders.get(r.builder_party_id) || null,
      units: counts.get(r.id) || { total: 0 },
      ...(ctx.canFinance ? { outstanding_loan: calc.round2(mine.reduce((a, l) => a + (l.status === 'closed' ? 0 : num(l.outstanding_amount)), 0) + gd.reduce((a, l) => a + l.summary.outstanding, 0)), monthly_emi: calc.round2(mine.reduce((a, l) => a + calc.monthlyFinancing(l), 0) + gd.reduce((a, l) => a + (l.monthly_emi || 0), 0)) } : {}),
    });
  });
}

// id -> { id, name } for the parties a list of rows points at.
async function partyNames(orgId, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const rows = await prisma.zxParty.findMany({ where: { org_id: orgId, id: { in: wanted } }, select: { id: true, name: true, company_name: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

// Debt Management loans that are against these properties, keyed by property id (the same rows the Debt Management tab shows).
async function groupLoansFor(orgId, propertyIds) {
  return require('../superDashboard/groupDebt.service').linkedLoans(orgId, 'zephyr_property', propertyIds);
}

// Debt Management loans tagged to this company (outstanding follows each loan's schedule). Required late: the debt module reads Zephyr too.
async function groupLoanTotals(groupId, orgId) {
  return require('../superDashboard/groupDebt.service').companyTotals([groupId], orgId);
}

// The portfolio figures are Zephyr's own property; builder projects it only lists for a commission are counted under Builders.
async function summary(orgId, ctx) {
  const props = await prisma.zxProperty.findMany({ where: { org_id: orgId, deleted_at: null, deal_mode: 'own_inventory' } });
  const units = await prisma.zxPropertyUnit.groupBy({ by: ['status'], where: { org_id: orgId, deleted_at: null, property: { deal_mode: 'own_inventory', deleted_at: null } }, _count: { _all: true } });
  const byStatus = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0]));
  for (const u of units) byStatus[u.status] = u._count._all;
  const out = { properties: props.length, units: Object.values(byStatus).reduce((a, b) => a + b, 0), units_by_status: byStatus, occupied: byStatus.rented, vacant: byStatus.vacant + byStatus.available };
  if (!ctx.canFinance) return out;
  const live = props.filter((p) => p.status !== 'sold');
  const loans = await prisma.zxPropertyLoan.findMany({ where: { org_id: orgId, deleted_at: null, status: 'active' } });
  const invested = calc.round2(live.reduce((a, p) => a + calc.totalInvestment(p), 0));
  const valued = live.filter((p) => p.valuation !== null);
  const valuation = calc.round2(valued.reduce((a, p) => a + num(p.valuation), 0));
  const investedValued = calc.round2(valued.reduce((a, p) => a + calc.totalInvestment(p), 0));
  const app = calc.appreciation(investedValued, valuation);
  // Loans entered under Group Dashboard > Debt Management for this company count here too (property loans above are not repeated there).
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  const groupLoans = org?.org_group_id ? await groupLoanTotals(org.org_group_id, orgId) : { outstanding: 0, monthly_emi: 0 };
  return {
    ...out,
    total_invested: invested,
    valuation,
    valued_properties: valued.length,
    appreciation: valued.length ? app.amount : null,
    appreciation_pct: valued.length ? app.pct : null,
    outstanding_loans: calc.round2(loans.reduce((a, l) => a + num(l.outstanding_amount), 0) + groupLoans.outstanding),
    monthly_emi: calc.round2(loans.reduce((a, l) => a + calc.monthlyFinancing(l), 0) + groupLoans.monthly_emi),
  };
}

// Income, operating expenses and financing for one property over a period; rent and expenses come
// from the money ledger so they match every other report.
async function cashFlowFor(orgId, propertyId, from, to) {
  const [entries, loans, linked] = await Promise.all([
    prisma.zxLedgerEntry.findMany({ where: { org_id: orgId, property_id: propertyId, deleted_at: null, status: 'actual', entry_date: { gte: toDate(from), lte: toDate(to) } }, select: { type: true, amount: true, source_type: true } }),
    prisma.zxPropertyLoan.findMany({ where: { org_id: orgId, property_id: propertyId, deleted_at: null } }),
    groupLoansFor(orgId, [propertyId]),
  ]);
  const months = Math.max(1, (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7))) + 1);
  const income = entries.filter((e) => e.type === 'revenue' && e.source_type === 'rent_payment').reduce((a, e) => a + num(e.amount), 0);
  // operating expenses only: the money spent to acquire the property is an investment, not a running cost
  const expenses = entries.filter((e) => e.type === 'expense' && e.source_type !== 'property_acquisition').reduce((a, e) => a + num(e.amount), 0);
  const monthly = loans.reduce((a, l) => a + calc.monthlyFinancing(l), 0) + (linked.get(propertyId) || []).reduce((a, l) => a + (l.monthly_emi || 0), 0);
  const financing = calc.round2(monthly * months);
  return { from, to, months, ...calc.cashFlow({ income, expenses, financing }) };
}

async function get(orgId, ctx, id) {
  const p = await prisma.zxProperty.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!p) return { error: 'not_found' };
  const month = todayStr().slice(0, 7);
  const [units, loans, valuations, events, cash, acquisitions, linkedMap, vendorLinks, builderMap] = await Promise.all([
    prisma.zxPropertyUnit.findMany({
      where: { property_id: id, org_id: orgId, deleted_at: null },
      orderBy: [{ building: 'asc' }, { floor: 'asc' }, { name: 'asc' }],
      include: { leases: { where: { deleted_at: null, status: 'active' }, include: { tenant: { select: { id: true, name: true, company_name: true } } }, take: 1 } },
    }),
    ctx.canFinance ? prisma.zxPropertyLoan.findMany({ where: { property_id: id, org_id: orgId, deleted_at: null }, orderBy: { created_at: 'asc' } }) : [],
    ctx.canFinance ? prisma.zxPropertyValuation.findMany({ where: { property_id: id, org_id: orgId }, orderBy: [{ as_of: 'desc' }, { created_at: 'desc' }], take: 50 }) : [],
    prisma.zxPropertyEvent.findMany({ where: { property_id: id, org_id: orgId }, orderBy: [{ event_date: 'desc' }, { created_at: 'desc' }], take: 200 }),
    ctx.canFinance ? cashFlowFor(orgId, id, `${month}-01`, todayStr()) : null,
    ctx.canFinance ? prisma.zxLedgerEntry.findMany({ where: { org_id: orgId, property_id: id, source_type: 'property_acquisition', deleted_at: null }, orderBy: [{ entry_date: 'desc' }, { created_at: 'desc' }] }) : [],
    ctx.canFinance ? groupLoansFor(orgId, [id]) : new Map(),
    prisma.zxPropertyVendor.findMany({ where: { property_id: id, org_id: orgId, deleted_at: null }, orderBy: { created_at: 'asc' } }),
    partyNames(orgId, [p.builder_party_id]),
  ]);
  const vendorMap = await partyNames(orgId, vendorLinks.map((v) => v.vendor_party_id));
  const unitOut = units.map((u) => {
    const lease = u.leases[0] || null;
    return {
      id: u.id, name: u.name, building: u.building, floor: u.floor, unit_type: u.unit_type, area_value: num(u.area_value), status: u.status, ownership: u.ownership, notes: u.notes, list_price: num(u.list_price), list_rent: num(u.list_rent),
      ...(ctx.canFinance ? { allocated_cost: num(u.allocated_cost), valuation: num(u.valuation), valuation_date: u.valuation_date } : {}),
      tenant: lease ? { id: lease.tenant.id, name: lease.tenant.name, company_name: lease.tenant.company_name, lease_id: lease.id, monthly_rent: num(lease.monthly_rent) } : null,
    };
  });
  // the loans kept here, and the Debt Management loans against this property (read only here: one schedule, edited and paid under Group Dashboard > Debt Management)
  const ownLoans = loans.map((l) => ({ ...l, source: 'property', loan_amount: num(l.loan_amount), outstanding_amount: num(l.outstanding_amount), emi_amount: num(l.emi_amount), interest_rate: num(l.interest_rate), monthly_cost: calc.monthlyFinancing(l) }));
  const debtLoans = (linkedMap.get(id) || []).map((l) => ({
    id: `gd-${l.id}`, source: 'group_debt', loan_id: l.id, read_only: true, name: l.name, financing_type: l.loan_type, lender: l.lender, loan_amount: l.principal, outstanding_amount: l.summary.outstanding,
    emi_amount: l.emi_amount || 0, emi_frequency: l.emi_frequency, interest_rate: l.interest_rate, start_date: l.start_date, end_date: l.summary.end_date || null, status: l.summary.closed ? 'closed' : 'active',
    notes: l.notes, monthly_cost: l.monthly_emi || 0, emis_paid: l.summary.emis_paid, emis_pending: l.summary.emis_pending, emis_overdue: l.summary.emis_overdue, next_due: l.summary.next_due || null,
  }));
  const loanOut = [...ownLoans, ...debtLoans];
  const extra = {
    builder: builderMap.get(p.builder_party_id) || null,
    vendors: vendorLinks.map((v) => ({ id: v.id, vendor_party_id: v.vendor_party_id, vendor: vendorMap.get(v.vendor_party_id) || null, role: v.role, notes: v.notes })),
    units: unitOut,
    events: events.map((e) => ({ ...e, amount: num(e.amount) })),
    // the plan for buying it (Purchase timeline): steps with planned and done dates
    purchase_steps: await require('./purchaseSteps.service').stepsFor(orgId, id, ctx),
    ...(ctx.canFinance
      ? {
          loans: loanOut,
          valuations: valuations.map((v) => ({ ...v, value: num(v.value) })),
          outstanding_loan: calc.round2(loanOut.reduce((a, l) => a + (l.status === 'closed' ? 0 : l.outstanding_amount), 0)),
          monthly_financing: calc.round2(loanOut.reduce((a, l) => a + l.monthly_cost, 0)),
          cash_flow: cash,
          acquisition_costs: acquisitions.map((a) => ({ id: a.source_id, cost_type: a.service_type, amount: num(a.amount), entry_date: dayOf(a.entry_date), payment_mode: a.payment_mode, reference: a.reference, notes: a.description })),
          acquisition_total: calc.round2(acquisitions.reduce((t, a) => t + num(a.amount), 0)),
        }
      : {}),
  };
  return { property: propertyOut(p, ctx, extra) };
}

function forbiddenFields(input, ctx) {
  return !ctx.canFinance && FINANCE_FIELDS.some((f) => input[f] !== undefined);
}

// A builder must be a Builder (or any non-vendor-only) party of this company; a commission deal needs its percentage and something on offer.
async function checkListing(orgId, input, current = {}) {
  const builderId = input.builder_party_id === undefined ? current.builder_party_id : input.builder_party_id;
  if (builderId && input.builder_party_id !== undefined) {
    const party = await prisma.zxParty.findFirst({ where: { id: builderId, org_id: orgId, deleted_at: null }, select: { kind: true } });
    if (!party || party.kind !== 'builder') return 'builder_invalid';
  }
  const mode = input.deal_mode ?? current.deal_mode ?? 'own_inventory';
  const listing = input.listing_type ?? current.listing_type ?? 'own';
  const pct = input.commission_pct === undefined ? num(current.commission_pct) : input.commission_pct;
  if (mode === 'commission') {
    if (listing === 'own') return 'listing_required';
    if (!(pct > 0)) return 'commission_required';
  }
  return null;
}

async function create(orgId, actorId, ctx, input) {
  if (forbiddenFields(input, ctx)) return { error: 'finance_only' };
  const bad = await checkListing(orgId, input);
  if (bad) return { error: bad };
  const { purchase_date, possession_date, ...rest } = input;
  const property = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, orgId);
    const created = await tx.zxProperty.create({ data: { org_id: orgId, created_by: actorId, code, ...rest, purchase_date: toDate(purchase_date), possession_date: toDate(possession_date) } });
    if (purchase_date || calc.COST_FIELDS.some((f) => Number(rest[f]) > 0)) {
      await addEvent(tx, orgId, actorId, { property_id: created.id, kind: 'purchase', event_date: purchase_date || todayStr(), title: 'Property recorded', amount: calc.totalInvestment(created) || null });
    }
    return created;
  });
  await writeAudit(null, { orgId, actorId, entity: 'property', entityId: property.id, action: 'create', after: snapshot(property) });
  return get(orgId, ctx, property.id);
}

async function update(orgId, actorId, ctx, id, input) {
  const before = await prisma.zxProperty.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  if (forbiddenFields(input, ctx)) return { error: 'finance_only' };
  const bad = await checkListing(orgId, input, before);
  if (bad) return { error: bad };
  const { purchase_date, possession_date, ...rest } = input;
  await prisma.zxProperty.update({ where: { id }, data: { ...rest, ...(purchase_date !== undefined ? { purchase_date: toDate(purchase_date) } : {}), ...(possession_date !== undefined ? { possession_date: toDate(possession_date) } : {}) } });
  const after = await prisma.zxProperty.findUnique({ where: { id } });
  if (input.status && input.status !== before.status) {
    await addEvent(prisma, orgId, actorId, { property_id: id, kind: 'status', title: `Status: ${before.status} -> ${after.status}` });
  }
  const costChanged = FINANCE_FIELDS.some((f) => input[f] !== undefined && Number(input[f]) !== num(before[f]));
  await writeAudit(null, { orgId, actorId, entity: 'property', entityId: id, action: costChanged ? 'update_costs' : 'update', before: snapshot(before), after: snapshot(after) });
  return get(orgId, ctx, id);
}

async function remove(orgId, actorId, id) {
  const before = await prisma.zxProperty.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  const active = await prisma.zxLease.count({ where: { property_id: id, org_id: orgId, deleted_at: null, status: 'active' } });
  if (active > 0) return { error: 'has_active_leases' };
  await prisma.zxProperty.update({ where: { id }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'property', entityId: id, action: 'delete', before: snapshot(before) });
  return { ok: true };
}

// ---- units ----
async function liveProperty(orgId, id) {
  return prisma.zxProperty.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
}

async function addUnit(orgId, actorId, ctx, propertyId, input) {
  if (!(await liveProperty(orgId, propertyId))) return { error: 'not_found' };
  if (!ctx.canFinance && input.allocated_cost !== undefined) return { error: 'finance_only' };
  if (input.status === 'sold') return { error: 'sold_via_sale' };
  const dup = await prisma.zxPropertyUnit.findFirst({ where: { org_id: orgId, property_id: propertyId, deleted_at: null, name: { equals: input.name, mode: 'insensitive' }, building: input.building ?? null, floor: input.floor ?? null }, select: { id: true } });
  if (dup) return { error: 'duplicate_unit' };
  const unit = await prisma.zxPropertyUnit.create({ data: { org_id: orgId, property_id: propertyId, ...input } });
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, unit_id: unit.id, kind: 'status', title: `Unit added: ${unit.name}` });
  await writeAudit(null, { orgId, actorId, entity: 'property_unit', entityId: unit.id, action: 'create', after: { name: unit.name, status: unit.status } });
  return get(orgId, ctx, propertyId);
}

async function updateUnit(orgId, actorId, ctx, propertyId, unitId, input) {
  const before = await prisma.zxPropertyUnit.findFirst({ where: { id: unitId, property_id: propertyId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  if (!ctx.canFinance && input.allocated_cost !== undefined) return { error: 'finance_only' };
  if (before.status === 'sold' && input.status && input.status !== 'sold') return { error: 'unit_sold' };
  if (input.status === 'sold') return { error: 'sold_via_sale' };
  if (input.status && input.status !== 'rented' && before.status === 'rented') {
    const active = await prisma.zxLease.count({ where: { unit_id: unitId, org_id: orgId, deleted_at: null, status: 'active' } });
    if (active > 0) return { error: 'unit_has_lease' };
  }
  if (input.status === 'rented' && before.status !== 'rented') return { error: 'rented_via_lease' };
  await prisma.zxPropertyUnit.update({ where: { id: unitId }, data: input });
  const after = await prisma.zxPropertyUnit.findUnique({ where: { id: unitId } });
  if (input.status && input.status !== before.status) await addEvent(prisma, orgId, actorId, { property_id: propertyId, unit_id: unitId, kind: 'status', title: `${after.name}: ${before.status} -> ${after.status}` });
  await writeAudit(null, { orgId, actorId, entity: 'property_unit', entityId: unitId, action: 'update', before: { name: before.name, status: before.status }, after: { name: after.name, status: after.status } });
  return get(orgId, ctx, propertyId);
}

async function removeUnit(orgId, actorId, ctx, propertyId, unitId) {
  const before = await prisma.zxPropertyUnit.findFirst({ where: { id: unitId, property_id: propertyId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  if (before.status === 'sold') return { error: 'unit_sold' };
  const active = await prisma.zxLease.count({ where: { unit_id: unitId, org_id: orgId, deleted_at: null, status: 'active' } });
  if (active > 0) return { error: 'unit_has_lease' };
  await prisma.zxPropertyUnit.update({ where: { id: unitId }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'property_unit', entityId: unitId, action: 'delete', before: { name: before.name } });
  return get(orgId, ctx, propertyId);
}

// ---- vendors involved in a property / builder project ----
async function addVendor(orgId, actorId, ctx, propertyId, input) {
  if (!(await liveProperty(orgId, propertyId))) return { error: 'not_found' };
  const party = await prisma.zxParty.findFirst({ where: { id: input.vendor_party_id, org_id: orgId, deleted_at: null }, select: { kind: true, name: true } });
  if (!party || !['vendor', 'both'].includes(party.kind)) return { error: 'vendor_invalid' };
  const dup = await prisma.zxPropertyVendor.findFirst({ where: { org_id: orgId, property_id: propertyId, vendor_party_id: input.vendor_party_id, deleted_at: null, role: input.role ?? null }, select: { id: true } });
  if (dup) return { error: 'duplicate_vendor' };
  const row = await prisma.zxPropertyVendor.create({ data: { org_id: orgId, created_by: actorId, property_id: propertyId, vendor_party_id: input.vendor_party_id, role: input.role || null, notes: input.notes || null } });
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, kind: 'note', title: `Vendor added: ${party.name}${input.role ? ` (${input.role})` : ''}` });
  await writeAudit(null, { orgId, actorId, entity: 'property_vendor', entityId: row.id, action: 'create', after: { vendor_party_id: row.vendor_party_id, role: row.role } });
  return get(orgId, ctx, propertyId);
}

async function removeVendor(orgId, actorId, ctx, propertyId, linkId) {
  const before = await prisma.zxPropertyVendor.findFirst({ where: { id: linkId, property_id: propertyId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  await prisma.zxPropertyVendor.update({ where: { id: linkId }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'property_vendor', entityId: linkId, action: 'delete', before: { vendor_party_id: before.vendor_party_id, role: before.role } });
  return get(orgId, ctx, propertyId);
}

// Builders tab: one row per builder with their projects, units and what Zephyr has closed / earned on them.
async function builderSummary(orgId, ctx) {
  const [builders, props] = await Promise.all([
    prisma.zxParty.findMany({ where: { org_id: orgId, deleted_at: null, kind: 'builder' }, orderBy: { name: 'asc' }, select: { id: true, name: true, company_name: true, city: true, phone: true, status: true } }),
    prisma.zxProperty.findMany({ where: { org_id: orgId, deleted_at: null, listing_type: { not: 'own' } }, select: { id: true, builder_party_id: true, listing_type: true, deal_mode: true } }),
  ]);
  const ids = props.map((p) => p.id);
  const [units, sales] = await Promise.all([
    ids.length ? prisma.zxPropertyUnit.groupBy({ by: ['property_id', 'status'], where: { org_id: orgId, deleted_at: null, property_id: { in: ids } }, _count: { _all: true } }) : [],
    ids.length ? prisma.zxPropertySale.findMany({ where: { org_id: orgId, deleted_at: null, property_id: { in: ids } }, select: { property_id: true, sale_value: true, realized_profit: true } }) : [],
  ]);
  const rows = builders.map((b) => {
    const mine = props.filter((p) => p.builder_party_id === b.id);
    const mineIds = new Set(mine.map((p) => p.id));
    const u = { total: 0, available: 0, sold: 0, rented: 0, held: 0 };
    for (const r of units.filter((x) => mineIds.has(x.property_id))) {
      u.total += r._count._all;
      if (u[r.status] !== undefined) u[r.status] += r._count._all;
    }
    const deals = sales.filter((s) => mineIds.has(s.property_id));
    return {
      ...b,
      projects: mine.length,
      for_sale: mine.filter((p) => p.listing_type === 'sale').length,
      for_purchase: mine.filter((p) => p.listing_type === 'purchase').length,
      for_rent: mine.filter((p) => p.listing_type === 'rent').length,
      units: u,
      deals: deals.length,
      deal_value: calc.round2(deals.reduce((a, s) => a + num(s.sale_value), 0)),
      ...(ctx.canFinance ? { earned: calc.round2(deals.reduce((a, s) => a + num(s.realized_profit), 0)) } : {}),
    };
  });
  const unassigned = props.filter((p) => !p.builder_party_id).length;
  return { builders: rows, unassigned_projects: unassigned };
}

// Units Zephyr owns that nobody is renting right now, for the lease form.
async function rentableUnits(orgId) {
  const units = await prisma.zxPropertyUnit.findMany({
    where: { org_id: orgId, deleted_at: null, ownership: 'zephyr', status: { notIn: ['sold', 'rented'] }, property: { deleted_at: null, status: { not: 'sold' } }, leases: { none: { deleted_at: null, status: 'active' } } },
    include: { property: { select: { id: true, code: true, name: true } } },
    orderBy: [{ property: { name: 'asc' } }, { name: 'asc' }],
  });
  return units.map((u) => ({ id: u.id, name: u.name, floor: u.floor, building: u.building, status: u.status, property: `${u.property.code} ${u.property.name}`, property_id: u.property.id }));
}

// ---- loans (finance) ----
async function addLoan(orgId, actorId, ctx, propertyId, input) {
  if (!(await liveProperty(orgId, propertyId))) return { error: 'not_found' };
  if (input.start_date && input.end_date && input.end_date < input.start_date) return { error: 'bad_dates' };
  const { start_date, end_date, ...rest } = input;
  const loan = await prisma.zxPropertyLoan.create({ data: { org_id: orgId, property_id: propertyId, ...rest, start_date: toDate(start_date), end_date: toDate(end_date) } });
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, kind: 'loan', title: `Loan added${loan.lender ? `: ${loan.lender}` : ''}`, amount: num(loan.loan_amount) });
  await writeAudit(null, { orgId, actorId, entity: 'property_loan', entityId: loan.id, action: 'create', after: { lender: loan.lender, loan_amount: num(loan.loan_amount), emi_amount: num(loan.emi_amount) } });
  return get(orgId, ctx, propertyId);
}

async function updateLoan(orgId, actorId, ctx, propertyId, loanId, input) {
  const before = await prisma.zxPropertyLoan.findFirst({ where: { id: loanId, property_id: propertyId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  const start = input.start_date !== undefined ? input.start_date : dayOf(before.start_date);
  const end = input.end_date !== undefined ? input.end_date : dayOf(before.end_date);
  if (start && end && end < start) return { error: 'bad_dates' };
  const { start_date, end_date, ...rest } = input;
  await prisma.zxPropertyLoan.update({ where: { id: loanId }, data: { ...rest, ...(start_date !== undefined ? { start_date: toDate(start_date) } : {}), ...(end_date !== undefined ? { end_date: toDate(end_date) } : {}) } });
  const after = await prisma.zxPropertyLoan.findUnique({ where: { id: loanId } });
  await writeAudit(null, { orgId, actorId, entity: 'property_loan', entityId: loanId, action: 'update', before: { outstanding: num(before.outstanding_amount), emi: num(before.emi_amount), status: before.status }, after: { outstanding: num(after.outstanding_amount), emi: num(after.emi_amount), status: after.status } });
  return get(orgId, ctx, propertyId);
}

async function removeLoan(orgId, actorId, ctx, propertyId, loanId) {
  const before = await prisma.zxPropertyLoan.findFirst({ where: { id: loanId, property_id: propertyId, org_id: orgId, deleted_at: null } });
  if (!before) return { error: 'not_found' };
  await prisma.zxPropertyLoan.update({ where: { id: loanId }, data: { deleted_at: new Date() } });
  await writeAudit(null, { orgId, actorId, entity: 'property_loan', entityId: loanId, action: 'delete', before: { lender: before.lender, loan_amount: num(before.loan_amount) } });
  return get(orgId, ctx, propertyId);
}

// ---- valuation (manual only; never touches the P&L) ----
async function syncLatestValuation(orgId, propertyId) {
  const latest = await prisma.zxPropertyValuation.findFirst({ where: { org_id: orgId, property_id: propertyId, unit_id: null }, orderBy: [{ as_of: 'desc' }, { created_at: 'desc' }] });
  await prisma.zxProperty.update({ where: { id: propertyId }, data: latest ? { valuation: latest.value, valuation_date: latest.as_of, valuation_notes: latest.notes } : { valuation: null, valuation_date: null, valuation_notes: null } });
}

async function addValuation(orgId, actorId, ctx, propertyId, input) {
  if (!(await liveProperty(orgId, propertyId))) return { error: 'not_found' };
  if (input.as_of > todayStr()) return { error: 'future_valuation' };
  if (input.unit_id) {
    const unit = await prisma.zxPropertyUnit.findFirst({ where: { id: input.unit_id, property_id: propertyId, org_id: orgId, deleted_at: null } });
    if (!unit) return { error: 'not_found' };
  }
  const row = await prisma.zxPropertyValuation.create({ data: { org_id: orgId, property_id: propertyId, unit_id: input.unit_id || null, value: input.value, as_of: toDate(input.as_of), notes: input.notes || null, created_by: actorId } });
  if (input.unit_id) await prisma.zxPropertyUnit.update({ where: { id: input.unit_id }, data: { valuation: input.value, valuation_date: toDate(input.as_of) } });
  else await syncLatestValuation(orgId, propertyId);
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, unit_id: input.unit_id || null, kind: 'valuation', event_date: input.as_of, title: 'Valuation updated (manual)', amount: input.value, notes: input.notes, source_type: 'valuation', source_id: row.id });
  await writeAudit(null, { orgId, actorId, entity: 'property_valuation', entityId: row.id, action: 'create', after: { property_id: propertyId, unit_id: input.unit_id || null, value: input.value, as_of: input.as_of } });
  return get(orgId, ctx, propertyId);
}

async function addAcquisitionCost(orgId, actorId, ctx, propertyId, input) {
  const property = await liveProperty(orgId, propertyId);
  if (!property) return { error: 'not_found' };
  if (input.entry_date > todayStr()) return { error: 'future_cost' };
  if (!(await posting.periodsOpen(orgId, [input.entry_date]))) return { error: 'period_closed' };
  const field = ACQUISITION_FIELD[input.cost_type];
  const sourceId = crypto.randomUUID();
  await posting.post(orgId, actorId, {
    type: 'expense', category: ACQUISITION_CATEGORY, amount: input.amount, property_id: propertyId, entry_date: input.entry_date,
    payment_mode: input.payment_mode || null, reference: input.reference || null, description: input.notes || null,
    service_type: input.cost_type, source_type: 'property_acquisition', source_id: sourceId,
  });
  await prisma.zxProperty.update({ where: { id: propertyId }, data: { [field]: { increment: input.amount } } });
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, kind: input.cost_type === 'construction' || input.cost_type === 'renovation' ? input.cost_type : 'purchase', event_date: input.entry_date, title: `Acquisition cost: ${input.cost_type}`, amount: input.amount, notes: input.notes });
  await writeAudit(null, { orgId, actorId, entity: 'property_acquisition', entityId: sourceId, action: 'create', after: { property_id: propertyId, cost_type: input.cost_type, amount: input.amount, entry_date: input.entry_date } });
  return get(orgId, ctx, propertyId);
}

async function removeAcquisitionCost(orgId, actorId, ctx, propertyId, costId) {
  const row = await prisma.zxLedgerEntry.findFirst({ where: { org_id: orgId, property_id: propertyId, source_type: 'property_acquisition', source_id: costId, deleted_at: null } });
  if (!row) return { error: 'not_found' };
  if (!(await posting.periodsOpen(orgId, [dayOf(row.entry_date)]))) return { error: 'period_closed' };
  await posting.voidSource(orgId, actorId, 'property_acquisition', costId);
  const field = ACQUISITION_FIELD[row.service_type];
  const property = await liveProperty(orgId, propertyId);
  if (field && property) await prisma.zxProperty.update({ where: { id: propertyId }, data: { [field]: Math.max(0, Number(property[field] || 0) - Number(row.amount)) } });
  await writeAudit(null, { orgId, actorId, entity: 'property_acquisition', entityId: costId, action: 'delete', before: { cost_type: row.service_type, amount: num(row.amount), entry_date: dayOf(row.entry_date) } });
  return get(orgId, ctx, propertyId);
}

async function removeValuation(orgId, actorId, ctx, propertyId, valuationId) {
  const row = await prisma.zxPropertyValuation.findFirst({ where: { id: valuationId, property_id: propertyId, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  await prisma.zxPropertyValuation.delete({ where: { id: valuationId } });
  if (row.unit_id) {
    const latest = await prisma.zxPropertyValuation.findFirst({ where: { org_id: orgId, unit_id: row.unit_id }, orderBy: [{ as_of: 'desc' }, { created_at: 'desc' }] });
    await prisma.zxPropertyUnit.update({ where: { id: row.unit_id }, data: latest ? { valuation: latest.value, valuation_date: latest.as_of } : { valuation: null, valuation_date: null } });
  } else await syncLatestValuation(orgId, propertyId);
  await writeAudit(null, { orgId, actorId, entity: 'property_valuation', entityId: valuationId, action: 'delete', before: { value: num(row.value), as_of: dayOf(row.as_of) } });
  return get(orgId, ctx, propertyId);
}

async function updateValuation(orgId, actorId, ctx, propertyId, valuationId, input) {
  const row = await prisma.zxPropertyValuation.findFirst({ where: { id: valuationId, property_id: propertyId, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  if (input.as_of && input.as_of > todayStr()) return { error: 'future_valuation' };
  const data = {
    ...(input.value !== undefined ? { value: input.value } : {}),
    ...(input.as_of ? { as_of: toDate(input.as_of) } : {}),
    ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
  };
  const next = await prisma.zxPropertyValuation.update({ where: { id: valuationId }, data });
  if (row.unit_id) {
    const latest = await prisma.zxPropertyValuation.findFirst({ where: { org_id: orgId, unit_id: row.unit_id }, orderBy: [{ as_of: 'desc' }, { created_at: 'desc' }] });
    await prisma.zxPropertyUnit.update({ where: { id: row.unit_id }, data: latest ? { valuation: latest.value, valuation_date: latest.as_of } : { valuation: null, valuation_date: null } });
  } else await syncLatestValuation(orgId, propertyId);
  await writeAudit(null, { orgId, actorId, entity: 'property_valuation', entityId: valuationId, action: 'update', before: { value: num(row.value), as_of: dayOf(row.as_of) }, after: { value: num(next.value), as_of: dayOf(next.as_of) } });
  return get(orgId, ctx, propertyId);
}

// ---- timeline notes ----
async function updateEvent(orgId, actorId, ctx, propertyId, eventId, input) {
  const row = await prisma.zxPropertyEvent.findFirst({ where: { id: eventId, property_id: propertyId, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  if (row.source_type) return { error: 'system_event' };
  if (input.amount !== null && input.amount !== undefined && !ctx.canFinance) return { error: 'finance_only' };
  const data = {
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.event_date ? { event_date: toDate(input.event_date) } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.amount !== undefined ? { amount: input.amount } : {}),
    ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
  };
  await prisma.zxPropertyEvent.update({ where: { id: eventId }, data });
  await writeAudit(null, { orgId, actorId, entity: 'property_event', entityId: eventId, action: 'update', before: { title: row.title }, after: { title: data.title || row.title } });
  return get(orgId, ctx, propertyId);
}

async function removeEvent(orgId, actorId, ctx, propertyId, eventId) {
  const row = await prisma.zxPropertyEvent.findFirst({ where: { id: eventId, property_id: propertyId, org_id: orgId } });
  if (!row) return { error: 'not_found' };
  if (row.source_type) return { error: 'system_event' };
  await prisma.zxPropertyEvent.delete({ where: { id: eventId } });
  await writeAudit(null, { orgId, actorId, entity: 'property_event', entityId: eventId, action: 'delete', before: { title: row.title } });
  return get(orgId, ctx, propertyId);
}

async function addNote(orgId, actorId, ctx, propertyId, input) {
  if (!(await liveProperty(orgId, propertyId))) return { error: 'not_found' };
  if (input.amount !== null && input.amount !== undefined && !ctx.canFinance) return { error: 'finance_only' };
  await addEvent(prisma, orgId, actorId, { property_id: propertyId, unit_id: input.unit_id, kind: input.kind, event_date: input.event_date, title: input.title, amount: input.amount, notes: input.notes });
  return get(orgId, ctx, propertyId);
}

module.exports = {
  PROPERTY_TYPES, PROPERTY_STATUSES, UNIT_STATUSES, FINANCE_FIELDS, EVENT_KINDS, LISTING_TYPES, DEAL_MODES,
  vendorLinkSchema, addVendor, removeVendor, builderSummary,
  createPropertySchema, updatePropertySchema, listQuerySchema, unitCreateSchema, unitUpdateSchema, loanCreateSchema, loanUpdateSchema, valuationSchema, acquisitionSchema, eventSchema,
  addEvent, cashFlowFor, propertyOut, liveProperty,
  list, summary, rentableUnits, get, create, update, remove, addUnit, updateUnit, removeUnit, addLoan, updateLoan, removeLoan, addValuation, addAcquisitionCost, removeAcquisitionCost, updateValuation, removeValuation, addNote, updateEvent, removeEvent,
};
