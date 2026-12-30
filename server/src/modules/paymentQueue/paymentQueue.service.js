const ExcelJS = require('exceljs');
const prisma = require('../../config/db');
const expenses = require('../expenses/expenses.service');
const salaryPayments = require('../payroll/salaryPayments.service');
const payments = require('../payments/payments.service');

// Payment queue (Business wallet & payments, phase 1). Everything due to be paid (reimbursements, vendor payments, salaries) goes into
// one queue; each item needs approvals by amount (the person who queued it cannot approve it); approved items go into a bank upload file;
// when the bank has paid, the bank reference (UTR) is entered and the item is paid through the module's OWN payment code, so wallets,
// payment records and accounts update exactly as when it is paid from the module's screen.

const KINDS = ['reimbursement', 'vendor_payment', 'salary'];
const KIND_LABEL = { reimbursement: 'Reimbursement', vendor_payment: 'Vendor payment', salary: 'Salary' };
const OPEN = ['pending_approval', 'approved', 'exported'];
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
  return { bank_name: s?.bank_name || 'Axis Bank', account_name: s?.account_name || '', account_number: s?.account_number || '', ifsc: s?.ifsc || '' };
};
async function setSettings(orgId, user, body) {
  const data = { bank_name: body.bank_name, account_name: body.account_name || null, account_number: body.account_number || null, ifsc: body.ifsc ? body.ifsc.toUpperCase() : null, updated_by: user.id };
  await prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  return getSettings(orgId);
}

// ---- What can be queued
const bankOf = (m) => ({ payee_bank_name: m?.bank_name || null, payee_account_number: m?.bank_account_number || null, payee_ifsc: m?.bank_ifsc || null });

async function queuedKeys(orgId) {
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, status: { in: OPEN } }, select: { source_kind: true, source_key: true } });
  return new Set(rows.map((r) => `${r.source_kind}:${r.source_key}`));
}

/** Items ready to be paid and not yet in the queue. `month` (YYYY-MM) picks the salary month. */
async function eligible(orgId, month) {
  const queued = await queuedKeys(orgId);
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
    narration: c.description || c.category || 'Reimbursement', period_label: null, ...bankOf(c.org_membership),
  }));
  const vendors = vendorPayments.filter((v) => !queued.has(`vendor_payment:${v.id}`)).flatMap((v) => {
    const paid = vendorTotals.get(v.id)?.paid || 0;
    const pending = round2(Number(v.amount) - Number(paid));
    if (!(pending > 0)) return [];
    const a = vendorBank.get(v.vendor_account_id);
    return [{
      kind: 'vendor_payment', key: v.id, payee_name: v.vendor_name, amount: pending, currency: v.currency, narration: `Vendor payment ${MONTHS[v.period_month - 1]} ${v.period_year}`,
      period_label: `${MONTHS[v.period_month - 1]} ${v.period_year}`,
      payee_bank_name: a?.vendor_bank_name || null, payee_account_number: a?.vendor_bank_account_number || null, payee_ifsc: a?.vendor_bank_ifsc || null,
    }];
  });

  const now = new Date();
  const key = /^\d{4}-\d{2}$/.test(month || '') ? month : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const dash = await salaryPayments.dashboard(orgId, { from: key, to: key, status: 'not_paid' });
  const salaryRows = dash.error ? [] : dash.rows.filter((r) => r.payable > 0 && !queued.has(`salary:${r.org_membership_id}:${r.month}`));
  const members = salaryRows.length
    ? await prisma.orgMembership.findMany({ where: { id: { in: salaryRows.map((r) => r.org_membership_id) }, org_id: orgId }, select: { id: true, bank_name: true, bank_account_number: true, bank_ifsc: true } })
    : [];
  const memberBank = new Map(members.map((m) => [m.id, m]));
  const salaries = salaryRows.map((r) => ({
    kind: 'salary', key: `${r.org_membership_id}:${r.month}`, payee_name: r.employee, amount: r.payable, currency: 'INR',
    narration: `Salary ${MONTHS[r.period_month - 1]} ${r.period_year}`, period_label: `${MONTHS[r.period_month - 1]} ${r.period_year}`, ...bankOf(memberBank.get(r.org_membership_id)),
  }));
  return { month: key, reimbursements, vendor_payments: vendors, salaries };
}

const missingBank = (r) => !r.payee_account_number || !r.payee_ifsc;

