const prisma = require('../../config/db');
const { dayKeyIst } = require('../../lib/istDate');

// Reimbursement clearance: when an approved expense claim is due to be cleared (paid). The date is set automatically when the claim is
// approved: the approval day (India time) plus the days of the clearance policy, which is the company default (30 unless changed) or, for a
// category that has its own number, that (for example 45 or 60). Finance can change the date of an approved claim afterwards.

const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `days` after the India-time day of `from`, as a date-only value (UTC midnight). */
function clearanceDateFor(from, days) {
  const start = new Date(`${dayKeyIst(from)}T00:00:00.000Z`);
  return new Date(start.getTime() + days * DAY_MS);
}

/** The policy days for a claim of this category: the category's own, else the company default, else 30. */
async function daysFor(orgId, categoryId, db = prisma) {
  const [category, policy] = await Promise.all([
    categoryId ? db.financeCategory.findFirst({ where: { id: categoryId, org_id: orgId }, select: { clearance_days: true } }) : null,
    db.expenseClearancePolicy.findUnique({ where: { org_id: orgId }, select: { default_days: true } }),
  ]);
  return category?.clearance_days || policy?.default_days || DEFAULT_DAYS;
}

/** { clearance_date, clearance_days } for a claim approved at `approvedAt`. */
async function forApproval(orgId, categoryId, approvedAt, db = prisma) {
  const days = await daysFor(orgId, categoryId, db);
  return { clearance_date: clearanceDateFor(approvedAt, days), clearance_days: days };
}

/** The company default and the expense categories with their own days (null = follows the default). */
async function getPolicy(orgId) {
  const [policy, categories] = await Promise.all([
    prisma.expenseClearancePolicy.findUnique({ where: { org_id: orgId } }),
    prisma.financeCategory.findMany({ where: { org_id: orgId, kind: 'expense', is_active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, clearance_days: true } }),
  ]);
  return { default_days: policy?.default_days || DEFAULT_DAYS, categories };
}

async function savePolicy(orgId, userId, { default_days, categories = [] }) {
  await prisma.$transaction(async (tx) => {
    await tx.expenseClearancePolicy.upsert({
      where: { org_id: orgId },
      create: { org_id: orgId, default_days, updated_by: userId },
      update: { default_days, updated_by: userId },
    });
    for (const c of categories) {
      // only this company's expense categories can be changed
      await tx.financeCategory.updateMany({ where: { id: c.category_id, org_id: orgId, kind: 'expense' }, data: { clearance_days: c.clearance_days } });
    }
  });
  return getPolicy(orgId);
}

/**
 * Finance changes the clearance date of an approved claim: either a number of days from its approval (the policy choices 30 / 45 / 60 or
 * any other) or a date picked by hand. A claim that is not approved (still pending, rejected, or already reimbursed) has none to change.
 */
async function setClaimClearance(orgId, claimId, { days, date }) {
  const claim = await prisma.expenseClaim.findFirst({ where: { id: claimId, org_id: orgId, deleted_at: null } });
  if (!claim) return { error: 'not_found' };
  if (claim.status !== 'approved') return { error: 'not_approved' };
  const data = days
    ? { clearance_date: clearanceDateFor(claim.decided_at || claim.created_at, days), clearance_days: days }
    : { clearance_date: new Date(`${date}T00:00:00.000Z`), clearance_days: null };
  const updated = await prisma.expenseClaim.update({
    where: { id: claimId },
    data,
    include: { location: { select: { id: true, name: true } }, category_ref: { select: { id: true, name: true } }, submitter: { select: { id: true, name: true } }, decider: { select: { id: true, name: true } } },
  });
  return { claim: updated };
}

module.exports = { DEFAULT_DAYS, MAX_DAYS, clearanceDateFor, daysFor, forApproval, getPolicy, savePolicy, setClaimClearance };
