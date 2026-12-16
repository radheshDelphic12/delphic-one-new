const { z } = require('zod');
const prisma = require('../../config/db');
const expenseWallet = require('./groupExpenseWallet');
const { MODES } = require('../cashPosition/cash.calc');

// Group Dashboard > Group Expenses: what the group itself spends (rent of the group office, legal fees, group travel, ...), as opposed to the
// expenses of one company. Categories are the group admin's own: added, renamed, hidden. The summary (by category and by month) is also
// what Group Dashboard > Group Finance shows as "Group expenses". Amounts keep the currency they were spent in and are never added across currencies.

const DEFAULT_CATEGORIES = ['Office & rent', 'Travel', 'Software & tools', 'Legal & professional fees', 'Marketing', 'Salaries (group team)', 'Other'];
const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const uuid = z.string().uuid();
const optText = (max) => z.preprocess((v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : String(v).trim()), z.string().max(max).nullable().optional());

const cap = z.preprocess((v) => (v === '' || v === undefined ? undefined : v === null ? null : Number(v)), z.number().min(0, 'A cap is 0 to 100 percent').max(100, 'A cap is 0 to 100 percent').nullable().optional());
const categorySchema = z.object({ name: z.string().trim().min(1, 'Name the category').max(60), cap_pct: cap });
const categoryUpdateSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), active: z.boolean().optional(), cap_pct: cap });
// Paid from a wallet of Book Keeping: one 'out' entry of that wallet, kept in step with the expense. On an edit: leave it out = unchanged, null = no wallet.
const walletPayment = z.object({ wallet_id: uuid, mode: z.enum(MODES), date: z.string().regex(DAY).optional() });
const expenseSchema = z.object({
  org_group_id: uuid.optional(),
  category_id: uuid,
  expense_date: z.string().regex(DAY, 'Pick the date of the expense'),
  title: z.string().trim().min(1, 'Say what it was for').max(150),
  amount: z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), z.number({ required_error: 'Enter the amount' }).positive('Enter the amount').max(1e12)),
  currency: z.enum(CURRENCIES).default('INR'),
  vendor_name: optText(120),
  company_id: z.string().uuid().nullable().optional(),
  notes: optText(2000),
  wallet_payment: walletPayment.nullable().optional(),
});
const expenseUpdateSchema = expenseSchema.partial().omit({ org_group_id: true });
const listSchema = z.object({
  from: z.string().regex(MONTH).optional(), to: z.string().regex(MONTH).optional(),
  category_id: uuid.optional(), company_id: uuid.optional(),
});

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const ymd = (d) => (d ? d.toISOString().slice(0, 10) : null);
const asDate = (v) => new Date(`${v}T00:00:00Z`);
const idx = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
const at = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const currentMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());
const groupOf = (groupIds, wanted) => (wanted && groupIds.includes(wanted) ? wanted : groupIds[0]);

/** The first and last day of a month range; the default is the last 12 months ending this month. */
function bounds({ from, to } = {}) {
  const end = to || currentMonth();
  const start = from || at(idx(end) - 11);
  const lo = idx(start) <= idx(end) ? start : end;
  const hi = idx(start) <= idx(end) ? end : start;
  const last = new Date(Date.UTC(Number(hi.slice(0, 4)), Number(hi.slice(5)), 0)); // day 0 of the next month
  return { from: lo, to: hi, gte: asDate(`${lo}-01`), lte: last };
}

async function ensureCategories(groupId, actorId) {
  if ((await prisma.groupExpenseCategory.count({ where: { org_group_id: groupId } })) > 0) return;
  await prisma.groupExpenseCategory.createMany({ data: DEFAULT_CATEGORIES.map((name, i) => ({ org_group_id: groupId, name, sort_order: i, created_by: actorId || null })), skipDuplicates: true });
}

const catView = (c, count = 0) => ({ id: c.id, name: c.name, active: c.active, sort_order: c.sort_order, cap_pct: c.cap_pct == null ? null : Number(c.cap_pct), expense_count: count });

async function listCategories(groupIds, actorId) {
  const groupId = groupIds[0];
  await ensureCategories(groupId, actorId);
  const [rows, counts] = await Promise.all([
    prisma.groupExpenseCategory.findMany({ where: { org_group_id: { in: groupIds } }, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] }),
    prisma.groupExpense.groupBy({ by: ['category_id'], where: { org_group_id: { in: groupIds }, deleted_at: null }, _count: { _all: true } }),
  ]);
  const n = new Map(counts.map((c) => [c.category_id, c._count._all]));
  return rows.map((c) => catView(c, n.get(c.id) || 0));
}

/** Categories as they are now, for reports: never creates anything (the defaults are only seeded when the group opens its own Group Expenses screen). */
async function readCategories(groupIds) {
  const rows = await prisma.groupExpenseCategory.findMany({ where: { org_group_id: { in: groupIds } }, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] });
  return rows.map((c) => catView(c, 0));
}

