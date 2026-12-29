const fs = require('fs');
const { z } = require('zod');
const prisma = require('../../config/db');
const cashHooks = require('../cashPosition/cash.hooks');
const financeCategories = require('../financeCategories/financeCategories.service');

// Office (group) expense requests: electricity, internet, office supplies and the like are not an employee's reimbursement. The people the group
// superadmin lists by email file them here with their documents; a group superadmin approves (the group expense is created, once) or rejects.

const optText = (max) => z.preprocess((v) => (v == null || String(v).trim() === '' ? null : String(v).trim()), z.string().max(max).nullable());
const requestSchema = z.object({
  category_id: z.string().uuid('Choose a category'),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the date of the expense'),
  title: z.string().trim().min(1, 'Say what it was for').max(150),
  amount: z.preprocess((v) => (v === '' || v == null ? undefined : Number(v)), z.number({ required_error: 'Enter the amount' }).positive('Enter the amount').max(1e12)),
  currency: z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).default('INR'),
  vendor_name: optText(120),
  company_id: z.preprocess((v) => (v === '' || v == null ? null : v), z.string().uuid().nullable()),
  notes: optText(2000),
});
const decideSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reason: optText(500),
  wallet_payment: cashHooks.walletPaymentSchema.optional(),
}).refine((v) => v.status === 'approved' || v.reason, { message: 'Say why it is rejected', path: ['reason'] });
const paySchema = z.object({ wallet_payment: cashHooks.walletPaymentSchema });
const personSchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email').max(200) });

/** { approverGroups, requestGroups }: the groups this person approves for, and the groups they may file a request in. */
async function accessOf(user) {
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { email: true, is_group_superadmin: true } });
  const approverGroups = me?.is_group_superadmin ? (await prisma.orgGroupMembership.findMany({ where: { user_id: user.id }, select: { org_group_id: true } })).map((m) => m.org_group_id) : [];
  const org = user.org_id ? await prisma.org.findUnique({ where: { id: user.org_id }, select: { org_group_id: true } }) : null;
  const settings = org?.org_group_id ? await prisma.groupExpenseSettings.findUnique({ where: { org_group_id: org.org_group_id }, select: { requests_open: true } }) : null;
  // every employee of the group may file, unless the group admin restricted it to the listed emails
  const open = settings?.requests_open ?? true;
  const listed = org?.org_group_id && me?.email && !open
    ? await prisma.groupExpenseRequester.findFirst({ where: { org_group_id: org.org_group_id, email: me.email.toLowerCase() }, select: { id: true } })
    : null;
  const own = org?.org_group_id && (open || listed || approverGroups.includes(org.org_group_id)) ? [org.org_group_id] : [];
  return { approverGroups, requestGroups: own.length ? own : approverGroups.slice(0, 1) };
}

async function access(user) {
  const a = await accessOf(user);
  const approver = a.approverGroups.length > 0;
  return {
    allowed: a.requestGroups.length > 0,
    approver,
    pending: approver ? await prisma.groupExpenseRequest.count({ where: { org_group_id: { in: a.approverGroups }, status: 'pending' } }) : 0,
  };
}

/** What the request form offers: the active Group Charge categories (Finance > Categories) of the company the person works in, and the group's companies. */
async function options(user) {
  const { requestGroups } = await accessOf(user);
  if (!requestGroups.length) return { error: 'not_allowed' };
  const categories = user.org_id ? (await financeCategories.list(user.org_id, { kind: 'group_charge' })).map((c) => ({ id: c.id, name: c.name })) : [];
  const companies = await prisma.org.findMany({ where: { org_group_id: requestGroups[0] }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return { categories, companies };
}

async function views(rows) {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requested_by, r.decided_by]).filter(Boolean))] } }, select: { id: true, name: true, email: true } });
  const cats = await prisma.financeCategory.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.category_id))] } }, select: { id: true, name: true } });
  const orgs = await prisma.org.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.company_id).filter(Boolean))] } }, select: { id: true, name: true } });
  const chargeIds = rows.map((r) => r.charge_id).filter(Boolean);
  const entries = chargeIds.length ? await prisma.walletTransaction.findMany({ where: { reference_type: 'group_charge', reference_id: { in: chargeIds }, deleted_at: null }, include: { wallet: { select: { name: true } } } }) : [];
  const paid = new Map(entries.map((e) => [e.reference_id, { wallet: e.wallet.name, mode: e.mode, date: e.date.toISOString().slice(0, 10) }]));
  const by = (list) => new Map(list.map((x) => [x.id, x]));
  const [u, c, o] = [by(users), by(cats), by(orgs)];
  return rows.map((r) => ({
    id: r.id, status: r.status, title: r.title, amount: Number(r.amount), currency: r.currency, expense_date: r.expense_date.toISOString().slice(0, 10),
    category: c.get(r.category_id) || { id: r.category_id, name: 'Category' }, company: r.company_id ? o.get(r.company_id) || null : null,
    vendor_name: r.vendor_name, notes: r.notes, files: (r.files || []).map((f, i) => ({ index: i, name: f.name })),
    requested_by: { id: r.requested_by, name: u.get(r.requested_by)?.name || '', email: u.get(r.requested_by)?.email || '' },
    paid_from: paid.get(r.charge_id) || null, can_pay: r.status === 'approved' && Boolean(r.charge_id) && !paid.has(r.charge_id),
    decided_by_name: r.decided_by ? u.get(r.decided_by)?.name || '' : null, decided_at: r.decided_at, decision_reason: r.decision_reason, created_at: r.created_at,
  }));
}

