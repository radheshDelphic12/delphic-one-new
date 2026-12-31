const crypto = require('crypto');
const ExcelJS = require('exceljs');
const prisma = require('../../config/db');
const expenses = require('../expenses/expenses.service');
const salaryPayments = require('../payroll/salaryPayments.service');
const payments = require('../payments/payments.service');
const wallet = require('./wallet.service');
const bankTemplate = require('./bankTemplate');
const orgContext = require('../../lib/orgContext');
const fnf = require('../payroll/fnf.service');
const { adminPower } = require('../../lib/access/guard');
const { isWorking } = require('../../lib/employmentStatus');
const { enqueue: sendMail } = require('../../lib/email/outbox');

// Payment queue (Business wallet & payments, phase 1). Everything due to be paid (reimbursements, vendor payments, salaries) goes into
// one queue; each item needs approvals by amount (the person who queued it cannot approve it); approved items go into a bank upload file;
// when the bank has paid, the bank reference (UTR) is entered and the item is paid through the module's OWN payment code, so wallets,
// payment records and accounts update exactly as when it is paid from the module's screen.

const KINDS = ['reimbursement', 'vendor_payment', 'salary', 'fnf']; // queued from their modules; 'expense' is entered here by hand
const SYSTEM_MAKER = '00000000-0000-0000-0000-000000000000'; // added when it fell due: no person queued it, so any approver may approve
const KIND_LABEL = { reimbursement: 'Reimbursement', vendor_payment: 'Vendor payment', salary: 'Salary', fnf: 'Full and final', expense: 'Expense / other' };
const WAITING = ['pending_approval', 'pending_final'];
const OPEN = [...WAITING, 'approved', 'exported'];
// calendar day in India, as YYYY-MM-DD
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const asDate = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
const RTGS_FROM = 200000;
const DEFAULT_TIERS = [{ up_to: 50000, approvals_required: 1 }, { up_to: null, approvals_required: 2 }];
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- Approval levels and the paying account (admin editable)
async function getTiers(orgId) {
  const rows = await prisma.payTier.findMany({ where: { org_id: orgId } });
  if (!rows.length) return { custom: false, tiers: DEFAULT_TIERS };
  const tiers = rows.map((r) => ({ up_to: r.up_to === null ? null : Number(r.up_to), approvals_required: r.approvals_required }))
    .sort((a, b) => (a.up_to === null) - (b.up_to === null) || a.up_to - b.up_to);
  return { custom: true, tiers };
}

async function setTiers(orgId, tiers) {
  const sorted = [...tiers].sort((a, b) => (a.up_to === null) - (b.up_to === null) || a.up_to - b.up_to);
  if (sorted.filter((t) => t.up_to === null).length !== 1) return { error: 'tiers_need_open_top' };
  if (new Set(sorted.map((t) => t.up_to)).size !== sorted.length) return { error: 'tiers_duplicate' };
  const named = await prisma.payApprover.count({ where: { org_id: orgId, stage: 'approver' } });
  if (named && sorted.some((t) => t.approvals_required > named)) return { error: 'too_few_approvers' };
  await prisma.$transaction([
    prisma.payTier.deleteMany({ where: { org_id: orgId } }),
    prisma.payTier.createMany({ data: sorted.map((t) => ({ org_id: orgId, up_to: t.up_to, approvals_required: t.approvals_required })) }),
  ]);
  return getTiers(orgId);
}

/** Approvers needed for an amount: the first level that covers it. A foreign currency is not converted here: it takes the top level. */
function approversFor(tiers, amount, currency) {
  if (currency !== 'INR') return tiers[tiers.length - 1].approvals_required;
  const tier = tiers.find((t) => t.up_to === null || Number(amount) <= t.up_to);
  return (tier || tiers[tiers.length - 1]).approvals_required;
}

const getSettings = async (orgId) => {
  const s = await prisma.paySetting.findUnique({ where: { org_id: orgId } });
  return { bank_name: s?.bank_name || 'Axis Bank', account_name: s?.account_name || '', account_number: s?.account_number || '', ifsc: s?.ifsc || '', auto_due: Boolean(s?.auto_due), salary_due_day: s?.salary_due_day || 7 };
};
async function setSettings(orgId, user, body) {
  const data = { bank_name: body.bank_name, account_name: body.account_name || null, account_number: body.account_number || null, ifsc: body.ifsc ? body.ifsc.toUpperCase() : null, updated_by: user.id };
  if (body.auto_due !== undefined) data.auto_due = body.auto_due;
  if (body.salary_due_day !== undefined) data.salary_due_day = body.salary_due_day;
  await prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  return getSettings(orgId);
}

// ---- Who approves. No named approver = any admin of the company. Above `management_above` (and for any foreign currency, when that
// is switched on) a second, final approval by a named management approver follows.
async function getApprovers(orgId) {
  const [rows, setting] = await Promise.all([
    prisma.payApprover.findMany({ where: { org_id: orgId } }),
    prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { management_above: true } }),
  ]);
  const of = (stage) => rows.filter((r) => r.stage === stage).map((r) => r.user_id);
  const above = setting?.management_above;
  return { approvers: of('approver'), final: of('final'), management_above: above === null || above === undefined ? null : Number(above) };
}

