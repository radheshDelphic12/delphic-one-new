const { z } = require('zod');
const prisma = require('../../config/db');

// People > Subscriptions: the AI / tool subscriptions the company holds (Claude, Cursor, ...), grouped by category. Each has a number of slots,
// the people using it, the dates it runs between, and, when an employee paid, whether they were reimbursed.

const SOON_DAYS = 30; // "expiring" = ends within this many days
const PAID_BY = ['company', 'employee'];
const CLAIM = ['pending', 'claimed', 'reimbursed'];
const ymd = (d) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (s) => (s ? new Date(`${s}T00:00:00Z`) : null);
const todayUtc = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);

const text = (max) => z.string().trim().max(max).nullable().optional().transform((v) => (v === undefined ? undefined : v || null));
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31'); // dates stay plain YYYY-MM-DD strings here
const fields = {
  category_id: uuid,
  name: z.string().trim().min(1).max(120),
  account_ref: text(200),
  slots: z.number().int().min(1).max(10000),
  used_by_ids: z.array(uuid).max(500).transform((v) => [...new Set(v)]),
  paid_by: z.enum(PAID_BY),
  purchased_by_id: uuid.nullable(),
  start_date: day,
  end_date: day.nullable(),
  cost: z.number().min(0).max(100000000).nullable(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  reimbursement_status: z.enum(['not_needed', ...CLAIM]),
  reimbursed_on: day.nullable(),
  notes: text(2000),
};
const createSchema = z.object({ ...fields, account_ref: fields.account_ref, used_by_ids: fields.used_by_ids.optional(), paid_by: fields.paid_by.optional(), purchased_by_id: fields.purchased_by_id.optional(), end_date: day, // the end date is required so every subscription can be followed to its end
   cost: fields.cost.optional(), currency: fields.currency.optional(), reimbursement_status: fields.reimbursement_status.optional(), reimbursed_on: fields.reimbursed_on.optional(), notes: fields.notes, slots: fields.slots.optional() });
const updateSchema = z.object(Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])))
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });
const categorySchema = z.object({ name: z.string().trim().min(1).max(60) });
const listQuery = z.object({
  category_id: uuid.optional(),
  status: z.enum(['active', 'expiring', 'expired', 'upcoming', 'all']).optional(),
  reimbursement: z.enum(['open', 'pending', 'claimed', 'reimbursed']).optional(), // open = pending or claimed
  person_id: uuid.optional(),
  q: z.string().trim().max(100).optional(),
});

function statusOf(row, today = todayUtc()) {
  if (row.end_date && row.end_date < today) return 'expired';
  if (row.start_date > today) return 'upcoming';
  if (row.end_date && (row.end_date - today) / 86400000 <= SOON_DAYS) return 'expiring';
  return 'active';
}
const daysLeft = (row, today = todayUtc()) => (row.end_date ? Math.round((row.end_date - today) / 86400000) : null);

async function peopleMap(orgId, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, id: { in: unique } }, select: { id: true, employee_code: true, person: { select: { name: true } } } });
  return new Map(rows.map((m) => [m.id, { id: m.id, name: m.person?.name || 'Unknown', employee_code: m.employee_code || null }]));
}

function shape(row, people, today) {
  const used = row.used_by_ids || [];
  return {
    id: row.id, category_id: row.category_id, category: row.category?.name || null, name: row.name, account_ref: row.account_ref,
    slots: row.slots, used: used.length, free: Math.max(0, row.slots - used.length),
    used_by_ids: used, used_by: used.map((id) => people.get(id) || { id, name: 'Unknown', employee_code: null }),
    paid_by: row.paid_by, purchased_by_id: row.purchased_by_id, purchased_by: row.purchased_by_id ? people.get(row.purchased_by_id) || { id: row.purchased_by_id, name: 'Unknown', employee_code: null } : null,
    start_date: ymd(row.start_date), end_date: ymd(row.end_date), status: statusOf(row, today), days_left: daysLeft(row, today),
    cost: row.cost === null || row.cost === undefined ? null : Number(row.cost), currency: row.currency,
    reimbursement_status: row.reimbursement_status, reimbursed_on: ymd(row.reimbursed_on), notes: row.notes,
  };
}

