const prisma = require('../../config/db');
const cashHooks = require('../cashPosition/cash.hooks');
const payments = require('../payments/payments.service');
const { D } = require('../cashPosition/cash.calc');
const { approverScope, canActOn, actionableWhere, nextStage } = require('../../lib/claimApprovers');
const clearance = require('./expenses.clearance');

const CLAIM_INCLUDE = {
  location: { select: { id: true, name: true } },
  category_ref: { select: { id: true, name: true } },
  submitter: { select: { id: true, name: true } },
  decider: { select: { id: true, name: true } }, // who approved / rejected it (shown with the rejection reason)
};

// "Other" — not one of the admin-managed categories; needs a description.
const isOther = (name) => String(name || '').trim().toLowerCase() === 'other';

// A picked category must be an active Expense category of this org; its name
// is kept on the claim too so the claim reads correctly if it's renamed.
async function resolveCategory(orgId, category_id) {
  return prisma.financeCategory.findFirst({ where: { id: category_id, org_id: orgId, kind: 'expense', is_active: true }, select: { id: true, name: true } });
}

// `actor` files the claim for `orgMembershipId`: themselves, or — an admin —
// any employee (recorded in submitted_by). It starts with the employee's
// manager, or with HR when they have none (Manager -> HR -> Finance).
async function createClaim(orgId, orgMembershipId, { location_id, category, category_id, expense_date, duration_start, duration_end, amount, currency, description }, actor = null) {
  const [location, member] = await Promise.all([
    prisma.location.findFirst({ where: { id: location_id, org_id: orgId } }),
    prisma.orgMembership.findFirst({ where: { id: orgMembershipId, org_id: orgId }, select: { id: true, manager_id: true } }),
  ]);
  if (!location) return { error: 'location_not_found' };
  if (!member) return { error: 'membership_not_found' };
  let name = category;
  if (category_id) {
    const picked = await resolveCategory(orgId, category_id);
    if (!picked) return { error: 'category_not_found' };
    name = picked.name;
  }
  if (isOther(name) && !String(description || '').trim()) return { error: 'description_required' };

  const onBehalf = actor && actor.orgMembershipId !== orgMembershipId;
  const claim = await prisma.expenseClaim.create({
    data: {
      org_id: orgId,
      org_membership_id: orgMembershipId,
      location_id,
      category: name,
      category_id: category_id || null,
      expense_date: expense_date || null,
      duration_start: duration_start || null,
      duration_end: duration_end || null,
      amount,
      currency,
      description: description?.trim() || null,
      submitted_by: onBehalf ? actor.userId : null,
      approval_stage: member.manager_id ? 'manager' : 'hr',
    },
    include: CLAIM_INCLUDE,
  });
  return { claim };
}

// Month / category / office / employee filters shared by both lists.
async function claimFilterWhere(orgId, { period_month, period_year, category_id, location_id, org_membership_id }) {
  const and = [];
  if (period_month && period_year) {
    const start = new Date(Date.UTC(period_year, period_month - 1, 1));
    const end = new Date(Date.UTC(period_year, period_month, 0));
    const endExclusive = new Date(Date.UTC(period_year, period_month, 1));
    and.push({ OR: [{ expense_date: { gte: start, lte: end } }, { expense_date: null, created_at: { gte: start, lt: endExclusive } }] });
  }
  if (category_id) {
    const cat = await prisma.financeCategory.findFirst({ where: { id: category_id, org_id: orgId }, select: { name: true } });
    and.push({ OR: [{ category_id }, ...(cat ? [{ category_id: null, category: { equals: cat.name, mode: 'insensitive' } }] : [])] });
  }
  if (location_id) and.push({ location_id });
  if (org_membership_id) and.push({ org_membership_id });
  return and.length ? { AND: and } : {};
}