/** The people who can be named: working in the company (not contractors), and the group superadmins. */
async function approverPeople(orgId) {
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  const [members, supers] = await Promise.all([
    prisma.orgMembership.findMany({ where: { org_id: orgId, person: { active: true } }, select: { employment_status: true, worker_type: true, person: { select: { id: true, name: true } } } }),
    prisma.user.findMany({ where: { active: true, is_group_superadmin: true, org_group_memberships: { some: { org_group_id: org.org_group_id } } }, select: { id: true, name: true } }),
  ]);
  const byId = new Map(supers.map((u) => [u.id, u]));
  for (const m of members) if (isWorking(m.employment_status) && m.worker_type !== 'contractor') byId.set(m.person.id, m.person);
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function setApprovers(orgId, user, { approvers, final, management_above: above }) {
  const allowed = new Set((await approverPeople(orgId)).map((p) => p.id));
  const level = [...new Set(approvers)];
  const top = [...new Set(final)];
  if ([...level, ...top].some((id) => !allowed.has(id))) return { error: 'bad_approver' };
  const { tiers } = await getTiers(orgId);
  if (level.length && tiers.some((t) => t.approvals_required > level.length)) return { error: 'too_few_approvers' };
  if (above !== null && !top.length) return { error: 'final_needs_people' };
  await prisma.$transaction([
    prisma.payApprover.deleteMany({ where: { org_id: orgId } }),
    prisma.payApprover.createMany({ data: [...level.map((id) => ({ org_id: orgId, user_id: id, stage: 'approver' })), ...top.map((id) => ({ org_id: orgId, user_id: id, stage: 'final' }))] }),
    prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, management_above: above, updated_by: user.id }, update: { management_above: above, updated_by: user.id } }),
  ]);
  await audit(orgId, user, 'pay_approvers_set', orgId, { approvers: level, final: top, management_above: above });
  return getApprovers(orgId);
}

/** What this person may do in the queue of this company. */
async function roleOf(orgId, user) {
  const who = await getApprovers(orgId);
  const isAdmin = adminPower(user);
  const approver = who.approvers.length ? who.approvers.includes(user.id) : isAdmin;
  const final = who.final.includes(user.id);
  return { is_admin: isAdmin, approver, final, can_view: isAdmin || approver || final, management_above: who.management_above };
}

const stageOf = (status) => (status === 'pending_final' ? 'final' : 'approver');
const mayDecide = (r, user, role) => WAITING.includes(r.status) && r.created_by !== user.id && !(r.approvals || []).some((a) => a.user_id === user.id) && (stageOf(r.status) === 'final' ? role.final : role.approver);

// ---- What can be queued
const bankOf = (m) => ({ payee_bank_name: m?.bank_name || null, payee_account_number: m?.bank_account_number || null, payee_ifsc: m?.bank_ifsc || null });

async function queuedKeys(orgId) {
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, status: { in: OPEN } }, select: { source_kind: true, source_key: true } });
  return new Set(rows.map((r) => `${r.source_kind}:${r.source_key}`));
}

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
// a month's salary (and vendor payment) falls due on the company's chosen day of the month after it
const dueAfter = (year, month, day) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
const shiftMonth = (key, by) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);

// Full and final settlements with an amount and a date. One already placed in a payroll month is paid with that salary, never twice.
async function fnfDue(orgId) {
  const records = await prisma.fnfRecord.findMany({
    where: { org_id: orgId, status: { not: 'settled' }, amount: { gt: 0 }, fnf_date: { not: null } },
    include: { org_membership: { select: { bank_name: true, bank_account_number: true, bank_ifsc: true, person: { select: { name: true } } } } },
  });
  if (!records.length) return [];
  const inPayroll = await prisma.salaryAdjustment.findMany({ where: { org_id: orgId, kind: 'fnf', org_membership_id: { in: records.map((r) => r.org_membership_id) } }, select: { org_membership_id: true } });
  const skip = new Set(inPayroll.map((r) => r.org_membership_id));
  return records.filter((r) => !skip.has(r.org_membership_id)).map((r) => ({
    kind: 'fnf', key: r.id, payee_name: r.org_membership?.person?.name || 'Employee', amount: Number(r.amount), currency: 'INR',
    narration: 'Full and final settlement', period_label: null, due_date: ymd(r.fnf_date), ...bankOf(r.org_membership),
  }));
}