/** The register: every subscription (filtered), plus per-category totals worked out from all of them so the cards stay put while filtering. */
async function list(orgId, query) {
  const today = todayUtc();
  const [categories, all] = await Promise.all([
    prisma.subscriptionCategory.findMany({ where: { org_id: orgId }, orderBy: { name: 'asc' } }),
    prisma.toolSubscription.findMany({ where: { org_id: orgId }, include: { category: { select: { name: true } } }, orderBy: [{ end_date: 'asc' }, { name: 'asc' }] }),
  ]);
  const people = await peopleMap(orgId, all.flatMap((r) => [...(r.used_by_ids || []), r.purchased_by_id]));
  const shaped = all.map((r) => shape(r, people, today));
  const live = (r) => r.status !== 'expired';
  const cards = categories.map((c) => {
    const mine = shaped.filter((r) => r.category_id === c.id);
    const running = mine.filter(live);
    return {
      id: c.id, name: c.name, subscriptions: mine.length, running: running.length,
      slots: running.reduce((n, r) => n + r.slots, 0), used: running.reduce((n, r) => n + r.used, 0),
      people: new Set(running.flatMap((r) => r.used_by_ids)).size,
      expiring: mine.filter((r) => r.status === 'expiring').length, expired: mine.filter((r) => r.status === 'expired').length,
      to_reimburse: mine.filter((r) => r.paid_by === 'employee' && ['pending', 'claimed'].includes(r.reimbursement_status)).length,
    };
  });
  const q = (query.q || '').toLowerCase();
  const rows = shaped.filter((r) => {
    if (query.category_id && r.category_id !== query.category_id) return false;
    if (query.status && query.status !== 'all' && r.status !== query.status) return false;
    if (query.reimbursement) {
      if (r.paid_by !== 'employee') return false;
      if (query.reimbursement === 'open' ? !['pending', 'claimed'].includes(r.reimbursement_status) : r.reimbursement_status !== query.reimbursement) return false;
    }
    if (query.person_id && !r.used_by_ids.includes(query.person_id) && r.purchased_by_id !== query.person_id) return false;
    if (q && ![r.name, r.category, r.account_ref, r.notes, r.purchased_by?.name, ...r.used_by.map((u) => u.name)].some((v) => v && v.toLowerCase().includes(q))) return false;
    return true;
  });
  const running = shaped.filter(live);
  return {
    categories: cards, rows,
    totals: {
      subscriptions: shaped.length, running: running.length, slots: running.reduce((n, r) => n + r.slots, 0), used: running.reduce((n, r) => n + r.used, 0),
      expiring: shaped.filter((r) => r.status === 'expiring').length, expired: shaped.filter((r) => r.status === 'expired').length,
      to_reimburse: shaped.filter((r) => r.paid_by === 'employee' && ['pending', 'claimed'].includes(r.reimbursement_status)).length,
    },
  };
}