/** scope 'all' (approvers): every request of their groups; otherwise the person's own. */
async function list(user, scope) {
  const a = await accessOf(user);
  if (scope === 'all' && !a.approverGroups.length) return { error: 'not_allowed' };
  const where = scope === 'all' ? { org_group_id: { in: a.approverGroups } } : { requested_by: user.id };
  const rows = await prisma.groupExpenseRequest.findMany({ where, orderBy: { created_at: 'desc' }, take: 500 });
  return { requests: await views(rows) };
}

const dropFiles = (files) => (files || []).forEach((f) => fs.promises.unlink(f.path).catch(() => {}));

async function create(user, input, files) {
  const stored = files.map((f) => ({ path: f.path, name: f.originalname, mime: f.mimetype, size: f.size }));
  const refuse = (error) => { dropFiles(stored); return { error }; };
  const { requestGroups } = await accessOf(user);
  if (!requestGroups.length) return refuse('not_allowed');
  if (!stored.length) return { error: 'document_required' };
  const groupId = requestGroups[0];
  // the request names a Group Charge category (Finance > Categories) of the requester's own company
  const category = user.org_id ? await prisma.financeCategory.findFirst({ where: { id: input.category_id, org_id: user.org_id, kind: 'group_charge', is_active: true }, select: { id: true } }) : null;
  if (!category) return refuse('category_not_found');
  if (input.company_id && !(await prisma.org.findFirst({ where: { id: input.company_id, org_group_id: groupId }, select: { id: true } }))) return refuse('company_not_in_group');
  const row = await prisma.groupExpenseRequest.create({ data: { ...input, org_id: user.org_id, expense_date: new Date(`${input.expense_date}T00:00:00Z`), org_group_id: groupId, requested_by: user.id, files: stored } });
  return { request: (await views([row]))[0] };
}

/**
 * The person who filed a request changes it (details, and which documents are attached) until it is approved. A rejected request that is
 * corrected goes back to "waiting for approval".
 */
async function update(user, id, input, files, removeIndexes = []) {
  const stored = files.map((f) => ({ path: f.path, name: f.originalname, mime: f.mimetype, size: f.size }));
  const refuse = (error) => { dropFiles(stored); return { error }; };
  const { requestGroups } = await accessOf(user);
  if (!requestGroups.length) return refuse('not_allowed');
  const row = await prisma.groupExpenseRequest.findFirst({ where: { id, requested_by: user.id } });
  if (!row) return refuse('not_found');
  if (!['pending', 'rejected'].includes(row.status)) return refuse('not_pending');
  const category = user.org_id ? await prisma.financeCategory.findFirst({ where: { id: input.category_id, org_id: user.org_id, kind: 'group_charge', is_active: true }, select: { id: true } }) : null;
  if (!category) return refuse('category_not_found');
  if (input.company_id && !(await prisma.org.findFirst({ where: { id: input.company_id, org_group_id: row.org_group_id }, select: { id: true } }))) return refuse('company_not_in_group');
  const old = Array.isArray(row.files) ? row.files : [];
  const gone = new Set(removeIndexes);
  const all = [...old.filter((_, i) => !gone.has(i)), ...stored];
  if (!all.length) return refuse('document_required');
  if (all.length > 5) return refuse('too_many_files');
  const { count } = await prisma.groupExpenseRequest.updateMany({
    where: { id, requested_by: user.id, status: { in: ['pending', 'rejected'] } },
    data: { ...input, expense_date: new Date(`${input.expense_date}T00:00:00Z`), files: all, status: 'pending', decided_by: null, decided_at: null, decision_reason: null },
  });
  if (!count) return refuse('not_pending');
  dropFiles(old.filter((_, i) => gone.has(i)));
  return { request: (await views([await prisma.groupExpenseRequest.findUnique({ where: { id } })]))[0] };
}

