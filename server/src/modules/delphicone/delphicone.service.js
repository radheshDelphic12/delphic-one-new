const { z } = require('zod');
const prisma = require('../../config/db');
const followups = require('../billing/invoiceFollowups.service');
const { STUCK_THRESHOLD_DAYS } = require('../../config/constants');

// Delphic One workspace (docs/features/DELPHIC-ONE-WORKSPACE.md): the company that sells the product. Customers, leads (with notes and a
// conversion to a customer), invoices with part payments, and a dashboard. Overdue invoices are chased with the shared follow-up log.

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31');
const nullableDay = z.preprocess((v) => (v === '' ? null : v), day.nullable().optional());
const text = (max) => z.string().trim().max(max);
const optText = (max) => z.preprocess((v) => (v === '' ? null : v), text(max).nullable().optional());
const money = z.coerce.number().min(0).max(1e10);

const CUSTOMER_STATUS = ['trial', 'active', 'read_only', 'churned'];
// The pipeline, in order: new, contacted, first meeting, second meeting, follow-up, demo, trial, then Active (`won`) or Not active (`lost`).
const LEAD_STAGES = ['new', 'contacted', 'first_meeting', 'second_meeting', 'follow_up', 'demo', 'trial', 'won', 'lost'];
const ACTIVITY_KINDS = ['note', 'call', 'meeting', 'follow_up', 'demo', 'trial', 'email'];
const ACTIVITY_STATUS = ['done', 'scheduled', 'cancelled'];
const LEAD_SOURCES = ['website', 'referral', 'outbound', 'event', 'partner', 'other'];
const PAY_MODES = ['neft', 'upi', 'cheque', 'cash', 'card', 'other'];

const customerSchema = z.object({
  name: text(150).min(1, 'Give the customer a name'), contact_name: optText(120), contact_email: optText(150), contact_phone: optText(40), gstin: optText(20), address: optText(500),
  status: z.enum(CUSTOMER_STATUS).default('trial'), plan_name: optText(80), users_count: z.coerce.number().int().min(0).max(100000).default(0), monthly_value: money.default(0),
  trial_ends_on: nullableDay, started_on: nullableDay, owner_user_id: z.string().uuid().nullable().optional(), notes: optText(3000),
});
const customerUpdateSchema = customerSchema.partial();

const leadSchema = z.object({
  company_name: text(150).min(1, 'Give the lead a company name'), contact_name: optText(120), contact_email: optText(150), contact_phone: optText(40),
  source: z.enum(LEAD_SOURCES).default('website'), stage: z.enum(LEAD_STAGES).default('new'), expected_value: money.default(0), users_expected: z.coerce.number().int().min(0).max(100000).nullable().optional(),
  owner_user_id: z.string().uuid().nullable().optional(), bda_user_id: z.string().uuid().nullable().optional(), sales_user_id: z.string().uuid().nullable().optional(),
  next_followup_date: nullableDay, notes: optText(3000), lost_reason: optText(300),
});
const leadUpdateSchema = leadSchema.partial();
const leadNoteSchema = z.object({
  note: text(2000).min(1, 'Write the note'), stage: z.enum(LEAD_STAGES).optional(), next_followup_date: nullableDay,
  kind: z.enum(ACTIVITY_KINDS).default('note'), status: z.enum(ACTIVITY_STATUS).optional(), on_date: nullableDay, reason: optText(300),
  meeting_mode: z.enum(['online', 'offline']).nullable().optional(), meeting_at: z.string().datetime({ offset: true }).nullable().optional(), location: optText(200),
  duration_minutes: z.coerce.number().int().min(5).max(600).nullable().optional(), attendee_ids: z.array(z.string().uuid()).max(30).optional(),
});
const noteUpdateSchema = z.object({
  note: text(2000).min(1).optional(), status: z.enum(ACTIVITY_STATUS).optional(), on_date: nullableDay, meeting_mode: z.enum(['online', 'offline']).nullable().optional(), meeting_at: z.string().datetime({ offset: true }).nullable().optional(),
  location: optText(200), duration_minutes: z.coerce.number().int().min(5).max(600).nullable().optional(), attendee_ids: z.array(z.string().uuid()).max(30).optional(),
});
const reactivateSchema = z.object({ stage: z.enum(LEAD_STAGES), reason: text(300).min(3, 'Say why it is being brought back') });
const assignSchema = z.object({ lead_ids: z.array(z.string().uuid()).min(1).max(200), bda_user_id: z.string().uuid().nullable().optional(), sales_user_id: z.string().uuid().nullable().optional() });
const convertSchema = z.object({ status: z.enum(['trial', 'active']).default('trial'), trial_days: z.coerce.number().int().min(0).max(90).default(15), plan_name: optText(80), users_count: z.coerce.number().int().min(0).max(100000).optional() });