async function nameTaken(groupId, name, exceptId) {
  const same = await prisma.groupExpenseCategory.findFirst({ where: { org_group_id: groupId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  return Boolean(same);
}

async function createCategory(groupIds, actorId, input) {
  const groupId = groupIds[0];
  await ensureCategories(groupId, actorId);
  if (await nameTaken(groupId, input.name)) return { error: 'name_taken' };
  const top = await prisma.groupExpenseCategory.aggregate({ where: { org_group_id: groupId }, _max: { sort_order: true } });
  const row = await prisma.groupExpenseCategory.create({ data: { org_group_id: groupId, name: input.name, sort_order: (top._max.sort_order ?? -1) + 1, cap_pct: input.cap_pct ?? null, created_by: actorId } });
  return { category: catView(row, 0) };
}

async function findCategory(groupIds, id) {
  return prisma.groupExpenseCategory.findFirst({ where: { id, org_group_id: { in: groupIds } } });
}

async function updateCategory(groupIds, id, input) {
  const c = await findCategory(groupIds, id);
  if (!c) return { error: 'not_found' };
  if (input.name && input.name !== c.name && (await nameTaken(c.org_group_id, input.name, id))) return { error: 'name_taken' };
  const row = await prisma.groupExpenseCategory.update({ where: { id }, data: { ...(input.name ? { name: input.name } : {}), ...(input.active !== undefined ? { active: input.active } : {}), ...(input.cap_pct !== undefined ? { cap_pct: input.cap_pct } : {}) } });
  return { category: catView(row, await prisma.groupExpense.count({ where: { category_id: id, deleted_at: null } })) };
}

/** A category with expenses is hidden instead (the figures of past months keep their name); an unused one can go. */
async function removeCategory(groupIds, id) {
  const c = await findCategory(groupIds, id);
  if (!c) return { error: 'not_found' };
  if ((await prisma.groupExpense.count({ where: { category_id: id } })) > 0) return { error: 'category_in_use' };
  await prisma.groupExpenseCategory.delete({ where: { id } });
  return { removed: true };
}

async function companyNames(groupIds) {
  const orgs = await prisma.org.findMany({ where: { org_group_id: { in: groupIds } }, select: { id: true, name: true } });
  return new Map(orgs.map((o) => [o.id, o.name]));
}

/** The request (documents, who asked) behind each expense that came from an office expense request. */
async function requestsOf(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.groupExpenseRequest.findMany({ where: { expense_id: { in: ids } }, select: { id: true, expense_id: true, files: true } });
  return new Map(rows.map((r) => [r.expense_id, { id: r.id, files: (r.files || []).map((f, i) => ({ index: i, name: f.name })) }]));
}

const view = (e, names, entry = null, request = null) => ({
  request,
  paid_from: entry ? { wallet_id: entry.wallet_id, name: entry.wallet.name, mode: entry.mode } : null,
  id: e.id, category: { id: e.category.id, name: e.category.name, active: e.category.active }, expense_date: ymd(e.expense_date), title: e.title, amount: Number(e.amount), currency: e.currency,
  vendor_name: e.vendor_name, company: e.company_id ? { id: e.company_id, name: names.get(e.company_id) || 'Company' } : null, notes: e.notes, created_at: e.created_at,
});

/** Totals of a set of expenses: per currency, by category and by month. The headline `total` is INR; other currencies are listed apart. */
function summarise(rows) {
  const by_currency = {};
  const cat = new Map();
  const month = new Map();
  const catMonth = new Map();
  for (const e of rows) {
    const amt = Number(e.amount);
    by_currency[e.currency] = round2((by_currency[e.currency] || 0) + amt);
    const c = cat.get(e.category.id) || { id: e.category.id, name: e.category.name, count: 0, by_currency: {} };
    c.count += 1; c.by_currency[e.currency] = round2((c.by_currency[e.currency] || 0) + amt); cat.set(e.category.id, c);
    const key = ymd(e.expense_date).slice(0, 7);
    const m = month.get(key) || { month: key, count: 0, by_currency: {} };
    m.count += 1; m.by_currency[e.currency] = round2((m.by_currency[e.currency] || 0) + amt); month.set(key, m);
    if (e.currency === 'INR') { const ck = `${key}|${e.category.id}`; catMonth.set(ck, { month: key, category_id: e.category.id, total: round2((catMonth.get(ck)?.total || 0) + amt) }); }
  }
  const inr = (o) => o.by_currency.INR || 0;
  return {
    count: rows.length, total: by_currency.INR || 0, by_currency,
    other_currencies: Object.entries(by_currency).filter(([c]) => c !== 'INR').map(([currency, total]) => ({ currency, total })),
    by_category: [...cat.values()].map((c) => ({ ...c, total: inr(c) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    by_month: [...month.values()].map((m) => ({ ...m, total: inr(m) })).sort((a, b) => a.month.localeCompare(b.month)),
    by_category_month: [...catMonth.values()], // INR, for the month-by-month cap check
  };
}

async function fetchRows(groupIds, q) {
  const b = bounds(q);
  const rows = await prisma.groupExpense.findMany({
    where: { org_group_id: { in: groupIds }, deleted_at: null, expense_date: { gte: b.gte, lte: b.lte }, ...(q.category_id ? { category_id: q.category_id } : {}), ...(q.company_id ? { company_id: q.company_id } : {}) },
    include: { category: true },
    orderBy: [{ expense_date: 'desc' }, { created_at: 'desc' }],
    take: 20000, // far above what one group spends in a range; the totals must never be cut short
  });
  return { b, rows };
}

async function list(groupIds, actorId, q) {
  await ensureCategories(groupIds[0], actorId);
  const { b, rows } = await fetchRows(groupIds, q);
  const names = await companyNames(groupIds);
  const entries = await expenseWallet.entriesOf(rows.slice(0, 2000).map((e) => e.id));
  const requests = await requestsOf(rows.slice(0, 2000).map((e) => e.id));
  // the list shows the newest 2000; the summary counts all of them
  return { from: b.from, to: b.to, companies: [...names].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name)), expenses: rows.slice(0, 2000).map((e) => view(e, names, entries.get(e.id), requests.get(e.id))), truncated: rows.length > 2000, summary: summarise(rows) };
}

/** For Group Dashboard > Group Finance: the same summary for the month range it shows. */
async function summaryFor(groupIds, range) {
  const { b, rows } = await fetchRows(groupIds, range);
  return { from: b.from, to: b.to, ...summarise(rows) };
}

async function checkRefs(groupIds, input, { categoryMustBeActive, currentCategoryId }) {
  if (input.category_id) {
    const c = await findCategory(groupIds, input.category_id);
    if (!c) return 'category_not_found';
    if (categoryMustBeActive && !c.active && c.id !== currentCategoryId) return 'category_hidden';
  }
  if (input.company_id) {
    const names = await companyNames(groupIds);
    if (!names.has(input.company_id)) return 'company_not_in_group';
  }
  return null;
}

async function one(groupIds, id) {
  const e = await prisma.groupExpense.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null }, include: { category: true } });
  return e ? view(e, await companyNames(groupIds), (await expenseWallet.entriesOf([id])).get(id), (await requestsOf([id])).get(id)) : null;
}

async function create(groupIds, actorId, input) {
  const problem = await checkRefs(groupIds, input, { categoryMustBeActive: true });
  if (problem) return { error: problem };
  const { org_group_id: wanted, expense_date, wallet_payment: payment, ...rest } = input;
  let wallet = null;
  if (payment) {
    const allowed = await expenseWallet.check(groupIds, payment.wallet_id, rest.currency);
    if (allowed.error) return { error: allowed.error };
    wallet = allowed.wallet;
  }
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.groupExpense.create({ data: { ...rest, expense_date: asDate(expense_date), org_group_id: groupOf(groupIds, wanted), created_by: actorId, updated_by: actorId }, include: { category: true } });
    if (wallet) await expenseWallet.sync(tx, { userId: actorId, expense: created, categoryName: created.category.name, choice: payment, wallet });
    return created;
  });
  return { expense: await one(groupIds, row.id) };
}