async function cancel(user, id) {
  const { count } = await prisma.groupExpenseRequest.updateMany({ where: { id, requested_by: user.id, status: 'pending' }, data: { status: 'cancelled' } });
  return count ? { cancelled: true } : { error: 'not_pending' };
}

/**
 * Deletes a request and its documents. The person who filed it may delete it until it is approved; a group superadmin (approver) may delete any
 * request of their group, and deleting an approved one also removes the Group Charge it created (and its wallet entry).
 */
async function remove(user, id) {
  const { approverGroups } = await accessOf(user);
  const row = await prisma.groupExpenseRequest.findFirst({ where: { id, OR: [{ requested_by: user.id, status: { not: 'approved' } }, { org_group_id: { in: approverGroups } }] } });
  if (!row) return { error: 'not_found' };
  await prisma.$transaction(async (tx) => {
    if (row.charge_id) {
      await cashHooks.unlink(tx, user.id, 'group_charge', row.charge_id);
      await tx.groupBillingCharge.deleteMany({ where: { id: row.charge_id } });
    }
    await tx.groupExpenseRequest.delete({ where: { id } });
  });
  dropFiles(row.files);
  return { removed: true };
}

/**
 * An approved request is a Group Charge of the requester's company (Finance > Group Charges), where the company's own office costs are kept; it is
 * not a Group Dashboard group expense. The charge carries the Finance category chosen on the request; paid from a wallet when the approver says so.
 */
async function chargeFor(user, row, input) {
  const orgId = row.org_id || (await prisma.user.findUnique({ where: { id: row.requested_by }, select: { org_id: true } }))?.org_id;
  if (!orgId) return { error: 'company_not_found' };
  const date = row.expense_date.toISOString().slice(0, 10);
  const category = await prisma.financeCategory.findFirst({ where: { id: row.category_id, org_id: orgId }, select: { id: true, name: true } });
  const note = [row.title, row.vendor_name ? `Vendor: ${row.vendor_name}` : null, row.notes].filter(Boolean).join(' | ');
  const amount = Number(row.amount);
  const paid = await cashHooks.prepare({ orgId, user, kind: 'group_charge', record: { id: row.id, created_at: new Date(), currency: row.currency, amount, date, party: row.vendor_name || row.title, category: category?.name }, walletPayment: input.wallet_payment, always: true });
  if (paid.error) return { error: paid.error };
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  const charge = await prisma.$transaction(async (tx) => {
    const made = await tx.groupBillingCharge.create({ data: {
      org_group_id: org.org_group_id, org_id: orgId, period_month: Number(date.slice(5, 7)), period_year: Number(date.slice(0, 4)), payment_date: row.expense_date,
      kind: category?.name || 'Office expense', category_id: category?.id || null, notes: note, amount, currency: row.currency, raised_by: user.id,
    } });
    await paid.post(tx, { id: made.id });
    return made;
  });
  return { id: charge.id, orgId };
}