async function enqueue(orgId, user, items) {
  const wanted = await eligible(orgId, undefined);
  const months = [...new Set(items.filter((i) => i.kind === 'salary').map((i) => i.key.split(':')[1]))];
  const pool = new Map();
  for (const list of [wanted.reimbursements, wanted.vendor_payments, wanted.salaries]) for (const e of list) pool.set(`${e.kind}:${e.key}`, e);
  for (const m of months) { const extra = await eligible(orgId, m); for (const e of extra.salaries) pool.set(`${e.kind}:${e.key}`, e); }
  const { tiers } = await getTiers(orgId);
  const made = [];
  const skipped = [];
  for (const i of items) {
    const e = pool.get(`${i.kind}:${i.key}`);
    if (!e) { skipped.push({ ...i, reason: 'Not ready to pay, or already in the queue' }); continue; }
    made.push(await prisma.payRequest.create({
      data: {
        org_id: orgId, source_kind: e.kind, source_key: e.key, payee_name: e.payee_name, payee_bank_name: e.payee_bank_name, payee_account_number: e.payee_account_number, payee_ifsc: e.payee_ifsc,
        amount: e.amount, currency: e.currency, narration: e.narration, period_label: e.period_label, approvals_required: approversFor(tiers, e.amount, e.currency), created_by: user.id,
      },
    }));
  }
  return { created: made.map(serialize), skipped };
}

// ---- Listing
const serialize = (r) => ({
  id: r.id, source_kind: r.source_kind, kind_label: KIND_LABEL[r.source_kind] || r.source_kind, source_key: r.source_key, payee_name: r.payee_name,
  payee_bank_name: r.payee_bank_name, payee_account_number: r.payee_account_number, payee_ifsc: r.payee_ifsc, bank_missing: missingBank(r),
  amount: Number(r.amount), currency: r.currency, narration: r.narration, period_label: r.period_label, status: r.status, approvals_required: r.approvals_required,
  approvals_given: (r.approvals || []).filter((a) => a.decision === 'approve').length, approvals: (r.approvals || []).map((a) => ({ user_id: a.user_id, user_name: a.user_name, decision: a.decision, comment: a.comment, at: a.created_at })),
  created_by: r.created_by, created_by_name: r.created_by_name || null, created_at: r.created_at, approved_at: r.approved_at, batch_ref: r.batch_ref, exported_at: r.exported_at,
  utr: r.utr, paid_on: r.paid_on ? r.paid_on.toISOString().slice(0, 10) : null, paid_at: r.paid_at, closed_reason: r.closed_reason,
});

async function list(orgId, { status } = {}) {
  const rows = await prisma.payRequest.findMany({
    where: { org_id: orgId, ...(status && status !== 'all' ? { status: status === 'open' ? { in: OPEN } : status } : {}) },
    orderBy: { created_at: 'desc' }, take: 500, include: { approvals: { orderBy: { created_at: 'asc' } } },
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.created_by))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  const all = await prisma.payRequest.groupBy({ by: ['status'], where: { org_id: orgId }, _count: true, _sum: { amount: true } });
  return {
    items: rows.map((r) => serialize({ ...r, created_by_name: name.get(r.created_by) })),
    counts: Object.fromEntries(all.map((g) => [g.status, { count: g._count, amount: Number(g._sum.amount || 0) }])),
  };
}

const audit = (orgId, user, action, id, snapshot, reason) => prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action, entity_type: 'pay_request', entity_id: id, reason: reason || '', snapshot } });

// ---- Approval: different people, never the one who queued it
async function decide(orgId, user, id, { decision, comment }) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId }, include: { approvals: true } });
  if (!r) return { error: 'not_found' };
  if (r.status !== 'pending_approval') return { error: 'not_pending' };
  if (r.created_by === user.id) return { error: 'maker_is_checker' };
  if (r.approvals.some((a) => a.user_id === user.id)) return { error: 'already_decided' };
  const updated = await prisma.$transaction(async (tx) => {
    await tx.payApproval.create({ data: { request_id: id, user_id: user.id, user_name: user.name || null, decision, comment: comment || null } });
    if (decision === 'reject') return tx.payRequest.update({ where: { id }, data: { status: 'rejected', closed_reason: comment || 'Rejected' }, include: { approvals: true } });
    const given = r.approvals.filter((a) => a.decision === 'approve').length + 1;
    return tx.payRequest.update({ where: { id }, data: given >= r.approvals_required ? { status: 'approved', approved_at: new Date() } : {}, include: { approvals: true } });
  });
  await audit(orgId, user, decision === 'approve' ? 'pay_request_approve' : 'pay_request_reject', id, { status: updated.status, amount: String(updated.amount) }, comment);
  return { request: serialize(updated) };
}