/** Items ready to be paid and not yet in the queue, each with the day it falls due. `month` (YYYY-MM) picks the salary month; `from` widens it. */
async function eligible(orgId, month, from) {
  const queued = await queuedKeys(orgId);
  const { salary_due_day: dueDay } = await getSettings(orgId);
  const fnfRows = (await fnfDue(orgId)).filter((r) => !queued.has(`fnf:${r.key}`));
  const [claims, vendorPayments] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: { org_id: orgId, status: 'approved' }, orderBy: { created_at: 'asc' },
      include: { org_membership: { select: { bank_name: true, bank_account_number: true, bank_ifsc: true, person: { select: { name: true } } } } },
    }),
    prisma.vendorPayment.findMany({ where: { org_id: orgId, status: 'approved' }, orderBy: { created_at: 'asc' } }),
  ]);
  const vendorTotals = vendorPayments.length ? await payments.totals(prisma, orgId, 'vendor_payment', vendorPayments.map((v) => v.id)) : new Map();
  const vendorAccounts = await prisma.account.findMany({
    where: { id: { in: vendorPayments.map((v) => v.vendor_account_id).filter(Boolean) }, org_id: orgId },
    select: { id: true, vendor_bank_name: true, vendor_bank_account_number: true, vendor_bank_ifsc: true },
  });
  const vendorBank = new Map(vendorAccounts.map((a) => [a.id, a]));

  const reimbursements = claims.filter((c) => !queued.has(`reimbursement:${c.id}`)).map((c) => ({
    kind: 'reimbursement', key: c.id, payee_name: c.org_membership?.person?.name || 'Employee', amount: Number(c.amount), currency: c.currency,
    narration: c.description || c.category || 'Reimbursement', period_label: null, due_date: ymd(c.decided_at || c.created_at), ...bankOf(c.org_membership),
  }));
  const vendors = vendorPayments.filter((v) => !queued.has(`vendor_payment:${v.id}`)).flatMap((v) => {
    const paid = vendorTotals.get(v.id)?.paid || 0;
    const pending = round2(Number(v.amount) - Number(paid));
    if (!(pending > 0)) return [];
    const a = vendorBank.get(v.vendor_account_id);
    return [{
      kind: 'vendor_payment', key: v.id, payee_name: v.vendor_name, amount: pending, currency: v.currency, narration: `Vendor payment ${MONTHS[v.period_month - 1]} ${v.period_year}`,
      period_label: `${MONTHS[v.period_month - 1]} ${v.period_year}`, due_date: dueAfter(v.period_year, v.period_month, dueDay),
      payee_bank_name: a?.vendor_bank_name || null, payee_account_number: a?.vendor_bank_account_number || null, payee_ifsc: a?.vendor_bank_ifsc || null,
    }];
  });

  const now = new Date();
  const key = /^\d{4}-\d{2}$/.test(month || '') ? month : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const dash = await salaryPayments.dashboard(orgId, { from: from || key, to: key, status: 'not_paid' });
  const salaryRows = dash.error ? [] : dash.rows.filter((r) => r.payable > 0 && !queued.has(`salary:${r.org_membership_id}:${r.month}`));
  const members = salaryRows.length
    ? await prisma.orgMembership.findMany({ where: { id: { in: salaryRows.map((r) => r.org_membership_id) }, org_id: orgId }, select: { id: true, bank_name: true, bank_account_number: true, bank_ifsc: true } })
    : [];
  const memberBank = new Map(members.map((m) => [m.id, m]));
  const salaries = salaryRows.map((r) => ({
    kind: 'salary', key: `${r.org_membership_id}:${r.month}`, payee_name: r.employee, amount: r.payable, currency: 'INR',
    narration: `Salary ${MONTHS[r.period_month - 1]} ${r.period_year}`, period_label: `${MONTHS[r.period_month - 1]} ${r.period_year}`, due_date: dueAfter(r.period_year, r.period_month, dueDay), figures: r.figures, ...bankOf(memberBank.get(r.org_membership_id)),
  }));
  return { month: key, reimbursements, vendor_payments: vendors, salaries, fnf: fnfRows };
}

const allOf = (e) => [...e.reimbursements, ...e.vendor_payments, ...e.salaries, ...e.fnf];