async function decide(user, id, input) {
  const { approverGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  const row = await prisma.groupExpenseRequest.findFirst({ where: { id, org_group_id: { in: approverGroups } } });
  if (!row) return { error: 'not_found' };
  // taken first, so two people deciding at once never create the expense twice
  const taken = await prisma.groupExpenseRequest.updateMany({ where: { id, status: 'pending' }, data: { status: input.status, decided_by: user.id, decided_at: new Date(), decision_reason: input.reason } });
  if (!taken.count) return { error: 'not_pending' };
  if (input.status === 'approved') {
    const back = () => prisma.groupExpenseRequest.update({ where: { id }, data: { status: 'pending', decided_by: null, decided_at: null, decision_reason: null } });
    let charge;
    try { charge = await chargeFor(user, row, input); } catch (e) { await back(); throw e; }
    if (charge.error) { await back(); return { error: charge.error }; }
    await prisma.groupExpenseRequest.update({ where: { id }, data: { org_id: charge.orgId, charge_id: charge.id } });
  }
  return { request: (await views([await prisma.groupExpenseRequest.findUnique({ where: { id } })]))[0] };
}

/** An approved request that was not paid from a wallet yet: take the money out of the chosen wallet now. */
async function pay(user, id, { wallet_payment: walletPayment }) {
  const { approverGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  const row = await prisma.groupExpenseRequest.findFirst({ where: { id, org_group_id: { in: approverGroups } } });
  if (!row) return { error: 'not_found' };
  const charge = row.status === 'approved' && row.charge_id ? await prisma.groupBillingCharge.findUnique({ where: { id: row.charge_id } }) : null;
  if (!charge) return { error: 'not_payable' };
  const paid = await cashHooks.prepare({
    orgId: charge.org_id, user, kind: 'group_charge', walletPayment, always: true,
    record: { id: charge.id, created_at: charge.created_at, currency: charge.currency, amount: Number(charge.amount), date: row.expense_date.toISOString().slice(0, 10), party: row.vendor_name || row.title, category: charge.kind },
  });
  if (paid.error) return { error: paid.error };
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM group_expense_requests WHERE id = ${id}::uuid FOR UPDATE`; // two clicks must not pay twice
    if (await tx.walletTransaction.findFirst({ where: { reference_type: 'group_charge', reference_id: charge.id, deleted_at: null }, select: { id: true } })) return false;
    await paid.post(tx);
    return true;
  });
  if (!done) return { error: 'already_paid' };
  return { request: (await views([row]))[0] };
}

async function fileOf(user, id, index) {
  const a = await accessOf(user);
  const row = await prisma.groupExpenseRequest.findFirst({ where: { id, OR: [{ requested_by: user.id }, { org_group_id: { in: a.approverGroups } }] }, select: { files: true } });
  const f = row?.files?.[index];
  return f && fs.existsSync(f.path) ? { file: f } : { error: 'not_found' };
}

// ---- who may file requests (approvers manage the list) -----------------------------------------------------------------

async function people(user) {
  const { approverGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  const rows = await prisma.groupExpenseRequester.findMany({ where: { org_group_id: { in: approverGroups } }, orderBy: { email: 'asc' } });
  const users = await prisma.user.findMany({ where: { email: { in: rows.map((r) => r.email), mode: 'insensitive' } }, select: { email: true, name: true } });
  const names = new Map(users.map((x) => [x.email.toLowerCase(), x.name]));
  const settings = await prisma.groupExpenseSettings.findFirst({ where: { org_group_id: { in: approverGroups } }, select: { requests_open: true } });
  return { open: settings?.requests_open ?? true, people: rows.map((r) => ({ id: r.id, email: r.email, name: names.get(r.email) || null })) };
}

async function setOpen(user, open) {
  const { approverGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  for (const groupId of approverGroups) await prisma.groupExpenseSettings.upsert({ where: { org_group_id: groupId }, update: { requests_open: open }, create: { org_group_id: groupId, requests_open: open } });
  return { open };
}

async function addPerson(user, { email }) {
  const { approverGroups, requestGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  const groupId = approverGroups.includes(requestGroups[0]) ? requestGroups[0] : approverGroups[0];
  // the email must be the login of someone working in a company of this group, so a typing mistake is caught at once
  const known = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, org_memberships: { some: { org: { org_group_id: groupId } } } }, select: { id: true } });
  if (!known) return { error: 'unknown_email' };
  await prisma.groupExpenseRequester.upsert({ where: { org_group_id_email: { org_group_id: groupId, email } }, update: {}, create: { org_group_id: groupId, email, created_by: user.id } });
  return people(user);
}

async function removePerson(user, id) {
  const { approverGroups } = await accessOf(user);
  if (!approverGroups.length) return { error: 'not_allowed' };
  await prisma.groupExpenseRequester.deleteMany({ where: { id, org_group_id: { in: approverGroups } } });
  return people(user);
}

module.exports = { pay, paySchema, requestSchema, decideSchema, personSchema, access, options, list, create, update, setOpen, cancel, remove, decide, fileOf, people, addPerson, removePerson, dropFiles };
