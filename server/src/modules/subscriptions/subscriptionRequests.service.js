const { z } = require('zod');
const prisma = require('../../config/db');
const subs = require('./subscriptions.service');

// An employee asks for a tool subscription; an admin (whoever edits Assets) approves it into a subscription (new, or a free slot on one that
// exists) or rejects it with a note. The dates and "will you claim it back" are required so every subscription can be followed start to end.

const ymd = (d) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date');
const note = z.string().trim().max(500);

const requestSchema = z.object({
  category_id: uuid,
  tool_name: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(3, 'Write why you need it').max(1000),
  needed_from: day,
  needed_until: day,
  will_claim: z.boolean(),
  est_cost: z.number().min(0).max(100000000).nullable().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
});
const approveSchema = z.object({
  subscription_id: uuid.optional(), // give the person a free slot on this one instead of making a new subscription
  name: z.string().trim().min(1).max(120).optional(),
  slots: z.number().int().min(1).max(10000).optional(),
  account_ref: z.string().trim().max(200).nullable().optional(),
  start_date: day.optional(),
  end_date: day.optional(),
  cost: z.number().min(0).max(100000000).nullable().optional(),
  note: note.optional(),
});
const rejectSchema = z.object({ note: note.min(3, 'Write why it is rejected') });
const listQuery = z.object({ status: z.enum(['pending', 'approved', 'rejected', 'cancelled', 'all']).optional() });

async function names(orgId, rows) {
  const ids = [...new Set(rows.map((r) => r.requester_id))];
  const cats = [...new Set(rows.map((r) => r.category_id))];
  const [members, categories] = await Promise.all([
    ids.length ? prisma.orgMembership.findMany({ where: { org_id: orgId, id: { in: ids } }, select: { id: true, employee_code: true, person: { select: { name: true } } } }) : [],
    cats.length ? prisma.subscriptionCategory.findMany({ where: { org_id: orgId, id: { in: cats } }, select: { id: true, name: true } }) : [],
  ]);
  return { who: new Map(members.map((m) => [m.id, { name: m.person?.name || 'Unknown', employee_code: m.employee_code }])), cat: new Map(categories.map((c) => [c.id, c.name])) };
}
const shape = (r, n) => ({
  id: r.id, requester_id: r.requester_id, requester: n.who.get(r.requester_id)?.name || 'Unknown', employee_code: n.who.get(r.requester_id)?.employee_code || null,
  category_id: r.category_id, category: n.cat.get(r.category_id) || null, tool_name: r.tool_name, reason: r.reason,
  needed_from: ymd(r.needed_from), needed_until: ymd(r.needed_until), will_claim: r.will_claim, est_cost: r.est_cost === null ? null : Number(r.est_cost), currency: r.currency,
  status: r.status, decided_at: r.decided_at, decision_note: r.decision_note, subscription_id: r.subscription_id, created_at: r.created_at,
});

async function list(orgId, { status = 'pending' } = {}, mine = null) {
  const rows = await prisma.subscriptionRequest.findMany({ where: { org_id: orgId, ...(mine ? { requester_id: mine } : {}), ...(status === 'all' ? {} : { status }) }, orderBy: { created_at: 'desc' }, take: 500 });
  const n = await names(orgId, rows);
  return { requests: rows.map((r) => shape(r, n)) };
}