/** Due today or earlier and not in the queue yet (salaries of this month and the two before it). */
async function dueUnqueued(orgId) {
  const today = istToday();
  const month = today.slice(0, 7);
  const found = allOf(await eligible(orgId, month, shiftMonth(month, -2)));
  return found.filter((e) => e.due_date && e.due_date <= today).sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Is what this queue line pays still unpaid? It may have been paid from its own screen in the meantime. */
async function stillOwed(orgId, r) {
  if (r.source_kind === 'reimbursement') return Boolean(await prisma.expenseClaim.findFirst({ where: { id: r.source_key, org_id: orgId, status: 'approved' }, select: { id: true } }));
  if (r.source_kind === 'vendor_payment') return Boolean(await prisma.vendorPayment.findFirst({ where: { id: r.source_key, org_id: orgId, status: 'approved' }, select: { id: true } }));
  if (r.source_kind === 'fnf') return Boolean(await prisma.fnfRecord.findFirst({ where: { id: r.source_key, org_id: orgId, status: { not: 'settled' } }, select: { id: true } }));
  if (r.source_kind === 'salary') {
    const [membershipId, month] = r.source_key.split(':');
    return !(await prisma.salaryPayment.findFirst({ where: { org_id: orgId, org_membership_id: membershipId, period_year: Number(month.slice(0, 4)), period_month: Number(month.slice(5)) }, select: { id: true } }));
  }
  return true;
}

/**
 * With "add due payments automatically" on: what has fallen due goes into the queue for approval. A salary only once its payroll is
 * processed (the figure is then final). Anything that was ever queued, also if rejected or cancelled, is not added again.
 */
async function syncDue(orgId) {
  if (!(await getSettings(orgId)).auto_due) return { added: 0, closed: 0 };
  let closed = 0;
  const open = await prisma.payRequest.findMany({ where: { org_id: orgId, created_by: SYSTEM_MAKER, status: { in: [...WAITING, 'approved'] } } });
  for (const r of open) {
    if (await stillOwed(orgId, r)) continue;
    await prisma.payRequest.update({ where: { id: r.id }, data: { status: 'cancelled', closed_reason: 'Already paid from its own screen' } });
    closed += 1;
  }
  const due = (await dueUnqueued(orgId)).filter((e) => e.kind !== 'salary' || e.figures === 'locked');
  if (!due.length) return { added: 0, closed };
  const { tiers } = await getTiers(orgId);
  const added = await prisma.$transaction(async (tx) => {
    await wallet.lock(tx, orgId); // two people opening the page at once must not add a payment twice
    const before = await tx.payRequest.findMany({ where: { org_id: orgId, source_key: { in: due.map((e) => e.key) } }, select: { source_kind: true, source_key: true } });
    const known = new Set(before.map((r) => `${r.source_kind}:${r.source_key}`));
    const fresh = due.filter((e) => !known.has(`${e.kind}:${e.key}`));
    for (const e of fresh) await tx.payRequest.create({ data: requestData(orgId, e, tiers, e.due_date, SYSTEM_MAKER) });
    return fresh.length;
  });
  return { added, closed };
}

const requestData = (orgId, e, tiers, dueDate, maker) => ({
  org_id: orgId, source_kind: e.kind, source_key: e.key, payee_name: e.payee_name, payee_bank_name: e.payee_bank_name, payee_account_number: e.payee_account_number, payee_ifsc: e.payee_ifsc,
  amount: e.amount, currency: e.currency, narration: e.narration, period_label: e.period_label, due_date: asDate(dueDate), approvals_required: approversFor(tiers, e.amount, e.currency), created_by: maker,
});

const missingBank = (r) => !r.payee_account_number || !r.payee_ifsc;

async function enqueue(orgId, user, items, dueDate) {
  const wanted = await eligible(orgId, undefined);
  const months = [...new Set(items.filter((i) => i.kind === 'salary').map((i) => i.key.split(':')[1]))];
  const pool = new Map();
  for (const e of allOf(wanted)) pool.set(`${e.kind}:${e.key}`, e);
  for (const m of months) { const extra = await eligible(orgId, m); for (const e of extra.salaries) pool.set(`${e.kind}:${e.key}`, e); }
  const { tiers } = await getTiers(orgId);
  const made = [];
  const skipped = [];
  for (const i of items) {
    const e = pool.get(`${i.kind}:${i.key}`);
    if (!e) { skipped.push({ ...i, reason: 'Not ready to pay, or already in the queue' }); continue; }
    made.push(await prisma.payRequest.create({ data: requestData(orgId, e, tiers, dueDate || e.due_date || istToday(), user.id) }));
  }
  return { created: made.map(serialize), skipped };
}

// A payment with no record elsewhere (an office expense, a fee): entered by hand, approved like the rest.
async function addManual(orgId, user, body) {
  const { tiers } = await getTiers(orgId);
  const row = await prisma.payRequest.create({
    data: {
      org_id: orgId, source_kind: 'expense', source_key: crypto.randomUUID(), payee_name: body.payee_name, payee_email: body.payee_email || null,
      payee_bank_name: body.payee_bank_name || null, payee_account_number: body.payee_account_number || null, payee_ifsc: body.payee_ifsc ? body.payee_ifsc.toUpperCase() : null,
      amount: body.amount, currency: 'INR', narration: body.narration, due_date: asDate(body.due_date || istToday()), approvals_required: approversFor(tiers, body.amount, 'INR'), created_by: user.id,
    },
  });
  await audit(orgId, user, 'pay_request_manual', row.id, { payee: row.payee_name, amount: String(row.amount) });
  return { request: serialize(row) };
}

// ---- Listing
function dueState(r) {
  if (!r.due_date || !OPEN.includes(r.status)) return null;
  const due = r.due_date.toISOString().slice(0, 10);
  const today = istToday();
  if (due < today) return 'overdue';
  return due === today ? 'today' : null;
}
const serialize = (r) => ({
  added_automatically: r.created_by === SYSTEM_MAKER,
  id: r.id, source_kind: r.source_kind, kind_label: KIND_LABEL[r.source_kind] || r.source_kind, source_key: r.source_key, payee_name: r.payee_name,
  payee_bank_name: r.payee_bank_name, payee_account_number: r.payee_account_number, payee_ifsc: r.payee_ifsc, bank_missing: missingBank(r),
  amount: Number(r.amount), currency: r.currency, narration: r.narration, period_label: r.period_label, status: r.status, approvals_required: r.approvals_required,
  due_date: r.due_date ? r.due_date.toISOString().slice(0, 10) : null, due_state: dueState(r),
  approvals_given: (r.approvals || []).filter((a) => a.decision === 'approve' && a.stage !== 'final').length, approvals: (r.approvals || []).map((a) => ({ stage: a.stage, user_id: a.user_id, user_name: a.user_name, decision: a.decision, comment: a.comment, at: a.created_at })),
  created_by: r.created_by, created_by_name: r.created_by_name || null, created_at: r.created_at, approved_at: r.approved_at, batch_ref: r.batch_ref, exported_at: r.exported_at,
  utr: r.utr, paid_on: r.paid_on ? r.paid_on.toISOString().slice(0, 10) : null, paid_at: r.paid_at, closed_reason: r.closed_reason,
});

async function list(orgId, { status } = {}, user) {
  const role = await roleOf(orgId, user);
  const dueNow = { status: { in: OPEN }, due_date: { lte: asDate(istToday()) } };
  let filter = {};
  if (status === 'due') filter = dueNow;
  else if (status === 'open') filter = { status: { in: OPEN } };
  else if (status && status !== 'all') filter = { status };
  const rows = await prisma.payRequest.findMany({
    where: { org_id: orgId, ...filter },
    orderBy: { created_at: 'desc' }, take: 500, include: { approvals: { orderBy: { created_at: 'asc' } } },
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.created_by))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  const all = await prisma.payRequest.groupBy({ by: ['status'], where: { org_id: orgId }, _count: true, _sum: { amount: true } });
  const due = await prisma.payRequest.aggregate({ where: { org_id: orgId, ...dueNow }, _count: true, _sum: { amount: true } });
  return {
    due: { count: due._count, amount: Number(due._sum.amount || 0) },
    items: rows.map((r) => ({ ...serialize({ ...r, created_by_name: name.get(r.created_by) }), can_decide: mayDecide(r, user, role) })),
    counts: Object.fromEntries(all.map((g) => [g.status, { count: g._count, amount: Number(g._sum.amount || 0) }])),
  };
}

const audit = (orgId, user, action, id, snapshot, reason) => prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action, entity_type: 'pay_request', entity_id: id, reason: reason || '', snapshot } });