// Edit a submitted claim (location, category, amount, currency) while it is still
// pending. The owner edits their own; an admin can edit anyone's. Once a claim
// has been approved, rejected or reimbursed it is a record of a decision and is
// no longer editable. A claim someone else owns reads as not found.
async function updateClaim(orgId, claimId, actor, patch) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId } });
  if (!claim) return { error: 'not_found' };
  if (actor.role !== 'admin' && claim.org_membership_id !== actor.orgMembershipId) return { error: 'not_found' };
  if (claim.status !== 'pending' && !actor.isSuperadmin) return { error: 'not_editable', status: claim.status };

  if (patch.location_id) {
    const location = await prisma.location.findFirst({ where: { id: patch.location_id, org_id: orgId } });
    if (!location) return { error: 'location_not_found' };
  }
  const data = { ...patch };
  const start = patch.duration_start !== undefined ? patch.duration_start : claim.duration_start;
  const end = patch.duration_end !== undefined ? patch.duration_end : claim.duration_end;
  if (start && end && end < start) return { error: 'duration_invalid' };
  if (patch.category_id) {
    const picked = await resolveCategory(orgId, patch.category_id);
    if (!picked) return { error: 'category_not_found' };
    data.category = picked.name;
  } else if (patch.category) {
    data.category_id = null;
  }
  if (patch.description !== undefined) data.description = patch.description?.trim() || null;
  const description = data.description !== undefined ? data.description : claim.description;
  if (isOther(data.category ?? claim.category) && !description) return { error: 'description_required' };
  const updated = await prisma.expenseClaim.update({
    where: { id: claimId },
    data,
    include: CLAIM_INCLUDE,
  });
  return { claim: updated };
}

// Only claims the user filed themselves: submitted_by is null for a self-filed
// claim, and holds the admin's user id when filed on someone's behalf.
async function listMyClaims(orgId, orgMembershipId, { status, page, limit, ...filters }, userId = null) {
  const own = userId ? { OR: [{ submitted_by: null }, { submitted_by: userId }] } : { submitted_by: null };
  const where = { org_id: orgId, org_membership_id: orgMembershipId, ...own, ...(status ? { status } : {}), ...(await claimFilterWhere(orgId, filters)) };
  const [data, total] = await Promise.all([
    prisma.expenseClaim.findMany({
      where,
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: CLAIM_INCLUDE,
    }),
    prisma.expenseClaim.count({ where }),
  ]);
  return { data, pagination: { page, limit, total } };
}

async function listClaims(orgId, { status, page, limit, ...filters }) {
  const where = { org_id: orgId, ...(status ? { status } : {}), ...(await claimFilterWhere(orgId, filters)) };
  const [data, total] = await Promise.all([
    prisma.expenseClaim.findMany({
      where,
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        ...CLAIM_INCLUDE,
        org_membership: { select: { id: true, person: { select: { id: true, name: true } } } },
      },
    }),
    prisma.expenseClaim.count({ where }),
  ]);
  return { data, pagination: { page, limit, total } };
}

// Pending claims waiting on this user's step (their reports' claims at the
// manager step; every claim at HR / Finance for those departments; all
// pending claims for an admin).
async function listApprovals(orgId, user, filters = {}) {
  const scope = await approverScope(user);
  const where = actionableWhere(scope);
  if (!where) return { data: [], scope };
  const narrowed = await claimFilterWhere(orgId, filters);
  const data = await prisma.expenseClaim.findMany({
    // the queue is what is waiting on this person; the filters only narrow it (month, category, office, employee)
    where: { AND: [{ org_id: orgId, ...where }, narrowed] },
    orderBy: { created_at: 'asc' },
    include: { ...CLAIM_INCLUDE, org_membership: { select: { id: true, person: { select: { id: true, name: true } } } } },
  });
  return { data, scope };
}