/** The subscriptions a person uses or paid for: dates, days left and where the reimbursement stands. Nothing about other people. */
async function mySubscriptions(orgId, membershipId) {
  if (!membershipId) return { subscriptions: [] };
  const rows = await prisma.toolSubscription.findMany({ where: { org_id: orgId, OR: [{ used_by_ids: { has: membershipId } }, { purchased_by_id: membershipId }] }, include: { category: { select: { name: true } } }, orderBy: [{ end_date: 'asc' }] });
  return {
    subscriptions: rows.map((r) => ({
      id: r.id, name: r.name, category: r.category.name, start_date: ymd(r.start_date), end_date: ymd(r.end_date), status: subs.statusOf(r), days_left: r.end_date ? Math.round((r.end_date - new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86400000) : null,
      i_paid: r.paid_by === 'employee' && r.purchased_by_id === membershipId, reimbursement_status: r.paid_by === 'employee' && r.purchased_by_id === membershipId ? r.reimbursement_status : null, reimbursed_on: ymd(r.reimbursed_on),
    })),
  };
}

async function create(orgId, membershipId, input) {
  if (!membershipId) return { error: 'no_membership' };
  if (input.needed_until < input.needed_from) return { error: 'bad_dates' };
  if (!(await prisma.subscriptionCategory.findFirst({ where: { id: input.category_id, org_id: orgId }, select: { id: true } }))) return { error: 'bad_category' };
  const row = await prisma.subscriptionRequest.create({
    data: { org_id: orgId, requester_id: membershipId, category_id: input.category_id, tool_name: input.tool_name, reason: input.reason, needed_from: toDate(input.needed_from), needed_until: toDate(input.needed_until), will_claim: input.will_claim, est_cost: input.est_cost ?? null, currency: input.currency || 'INR' },
  });
  return { request: shape(row, await names(orgId, [row])) };
}

async function cancel(orgId, membershipId, id) {
  const { count } = await prisma.subscriptionRequest.updateMany({ where: { id, org_id: orgId, requester_id: membershipId, status: 'pending' }, data: { status: 'cancelled', decided_at: new Date() } });
  return count ? { ok: true } : { error: 'not_pending' };
}

async function pendingOf(orgId, id) {
  const r = await prisma.subscriptionRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (r.status !== 'pending') return { error: 'not_pending' };
  return { r };
}

async function approve(orgId, user, id, input) {
  const found = await pendingOf(orgId, id);
  if (found.error) return found;
  const r = found.r;
  let subscriptionId;
  if (input.subscription_id) {
    const s = await prisma.toolSubscription.findFirst({ where: { id: input.subscription_id, org_id: orgId } });
    if (!s) return { error: 'not_found' };
    if (s.category_id !== r.category_id) return { error: 'other_category' };
    const used = s.used_by_ids || [];
    if (!used.includes(r.requester_id)) {
      if (used.length >= s.slots) return { error: 'no_free_slot' };
      await prisma.toolSubscription.update({ where: { id: s.id }, data: { used_by_ids: [...used, r.requester_id] } });
    }
    subscriptionId = s.id;
  } else {
    const made = await subs.create(orgId, {
      category_id: r.category_id, name: input.name || r.tool_name, slots: input.slots ?? 1, used_by_ids: [r.requester_id], account_ref: input.account_ref ?? null,
      start_date: input.start_date || ymd(r.needed_from), end_date: input.end_date || ymd(r.needed_until),
      paid_by: r.will_claim ? 'employee' : 'company', purchased_by_id: r.will_claim ? r.requester_id : null, reimbursement_status: r.will_claim ? 'pending' : 'not_needed',
      cost: input.cost ?? (r.est_cost === null ? null : Number(r.est_cost)), currency: r.currency,
    });
    if (made.error) return made;
    subscriptionId = made.subscription.id;
  }
  await prisma.subscriptionRequest.update({ where: { id }, data: { status: 'approved', decided_by: user.id, decided_at: new Date(), decision_note: input.note || null, subscription_id: subscriptionId } });
  return { subscription_id: subscriptionId };
}

async function reject(orgId, user, id, { note: why }) {
  const found = await pendingOf(orgId, id);
  if (found.error) return found;
  await prisma.subscriptionRequest.update({ where: { id }, data: { status: 'rejected', decided_by: user.id, decided_at: new Date(), decision_note: why } });
  return { ok: true };
}

async function pendingCount(orgId) {
  return prisma.subscriptionRequest.count({ where: { org_id: orgId, status: 'pending' } });
}

module.exports = { mySubscriptions, requestSchema, approveSchema, rejectSchema, listQuery, list, create, cancel, approve, reject, pendingCount };