// ---- Approval: different people, never the one who queued it
async function decide(orgId, user, id, { decision, comment }) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId }, include: { approvals: true } });
  if (!r) return { error: 'not_found' };
  if (!WAITING.includes(r.status)) return { error: 'not_pending' };
  if (r.created_by === user.id) return { error: 'maker_is_checker' };
  if (r.approvals.some((a) => a.user_id === user.id)) return { error: 'already_decided' };
  const role = await roleOf(orgId, user);
  const stage = stageOf(r.status);
  if (!(stage === 'final' ? role.final : role.approver)) return { error: stage === 'final' ? 'not_final_approver' : 'not_approver' };
  const needsFinal = stage === 'approver' && role.management_above !== null && (r.currency !== 'INR' || Number(r.amount) > role.management_above);
  const walletOn = r.currency === 'INR' && (await wallet.isEnabled(orgId));
  const finishes = decision === 'approve' && (stage === 'final' || (r.approvals.filter((a) => a.decision === 'approve' && a.stage !== 'final').length + 1 >= r.approvals_required && !needsFinal));
  const updated = await prisma.$transaction(async (tx) => {
    // the approval that releases the payment needs the money in the company's wallet; it is then held for this payment
    if (walletOn && finishes) {
      await wallet.lock(tx, orgId);
      const { available } = await wallet.figures(orgId, tx);
      if (available < Number(r.amount)) return { short: round2(Number(r.amount) - available) };
    }
    await tx.payApproval.create({ data: { request_id: id, stage, user_id: user.id, user_name: user.name || null, decision, comment: comment || null } });
    if (decision === 'reject') return tx.payRequest.update({ where: { id }, data: { status: 'rejected', closed_reason: comment || 'Rejected' }, include: { approvals: true } });
    const given = r.approvals.filter((a) => a.decision === 'approve' && a.stage !== 'final').length + 1;
    let data = {};
    if (stage === 'final') data = { status: 'approved', approved_at: new Date() };
    else if (given >= r.approvals_required) data = needsFinal ? { status: 'pending_final' } : { status: 'approved', approved_at: new Date() };
    return tx.payRequest.update({ where: { id }, data, include: { approvals: true } });
  });
  if (updated.short) return { error: 'wallet_short', short: updated.short };
  await audit(orgId, user, decision === 'approve' ? 'pay_request_approve' : 'pay_request_reject', id, { status: updated.status, amount: String(updated.amount) }, comment);
  return { request: serialize(updated) };
}

async function cancel(orgId, user, id, reason) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (!OPEN.includes(r.status)) return { error: 'cannot_cancel' };
  const row = await prisma.payRequest.update({ where: { id }, data: { status: 'cancelled', closed_reason: reason }, include: { approvals: true } });
  await audit(orgId, user, 'pay_request_cancel', id, { was: r.status }, reason);
  return { request: serialize(row) };
}

async function setDueDate(orgId, user, id, dueDate) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (!OPEN.includes(r.status)) return { error: 'cannot_change' };
  const row = await prisma.payRequest.update({ where: { id }, data: { due_date: asDate(dueDate) }, include: { approvals: true } });
  await audit(orgId, user, 'pay_request_due', id, { was: r.due_date ? r.due_date.toISOString().slice(0, 10) : null, now: dueDate });
  return { request: serialize(row) };
}

