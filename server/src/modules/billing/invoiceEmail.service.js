const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { accountContacts, isEmail } = require('../../lib/email/accountContacts');
const invoices = require('./invoices.service');
const invoicePdf = require('./invoices.pdf');
const billing = require('./billing.service');

// "Email invoice" (Finance > Invoicing): the invoice PDF goes to the customer's contacts, one mail per recipient. Sending a draft
// can mark it sent in the same step, which is what "Mark sent" used to do without telling the customer anything. The text is built
// here from the invoice, never taken from the browser. Every send is audited and shows in the invoice's email history.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAX_EMAIL_BYTES = 3 * 1024 * 1024; // the mail provider's simple attachment limit
const MAX_RECIPIENTS = 6;

const money = (n, currency) => `${currency} ${Number(n || 0).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const label = (v) => String(v || '').trim();
const fileSafe = (v) => label(v).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'invoice';

/** The customer behind the invoice: the combined invoice's customer, else the project's client account, else the account itself. */
async function customerOf(orgId, invoice) {
  const id = invoice.line_items?.bill_to?.account_id || invoice.client_account?.client_account?.id || invoice.client_account?.id || null;
  if (!id) return null;
  return prisma.account.findFirst({ where: { id, org_id: orgId }, select: { id: true, name: true, poc_name: true, poc_email: true, poc_designation: true, additional_contacts: true } });
}

function composeText({ invoice, recipientName, message, sender, orgName }) {
  const number = label(invoice.invoice_number) || 'attached';
  const project = invoice.project?.name || invoice.line_items?.project?.name || '';
  const period = invoice.period_month && invoice.period_year ? `${MONTHS[invoice.period_month - 1]} ${invoice.period_year}` : '';
  const intro = label(message) || `Please find attached invoice ${number}${invoice.invoice_date ? ` dated ${invoice.invoice_date}` : ''} for ${money(invoice.total_amount ?? invoice.amount, invoice.currency)}${project ? ` (${project}${period ? `, ${period}` : ''})` : period ? ` (${period})` : ''}.`;
  return [
    `Dear ${label(recipientName) || 'Sir / Madam'},`,
    '',
    intro,
    ...(invoice.due_date ? ['', `Due date: ${invoice.due_date}`] : []),
    '',
    'The payment details are on the invoice. Please write to us if you have any questions.',
    '',
    'Regards,',
    label(sender?.name) || 'Accounts team',
    orgName,
  ].join('\n');
}

const defaultSubject = (invoice, orgName) => `Invoice ${label(invoice.invoice_number) || ''}${orgName ? ` from ${orgName}` : ''}`.replace(/\s+/g, ' ').trim();
const orgNameOf = async (orgId) => (await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }))?.name || '';

/** Past emails of this invoice, newest first, with whether each mail has left the outbox. */
async function history(orgId, invoiceId) {
  const rows = await prisma.auditLog.findMany({ where: { org_id: orgId, entity_type: 'client_invoice', entity_id: invoiceId, action: 'invoice_emailed' }, orderBy: { created_at: 'desc' }, take: 20 });
  const ids = rows.flatMap((r) => r.snapshot?.outbox_ids || []);
  const status = new Map((await prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((o) => [o.id, o.status]));
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actor_id))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const states = (r.snapshot?.outbox_ids || []).map((id) => status.get(id)).filter(Boolean);
    return { id: r.id, at: r.created_at, by: actors.get(r.actor_id) || null, to: r.snapshot?.to || [], marked_sent: Boolean(r.snapshot?.marked_sent), delivery: states.length && states.every((s) => s === 'sent') ? 'sent' : states.some((s) => s === 'failed') ? 'failed' : states.some((s) => s === 'skipped') ? 'skipped' : 'queued' };
  });
}

async function load(orgId, invoiceId) {
  const got = await invoices.getClientInvoice(orgId, invoiceId);
  if (got.error) return got;
  if (got.invoice.cancelled_at) return { error: 'invoice_cancelled' };
  return got;
}

/** What the email screen needs: the customer's contacts, the exact text, the PDF name and the earlier emails of this invoice. */
async function preview(orgId, user, invoiceId) {
  const got = await load(orgId, invoiceId);
  if (got.error) return got;
  const invoice = got.invoice;
  const customer = await customerOf(orgId, invoice);
  const contacts = accountContacts(customer);
  const orgName = await orgNameOf(orgId);
  return {
    invoice: { id: invoice.id, number: invoice.invoice_number || null, date: invoice.invoice_date || null, due_date: invoice.due_date || null, currency: invoice.currency, total_amount: invoice.total_amount ?? invoice.amount, status: invoice.status, sent: Boolean(invoice.sent_at), project: invoice.project?.name || null },
    customer: customer ? { id: customer.id, name: customer.name } : null,
    contacts,
    subject: defaultSubject(invoice, orgName),
    message_default: composeText({ invoice, recipientName: '', message: '', sender: user, orgName }).split('\n')[2],
    body_text: composeText({ invoice, recipientName: contacts[0]?.name || '', message: '', sender: user, orgName }),
    pdf_name: `${fileSafe(invoice.invoice_number)}.pdf`,
    sender: { name: user.name || null, email: user.email || null },
    mark_sent_offered: invoice.status === 'draft',
    history: await history(orgId, invoiceId),
  };
}

/** Queues one email per recipient with the invoice PDF attached; a draft is marked sent in the same step when asked to. */
async function send(orgId, user, invoiceId, { to, subject, message, cc_me, mark_sent }) {
  const got = await load(orgId, invoiceId);
  if (got.error) return got;
  const invoice = got.invoice;

  const customer = await customerOf(orgId, invoice);
  const nameOf = new Map(accountContacts(customer).map((c) => [c.email, c.name]));
  const seen = new Set();
  const recipients = [];
  for (const raw of to || []) {
    const email = String(raw || '').trim().toLowerCase();
    if (!isEmail(email)) return { error: 'bad_email', email: String(raw || '').trim() };
    if (seen.has(email)) continue;
    seen.add(email);
    recipients.push({ email, name: nameOf.get(email) || null });
  }
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients', max: MAX_RECIPIENTS };

  // marking a draft sent changes the month's figures, so a locked month stops it before anything is mailed
  const markSent = invoice.status === 'draft' && mark_sent !== false;
  if (markSent) {
    const frozen = await require('../calculations/financialLock').assertOpen(orgId, invoice.period_month, invoice.period_year);
    if (frozen) return frozen;
  }

  const pdf = await invoicePdf.clientInvoicePdf(orgId, invoice);
  if (pdf.length > MAX_EMAIL_BYTES) return { error: 'pdf_too_large', bytes: pdf.length };
  const orgName = await orgNameOf(orgId);
  const mailSubject = label(subject) || defaultSubject(invoice, orgName);
  const fileName = `${fileSafe(invoice.invoice_number)}.pdf`;

  fs.mkdirSync(env.uploadDir, { recursive: true });
  const outboxIds = [];
  for (let i = 0; i < recipients.length; i += 1) {
    const r = recipients[i];
    // one file per mail: the outbox deletes its file once that mail is sent
    const file = path.join(env.uploadDir, `invoice-${invoice.id}-${Date.now()}-${i}.pdf`);
    fs.writeFileSync(file, pdf);
    const row = await enqueue(prisma, {
      orgId,
      kind: 'invoice_email',
      to: { email: r.email, name: r.name },
      cc: cc_me && i === 0 && user.email ? { email: user.email, name: user.name } : undefined,
      subject: mailSubject,
      text: composeText({ invoice, recipientName: r.name, message, sender: user, orgName }),
      attachment: { path: file, name: fileName },
    });
    if (row) outboxIds.push(row.id); else fs.promises.unlink(file).catch(() => {});
  }
  if (!outboxIds.length) return { error: 'not_queued' };

  // The mail is already queued, so a problem marking the invoice sent must not hide that (the sender would send it again and the
  // customer would get two): the send is audited and answered as done, with `mark_error` saying the invoice is still a draft.
  let markedSent = false;
  let markError = null;
  if (markSent) {
    try {
      const t = await billing.transitionInvoice(orgId, invoice.id, 'sent', { user });
      markedSent = !t.error;
      if (t.error) markError = t.error;
    } catch (err) {
      markError = 'mark_sent_failed';
      logger.error('invoice_email_mark_sent_failed', { invoice_id: invoice.id, err });
    }
  }
  // best effort: the mail is already queued, so a failure to write the log must not turn the send into an error (it would be sent twice)
  try {
    await prisma.auditLog.create({
      data: {
        org_id: orgId,
        actor_id: user.id,
        action: 'invoice_emailed',
        entity_type: 'client_invoice',
        entity_id: invoice.id,
        reason: `Invoice ${invoice.invoice_number || ''} emailed to ${recipients.map((r) => r.email).join(', ')}`.replace(/\s+/g, ' '),
        snapshot: { to: recipients.map((r) => r.email), subject: mailSubject, pdf: { name: fileName, bytes: pdf.length }, outbox_ids: outboxIds, marked_sent: markedSent, mark_error: markError },
      },
    });
  } catch (err) {
    logger.error('invoice_email_audit_failed', { err });
  }
  return { queued: outboxIds.length, to: recipients.map((r) => r.email), marked_sent: markedSent, mark_error: markError };
}

module.exports = { preview, send, history, MAX_RECIPIENTS };