// One step of Manager -> HR -> Finance. Approving moves the claim to the next
// step; Finance's approval makes it approved (ready to reimburse). An admin's
// decision is final whatever the step (an override, flagged `admin` in the
// log). A rejection at any step ends it. Each step is logged in `approvals`.
async function decideClaim(orgId, claimId, user, { status, reason }) {
  const claim = await prisma.expenseClaim.findFirst({
    where: { id: claimId, org_id: orgId },
    include: { org_membership: { select: { manager_id: true } } },
  });
  if (!claim) return { error: 'not_found' };
  if (claim.status !== 'pending') return { error: 'already_decided' };
  const stage = claim.approval_stage || 'finance';
  const scope = await approverScope(user);
  if (!canActOn(scope, stage, claim.org_membership.manager_id)) return { error: 'not_your_step', stage };
  // Nobody approves their own claim — unless they're an admin.
  if (!scope.admin && claim.org_membership_id === user.org_membership_id) return { error: 'own_claim' };

  const actor = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
  const now = new Date();
  const approvals = [...(Array.isArray(claim.approvals) ? claim.approvals : []), { stage, status, by: user.id, name: actor?.name || null, at: now.toISOString(), reason: reason || null, ...(scope.admin ? { admin: true } : {}) }];
  const next = status === 'approved' && !scope.admin ? nextStage(stage) : null;
  // the final approval sets when the claim is due to be cleared, from the clearance policy (company default or the category's own days)
  const data = next
    ? { approval_stage: next, approvals }
    : { status, approval_stage: null, approvals, decided_by: user.id, decided_at: now, decision_reason: reason, ...(status === 'approved' ? await clearance.forApproval(orgId, claim.category_id, now) : {}) };
  const updated = await prisma.expenseClaim.update({ where: { id: claimId }, data, include: CLAIM_INCLUDE });
  return { claim: updated };
}

// A rejected claim approved back (admin only, enforced by the route): it becomes approved again, ready to reimburse. The rejection stays in
// the `approvals` log, with a new entry saying it was approved back and why; the old rejection reason is cleared from the claim itself.
async function reapproveClaim(orgId, claimId, user, { reason } = {}) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId } });
  if (!claim) return { error: 'not_found' };
  if (claim.status !== 'rejected') return { error: 'not_rejected' };
  const actor = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
  const now = new Date();
  const approvals = [...(Array.isArray(claim.approvals) ? claim.approvals : []), { stage: 'finance', status: 'approved', reapproved: true, by: user.id, name: actor?.name || null, at: now.toISOString(), reason: reason || null, admin: true }];
  const updated = await prisma.expenseClaim.update({
    where: { id: claimId },
    data: { status: 'approved', approval_stage: null, approvals, decided_by: user.id, decided_at: now, decision_reason: null, ...(await clearance.forApproval(orgId, claim.category_id, now)) },
    include: CLAIM_INCLUDE,
  });
  return { claim: updated };
}

// Only reachable from 'approved' — the money is actually paid out here,
// a separate step from the approve/reject decision.
async function reimburseClaim(orgId, claimId, ctx = {}) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId } });
  if (!claim) return { error: 'not_found' };
  if (claim.status !== 'approved') return { error: 'not_approved' };

  // The payment: how it was paid (rate, bank charges, deductions) and, only if asked, the wallet it came out of (default: no wallet).
  const input = await payments.withSavedRate(orgId, claim.currency, ctx.input || { bank_charges: '0', other_deductions: '0' });
  const prepared = await payments.prepare({
    orgId, user: ctx.user, input, fixedAmount: claim.amount,
    record: { kind: 'expense', id: claim.id, currency: claim.currency, pending: D(claim.amount), party: claim.description || null, category: claim.category },
  });
  if (prepared.error) return { error: prepared.error };
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.expenseClaim.update({ where: { id: claimId }, data: { status: 'reimbursed', reimbursed_at: new Date() } });
    await prepared.commit(tx);
    return row;
  });
  return { claim: updated };
}

// A reimbursement marked by mistake: the group admin undoes it (reason kept). Its payment stops counting, the wallet entry goes, and the
// claim is approved again so it can be reimbursed properly.
async function undoReimbursement(orgId, claimId, user, reason) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId } });
  if (!claim) return { error: 'not_found' };
  if (claim.status !== 'reimbursed') return { error: 'not_reimbursed' };
  const row = await prisma.$transaction(async (tx) => {
    await payments.undoWithin(tx, { orgId, user, kind: 'expense', referenceId: claimId, reason });
    await cashHooks.unlink(tx, user.id, 'expense', claimId); // an entry from before payments were recorded
    return tx.expenseClaim.update({ where: { id: claimId }, data: { status: 'approved', reimbursed_at: null }, include: CLAIM_INCLUDE });
  });
  return { claim: row };
}