/** Who has what: every person using (or having bought) a subscription that is still running, with the tools listed. */
async function byPerson(orgId, { includeExpired = false } = {}) {
  const today = todayUtc();
  const all = await prisma.toolSubscription.findMany({ where: { org_id: orgId }, include: { category: { select: { name: true } } } });
  const people = await peopleMap(orgId, all.flatMap((r) => r.used_by_ids || []));
  const out = new Map();
  for (const row of all) {
    const status = statusOf(row, today);
    if (!includeExpired && status === 'expired') continue;
    for (const id of row.used_by_ids || []) {
      const p = people.get(id) || { id, name: 'Unknown', employee_code: null };
      if (!out.has(id)) out.set(id, { ...p, subscriptions: [] });
      out.get(id).subscriptions.push({ id: row.id, name: row.name, category: row.category.name, status, end_date: ymd(row.end_date) });
    }
  }
  return { people: [...out.values()].map((p) => ({ ...p, count: p.subscriptions.length })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
}

async function checkLinks(orgId, input, current) {
  if (input.category_id && !(await prisma.subscriptionCategory.findFirst({ where: { id: input.category_id, org_id: orgId }, select: { id: true } }))) return 'bad_category';
  const ids = [...(input.used_by_ids || []), ...(input.purchased_by_id ? [input.purchased_by_id] : [])];
  if (ids.length && (await prisma.orgMembership.count({ where: { org_id: orgId, id: { in: [...new Set(ids)] } } })) !== new Set(ids).size) return 'bad_people';
  const slots = input.slots ?? current?.slots;
  const used = input.used_by_ids ?? current?.used_by_ids ?? [];
  if (slots !== undefined && used.length > slots) return 'too_many_users';
  const start = input.start_date !== undefined ? input.start_date : ymd(current?.start_date);
  const end = input.end_date !== undefined ? input.end_date : ymd(current?.end_date);
  if (start && end && end < start) return 'bad_dates';
  return null;
}

/** Reimbursement only applies when an employee paid: otherwise it is "not needed", and "reimbursed" always carries a date. */
function claimData(input, current) {
  const paidBy = input.paid_by ?? current?.paid_by ?? 'company';
  if (paidBy === 'company') return { paid_by: 'company', purchased_by_id: null, reimbursement_status: 'not_needed', reimbursed_on: null };
  const status = input.reimbursement_status && input.reimbursement_status !== 'not_needed' ? input.reimbursement_status : (current?.reimbursement_status && current.reimbursement_status !== 'not_needed' ? current.reimbursement_status : 'pending');
  const was = current?.reimbursed_on ? ymd(current.reimbursed_on) : null;
  const on = status === 'reimbursed' ? (input.reimbursed_on || was || ymd(todayUtc())) : null;
  return { paid_by: 'employee', reimbursement_status: status, reimbursed_on: toDate(on), ...(input.purchased_by_id !== undefined ? { purchased_by_id: input.purchased_by_id } : {}) };
}

const dataOf = (input) => Object.fromEntries(Object.entries({
  category_id: input.category_id, name: input.name, account_ref: input.account_ref, slots: input.slots, used_by_ids: input.used_by_ids,
  start_date: input.start_date ? toDate(input.start_date) : undefined, end_date: input.end_date === undefined ? undefined : toDate(input.end_date),
  cost: input.cost, currency: input.currency, notes: input.notes,
}).filter(([, v]) => v !== undefined));

async function one(orgId, id) {
  const row = await prisma.toolSubscription.findFirst({ where: { id, org_id: orgId }, include: { category: { select: { name: true } } } });
  if (!row) return null;
  return shape(row, await peopleMap(orgId, [...(row.used_by_ids || []), row.purchased_by_id]), todayUtc());
}

async function create(orgId, input) {
  const bad = await checkLinks(orgId, input, null);
  if (bad) return { error: bad };
  const used = input.used_by_ids || [];
  const slots = input.slots ?? Math.max(1, used.length);
  if (used.length > slots) return { error: 'too_many_users' };
  if (input.paid_by === 'employee' && !input.purchased_by_id) return { error: 'purchaser_required' };
  const row = await prisma.toolSubscription.create({ data: { org_id: orgId, ...dataOf(input), slots, used_by_ids: used, ...claimData(input, null) } });
  return { subscription: await one(orgId, row.id) };
}

async function update(orgId, id, input) {
  const current = await prisma.toolSubscription.findFirst({ where: { id, org_id: orgId } });
  if (!current) return { error: 'not_found' };
  const bad = await checkLinks(orgId, input, current);
  if (bad) return { error: bad };
  const claim = claimData(input, current);
  if (claim.paid_by === 'employee' && !(claim.purchased_by_id ?? current.purchased_by_id)) return { error: 'purchaser_required' };
  await prisma.toolSubscription.update({ where: { id }, data: { ...dataOf(input), ...claim } });
  return { subscription: await one(orgId, id) };
}

async function remove(orgId, id) {
  const { count } = await prisma.toolSubscription.deleteMany({ where: { id, org_id: orgId } });
  return count ? { ok: true } : { error: 'not_found' };
}

async function createCategory(orgId, { name }) {
  if (await prisma.subscriptionCategory.findFirst({ where: { org_id: orgId, name: { equals: name, mode: 'insensitive' } }, select: { id: true } })) return { error: 'category_exists' };
  return { category: await prisma.subscriptionCategory.create({ data: { org_id: orgId, name } }) };
}
async function renameCategory(orgId, id, { name }) {
  const c = await prisma.subscriptionCategory.findFirst({ where: { id, org_id: orgId } });
  if (!c) return { error: 'not_found' };
  if (await prisma.subscriptionCategory.findFirst({ where: { org_id: orgId, id: { not: id }, name: { equals: name, mode: 'insensitive' } }, select: { id: true } })) return { error: 'category_exists' };
  return { category: await prisma.subscriptionCategory.update({ where: { id }, data: { name } }) };
}
async function removeCategory(orgId, id) {
  const c = await prisma.subscriptionCategory.findFirst({ where: { id, org_id: orgId } });
  if (!c) return { error: 'not_found' };
  if (await prisma.toolSubscription.count({ where: { org_id: orgId, category_id: id } })) return { error: 'category_in_use' };
  await prisma.subscriptionCategory.delete({ where: { id } });
  return { ok: true };
}

module.exports = { createSchema, updateSchema, categorySchema, listQuery, list, byPerson, create, update, remove, createCategory, renameCategory, removeCategory, statusOf };
