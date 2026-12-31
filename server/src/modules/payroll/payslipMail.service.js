const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { enqueue } = require('../../lib/email/outbox');
const { payslipPdf } = require('./payslipPdf');

// Once a payroll run is processed, the payslips can go out by mail: the slip itself (a PDF) and the "salary credited" notice.
// Both go to everyone in the run or to the people picked, to the employee's own address. What was sent is kept per payslip,
// so a second send skips people who already got it unless the admin chooses to send again.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const KINDS = ['payslip', 'salary_credit'];
const inr = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const MODES = { bank_transfer: 'bank transfer', upi: 'UPI', cheque: 'cheque', cash: 'cash', other: 'other mode' };

async function loadRun(orgId, runId) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, org_id: orgId }, select: { id: true, status: true, period_month: true, period_year: true } });
  if (!run) return { error: 'not_found' };
  if (run.status !== 'processed') return { error: 'not_processed' };
  return { run };
}

async function paymentsOf(orgId, run) {
  const rows = await prisma.salaryPayment.findMany({ where: { org_id: orgId, period_month: run.period_month, period_year: run.period_year } });
  return new Map(rows.map((p) => [p.org_membership_id, p]));
}

/** Per payslip of the run: who, the address, whether the salary is recorded as paid, and when each mail last went. */
async function status(orgId, runId) {
  const got = await loadRun(orgId, runId);
  if (got.error) return got;
  const [slips, pays] = await Promise.all([
    prisma.payslip.findMany({
      where: { payroll_run_id: runId, org_id: orgId },
      orderBy: { generated_at: 'asc' },
      select: { id: true, org_membership_id: true, net: true, org_membership: { select: { person: { select: { name: true, email: true } } } }, emails: { select: { kind: true, sent_at: true }, orderBy: { sent_at: 'desc' } } },
    }),
    paymentsOf(orgId, got.run),
  ]);
  const last = (s, kind) => s.emails.find((e) => e.kind === kind)?.sent_at || null;
  const rows = slips.map((s) => {
    const pay = pays.get(s.org_membership_id);
    return {
      payslip_id: s.id,
      org_membership_id: s.org_membership_id,
      name: s.org_membership?.person?.name || null,
      email: s.org_membership?.person?.email || null,
      net: Number(s.net),
      paid: Boolean(pay),
      paid_on: pay ? ymd(pay.paid_on) : null,
      amount_paid: pay ? Number(pay.amount_paid) : null,
      payslip_sent_at: last(s, 'payslip'),
      credit_sent_at: last(s, 'salary_credit'),
    };
  });
  return { rows, summary: { total: rows.length, no_email: rows.filter((r) => !r.email).length, paid: rows.filter((r) => r.paid).length, payslip_sent: rows.filter((r) => r.payslip_sent_at).length, credit_sent: rows.filter((r) => r.credit_sent_at).length } };
}

function creditText(name, org, run, pay) {
  const period = `${MONTHS[run.period_month - 1]} ${run.period_year}`;
  const how = [pay.payment_mode ? `by ${MODES[pay.payment_mode] || pay.payment_mode}` : null, pay.bank_name ? `to your account with ${pay.bank_name}` : null].filter(Boolean).join(' ');
  return `Dear ${name || 'colleague'},\n\nYour salary for ${period} has been credited.\n\nAmount: ${inr(pay.amount_paid)}\nDate: ${ymd(pay.paid_on)}${how ? `\nPaid ${how}` : ''}${pay.transaction_id ? `\nReference: ${pay.transaction_id}` : ''}\n\nYour salary slip for ${period} is available under Payroll > My Payslips. If the amount does not match what you expected, please reply to HR.\n\nRegards,\n${org}\n\nPaid by ${org} using Delphic One.`;
}

/**
 * Mails the payslip (kind payslip) or the salary credited notice (kind salary_credit) for a processed run.
 * membershipIds empty = everyone in the run. Already sent people are skipped unless resend is true.
 * Returns what was queued and who was skipped, with the reason.
 */
async function send(orgId, user, runId, { kind, membership_ids = [], resend = false }) {
  if (!KINDS.includes(kind)) return { error: 'bad_kind' };
  const got = await loadRun(orgId, runId);
  if (got.error) return got;
  const { run } = got;
  const picked = new Set(membership_ids);
  const [slips, pays, org] = await Promise.all([
    prisma.payslip.findMany({
      where: { payroll_run_id: runId, org_id: orgId, ...(picked.size ? { org_membership_id: { in: [...picked] } } : {}) },
      orderBy: { generated_at: 'asc' },
      select: { id: true, org_membership_id: true, org_membership: { select: { person: { select: { name: true, email: true } } } }, emails: { where: { kind }, select: { id: true }, take: 1 } },
    }),
    paymentsOf(orgId, run),
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }),
  ]);
  if (picked.size && !slips.length) return { error: 'nobody_selected' };
  const orgName = org?.name || 'Delphic';
  const period = `${MONTHS[run.period_month - 1]} ${run.period_year}`;
  const payroll = require('./payroll.service');
  const queued = [];
  const skipped = [];
  for (const s of slips) {
    const person = s.org_membership?.person;
    const name = person?.name || 'Employee';
    if (!person?.email) { skipped.push({ name, reason: 'no_email' }); continue; }
    if (s.emails.length && !resend) { skipped.push({ name, reason: 'already_sent' }); continue; }
    let row = null;
    let file = null;
    if (kind === 'payslip') {
      const full = await payroll.getPayslip(orgId, s.id, { isAdmin: true });
      if (full.error) { skipped.push({ name, reason: 'payslip_unreadable' }); continue; }
      fs.mkdirSync(env.uploadDir, { recursive: true });
      file = path.join(env.uploadDir, `payslip-${s.id}-${Date.now()}.pdf`);
      fs.writeFileSync(file, await payslipPdf(full.payslip, orgName));
      const text = `Dear ${name},\n\nPlease find attached your salary slip for ${period}.\n\nIf anything looks wrong, please reply to HR before the next payroll.\n\nRegards,\n${orgName}\n\nSent by ${orgName} using Delphic One.`;
      row = await enqueue(prisma, { orgId, kind: 'payslip', to: { email: person.email, name }, subject: `Your salary slip for ${period} - ${orgName}`, text, attachment: { path: file, name: `Salary-Slip-${run.period_year}-${String(run.period_month).padStart(2, '0')}.pdf` } });
    } else {
      const pay = pays.get(s.org_membership_id);
      if (!pay) { skipped.push({ name, reason: 'not_paid_yet' }); continue; }
      row = await enqueue(prisma, { orgId, kind: 'salary_credit', to: { email: person.email, name }, subject: `Salary credited for ${period} - ${orgName}`, text: creditText(name, orgName, run, pay) });
    }
    if (!row) { if (file) fs.promises.unlink(file).catch(() => {}); skipped.push({ name, reason: 'not_queued' }); continue; }
    await prisma.payslipEmail.create({ data: { org_id: orgId, payslip_id: s.id, kind, to_email: person.email, sent_by: user.id } });
    queued.push({ name, email: person.email });
  }
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: kind === 'payslip' ? 'payslips_emailed' : 'salary_credit_emailed', entity_type: 'payroll_run', entity_id: runId, reason: `${kind === 'payslip' ? 'Payslips' : 'Salary credited notices'} for ${period} emailed to ${queued.length} employee(s)`, snapshot: { kind, queued: queued.length, skipped: skipped.length, selected: picked.size || 'all', resend } } });
  return { kind, queued: queued.length, skipped, period };
}

module.exports = { status, send, KINDS };