async function createVendorPayment(orgId, createdByUserId, body) {
  const payment = await prisma.vendorPayment.create({
    data: { org_id: orgId, created_by: createdByUserId, ...body },
  });
  return { payment };
}

async function listVendorPayments(orgId, { status, vendor_type, period_month, period_year }) {
  const rows = await prisma.vendorPayment.findMany({
    where: {
      org_id: orgId,
      ...(status ? { status } : {}),
      ...(vendor_type ? { vendor_type } : {}),
      ...(period_month ? { period_month } : {}),
      ...(period_year ? { period_year } : {}),
    },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }],
  });
  // part payments: what is paid so far and what is still pending on each
  const paid = await payments.totals(prisma, orgId, 'vendor_payment', rows.map((r) => r.id));
  // a payment still waiting to be paid shows (and is paid) at its vendor invoices' net payable, GST and TDS included
  const out = [];
  for (const r of rows) {
    const open = (r.status === 'pending' || r.status === 'approved') && !paid.get(r.id)?.count;
    const net = open ? await require('../billing/vendorInvoicePay.service').invoiceNetFor(orgId, r) : null;
    out.push(withPaidSoFar(net === null ? r : { ...r, amount: net }, paid.get(r.id)));
  }
  return out;
}

/** paid_amount / pending_amount / payment_status of a vendor payment (one that was marked paid before part payments counts as paid in full). */
function withPaidSoFar(row, total) {
  const paidSoFar = row.status === 'paid' && (!total || total.count === 0) ? D(row.amount) : (total?.paid || D(0));
  return { ...row, ...payments.summarize(row.amount, paidSoFar) };
}

async function getVendorPayment(orgId, paymentId) {
  const payment = await prisma.vendorPayment.findFirst({ where: { id: paymentId, org_id: orgId } });
  if (!payment) return { error: 'not_found' };
  return { payment };
}

async function decideVendorPayment(orgId, paymentId, adminUserId, { status, reason }) {
  const payment = await prisma.vendorPayment.findFirst({ where: { id: paymentId, org_id: orgId } });
  if (!payment) return { error: 'not_found' };
  if (payment.status !== 'pending') return { error: 'already_decided' };
  const frozen = await require('../calculations/financialLock').assertOpen(orgId, payment.period_month, payment.period_year);
  if (frozen) return frozen;

  const updated = await prisma.vendorPayment.update({
    where: { id: paymentId },
    data: { status, decided_by: adminUserId, decided_at: new Date(), decision_reason: reason },
  });
  return { payment: updated };
}

// Only reachable from 'approved'. Takes the whole amount or a part (input.amount): a part payment keeps the payment approved with the
// rest pending, and the payment that clears what is left marks it paid. With no amount given, everything still pending is paid.
async function markVendorPaymentPaid(orgId, paymentId, ctx = {}) {
  const payment = await prisma.vendorPayment.findFirst({ where: { id: paymentId, org_id: orgId } });
  if (!payment) return { error: 'not_found' };
  if (payment.status === 'paid') return { error: 'already_paid' };
  if (payment.status !== 'approved') return { error: 'not_approved' };
  const frozen = await require('../calculations/financialLock').assertOpen(orgId, payment.period_month, payment.period_year);
  if (frozen) return frozen;

  const totalBefore = (await payments.totals(prisma, orgId, 'vendor_payment', [payment.id])).get(payment.id);
  const before = totalBefore.paid;
  if (!totalBefore.count) {
    // nothing paid yet: bring the payment to what its vendor invoices say (GST added, TDS taken off) before paying it
    const net = await require('../billing/vendorInvoicePay.service').invoiceNetFor(orgId, payment);
    if (net !== null && !D(payment.amount).equals(net)) payment.amount = (await prisma.vendorPayment.update({ where: { id: payment.id }, data: { amount: net } })).amount;
  }
  const pending = D(payment.amount).minus(before);
  if (!pending.gt(0)) return { error: 'already_paid' };
  const input = await payments.withSavedRate(orgId, payment.currency, ctx.input || { bank_charges: '0', other_deductions: '0' });
  const prepared = await payments.prepare({
    orgId, user: ctx.user, input, fixedAmount: input.amount ? undefined : pending,
    record: { kind: 'vendor_payment', id: payment.id, currency: payment.currency, pending, party: payment.vendor_name, category: 'Vendor payment' },
  });
  if (prepared.error) return { error: prepared.error };
  const updated = await prisma.$transaction(async (tx) => {
    const record = await prepared.commit(tx);
    const fullyPaid = !D(record.amount).lt(pending);
    return fullyPaid ? tx.vendorPayment.update({ where: { id: paymentId }, data: { status: 'paid', paid_at: new Date() } }) : tx.vendorPayment.findUnique({ where: { id: paymentId } });
  });
  const total = (await payments.totals(prisma, orgId, 'vendor_payment', [payment.id])).get(payment.id);
  return { payment: withPaidSoFar(updated, total) };
}