async function update(groupIds, actorId, id, input) {
  const current = await prisma.groupExpense.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null } });
  if (!current) return { error: 'not_found' };
  const problem = await checkRefs(groupIds, input, { categoryMustBeActive: true, currentCategoryId: current.category_id });
  if (problem) return { error: problem };
  const { expense_date, wallet_payment: payment, ...rest } = input;
  const existing = (await expenseWallet.entriesOf([id])).get(id);
  let wallet = null;
  if (payment) {
    const allowed = await expenseWallet.check(groupIds, payment.wallet_id, rest.currency || current.currency);
    if (allowed.error) return { error: allowed.error };
    wallet = allowed.wallet;
  } else if (existing && rest.currency && rest.currency !== current.currency) return { error: 'wallet_currency' }; // the entry is in the wallet's currency
  await prisma.$transaction(async (tx) => {
    const saved = await tx.groupExpense.update({ where: { id }, data: { ...rest, ...(expense_date ? { expense_date: asDate(expense_date) } : {}), updated_by: actorId }, include: { category: true } });
    // the wallet entry follows the expense (amount, date, text); a new wallet, or none, when it was sent
    await expenseWallet.sync(tx, { userId: actorId, expense: saved, categoryName: saved.category.name, existing, choice: payment, wallet });
  });
  return { expense: await one(groupIds, id) };
}

async function remove(groupIds, actorId, id) {
  const current = await prisma.groupExpense.findFirst({ where: { id, org_group_id: { in: groupIds }, deleted_at: null }, select: { id: true } });
  if (!current) return { error: 'not_found' };
  await prisma.$transaction(async (tx) => {
    await tx.groupExpense.update({ where: { id }, data: { deleted_at: new Date(), deleted_by: actorId } });
    await expenseWallet.unlink(tx, actorId, id); // the wallet gets the money back
  });
  return { removed: true };
}

module.exports = {
  categorySchema, categoryUpdateSchema, expenseSchema, expenseUpdateSchema, listSchema,
  expenseWallet, listCategories, readCategories, createCategory, updateCategory, removeCategory, list, summaryFor, create, update, remove, bounds, summarise, DEFAULT_CATEGORIES,
};