async function cancel(orgId, user, id, reason) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (!['pending_approval', 'approved', 'exported'].includes(r.status)) return { error: 'cannot_cancel' };
  const row = await prisma.payRequest.update({ where: { id }, data: { status: 'cancelled', closed_reason: reason }, include: { approvals: true } });
  await audit(orgId, user, 'pay_request_cancel', id, { was: r.status }, reason);
  return { request: serialize(row) };
}

// ---- Bank upload file
const modeFor = (amount) => (Number(amount) >= RTGS_FROM ? 'RTGS' : 'NEFT');

async function buildFile(orgId, rows, batchRef) {
  const setting = await getSettings(orgId);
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
  return wb.xlsx.writeBuffer();
}

/** Approved INR payments with bank details go into one batch file. Anything that cannot go in is named, and nothing is exported. */
async function exportBatch(orgId, user, ids) {
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, id: { in: ids } }, orderBy: { created_at: 'asc' } });
  if (!rows.length) return { error: 'nothing_selected' };
  const problems = [];
  for (const r of rows) {
    if (r.status !== 'approved') problems.push(`${r.payee_name}: not approved yet`);
    else if (r.currency !== 'INR') problems.push(`${r.payee_name}: the bank file is INR only (${r.currency}); pay it outside the file`);
    else if (missingBank(r)) problems.push(`${r.payee_name}: bank account number or IFSC is missing`);
  }
  if (problems.length) return { error: 'cannot_export', problems };
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const sameDay = await prisma.payRequest.findMany({ where: { org_id: orgId, batch_ref: { startsWith: `PB-${day}-` } }, distinct: ['batch_ref'], select: { batch_ref: true } });
  const batchRef = `PB-${day}-${sameDay.length + 1}`;
  await prisma.payRequest.updateMany({ where: { org_id: orgId, id: { in: rows.map((r) => r.id) } }, data: { status: 'exported', batch_ref: batchRef, exported_at: new Date(), exported_by: user.id } });
  await audit(orgId, user, 'pay_batch_export', rows[0].id, { batch_ref: batchRef, count: rows.length, total: round2(rows.reduce((s, r) => s + Number(r.amount), 0)) });
  return { batch_ref: batchRef, buffer: await buildFile(orgId, rows, batchRef) };
}

async function batchFile(orgId, batchRef) {
  const rows = await prisma.payRequest.findMany({ where: { org_id: orgId, batch_ref: batchRef }, orderBy: { created_at: 'asc' } });
  if (!rows.length) return { error: 'not_found' };
  return { batch_ref: batchRef, buffer: await buildFile(orgId, rows, batchRef) };
}

// ---- Paid: the bank reference is kept, and the module's own payment code does the rest
async function markPaid(orgId, user, id, body) {
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: orgId } });
  if (!r) return { error: 'not_found' };
  if (!['approved', 'exported'].includes(r.status)) return { error: 'not_payable' };
  const paidOn = body.paid_on || new Date().toISOString().slice(0, 10);
  const note = `Bank reference (UTR) ${body.utr}${r.batch_ref ? `, batch ${r.batch_ref}` : ''}`;
  const input = payments.paymentInputSchema.parse({ date: paidOn, notes: note, ...(body.wallet_payment ? { wallet_payment: body.wallet_payment } : {}) });
  let result;
  if (r.source_kind === 'reimbursement') result = await expenses.reimburseClaim(orgId, r.source_key, { user, input });
  else if (r.source_kind === 'vendor_payment') result = await expenses.markVendorPaymentPaid(orgId, r.source_key, { user, input });
  else {
    const [membershipId, month] = r.source_key.split(':');
    result = await salaryPayments.save(orgId, user, {
      org_membership_id: membershipId, period_year: Number(month.slice(0, 4)), period_month: Number(month.slice(5)), status: 'paid', paid_on: paidOn,
      amount_paid: Number(r.amount), payment_mode: 'neft', transaction_id: body.utr, bank_name: r.payee_bank_name || (await getSettings(orgId)).bank_name, notes: note,
      wallet_payment: body.wallet_payment,
    });
  }
  if (result.error) return { error: result.error };
  const row = await prisma.payRequest.update({ where: { id }, data: { status: 'paid', utr: body.utr, paid_on: new Date(`${paidOn}T00:00:00.000Z`), paid_by: user.id, paid_at: new Date() }, include: { approvals: true } });
  await audit(orgId, user, 'pay_request_paid', id, { utr: body.utr, amount: String(row.amount), kind: row.source_kind });
  return { request: serialize(row) };
}

module.exports = { KINDS, DEFAULT_TIERS, getTiers, setTiers, approversFor, getSettings, setSettings, eligible, enqueue, list, decide, cancel, exportBatch, batchFile, markPaid };