const invoiceSchema = z.object({
  customer_id: z.string().uuid(), number: optText(40), invoice_date: day.optional(), due_date: nullableDay, description: optText(500),
  amount: z.coerce.number().positive().max(1e10), gst_rate: z.coerce.number().min(0).max(40).default(18), status: z.enum(['draft', 'sent']).default('sent'), notes: optText(1000),
});
const invoiceUpdateSchema = z.object({ number: optText(40), invoice_date: day.optional(), due_date: nullableDay, description: optText(500), notes: optText(1000), status: z.enum(['draft', 'sent']).optional() });
const paymentSchema = z.object({ amount: z.coerce.number().positive().max(1e10), date: day.optional(), mode: z.enum(PAY_MODES).default('neft'), reference: optText(120), notes: optText(500) });

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => Number(v || 0);
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const toDate = (v) => new Date(`${v}T00:00:00.000Z`);
const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (dateStr, n) => new Date(new Date(`${dateStr}T00:00:00.000Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const FIELDS_DATES = ['trial_ends_on', 'started_on', 'next_followup_date'];
const withDates = (body) => Object.fromEntries(Object.entries(body).map(([k, v]) => [k, FIELDS_DATES.includes(k) ? (v ? toDate(v) : null) : v]));
const financialYear = (dateStr) => { const [y, m] = dateStr.split('-').map(Number); const start = m >= 4 ? y : y - 1; return `${start}-${String((start + 1) % 100).padStart(2, '0')}`; };

// ---- customers ---------------------------------------------------------------------------------------------------------------

const viewCustomer = (c, balance = 0) => ({
  id: c.id, name: c.name, contact_name: c.contact_name, contact_email: c.contact_email, contact_phone: c.contact_phone, gstin: c.gstin, address: c.address, status: c.status, plan_name: c.plan_name,
  users_count: c.users_count, monthly_value: num(c.monthly_value), trial_ends_on: ymd(c.trial_ends_on), started_on: ymd(c.started_on), owner_user_id: c.owner_user_id, notes: c.notes, lead_id: c.lead_id,
  outstanding: round2(balance), created_at: c.created_at,
  ...(c.deleted_at ? { deleted_at: c.deleted_at, deleted_reason: c.deleted_reason || null } : {}),
});

// A soft-deleted customer is gone everywhere: its invoices stay in the database but are left out of every list, total and follow-up.
async function deletedCustomerIds(orgId) {
  return (await prisma.doxCustomer.findMany({ where: { org_id: orgId, deleted_at: { not: null } }, select: { id: true } })).map((r) => r.id);
}
const findLiveInvoice = async (orgId, id) => prisma.doxInvoice.findFirst({ where: { id, org_id: orgId, customer_id: { notIn: await deletedCustomerIds(orgId) } } });

async function balancesByCustomer(orgId) {
  const rows = await prisma.doxInvoice.findMany({ where: { org_id: orgId, status: 'sent', customer_id: { notIn: await deletedCustomerIds(orgId) } }, select: { id: true, customer_id: true, total: true } });
  const paid = await prisma.doxInvoicePayment.groupBy({ by: ['invoice_id'], where: { org_id: orgId, deleted_at: null }, _sum: { amount: true } });
  const paidBy = new Map(paid.map((p) => [p.invoice_id, num(p._sum.amount)]));
  const by = new Map();
  for (const r of rows) by.set(r.customer_id, round2((by.get(r.customer_id) || 0) + Math.max(0, num(r.total) - (paidBy.get(r.id) || 0))));
  return by;
}

// Who sees which customers: the admin all; Sales the ones they manage; a BDA (read only) the ones that came from leads they brought.
async function customerScope(orgId, user) {
  if (!user || user.role === 'admin') return {};
  if (user.role === 'bda') {
    const leads = await prisma.doxLead.findMany({ where: { org_id: orgId, OR: [{ bda_user_id: user.id }, { created_by: user.id }] }, select: { id: true } });
    return { lead_id: { in: leads.map((l) => l.id) } };
  }
  return { owner_user_id: user.id };
}

async function listCustomers(orgId, user, { status, q, deleted, owner } = {}) {
  const scope = await customerScope(orgId, user);
  const rows = await prisma.doxCustomer.findMany({
    where: { org_id: orgId, ...scope, ...(owner ? { owner_user_id: owner === 'none' ? null : owner } : {}), deleted_at: deleted ? { not: null } : null, ...(status && !deleted ? { status } : {}), ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { contact_name: { contains: q, mode: 'insensitive' } }, { contact_email: { contains: q, mode: 'insensitive' } }] } : {}) },
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
  });
  const bal = await balancesByCustomer(orgId);
  // the customer's product workspace (Platform), when one was created: its id lets Delphic One place orders and allocate modules
  const workspaceOf = new Map((rows.length ? await prisma.saasCustomer.findMany({ where: { dox_customer_id: { in: rows.map((r) => r.id) } }, select: { id: true, dox_customer_id: true } }) : []).map((r) => [r.dox_customer_id, r.id]));
  const names = await namesOf(rows.map((c) => c.owner_user_id));
  return rows.map((c) => ({ ...viewCustomer(c, bal.get(c.id) || 0), owner_name: names.get(c.owner_user_id) || null, has_workspace: workspaceOf.has(c.id), saas_customer_id: workspaceOf.get(c.id) || null }));
}

async function createCustomer(orgId, user, body) {
  // Sales manages the customers they add; only the admin names someone else
  const data = { ...withDates(body), org_id: orgId, created_by: user.id };
  if (user.role !== 'admin') data.owner_user_id = user.role === 'sales' ? user.id : null;
  const row = await prisma.doxCustomer.create({ data });
  return { customer: viewCustomer(row) };
}

async function updateCustomer(orgId, user, id, body) {
  const existing = await prisma.doxCustomer.findFirst({ where: { id, org_id: orgId, deleted_at: null, ...(await customerScope(orgId, user)) } });
  if (!existing) return { error: 'not_found' };
  const { owner_user_id: owner, ...rest } = body;
  const data = withDates(rest);
  if (owner !== undefined && user.role === 'admin') data.owner_user_id = owner;
  const row = await prisma.doxCustomer.update({ where: { id }, data });
  return { customer: viewCustomer(row, (await balancesByCustomer(orgId)).get(id) || 0) };
}

async function removeCustomer(orgId, id) {
  const existing = await prisma.doxCustomer.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  if (await prisma.doxInvoice.count({ where: { org_id: orgId, customer_id: id, status: { not: 'cancelled' } } })) return { error: 'has_invoices' };
  await prisma.doxCustomer.update({ where: { id }, data: { deleted_at: new Date() } });
  return { deleted: true };
}

// ---- leads -------------------------------------------------------------------------------------------------------------------

// Who sees which leads: the admin all of them; a BDA the leads they brought (or are the BDA of); Sales the leads assigned to them.
const leadScope = (user) => {
  if (user.role === 'admin') return {};
  if (user.role === 'bda') return { OR: [{ bda_user_id: user.id }, { created_by: user.id }] };
  return { sales_user_id: user.id };
};
const OPEN_STAGES_NOT = ['won', 'lost'];
const OPEN_STAGES = LEAD_STAGES.filter((s) => !OPEN_STAGES_NOT.includes(s));
// Same rule as Delphic Global's stuck leads: an open lead nobody touched for STUCK_THRESHOLD_DAYS days.
const stuckCutoff = () => new Date(Date.now() - STUCK_THRESHOLD_DAYS * 86400000);
const isStuck = (l) => !l.is_locked && OPEN_STAGES.includes(l.stage) && new Date(l.last_activity_at || l.created_at) <= stuckCutoff();
const stuckWhere = () => ({ stage: { in: OPEN_STAGES }, OR: [{ last_activity_at: { lte: stuckCutoff() } }, { last_activity_at: null, created_at: { lte: stuckCutoff() } }] });

const viewLead = (l, names) => ({
  id: l.id, company_name: l.company_name, contact_name: l.contact_name, contact_email: l.contact_email, contact_phone: l.contact_phone, source: l.source, stage: l.stage, expected_value: num(l.expected_value),
  users_expected: l.users_expected, owner_user_id: l.owner_user_id, bda_user_id: l.bda_user_id, sales_user_id: l.sales_user_id, is_locked: Boolean(l.is_locked), is_stuck: isStuck(l),
  ...(names ? { bda_name: names.get(l.bda_user_id) || null, sales_name: names.get(l.sales_user_id) || null, created_by_name: names.get(l.created_by) || null, origin_name: names.get(l.origin_user_id) || null } : {}),
  next_followup_date: ymd(l.next_followup_date), followup_due: Boolean(l.next_followup_date && ymd(l.next_followup_date) <= todayStr() && !OPEN_STAGES_NOT.includes(l.stage)),
  last_activity_at: l.last_activity_at || null,
  notes: l.notes, customer_id: l.customer_id, lost_reason: l.lost_reason, created_at: l.created_at,
});

async function namesOf(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

// the lead, only when this person may see it (and it is not deleted)
const findLead = (orgId, user, id) => prisma.doxLead.findFirst({ where: { id, org_id: orgId, deleted_at: null, ...leadScope(user) } });

const SYSTEM_KINDS = ['stage', 'assign', 'edit'];
const WORK_EMPTY = () => ({ activities: 0, meetings: 0, followups: 0, demos: 0 });
function tally(work, n) {
  if (SYSTEM_KINDS.includes(n.kind)) return;
  const w = work.get(n.lead_id) || WORK_EMPTY();
  w.activities += 1;
  if (n.kind === 'meeting' && n.status === 'done') w.meetings += 1;
  if (['follow_up', 'call', 'email'].includes(n.kind) && n.status === 'done') w.followups += 1;
  if (n.kind === 'demo' && n.status === 'done') w.demos += 1;
  work.set(n.lead_id, w);
}

async function listLeads(orgId, user, { stage, q, followup, bda, sales, unassigned, stuck } = {}) {
  const and = [leadScope(user)];
  if (q) and.push({ OR: [{ company_name: { contains: q, mode: 'insensitive' } }, { contact_name: { contains: q, mode: 'insensitive' } }] });
  if (followup === 'due') and.push({ next_followup_date: { lte: toDate(todayStr()) }, stage: { notIn: OPEN_STAGES_NOT } });
  if (bda) and.push(bda === 'none' ? { bda_user_id: null } : { bda_user_id: bda });
  if (sales) and.push(sales === 'none' ? { sales_user_id: null } : { sales_user_id: sales });
  if (unassigned === 'bda') and.push({ bda_user_id: null });
  if (unassigned === 'sales') and.push({ sales_user_id: null });
  if (stuck === 'stuck') and.push({ is_locked: false }, stuckWhere());
  if (stuck === 'not_stuck') and.push({ OR: [{ is_locked: true }, { stage: { notIn: OPEN_STAGES } }, { AND: [{ last_activity_at: { gt: stuckCutoff() } }] }, { AND: [{ last_activity_at: null }, { created_at: { gt: stuckCutoff() } }] }] });
  const rows = await prisma.doxLead.findMany({
    where: { org_id: orgId, deleted_at: null, ...(stage ? { stage } : {}), AND: and },
    orderBy: [{ next_followup_date: 'asc' }, { created_at: 'desc' }],
  });
  const ids = rows.map((r) => r.id);
  const notes = ids.length ? await prisma.doxLeadNote.findMany({ where: { org_id: orgId, lead_id: { in: ids } }, orderBy: { created_at: 'desc' }, select: { lead_id: true, note: true, kind: true, status: true } }) : [];
  const last = new Map();
  const work = new Map();
  for (const n of notes) { if (!last.has(n.lead_id)) last.set(n.lead_id, n.note); tally(work, n); }
  const gone = new Set(await deletedCustomerIds(orgId));
  const names = await namesOf(rows.flatMap((r) => [r.bda_user_id, r.sales_user_id, r.created_by, r.origin_user_id]));
  return rows.map((l) => ({
    ...viewLead(l, names), ...(l.customer_id && gone.has(l.customer_id) ? { customer_id: null, customer_deleted: true } : {}), last_note: last.get(l.id) || null, work: work.get(l.id) || WORK_EMPTY(),
  }));
}

// Someone who may be given a lead: an active member of this company with the right role (admins can take either).
async function assignable(orgId, userId, role) {
  const m = await prisma.orgMembership.findFirst({ where: { org_id: orgId, person_id: userId, role: { in: [role, 'admin'] }, person: { active: true } }, select: { person_id: true } });
  return Boolean(m);
}
// Team members who can be tagged on a meeting: any active member of this company.
async function validAttendees(orgId, ids) {
  const list = [...new Set(ids || [])];
  if (!list.length) return [];
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, person_id: { in: list }, person: { active: true } }, select: { person_id: true } });
  return rows.map((r) => r.person_id);
}

// In-app notifications (the bell), through the same dispatcher as the rest of the product. Never throws.
async function tell(type, { actorId, to, orgId, skipAdmins = true, context = {} }) {
  const { notify } = require('../../lib/notifications');
  await notify(prisma, { type, actorId, recipientIds: [...new Set((to || []).filter(Boolean))], context: { skipAdmins, orgId, ...context } });
}

async function createLead(orgId, user, body) {
  const data = { ...withDates(body), org_id: orgId, created_by: user.id };
  // a BDA is the one who brought the lead; Sales who adds a lead works it themselves; the admin names the people (or leaves them for later)
  if (user.role === 'bda') { data.bda_user_id = user.id; data.sales_user_id = null; }
  else if (user.role === 'sales') { data.sales_user_id = user.id; data.bda_user_id = null; }
  data.owner_user_id = data.sales_user_id || null;
  for (const [key, role] of [['bda_user_id', 'bda'], ['sales_user_id', 'sales']]) {
    if (data[key] && user.role === 'admin' && !(await assignable(orgId, data[key], role))) return { error: 'bad_assignee' };
  }
  // the credit for bringing a lead stays with whoever first brought it
  data.origin_user_id = data.bda_user_id || (user.role === 'admin' ? null : user.id);
  const row = await prisma.doxLead.create({ data });
  if (row.sales_user_id && row.sales_user_id !== user.id) await tell('dox_lead_assigned', { actorId: user.id, to: [row.sales_user_id], orgId, context: { leadId: row.id, leadName: row.company_name, as: 'Sales' } });
  if (row.bda_user_id && row.bda_user_id !== user.id) await tell('dox_lead_assigned', { actorId: user.id, to: [row.bda_user_id], orgId, context: { leadId: row.id, leadName: row.company_name, as: 'BDA' } });
  return { lead: viewLead(row) };
}

const FIELD_LABEL = { company_name: 'company', contact_name: 'contact person', contact_email: 'email', contact_phone: 'phone', source: 'source', expected_value: 'expected value', users_expected: 'users expected', next_followup_date: 'follow-up date', notes: 'notes', lost_reason: 'reason' };

async function updateLead(orgId, user, id, body) {
  const existing = await findLead(orgId, user, id);
  if (!existing) return { error: 'not_found' };
  if (existing.is_locked) return { error: 'locked' };
  if (existing.stage === 'won' && body.stage && body.stage !== 'won') return { error: 'already_won' };
  if (body.stage === 'won') return { error: 'use_convert' };
  if (body.stage === 'lost' && !(body.lost_reason || '').trim()) return { error: 'reason_required' };
  // who works a lead is changed through Assign (with its rules), not through the edit form
  const { bda_user_id, sales_user_id, ...rest } = body; // eslint-disable-line no-unused-vars
  const data = withDates(rest);
  if (rest.stage === 'lost') { data.is_locked = true; data.next_followup_date = null; }
  const changed = Object.keys(FIELD_LABEL).filter((k) => rest[k] !== undefined && String(k.endsWith('date') ? ymd(existing[k]) ?? '' : existing[k] ?? '') !== String(rest[k] ?? '')).map((k) => FIELD_LABEL[k]);
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.doxLead.update({ where: { id }, data: { ...data, last_activity_at: new Date() } });
    if (rest.stage && rest.stage !== existing.stage) await tx.doxLeadNote.create({ data: { org_id: orgId, lead_id: id, note: `Moved to ${rest.stage}${rest.stage === 'lost' && rest.lost_reason ? ` (${rest.lost_reason})` : ''}`, stage_to: rest.stage, kind: 'stage', created_by: user.id } });
    else if (changed.length) await tx.doxLeadNote.create({ data: { org_id: orgId, lead_id: id, note: `Details changed: ${changed.join(', ')}`, kind: 'edit', created_by: user.id } });
    return r;
  });
  return { lead: viewLead(row) };
}

/**
 * Give leads a BDA and / or a Sales person. Admin: either, on any lead. A BDA: only the Sales person, on leads they brought.
 * `null` takes the person off. Every change is written into the lead's history. The lead's customer (if any) follows the Sales person.
 * A lead that is Not active is locked and is left alone.
 */
async function assignLeads(orgId, user, { lead_ids: leadIds, bda_user_id: bdaId, sales_user_id: salesId }) {
  if (bdaId === undefined && salesId === undefined) return { error: 'nothing_to_change' };
  if (bdaId !== undefined && user.role !== 'admin') return { error: 'admin_only_bda' };
  if (user.role === 'sales') return { error: 'not_allowed' };
  if (bdaId && !(await assignable(orgId, bdaId, 'bda'))) return { error: 'bad_assignee' };
  if (salesId && !(await assignable(orgId, salesId, 'sales'))) return { error: 'bad_assignee' };
  const found = await prisma.doxLead.findMany({ where: { id: { in: leadIds }, org_id: orgId, deleted_at: null, ...leadScope(user) } });
  if (!found.length) return { error: 'not_found' };
  const leads = found.filter((l) => !l.is_locked);
  if (!leads.length) return { error: 'locked' };
  const names = await namesOf([bdaId, salesId]);
  let changed = 0;
  const told = [];
  await prisma.$transaction(async (tx) => {
    for (const l of leads) {
      const data = {};
      const said = [];
      if (bdaId !== undefined && bdaId !== l.bda_user_id) {
        data.bda_user_id = bdaId; said.push(bdaId ? `BDA: ${names.get(bdaId) || 'a team member'}` : 'BDA taken off');
        if (bdaId && !l.origin_user_id) data.origin_user_id = bdaId; // the first BDA to take a lead is the one who brought it
      }
      if (salesId !== undefined && salesId !== l.sales_user_id) { data.sales_user_id = salesId; data.owner_user_id = salesId; said.push(salesId ? `Sales: ${names.get(salesId) || 'a team member'}` : 'Sales taken off'); }
      if (!said.length) continue;
      await tx.doxLead.update({ where: { id: l.id }, data });
      await tx.doxLeadNote.create({ data: { org_id: orgId, lead_id: l.id, note: `Assigned. ${said.join('; ')}`, kind: 'assign', created_by: user.id } });
      if (l.customer_id && data.sales_user_id !== undefined) await tx.doxCustomer.updateMany({ where: { id: l.customer_id, org_id: orgId }, data: { owner_user_id: data.sales_user_id } });
      if (data.bda_user_id) told.push({ to: data.bda_user_id, l, as: 'BDA' });
      if (data.sales_user_id) told.push({ to: data.sales_user_id, l, as: 'Sales' });
      changed += 1;
    }
  });
  for (const t of told) await tell('dox_lead_assigned', { actorId: user.id, to: [t.to], orgId, context: { leadId: t.l.id, leadName: t.l.company_name, as: t.as } });
  return { changed, matched: leads.length, locked: found.length - leads.length };
}

// A meeting or demo has its details, like Delphic Global's meeting: online or offline, date and time, the place when offline, the length and the team
// members who attend. A planned one must have the mode and the date and time.
function meetingProblem(kind, status, m) {
  if (!['meeting', 'demo'].includes(kind)) return null;
  if (status === 'scheduled' && (!m.meeting_mode || !m.meeting_at)) return 'meeting_fields_required';
  if (m.meeting_mode === 'offline' && !m.location) return 'meeting_location_required';
  return null;
}

// A note can also be a logged call / meeting / follow-up / demo / trial; a meeting or demo can be only planned (`scheduled`) with the day it is for.
async function addLeadNote(orgId, user, id, body) {
  const existing = await findLead(orgId, user, id);
  if (!existing) return { error: 'not_found' };
  if (existing.is_locked) return { error: 'locked' };
  if (body.stage === 'won') return { error: 'use_convert' };
  if (body.stage === 'lost' && !(body.reason || '').trim()) return { error: 'reason_required' };
  const kind = body.kind || 'note';
  const status = ['meeting', 'demo', 'follow_up', 'call'].includes(kind) ? body.status || 'done' : 'done';
  const problem = meetingProblem(kind, status, body);
  if (problem) return { error: problem };
  const data = { last_activity_at: new Date() };
  if (body.stage && body.stage !== existing.stage) data.stage = body.stage;
  if (data.stage === 'lost') { data.is_locked = true; data.lost_reason = body.reason; data.next_followup_date = null; }
  else if (body.next_followup_date !== undefined) data.next_followup_date = body.next_followup_date ? toDate(body.next_followup_date) : null;
  const atMeeting = ['meeting', 'demo'].includes(kind);
  const meetingAt = atMeeting && body.meeting_at ? new Date(body.meeting_at) : null;
  const attendees = atMeeting ? await validAttendees(orgId, body.attendee_ids) : [];
  const onDate = meetingAt ? new Date(`${istDay(meetingAt)}T00:00:00.000Z`) : toDate(body.on_date || todayStr());
  const [note, lead] = await prisma.$transaction([
    prisma.doxLeadNote.create({
      data: {
        org_id: orgId, lead_id: id, note: data.stage === 'lost' ? `${body.note}\nReason: ${body.reason}` : body.note, stage_to: data.stage || null, kind, status, on_date: onDate, created_by: user.id,
        was_planned: status === 'scheduled', ...(atMeeting ? { meeting_mode: body.meeting_mode || null, meeting_at: meetingAt, location: body.meeting_mode === 'offline' ? body.location || null : null, duration_minutes: body.duration_minutes ?? null, attendee_ids: attendees } : {}),
      },
    }),
    prisma.doxLead.update({ where: { id }, data }),
  ]);
  if (atMeeting && status === 'scheduled') await tell('dox_meeting_scheduled', { actorId: user.id, to: attendees, orgId, context: { leadId: id, leadName: existing.company_name, kindLabel: kind === 'demo' ? 'demo' : 'meeting', whenLabel: meetingAt ? meetingAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '' } });
  return { note: viewNote(note), lead: viewLead(lead) };
}

const viewNote = (r, names) => ({
  id: r.id, note: r.note, stage_to: r.stage_to, kind: r.kind, status: r.status, on_date: ymd(r.on_date), created_at: r.created_at, meeting_mode: r.meeting_mode, meeting_at: r.meeting_at, location: r.location, duration_minutes: r.duration_minutes,
  attendee_ids: r.attendee_ids || [], ...(names ? { by: names.get(r.created_by) || null, attendees: (r.attendee_ids || []).map((a) => names.get(a)).filter(Boolean) } : {}),
});

async function listLeadNotes(orgId, user, id) {
  const lead = await findLead(orgId, user, id);
  if (!lead) return { error: 'not_found' };
  const rows = await prisma.doxLeadNote.findMany({ where: { org_id: orgId, lead_id: id }, orderBy: { created_at: 'desc' } });
  const names = await namesOf([...rows.map((r) => r.created_by), ...rows.flatMap((r) => r.attendee_ids || [])]);
  return { notes: rows.map((r) => viewNote(r, names)) };
}

/** Change a meeting or demo in place (no stage change): its details, its attendees, or planned -> done / cancelled. Written into the history. */
async function updateLeadNote(orgId, user, leadId, noteId, body) {
  const lead = await findLead(orgId, user, leadId);
  if (!lead) return { error: 'not_found' };
  if (lead.is_locked) return { error: 'locked' };
  const note = await prisma.doxLeadNote.findFirst({ where: { id: noteId, lead_id: leadId, org_id: orgId } });
  if (!note || !['meeting', 'demo'].includes(note.kind)) return { error: 'not_found' };
  const next = {
    status: body.status ?? note.status, meeting_mode: body.meeting_mode !== undefined ? body.meeting_mode : note.meeting_mode,
    meeting_at: body.meeting_at !== undefined ? (body.meeting_at ? new Date(body.meeting_at) : null) : note.meeting_at, location: body.location !== undefined ? body.location : note.location,
  };
  const problem = meetingProblem(note.kind, next.status, next);
  if (problem) return { error: problem };
  const data = {
    status: next.status, meeting_mode: next.meeting_mode, meeting_at: next.meeting_at, location: next.meeting_mode === 'offline' ? next.location : null, updated_at: new Date(),
    ...(body.duration_minutes !== undefined ? { duration_minutes: body.duration_minutes } : {}), ...(body.note !== undefined ? { note: body.note } : {}),
    ...(body.attendee_ids !== undefined ? { attendee_ids: await validAttendees(orgId, body.attendee_ids) } : {}),
  };
  if (next.meeting_at) data.on_date = new Date(`${istDay(next.meeting_at)}T00:00:00.000Z`);
  else if (body.on_date) data.on_date = toDate(body.on_date);
  if (next.status === 'scheduled') data.was_planned = true;
  const label = note.kind === 'demo' ? 'Demo' : 'Meeting';
  const said = body.status && body.status !== note.status ? `${label} marked ${body.status}` : `${label} details updated`;
  const [row] = await prisma.$transaction([
    prisma.doxLeadNote.update({ where: { id: noteId }, data }),
    prisma.doxLeadNote.create({ data: { org_id: orgId, lead_id: leadId, note: said, kind: 'edit', created_by: user.id } }),
    prisma.doxLead.update({ where: { id: leadId }, data: { last_activity_at: new Date() } }),
  ]);
  return { note: viewNote(row) };
}

/** Bring a Not active lead back: it goes to the stage chosen, with a reason, and is unlocked (the same rule as reactivating a dropped client). */
async function reactivateLead(orgId, user, id, { stage, reason }) {
  const lead = await findLead(orgId, user, id);
  if (!lead) return { error: 'not_found' };
  if (lead.stage !== 'lost') return { error: 'not_lost' };
  if (!OPEN_STAGES.includes(stage)) return { error: 'bad_stage' };
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.doxLead.update({ where: { id }, data: { stage, is_locked: false, lost_reason: null, last_activity_at: new Date() } });
    await tx.doxLeadNote.create({ data: { org_id: orgId, lead_id: id, note: `[reactivated] ${reason}`, stage_to: stage, kind: 'stage', created_by: user.id } });
    return r;
  });
  return { lead: viewLead(row) };
}

/** A won lead becomes a customer: on a trial (days editable) or straight Active; the lead keeps the link and the customer is managed by its Sales person. */
async function convertLead(orgId, user, id, body) {
  const lead = await findLead(orgId, user, id);
  if (!lead) return { error: 'not_found' };
  if (lead.is_locked) return { error: 'locked' };
  if (lead.customer_id) return { error: 'already_converted' };
  const today = todayStr();
  const active = body.status === 'active';
  const owner = lead.sales_user_id || (user.role === 'sales' ? user.id : null);
  const result = await prisma.$transaction(async (tx) => {
    const customer = await tx.doxCustomer.create({
      data: {
        org_id: orgId, name: lead.company_name, contact_name: lead.contact_name, contact_email: lead.contact_email, contact_phone: lead.contact_phone, status: active ? 'active' : 'trial', plan_name: body.plan_name || null,
        users_count: body.users_count ?? lead.users_expected ?? 0, monthly_value: lead.expected_value, started_on: toDate(today), trial_ends_on: !active && body.trial_days ? toDate(addDays(today, body.trial_days)) : null,
        owner_user_id: owner, lead_id: lead.id, created_by: user.id,
      },
    });
    const updated = await tx.doxLead.update({ where: { id }, data: { stage: 'won', customer_id: customer.id, next_followup_date: null, last_activity_at: new Date(), ...(owner && !lead.sales_user_id ? { sales_user_id: owner, owner_user_id: owner } : {}) } });
    await tx.doxLeadNote.create({ data: { org_id: orgId, lead_id: id, note: active ? 'Active: customer created' : `Won: customer created${body.trial_days ? ` with a ${body.trial_days}-day trial` : ''}`, stage_to: 'won', kind: 'stage', created_by: user.id } });
    return { customer, lead: updated };
  });
  // the BDA who brought it, the Sales person and the admins hear that it is Active (the same event as Delphic Global's "account activated")
  await tell('dox_lead_active', { actorId: user.id, to: [lead.bda_user_id, lead.sales_user_id, lead.origin_user_id], orgId, skipAdmins: false, context: { leadId: lead.id, leadName: lead.company_name, actorName: user.name } });
  return { customer: viewCustomer(result.customer), lead: viewLead(result.lead) };
}

async function removeLead(orgId, id) {
  const existing = await prisma.doxLead.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  await prisma.doxLead.update({ where: { id }, data: { deleted_at: new Date() } });
  return { deleted: true };
}

/** Planned meetings and demos, soonest first (the Delphic One version of the calendar): yours, or the ones you are tagged on; the admin sees all. */
async function schedule(orgId, user, { from, to } = {}) {
  const start = new Date(`${from || todayStr()}T00:00:00+05:30`);
  const end = new Date(new Date(`${to || addDays(from || todayStr(), 30)}T00:00:00+05:30`).getTime() + 86400000);
  const scoped = user.role === 'admin' ? {} : { OR: [{ lead_id: { in: (await prisma.doxLead.findMany({ where: { org_id: orgId, deleted_at: null, ...leadScope(user) }, select: { id: true } })).map((l) => l.id) } }, { attendee_ids: { has: user.id } }] };
  const rows = await prisma.doxLeadNote.findMany({ where: { org_id: orgId, kind: { in: ['meeting', 'demo'] }, status: 'scheduled', meeting_at: { gte: start, lt: end }, ...scoped }, orderBy: { meeting_at: 'asc' }, take: 500 });
  const leads = rows.length ? await prisma.doxLead.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.lead_id))] }, org_id: orgId, deleted_at: null } }) : [];
  const leadBy = new Map(leads.map((l) => [l.id, l]));
  const names = await namesOf([...rows.flatMap((r) => [r.created_by, ...(r.attendee_ids || [])]), ...leads.flatMap((l) => [l.bda_user_id, l.sales_user_id])]);
  return rows.filter((r) => leadBy.has(r.lead_id)).map((r) => ({ ...viewNote(r, names), lead_id: r.lead_id, company: leadBy.get(r.lead_id).company_name, stage: leadBy.get(r.lead_id).stage, bda: names.get(leadBy.get(r.lead_id).bda_user_id) || null, sales: names.get(leadBy.get(r.lead_id).sales_user_id) || null }));
}

// The people a lead or customer can be given to (dropdowns and filters): active members of this company.
async function people(orgId) {
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, role: { in: ['admin', 'sales', 'bda'] }, person: { active: true } }, select: { role: true, person: { select: { id: true, name: true } } }, orderBy: { joined_at: 'asc' } });
  return rows.map((r) => ({ id: r.person.id, name: r.person.name, role: r.role }));
}

// ---- invoices ----------------------------------------------------------------------------------------------------------------

function viewInvoice(inv, paidAmount, customerName, chase) {
  const total = num(inv.total);
  const paid = round2(paidAmount || 0);
  const balance = round2(Math.max(0, total - paid));
  let payment_status = 'unpaid';
  if (inv.status === 'cancelled') payment_status = 'cancelled';
  else if (inv.status === 'draft') payment_status = 'draft';
  else if (balance <= 0) payment_status = 'paid';
  else if (paid > 0) payment_status = 'part_paid';
  const open = inv.status === 'sent' && balance > 0;
  return {
    id: inv.id, number: inv.number, customer_id: inv.customer_id, customer_name: customerName, invoice_date: ymd(inv.invoice_date), description: inv.description, amount: num(inv.amount), gst_amount: num(inv.gst_amount),
    total, paid, balance, status: inv.status, payment_status, cancelled_reason: inv.cancelled_reason, notes: inv.notes,
    ...followups.collectionState({ due_date: inv.due_date, next_followup_date: inv.next_followup_date, open }),
    followup_count: chase?.followup_count || 0, last_followup_note: chase?.last_followup_note || null, last_followup_on: chase?.last_followup_on || null,
  };
}

async function paidMap(orgId, ids) {
  if (!ids.length) return new Map();
  const g = await prisma.doxInvoicePayment.groupBy({ by: ['invoice_id'], where: { org_id: orgId, invoice_id: { in: ids }, deleted_at: null }, _sum: { amount: true } });
  return new Map(g.map((x) => [x.invoice_id, num(x._sum.amount)]));
}

async function listInvoices(orgId, { customer_id: customerId, filter, q } = {}) {
  const rows = await prisma.doxInvoice.findMany({
    where: { org_id: orgId, customer_id: customerId ? { equals: customerId, notIn: await deletedCustomerIds(orgId) } : { notIn: await deletedCustomerIds(orgId) }, ...(q ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }] } : {}) },
    orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }], take: 1000,
  });
  const [paid, chases, customers] = await Promise.all([
    paidMap(orgId, rows.map((r) => r.id)),
    followups.summaries('dox_invoice', rows.map((r) => r.id)),
    prisma.doxCustomer.findMany({ where: { org_id: orgId, id: { in: [...new Set(rows.map((r) => r.customer_id))] } }, select: { id: true, name: true } }),
  ]);
  const names = new Map(customers.map((c) => [c.id, c.name]));
  let out = rows.map((r) => viewInvoice(r, paid.get(r.id), names.get(r.customer_id) || '', chases.get(r.id)));
  if (filter === 'overdue') out = out.filter((r) => r.overdue);
  else if (filter === 'followup_due') out = out.filter((r) => r.followup_due);
  else if (filter === 'open') out = out.filter((r) => r.status === 'sent' && r.balance > 0);
  else if (filter === 'no_due_date') out = out.filter((r) => r.status === 'sent' && r.balance > 0 && !r.due_date);
  else if (filter === 'paid') out = out.filter((r) => r.payment_status === 'paid');
  const live = out.filter((r) => r.status === 'sent');
  return { rows: out, totals: { billed: round2(live.reduce((s, r) => s + r.total, 0)), received: round2(live.reduce((s, r) => s + r.paid, 0)), outstanding: round2(live.reduce((s, r) => s + r.balance, 0)), overdue: round2(live.filter((r) => r.overdue).reduce((s, r) => s + r.balance, 0)), overdue_count: live.filter((r) => r.overdue).length } };
}

async function nextNumber(orgId, dateStr) {
  const prefix = `DO/${financialYear(dateStr)}/`;
  const last = await prisma.doxInvoice.findMany({ where: { org_id: orgId, number: { startsWith: prefix } }, select: { number: true } });
  const max = last.reduce((m, r) => Math.max(m, Number(r.number.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

async function createInvoice(orgId, user, body) {
  const customer = await prisma.doxCustomer.findFirst({ where: { id: body.customer_id, org_id: orgId, deleted_at: null } });
  if (!customer) return { error: 'customer_not_found' };
  const date = body.invoice_date || todayStr();
  const gst = round2((body.amount * body.gst_rate) / 100);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const number = body.number || (await nextNumber(orgId, date));
    try {
      const row = await prisma.doxInvoice.create({
        data: { org_id: orgId, customer_id: customer.id, number, invoice_date: toDate(date), due_date: body.due_date ? toDate(body.due_date) : null, description: body.description || null, amount: body.amount, gst_amount: gst, total: round2(body.amount + gst), status: body.status, notes: body.notes || null, created_by: user.id },
      });
      return { invoice: viewInvoice(row, 0, customer.name) };
    } catch (err) {
      if (err.code === 'P2002') { if (body.number) return { error: 'duplicate_number' }; continue; }
      throw err;
    }
  }
  return { error: 'duplicate_number' };
}

async function updateInvoice(orgId, id, body) {
  const inv = await findLiveInvoice(orgId, id);
  if (!inv) return { error: 'not_found' };
  if (inv.status === 'cancelled') return { error: 'cancelled' };
  const data = {};
  if (body.number) data.number = body.number;
  if (body.invoice_date) data.invoice_date = toDate(body.invoice_date);
  if (body.due_date !== undefined) data.due_date = body.due_date ? toDate(body.due_date) : null;
  if (body.description !== undefined) data.description = body.description;
  if (body.notes !== undefined) data.notes = body.notes;
  if (body.status) data.status = body.status;
  try {
    const row = await prisma.doxInvoice.update({ where: { id }, data });
    return { invoice: viewInvoice(row, (await paidMap(orgId, [id])).get(id)) };
  } catch (err) {
    if (err.code === 'P2002') return { error: 'duplicate_number' };
    throw err;
  }
}

async function cancelInvoice(orgId, id, reason) {
  const inv = await findLiveInvoice(orgId, id);
  if (!inv) return { error: 'not_found' };
  if (inv.status === 'cancelled') return { error: 'cancelled' };
  if ((await paidMap(orgId, [id])).get(id)) return { error: 'has_payments' };
  const row = await prisma.doxInvoice.update({ where: { id }, data: { status: 'cancelled', cancelled_reason: reason, next_followup_date: null } });
  return { invoice: viewInvoice(row, 0) };
}

async function listPayments(orgId, id) {
  const inv = await findLiveInvoice(orgId, id);
  if (!inv) return { error: 'not_found' };
  const rows = await prisma.doxInvoicePayment.findMany({ where: { org_id: orgId, invoice_id: id, deleted_at: null }, orderBy: [{ date: 'desc' }, { created_at: 'desc' }] });
  return { payments: rows.map((p) => ({ id: p.id, date: ymd(p.date), amount: num(p.amount), mode: p.mode, reference: p.reference, notes: p.notes })) };
}

async function addPayment(orgId, user, id, body) {
  const inv = await findLiveInvoice(orgId, id);
  if (!inv) return { error: 'not_found' };
  if (inv.status !== 'sent') return { error: 'not_open' };
  const balance = round2(num(inv.total) - ((await paidMap(orgId, [id])).get(id) || 0));
  if (body.amount > balance + 0.005) return { error: 'over_balance', balance };
  await prisma.doxInvoicePayment.create({ data: { org_id: orgId, invoice_id: id, date: toDate(body.date || todayStr()), amount: body.amount, mode: body.mode, reference: body.reference || null, notes: body.notes || null, created_by: user.id } });
  if (round2(balance - body.amount) <= 0) await prisma.doxInvoice.update({ where: { id }, data: { next_followup_date: null } }); // paid: nothing left to chase
  return { invoice: viewInvoice(await prisma.doxInvoice.findUnique({ where: { id } }), (await paidMap(orgId, [id])).get(id)) };
}

async function removePayment(orgId, id, paymentId) {
  const p = await prisma.doxInvoicePayment.findFirst({ where: { id: paymentId, invoice_id: id, org_id: orgId, deleted_at: null } });
  if (!p) return { error: 'not_found' };
  await prisma.doxInvoicePayment.update({ where: { id: paymentId }, data: { deleted_at: new Date() } });
  return { invoice: viewInvoice(await prisma.doxInvoice.findUnique({ where: { id } }), (await paidMap(orgId, [id])).get(id)) };
}

// ---- dashboard ---------------------------------------------------------------------------------------------------------------

// Leads that came in today, in the last 7 days (today included) and this month, by the Indian calendar day.
const istDay = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
function leadsAdded(leads) {
  const today = istDay(new Date());
  const weekStart = addDays(today, -6);
  const month = today.slice(0, 7);
  const days = leads.map((l) => istDay(l.created_at));
  return { today: days.filter((d) => d === today).length, week: days.filter((d) => d >= weekStart).length, month: days.filter((d) => d.startsWith(month)).length };
}

async function summary(orgId) {
  const today = todayStr();
  const [customers, leads, inv] = await Promise.all([
    prisma.doxCustomer.findMany({ where: { org_id: orgId, deleted_at: null }, select: { id: true, name: true, status: true, monthly_value: true, users_count: true, trial_ends_on: true } }),
    prisma.doxLead.findMany({ where: { org_id: orgId, deleted_at: null }, select: { stage: true, expected_value: true, next_followup_date: true, created_at: true, last_activity_at: true, is_locked: true } }),
    listInvoices(orgId, {}),
  ]);
  const byStatus = Object.fromEntries(CUSTOMER_STATUS.map((s) => [s, customers.filter((c) => c.status === s).length]));
  const mrr = round2(customers.filter((c) => c.status === 'active').reduce((s, c) => s + num(c.monthly_value), 0));
  const trialsEnding = customers.filter((c) => c.status === 'trial' && c.trial_ends_on && ymd(c.trial_ends_on) <= addDays(today, 7)).map((c) => ({ id: c.id, name: c.name, trial_ends_on: ymd(c.trial_ends_on) })).sort((a, b) => a.trial_ends_on.localeCompare(b.trial_ends_on));
  const stages = LEAD_STAGES.map((stage) => { const rows = leads.filter((l) => l.stage === stage); return { stage, count: rows.length, expected_value: round2(rows.reduce((s, l) => s + num(l.expected_value), 0)) }; });
  const leadFollowupsDue = leads.filter((l) => l.next_followup_date && ymd(l.next_followup_date) <= today && !['won', 'lost'].includes(l.stage)).length;
  const live = inv.rows.filter((r) => r.status === 'sent');
  return {
    customers: { total: customers.length, by_status: byStatus, users: customers.filter((c) => ['trial', 'active'].includes(c.status)).reduce((s, c) => s + c.users_count, 0), mrr, trials_ending: trialsEnding },
    leads: { total: leads.length, open: leads.filter((l) => !['won', 'lost'].includes(l.stage)).length, stages, followups_due: leadFollowupsDue, added: leadsAdded(leads), stuck: leads.filter(isStuck).length },
    receivables: { outstanding: inv.totals.outstanding, overdue: inv.totals.overdue, overdue_count: inv.totals.overdue_count, followups_due: live.filter((r) => r.followup_due).length, no_due_date: live.filter((r) => r.balance > 0 && !r.due_date).length },
  };
}

module.exports = {
  CUSTOMER_STATUS, LEAD_STAGES, LEAD_SOURCES, PAY_MODES, ACTIVITY_KINDS, ACTIVITY_STATUS,
  customerSchema, customerUpdateSchema, leadSchema, leadUpdateSchema, leadNoteSchema, noteUpdateSchema, reactivateSchema, assignSchema, convertSchema, invoiceSchema, invoiceUpdateSchema, paymentSchema,
  listCustomers, createCustomer, updateCustomer, removeCustomer,
  listLeads, createLead, updateLead, assignLeads, addLeadNote, updateLeadNote, listLeadNotes, reactivateLead, convertLead, removeLead, schedule, people, istDay,
  listInvoices, createInvoice, updateInvoice, cancelInvoice, listPayments, addPayment, removePayment, summary,
};
