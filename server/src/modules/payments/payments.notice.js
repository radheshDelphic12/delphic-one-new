const { z } = require('zod');
const prisma = require('../../config/db');
const emailOutbox = require('../../lib/email/outbox');

// An optional email that confirms a payment to the other side: "payment received" to the client who paid, "payment made" to the vendor,
// employee or payee who was paid. The one payment popup offers it (default No) on every screen that records a payment; this is where it
// is written. It is sent AFTER the payment is saved and never changes it: a mail that cannot be sent leaves the payment as it is.

const money = z.preprocess((v) => (typeof v === 'number' ? String(v) : v), z.string().trim().regex(/^\d{1,14}(\.\d{1,2})?$/, 'Enter an amount with at most 2 decimals'));
const optionalMoney = z.preprocess((v) => (v === '' || v === null ? undefined : typeof v === 'number' ? String(v) : v), money.optional());

const noticeSchema = z.object({
  direction: z.enum(['in', 'out']),
  currency: z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).default('INR'),
  amount: money,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bank_charges: optionalMoney,
  other_deductions: optionalMoney,
  deduction_notes: z.string().trim().max(500).nullish(),
  title: z.string().trim().max(200).nullish(), // what it was for, e.g. "Payment received · INV-0042"
  to_name: z.string().trim().max(120).nullish(), // who the mail is for, in the greeting
  to: z.array(z.string().trim().toLowerCase().email()).min(1, 'Enter an email address').max(5, 'At most 5 email addresses'),
  message: z.string().trim().max(1000).nullish(),
  org_id: z.string().uuid().optional(),
});

const fmt = (n, cur) => `${cur} ${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDate = (s) => { const d = new Date(`${s}T00:00:00Z`); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };

/** The mail text; pure, so it can be tested without a database. */
function compose(input, companyName) {
  const received = input.direction === 'in';
  const charges = Number(input.bank_charges || 0) + Number(input.other_deductions || 0);
  const net = Number(input.amount) - charges;
  const lines = [
    input.to_name ? `Dear ${input.to_name},` : 'Hello,',
    '',
    received ? `We have received your payment. Thank you. The details are below.` : `A payment has been made to you. The details are below.`,
    '',
    ...(input.title ? [`For: ${input.title}`] : []),
    `Amount: ${fmt(input.amount, input.currency)}`,
    ...(Number(input.bank_charges || 0) > 0 ? [`Bank charges: ${fmt(input.bank_charges, input.currency)}`] : []),
    ...(Number(input.other_deductions || 0) > 0 ? [`Deductions: ${fmt(input.other_deductions, input.currency)}${input.deduction_notes ? ` (${input.deduction_notes})` : ''}`] : []),
    ...(charges > 0 ? [`${received ? 'Net received' : 'Net paid'}: ${fmt(net, input.currency)}`] : []),
    ...(input.date ? [`Date: ${longDate(input.date)}`] : []),
    ...(input.message ? ['', input.message] : []),
    '',
    `Regards,`,
    companyName,
  ];
  const what = input.title ? ` (${input.title.replace(/^(payment (received|made)|pay)\s*·\s*/i, '')})` : '';
  return { subject: `${received ? 'Payment received' : 'Payment made'}: ${fmt(input.amount, input.currency)}${what} - ${companyName}`, text: lines.join('\n') };
}

/** Queue the mail for the company the payment belongs to; the sender gets a copy. Returns { queued, to } or { error }. */
async function send(orgId, user, input) {
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } });
  const { subject, text } = compose(input, org?.name || 'Delphic One');
  const row = await emailOutbox.enqueue(prisma, {
    orgId, kind: input.direction === 'in' ? 'payment_received' : 'payment_made',
    to: input.to.map((email, i) => ({ email, name: i === 0 && input.to.length === 1 ? input.to_name || undefined : undefined })),
    cc: user.email ? [{ email: user.email }] : [],
    subject, text,
  });
  if (!row) return { error: 'not_queued' };
  return { queued: true, to: input.to };
}

module.exports = { noticeSchema, compose, send };