// ---- Alerts: due today or overdue and still waiting for an approval
async function notifyDue() {
  const { notify } = require('../../lib/notifications');
  const auto = await prisma.paySetting.findMany({ where: { auto_due: true, org_id: { not: undefined } }, select: { org_id: true } });
  for (const { org_id: id } of auto) await orgContext.runAs('Nightly job: add due payments', async () => syncDue(id), { org_id: id });
  const rows = await prisma.payRequest.findMany({ where: { status: { in: WAITING }, due_date: { lte: asDate(istToday()) } }, select: { org_id: true, status: true, amount: true, currency: true } });
  const startOfDay = new Date(asDate(istToday()).getTime() - 5.5 * 3600 * 1000);
  let sent = 0;
  for (const orgId of [...new Set(rows.map((r) => r.org_id))]) {
    const named = await getApprovers(orgId);
    let level = named.approvers;
    if (!level.length) {
      const admins = await prisma.orgMembership.findMany({ where: { org_id: orgId, role: 'admin', person: { active: true } }, select: { person_id: true, employment_status: true } });
      level = admins.filter((m) => isWorking(m.employment_status)).map((m) => m.person_id);
    }
    const mine = rows.filter((r) => r.org_id === orgId);
    const waiting = new Map();
    for (const [status, ids] of [['pending_approval', level], ['pending_final', named.final]]) {
      const count = mine.filter((r) => r.status === status).length;
      if (count) for (const id of ids) waiting.set(id, (waiting.get(id) || 0) + count);
    }
    for (const [userId, count] of waiting) {
      const already = await prisma.notification.findFirst({ where: { user_id: userId, type: 'payments_due_approval', entity_id: orgId, created_at: { gte: startOfDay } }, select: { id: true } });
      if (already) continue;
      await notify(prisma, { type: 'payments_due_approval', recipientIds: [userId], context: { skipAdmins: true, notifySelf: true, orgId, count } });
      sent += 1;
    }
  }
  return { sent };
}