// A vendor payment marked paid by mistake: the group admin undoes it (follows the month lock); it is approved again.
// A part-paid one (still approved, with payments) can be undone too: all its payments stop counting.
async function undoVendorPaymentPaid(orgId, paymentId, user, reason) {
  const payment = await prisma.vendorPayment.findFirst({ where: { id: paymentId, org_id: orgId } });
  if (!payment) return { error: 'not_found' };
  if (payment.status !== 'paid') {
    const partPaid = payment.status === 'approved' && (await payments.totals(prisma, orgId, 'vendor_payment', [payment.id])).get(payment.id).count > 0;
    if (!partPaid) return { error: 'not_paid' };
  }
  const frozen = await require('../calculations/financialLock').assertOpen(orgId, payment.period_month, payment.period_year);
  if (frozen) return frozen;
  const row = await prisma.$transaction(async (tx) => {
    await payments.undoWithin(tx, { orgId, user, kind: 'vendor_payment', referenceId: paymentId, reason });
    await cashHooks.unlink(tx, user.id, 'vendor_payment', paymentId);
    return tx.vendorPayment.update({ where: { id: paymentId }, data: { status: 'approved', paid_at: null } });
  });
  return { payment: row };
}

// Delete a claim raised by mistake, with its receipt records (the files stay
// on disk like any other deleted document's history would). The owner or an
// admin: while it is still pending. A superadmin: whatever its status.
async function deleteClaim(orgId, claimId, actor = { isSuperadmin: true }) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId }, select: { id: true, status: true, org_membership_id: true } });
  if (!claim) return { error: 'not_found' };
  if (!actor.isSuperadmin) {
    if (actor.role !== 'admin' && claim.org_membership_id !== actor.orgMembershipId) return { error: 'not_found' };
    if (claim.status !== 'pending') return { error: 'not_deletable' };
  }
  // Soft delete: the claim and its receipts stay (restorable from Group Dashboard > Logs). Its wallet entry is unlinked now.
  await prisma.$transaction(async (tx) => {
    await cashHooks.unlink(tx, actor.userId || null, 'expense', claimId);
    await payments.undoWithin(tx, { orgId, user: { id: actor.userId || null }, kind: 'expense', referenceId: claimId, reason: 'Claim deleted' });
    await tx.expenseClaim.update({ where: { id: claimId }, data: { deleted_at: new Date(), deleted_by: actor.userId || null, delete_reason: 'Deleted by ' + (actor.isSuperadmin ? 'a superadmin' : 'the owner or an admin') } });
  });
  return { deleted: true };
}

module.exports = {
  claimFilterWhere,
  createClaim,
  updateClaim,
  deleteClaim,
  listMyClaims,
  listClaims,
  listApprovals,
  decideClaim,
  reapproveClaim,
  reimburseClaim,
  undoReimbursement,
  undoVendorPaymentPaid,
  createVendorPayment,
  listVendorPayments,
  getVendorPayment,
  decideVendorPayment,
  markVendorPaymentPaid,
};