// ---- Tell the payee (and the person who queued it) that the money has gone
async function mailPaid(orgId, r, utr, paidOn) {
  let payee = null;
  if (r.source_kind === 'vendor_payment') {
    const source = await prisma.vendorPayment.findFirst({ where: { id: r.source_key, org_id: orgId }, select: { vendor_account_id: true } });
    const account = source?.vendor_account_id ? await prisma.account.findFirst({ where: { id: source.vendor_account_id, org_id: orgId }, select: { poc_email: true } }) : null;
    payee = account?.poc_email || null;
  } else if (r.source_kind === 'expense') {
    payee = r.payee_email;
  } else {
    let membershipId = r.source_key.split(':')[0];
    if (r.source_kind === 'fnf') membershipId = (await prisma.fnfRecord.findFirst({ where: { id: r.source_key, org_id: orgId }, select: { org_membership_id: true } }))?.org_membership_id;
    if (r.source_kind === 'reimbursement') membershipId = (await prisma.expenseClaim.findFirst({ where: { id: r.source_key, org_id: orgId }, select: { org_membership_id: true } }))?.org_membership_id;
    const member = membershipId ? await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: { person: { select: { email: true } } } }) : null;
    payee = member?.person?.email || null;
  }
  const [org, maker] = await Promise.all([
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }),
    prisma.user.findUnique({ where: { id: r.created_by }, select: { email: true, name: true } }),
  ]);
  const amount = `${r.currency} ${Number(r.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const tail = r.payee_account_number ? `\nTo account ending ${r.payee_account_number.slice(-4)}` : '';
  const details = `Amount: ${amount}\nFor: ${r.narration || KIND_LABEL[r.source_kind]}\nPaid on: ${paidOn}${tail}\nBank reference (UTR): ${utr}`;
  const footer = `Paid by ${org.name} using Delphic One.`;
  let queued = null;
  if (payee) queued = await sendMail(prisma, { orgId, kind: 'payment_sent', to: { email: payee, name: r.payee_name }, subject: `Payment of ${amount} from ${org.name}`, text: `Dear ${r.payee_name},\n\n${org.name} has made a payment to you.\n\n${details}\n\n${footer}` });
  if (maker?.email && maker.email !== payee) await sendMail(prisma, { orgId, kind: 'payment_sent', to: { email: maker.email, name: maker.name }, subject: `Paid: ${r.payee_name}, ${amount}`, text: `Dear ${maker.name},\n\nThe payment you queued has been made to ${r.payee_name}.\n\n${details}\n\n${footer}` });
  return Boolean(queued);
}

// ---- Bank upload file
// A company outside our own groups that uses a wallet has its payments made by Delphic: it does not make the file or enter the UTR.
async function paidByPlatform(orgId) {
  if (!(await wallet.isEnabled(orgId))) return false;
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group: { select: { kind: true } } } });
  return org?.org_group?.kind !== 'owner';
}

const modeFor = (amount) => (Number(amount) >= RTGS_FROM ? 'RTGS' : 'NEFT');

// The reference the bank carries on each line: the employee code and month for a salary (E0013SalaryOct2026), else the batch and line.
async function axisLines(rows, batchRef) {
  const salaryIds = rows.filter((r) => r.source_kind === 'salary').map((r) => r.source_key.split(':')[0]);
  const members = salaryIds.length ? await prisma.orgMembership.findMany({ where: { id: { in: salaryIds }, org_id: { in: [...new Set(rows.map((r) => r.org_id))] } }, select: { id: true, employee_code: true } }) : [];
  const codes = new Map(members.map((m) => [m.id, String(m.employee_code || '').replace(/[^A-Za-z0-9]/g, '')]));
  const batch = batchRef.replace(/[^A-Za-z0-9]/g, '');
  const used = new Set(); // two companies can have the same employee code: a repeated reference gets the line number
  return rows.map((r, i) => {
    const line = { name: r.payee_name, account: r.payee_account_number, ifsc: r.payee_ifsc, amount: r.amount, crn: `${batch}L${i + 1}`, remarks: r.narration || KIND_LABEL[r.source_kind] };
    if (r.source_kind !== 'salary') return line;
    const [membershipId, month] = r.source_key.split(':');
    const mon = MONTHS[Number(month.slice(5)) - 1];
    const year = month.slice(0, 4);
    let crn = codes.get(membershipId) ? `${codes.get(membershipId)}Salary${mon}${year}` : line.crn;
    if (used.has(crn)) crn = `${crn}L${i + 1}`;
    used.add(crn);
    return { ...line, crn, remarks: `${mon} ${year} Salary` };
  });
}

async function buildFile(orgId, rows, batchRef) {
  const setting = await getSettings(orgId);
  const day = istToday().split('-').reverse().join('/');
  const axis = bankTemplate.isAxis(setting.bank_name);
  const own = await bankTemplate.fill(orgId, rows, (r, i) => ({
    serial: i + 1, name: r.payee_name, account: r.payee_account_number, ifsc: r.payee_ifsc, bank: r.payee_bank_name || '', amount: Number(r.amount),
    mode: modeFor(r.amount), mode_code: axis ? bankTemplate.axisMode(r.payee_ifsc) : modeFor(r.amount) === 'RTGS' ? 'R' : 'N', narration: r.narration || '', reference: `${batchRef}-${i + 1}`,
    date: day, email: r.payee_email || '', debit_account: setting.account_number || '', debit_bank: setting.bank_name,
  }));
  if (own) return own;
  if (axis) return bankTemplate.axisFile(await axisLines(rows, batchRef), { debitAccount: setting.account_number, date: istToday() });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Payments');
  ws.columns = [
    { header: 'Sr', key: 'sr', width: 6 }, { header: 'Payment mode', key: 'mode', width: 14 }, { header: 'Beneficiary name', key: 'name', width: 32 },
    { header: 'Beneficiary account number', key: 'acc', width: 26 }, { header: 'IFSC', key: 'ifsc', width: 14 }, { header: 'Beneficiary bank', key: 'bank', width: 22 },
    { header: 'Amount (INR)', key: 'amount', width: 16 }, { header: 'Narration', key: 'narration', width: 34 }, { header: 'Our reference', key: 'ref', width: 16 },
    { header: 'Debit account', key: 'debit', width: 22 }, { header: 'Debit bank', key: 'dbank', width: 14 },
  ];
  rows.forEach((r, i) => ws.addRow({
    sr: i + 1, mode: modeFor(r.amount), name: r.payee_name, acc: r.payee_account_number, ifsc: r.payee_ifsc, bank: r.payee_bank_name || '', amount: Number(r.amount),
    narration: r.narration || '', ref: `${batchRef}-${i + 1}`, debit: setting.account_number || '', dbank: setting.bank_name,
  }));
  ws.getRow(1).font = { bold: true };
  ws.getColumn('amount').numFmt = '#,##0.00';
  const total = ws.addRow({ name: 'Total', amount: round2(rows.reduce((s, r) => s + Number(r.amount), 0)) });
  total.font = { bold: true };
  return { buffer: await wb.xlsx.writeBuffer(), ext: 'xlsx' };
}

/** Approved INR payments with bank details go into one batch file. Anything that cannot go in is named, and nothing is exported. */
async function exportBatch(orgId, user, ids) {
  if (await paidByPlatform(orgId)) return { error: 'paid_by_platform' };
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, id: { in: ids } }, orderBy: { created_at: 'asc' } });
  if (!rows.length) return { error: 'nothing_selected' };
  const problems = [];
  for (const r of rows) {
    if (r.status !== 'approved') problems.push(`${r.payee_name}: not approved yet`);
    else if (r.currency !== 'INR') problems.push(`${r.payee_name}: the bank file is INR only (${r.currency}); pay it outside the file`);
    else if (missingBank(r)) problems.push(`${r.payee_name}: bank account number or IFSC is missing`);
    else if (!(await stillOwed(orgId, r))) problems.push(`${r.payee_name}: already paid from its own screen, cancel it here`);
  }
  // Axis's file carries the debit account on every line: without it the bank rejects the upload
  const setting = await getSettings(orgId);
  const own = await prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { template_name: true } });
  if (bankTemplate.isAxis(setting.bank_name) && !own?.template_name && !setting.account_number) problems.push('Add the paying account number under Approvals and account');
  if (problems.length) return { error: 'cannot_export', problems };
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const sameDay = await prisma.payRequest.findMany({ where: { org_id: orgId, batch_ref: { startsWith: `PB-${day}-` } }, distinct: ['batch_ref'], select: { batch_ref: true } });
  const batchRef = `PB-${day}-${sameDay.length + 1}`;
  await prisma.payRequest.updateMany({ where: { org_id: orgId, id: { in: rows.map((r) => r.id) } }, data: { status: 'exported', batch_ref: batchRef, exported_at: new Date(), exported_by: user.id } });
  await audit(orgId, user, 'pay_batch_export', rows[0].id, { batch_ref: batchRef, count: rows.length, total: round2(rows.reduce((s, r) => s + Number(r.amount), 0)) });
  return { batch_ref: batchRef, ...(await buildFile(orgId, rows, batchRef)) };
}

async function batchFile(orgId, batchRef) {
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, batch_ref: batchRef }, orderBy: { created_at: 'asc' } });
  if (!rows.length) return { error: 'not_found' };
  return { batch_ref: batchRef, ...(await buildFile(orgId, rows, batchRef)) };
}

// ---- Paid: the bank reference is kept, and the module's own payment code does the rest
async function markPaid(orgId, user, id, body, { platform = false } = {}) {
  if (!platform && (await paidByPlatform(orgId))) return { error: 'paid_by_platform' };
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (!['approved', 'exported'].includes(r.status)) return { error: 'not_payable' };
  const paidOn = body.paid_on || new Date().toISOString().slice(0, 10);
  const walletOn = r.currency === 'INR' && (await wallet.isEnabled(orgId));
  if (walletOn) {
    const { balance } = await wallet.figures(orgId);
    if (balance < Number(r.amount)) return { error: 'wallet_short' };
  }
  const note = `Bank reference (UTR) ${body.utr}${r.batch_ref ? `, batch ${r.batch_ref}` : ''}`;
  const input = payments.paymentInputSchema.parse({ date: paidOn, notes: note, ...(body.wallet_payment ? { wallet_payment: body.wallet_payment } : {}) });
  let result = {};
  if (r.source_kind === 'expense') result = {};
  else if (r.source_kind === 'reimbursement') result = await expenses.reimburseClaim(orgId, r.source_key, { user, input });
  else if (r.source_kind === 'vendor_payment') result = await expenses.markVendorPaymentPaid(orgId, r.source_key, { user, input });
  else if (r.source_kind === 'fnf') {
    const record = await prisma.fnfRecord.findFirst({ where: { id: r.source_key, org_id: orgId }, select: { org_membership_id: true, status: true } });
    if (!record || record.status === 'settled') result = { error: 'already_paid' };
    else result = await fnf.upsert(orgId, user.id, record.org_membership_id, { status: 'settled', notes: note });
  } else {
    const [membershipId, month] = r.source_key.split(':');
    result = await salaryPayments.save(orgId, user, {
      org_membership_id: membershipId, period_year: Number(month.slice(0, 4)), period_month: Number(month.slice(5)), status: 'paid', paid_on: paidOn,
      amount_paid: Number(r.amount), payment_mode: 'neft', transaction_id: body.utr, bank_name: r.payee_bank_name || (await getSettings(orgId)).bank_name, notes: note,
      wallet_payment: body.wallet_payment,
    });
  }
  if (result.error) return { error: result.error };
  const row = await prisma.payRequest.update({ where: { id }, data: { status: 'paid', utr: body.utr, paid_on: new Date(`${paidOn}T00:00:00.000Z`), paid_by: user.id, paid_at: new Date() }, include: { approvals: true } });
  if (walletOn) await prisma.payWalletEntry.create({ data: { org_id: orgId, type: 'payment', amount: -Number(r.amount), status: 'confirmed', reference: body.utr, note: `${KIND_LABEL[r.source_kind]}: ${r.payee_name}`, paid_on: new Date(`${paidOn}T00:00:00.000Z`), request_id: id, created_by: user.id } });
  await audit(orgId, user, 'pay_request_paid', id, { utr: body.utr, amount: String(row.amount), kind: row.source_kind });
  // the money has gone and is recorded: a mail that cannot be queued must not undo that
  const payeeEmailed = await mailPaid(orgId, r, body.utr, paidOn).catch(() => false);
  return { request: { ...serialize(row), payee_emailed: payeeEmailed } };
}

module.exports = { KINDS, SYSTEM_MAKER, serialize, missingBank, stillOwed, axisLines, dueUnqueued, syncDue, DEFAULT_TIERS, getTiers, setTiers, approversFor, getSettings, setSettings, eligible, enqueue, addManual, list, decide, cancel, setDueDate, getApprovers, setApprovers, approverPeople, roleOf, notifyDue, exportBatch, batchFile, markPaid };
