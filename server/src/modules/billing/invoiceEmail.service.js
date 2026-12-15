const fs = require('fs');
const { signatureFor, applySignature } = require('../../lib/email/signature');
const { applySalutation } = require('../../lib/email/salutation');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { accountContacts, cleanRecipients, greetingName, internalCc, isEmail } = require('../../lib/email/accountContacts');
const invoices = require('./invoices.service');
const invoicePdf = require('./invoices.pdf');
const billing = require('./billing.service');
const followups = require('./invoiceFollowups.service');
const batch = require('../../lib/email/invoiceBatch');

// "Email invoice" and "Send payment reminder" (Finance > Invoicing): the invoice PDF goes to the customer's contacts in ONE email (everyone
// is in the same mail thread, a reply-all reaches all) with our own people kept in CC. Sending a draft can mark it sent in the same
// step. A payment reminder is the same mail for a sent invoice that is still unpaid: it names what is pending and how late it is, and
// it is written into the invoice's follow-ups. The text is built here from the invoice, never taken from the browser; every send is audited.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAX_EMAIL_BYTES = 3 * 1024 * 1024; // the mail provider's simple attachment limit
const MAX_RECIPIENTS = 6;
const MAX_CC = 10;
const ACTIONS = { invoice: 'invoice_emailed', reminder: 'invoice_reminder_emailed' };

const money = (n, currency) => `${currency} ${Number(n || 0).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const label = (v) => String(v || '').trim();
const fileSafe = (v) => label(v).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'invoice';

/** The customer behind the invoice: the combined invoice's customer, else the project's client account, else the account itself. */
async function customerOf(orgId, invoice) {
  const id = invoice.line_items?.bill_to?.account_id || invoice.client_account?.client_account?.id || invoice.client_account?.id || null;
  if (!id) return null;
  return prisma.account.findFirst({ where: { id, org_id: orgId }, select: { id: true, name: true, owner_id: true, poc_name: true, poc_email: true, poc_designation: true, additional_contacts: true, invoice_email_defaults: true } });
}

/** The customer's saved default list as [{ email, name }] (bad entries from older data are dropped). */
function defaultList(customer) {
  const list = Array.isArray(customer?.invoice_email_defaults) ? customer.invoice_email_defaults : [];
  const seen = new Set();
  return list.map((p) => ({ email: String(p?.email || '').trim().toLowerCase(), name: String(p?.name || '').trim() || null })).filter((p) => isEmail(p.email) && !seen.has(p.email) && seen.add(p.email));
}

/** A payment reminder only makes sense for an invoice that has been sent and is not fully paid. */
const reminderDue = (invoice) => invoice.status === 'sent' && invoice.payment_status !== 'paid';

function composeText({ mode, invoice, recipientName, message, sender, orgName }) {
  const number = label(invoice.invoice_number) || 'attached';
  const project = invoice.project?.name || invoice.line_items?.project?.name || '';
  const period = invoice.period_month && invoice.period_year ? `${MONTHS[invoice.period_month - 1]} ${invoice.period_year}` : '';
  const total = money(invoice.total_amount ?? invoice.amount, invoice.currency);
  const what = `${number}${invoice.invoice_date ? ` dated ${invoice.invoice_date}` : ''} for ${total}${project ? ` (${project}${period ? `, ${period}` : ''})` : period ? ` (${period})` : ''}`;
  const greeting = `Dear ${label(recipientName) || 'Sir / Madam'},`;
  const closing = ['Regards,', label(sender?.name) || 'Accounts team', orgName];
  if (mode === 'reminder') {
    const pending = invoice.pending_amount != null ? money(invoice.pending_amount, invoice.currency) : total;
    const late = invoice.overdue && invoice.days_overdue > 0 ? ` (${invoice.days_overdue} day${invoice.days_overdue === 1 ? '' : 's'} overdue)` : '';
    return [
      greeting, '',
      label(message) || `This is a gentle reminder that invoice ${what} is still unpaid.`,
      '', `Amount pending: ${pending}`,
      ...(invoice.due_date ? [`Due date: ${invoice.due_date}${late}`] : []),
      '',
      'The invoice is attached again for your reference. If you have already made the payment, please share the payment details so we can update our records; otherwise, please arrange the payment at the earliest.',
      '', ...closing,
    ].join('\n');
  }
  return [
    greeting, '',
    label(message) || `Please find attached invoice ${what}.`,
    ...(invoice.due_date ? ['', `Due date: ${invoice.due_date}`] : []),
    '', 'The payment details are on the invoice. Please write to us if you have any questions.',
    '', ...closing,
  ].join('\n');
}

function defaultSubject(mode, invoice, orgName) {
  const number = label(invoice.invoice_number);
  if (mode === 'reminder') return `Payment reminder: Invoice ${number}${invoice.pending_amount != null ? ` - ${money(invoice.pending_amount, invoice.currency)} pending` : ''}`.replace(/\s+/g, ' ').trim();
  return `Invoice ${number}${orgName ? ` from ${orgName}` : ''}`.replace(/\s+/g, ' ').trim();
}

const orgNameOf = async (orgId) => (await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }))?.name || '';

/** Our people kept in CC by default: the sender and the customer's account owner (they chase the payment and answer the customer). */
const internalPeople = (user, customer) => internalCc(prisma, user, [{ id: customer?.owner_id, role: 'Account owner' }]);

/** Past emails and reminders of this invoice, newest first, with whether each mail has left the outbox. */
async function history(orgId, invoiceId) {
  const rows = await prisma.auditLog.findMany({ where: { org_id: orgId, entity_type: 'client_invoice', entity_id: invoiceId, action: { in: Object.values(ACTIONS) } }, orderBy: { created_at: 'desc' }, take: 20 });
  const ids = rows.flatMap((r) => r.snapshot?.outbox_ids || []);
  const status = new Map((await prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((o) => [o.id, o.status]));
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actor_id))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const states = (r.snapshot?.outbox_ids || []).map((id) => status.get(id)).filter(Boolean);
    return {
      id: r.id, at: r.created_at, by: actors.get(r.actor_id) || null, kind: r.action === ACTIONS.reminder ? 'reminder' : 'invoice', to: r.snapshot?.to || [], cc: r.snapshot?.cc || [], marked_sent: Boolean(r.snapshot?.marked_sent),
      delivery: states.length && states.every((s) => s === 'sent') ? 'sent' : states.some((s) => s === 'failed') ? 'failed' : states.some((s) => s === 'skipped') ? 'skipped' : 'queued',
    };
  });
}

async function load(orgId, invoiceId, mode) {
  const got = await invoices.getClientInvoice(orgId, invoiceId);
  if (got.error) return got;
  if (got.invoice.cancelled_at) return { error: 'invoice_cancelled' };
  if (mode === 'reminder' && !reminderDue(got.invoice)) return { error: 'reminder_not_due' };
  return got;
}

/** What the email screen needs: the customer's contacts, who is kept in CC, the exact text, the PDF name and the earlier emails. */
async function preview(orgId, user, invoiceId, mode = 'invoice') {
  const got = await load(orgId, invoiceId, mode);
  if (got.error) return got;
  const invoice = got.invoice;
  const customer = await customerOf(orgId, invoice);
  const defaults = defaultList(customer);
  // the customer's default list is offered with its contacts: a default address that is not a saved contact shows up as its own row
  const contacts = accountContacts(customer);
  for (const d of defaults) if (!contacts.some((c) => c.email === d.email)) contacts.push({ email: d.email, name: d.name, role: 'Default list' });
  const defaultTo = defaults.map((d) => d.email);
  const orgName = await orgNameOf(orgId);
  return {
    mode,
    invoice: { id: invoice.id, number: invoice.invoice_number || null, date: invoice.invoice_date || null, due_date: invoice.due_date || null, currency: invoice.currency, total_amount: invoice.total_amount ?? invoice.amount, pending_amount: invoice.pending_amount ?? null, overdue: Boolean(invoice.overdue), days_overdue: invoice.days_overdue || 0, status: invoice.status, sent: Boolean(invoice.sent_at), project: invoice.project?.name || null },
    customer: customer ? { id: customer.id, name: customer.name } : null,
    contacts,
    // who is ticked in To to start with (the customer's default list; empty = the main contact) - only a starting choice
    default_to: defaultTo,
    can_save_default: Boolean(customer),
    cc_suggestions: await internalPeople(user, customer),
    subject: defaultSubject(mode, invoice, orgName),
    message_default: composeText({ mode, invoice, recipientName: '', message: '', sender: user, orgName }).split('\n')[2],
    body_text: composeText({ mode, invoice, recipientName: contacts[0]?.name || '', message: '', sender: user, orgName }),
    signature_default: await signatureFor(orgId, user, orgName),
    pdf_name: `${fileSafe(invoice.invoice_number)}.pdf`,
    sender: { name: user.name || null, email: user.email || null },
    mark_sent_offered: mode === 'invoice' && invoice.status === 'draft',
    history: await history(orgId, invoiceId),
  };
}

/** Queues ONE email to every recipient (CC on it) with the invoice PDF attached; a draft is marked sent in the same step when asked to. */
async function send(orgId, user, invoiceId, { mode = 'invoice', to, cc, subject, message, signature, salutation, mark_sent, next_followup_date, save_default }) {
  const got = await load(orgId, invoiceId, mode);
  if (got.error) return got;
  const invoice = got.invoice;

  const customer = await customerOf(orgId, invoice);
  const internal = await internalPeople(user, customer);
  const nameOf = new Map([...defaultList(customer), ...accountContacts(customer), ...internal].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients', max: MAX_RECIPIENTS };
  const ccClean = cleanRecipients([...(cc || []), ...(user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const toSet = new Set(recipients.map((r) => r.email));
  const ccPeople = ccClean.people.filter((p) => !toSet.has(p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc', max: MAX_CC };

  // marking a draft sent changes the month's figures, so a locked month stops it before anything is mailed
  const markSent = mode === 'invoice' && invoice.status === 'draft' && mark_sent !== false;
  if (markSent) {
    const frozen = await require('../calculations/financialLock').assertOpen(orgId, invoice.period_month, invoice.period_year);
    if (frozen) return frozen;
  }

  const pdf = await invoicePdf.clientInvoicePdf(orgId, invoice);
  if (pdf.length > MAX_EMAIL_BYTES) return { error: 'pdf_too_large', bytes: pdf.length };
  const orgName = await orgNameOf(orgId);
  const mailSubject = label(subject) || defaultSubject(mode, invoice, orgName);
  const fileName = `${fileSafe(invoice.invoice_number)}.pdf`;

  fs.mkdirSync(env.uploadDir, { recursive: true });
  // one mail, so one file (the outbox deletes its file once that mail is sent)
  const file = path.join(env.uploadDir, `invoice-${invoice.id}-${Date.now()}.pdf`);
  fs.writeFileSync(file, pdf);
  const row = await enqueue(prisma, {
    orgId,
    kind: mode === 'reminder' ? 'invoice_reminder' : 'invoice_email',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(composeText({ mode, invoice, recipientName: greetingName(recipients), message, sender: user, orgName }), salutation), signature),
    attachment: { path: file, name: fileName },
  });
  if (!row) { fs.promises.unlink(file).catch(() => {}); return { error: 'not_queued' }; }

  // The mail is already queued, so a problem after this point must not hide that (the sender would send it again and the customer
  // would get two): it is audited and answered as done, with `mark_error` saying the invoice is still a draft.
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
  // a reminder is a chase: it goes into the invoice's follow-ups (the next follow-up date stays unless a new one was chosen)
  let followupLogged = false;
  if (mode === 'reminder') {
    try {
      const keep = invoice.next_followup_date ? String(invoice.next_followup_date).slice(0, 10) : null;
      const r = await followups.add('client_invoice', { orgId }, user, invoice.id, { note: `Payment reminder emailed to ${recipients.map((p) => p.email).join(', ')}${ccPeople.length ? ` (cc ${ccPeople.map((p) => p.email).join(', ')})` : ''}`, next_followup_date: next_followup_date || keep });
      followupLogged = !r.error;
    } catch (err) {
      logger.error('invoice_reminder_followup_failed', { invoice_id: invoice.id, err });
    }
  }
  // "Keep this list for next time": the To list becomes the customer's default (best effort - the mail is already queued)
  let defaultSaved = false;
  if (save_default && customer) {
    try {
      const list = recipients.map((r) => ({ email: r.email, name: r.name || null }));
      await prisma.account.update({ where: { id: customer.id }, data: { invoice_email_defaults: list } });
      await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'account_invoice_email_defaults', entity_type: 'account', entity_id: customer.id, reason: `Default invoice email list of ${customer.name} set to ${list.map((p) => p.email).join(', ')}`, snapshot: { before: defaultList(customer).map((p) => p.email), after: list.map((p) => p.email) } } });
      defaultSaved = true;
    } catch (err) {
      logger.error('invoice_email_default_save_failed', { invoice_id: invoice.id, err });
    }
  }
  // best effort: the mail is already queued, so a failure to write the log must not turn the send into an error
  try {
    await prisma.auditLog.create({
      data: {
        org_id: orgId,
        actor_id: user.id,
        action: ACTIONS[mode] || ACTIONS.invoice,
        entity_type: 'client_invoice',
        entity_id: invoice.id,
        reason: `${mode === 'reminder' ? 'Payment reminder for invoice' : 'Invoice'} ${invoice.invoice_number || ''} emailed to ${recipients.map((r) => r.email).join(', ')}${ccPeople.length ? ` (cc ${ccPeople.map((r) => r.email).join(', ')})` : ''}`.replace(/\s+/g, ' '),
        snapshot: { mode, to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email), subject: mailSubject, pdf: { name: fileName, bytes: pdf.length }, outbox_ids: [row.id], marked_sent: markedSent, mark_error: markError, followup_logged: followupLogged },
      },
    });
  } catch (err) {
    logger.error('invoice_email_audit_failed', { err });
  }
  return { queued: 1, to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email), marked_sent: markedSent, mark_error: markError, followup_logged: followupLogged, default_saved: defaultSaved };
}

// ---- several invoices of one customer in one email --------------------------------------------------------------------------

/** The chosen invoices, all of ONE customer (a mail must never carry another customer's invoice) and none cancelled. */
async function loadMany(orgId, ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return { error: 'not_found' };
  if (unique.length > batch.MAX_INVOICES) return { error: 'too_many_invoices' };
  const list = [];
  let customer = null;
  for (const id of unique) {
    const got = await load(orgId, id, 'invoice');
    if (got.error) return got;
    const of = await customerOf(orgId, got.invoice);
    if (list.length && of?.id !== customer?.id) return { error: 'different_customers' };
    customer = of;
    list.push(got.invoice);
  }
  if (!customer && list.length > 1) return { error: 'different_customers' };
  return { list, customer };
}

const rowOf = (inv) => {
  const project = inv.project?.name || inv.line_items?.project?.name || '';
  const period = inv.period_month && inv.period_year ? `${MONTHS[inv.period_month - 1]} ${inv.period_year}` : '';
  return { number: label(inv.invoice_number), date: inv.invoice_date || null, due_date: inv.due_date || null, currency: inv.currency, amount: inv.total_amount ?? inv.amount, about: [project, period].filter(Boolean).join(', ') };
};

const filesFor = (orgId, list, formats) => batch.buildFiles(batch.fileNames(list.map(rowOf)), (i) => invoicePdf.clientInvoicePdf(orgId, list[i]), () => invoicePdf.clientInvoicesPdf(orgId, list), formats);

async function previewMany(orgId, user, ids) {
  const got = await loadMany(orgId, ids);
  if (got.error) return got;
  const { list, customer } = got;
  const rows = list.map(rowOf);
  const defaults = defaultList(customer);
  const contacts = accountContacts(customer);
  for (const d of defaults) if (!contacts.some((c) => c.email === d.email)) contacts.push({ email: d.email, name: d.name, role: 'Default list' });
  const orgName = await orgNameOf(orgId);
  const files = await filesFor(orgId, list);
  const text = (recipientName) => batch.composeText({ rows, recipientName, sender: user, fromName: orgName });
  const names = batch.fileNames(rows);
  return {
    invoices: rows.map((r, i) => ({ ...r, id: list[i].id, pdf_name: names[i] })),
    customer: customer ? { id: customer.id, name: customer.name } : null,
    contacts,
    default_to: defaults.map((d) => d.email),
    can_save_default: Boolean(customer),
    cc_suggestions: await internalPeople(user, customer),
    subject: batch.subjectFor(rows, orgName),
    message_default: text('').split('\n')[2],
    body_text: text(contacts[0]?.name || ''),
    signature_default: await signatureFor(orgId, user, orgName),
    bytes: files.bytes,
    max_bytes: batch.MAX_TOTAL_BYTES,
    mark_sent_offered: list.some((i) => i.status === 'draft'),
    history: [],
  };
}

async function sendMany(orgId, user, { ids, format = 'separate', to, cc, subject, message, signature, salutation, mark_sent, save_default }) {
  const got = await loadMany(orgId, ids);
  if (got.error) return got;
  const { list, customer } = got;
  const internal = await internalPeople(user, customer);
  const nameOf = new Map([...defaultList(customer), ...accountContacts(customer), ...internal].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients', max: MAX_RECIPIENTS };
  const ccClean = cleanRecipients([...(cc || []), ...(user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const ccPeople = ccClean.people.filter((p) => !recipients.some((r) => r.email === p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc', max: MAX_CC };

  const drafts = mark_sent !== false ? list.filter((i) => i.status === 'draft') : [];
  for (const d of drafts) {
    const frozen = await require('../calculations/financialLock').assertOpen(orgId, d.period_month, d.period_year);
    if (frozen) return frozen;
  }

  const files = await filesFor(orgId, list, [format]);
  if (files.bytes[format] > batch.MAX_TOTAL_BYTES) return { error: 'attachments_too_large' };
  const rows = list.map(rowOf);
  const orgName = await orgNameOf(orgId);
  const mailSubject = label(subject) || batch.subjectFor(rows, orgName);
  const written = batch.writeFiles(files[format]);
  const row = await enqueue(prisma, {
    orgId,
    kind: 'invoice_email',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(batch.composeText({ rows, recipientName: greetingName(recipients), message, sender: user, fromName: orgName }), salutation), signature),
    attachments: written,
  });
  if (!row) { batch.removeFiles(written); return { error: 'not_queued' }; }

  // the mail is queued: nothing from here on may turn the send into an error (it would be sent twice)
  const notMarked = [];
  for (const d of drafts) {
    try {
      const t = await billing.transitionInvoice(orgId, d.id, 'sent', { user });
      if (t.error) notMarked.push(d.invoice_number || d.id);
    } catch (err) {
      notMarked.push(d.invoice_number || d.id);
      logger.error('invoice_email_mark_sent_failed', { invoice_id: d.id, err });
    }
  }
  const emails = { to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email) };
  try {
    if (save_default && customer) await prisma.account.update({ where: { id: customer.id }, data: { invoice_email_defaults: recipients.map((r) => ({ email: r.email, name: r.name || null })) } });
    await prisma.auditLog.createMany({
      data: list.map((inv) => ({
        org_id: orgId, actor_id: user.id, action: ACTIONS.invoice, entity_type: 'client_invoice', entity_id: inv.id,
        reason: `Invoice ${inv.invoice_number || ''} emailed with ${list.length - 1} other(s) to ${emails.to.join(', ')}`.replace(/\s+/g, ' '),
        snapshot: { mode: 'invoice', format, to: emails.to, cc: emails.cc, subject: mailSubject, invoice_ids: list.map((i) => i.id), outbox_ids: [row.id], marked_sent: drafts.some((d) => d.id === inv.id) },
      })),
    });
  } catch (err) {
    logger.error('invoice_email_audit_failed', { err });
  }
  return { queued: 1, invoices: list.length, ...emails, mark_error: notMarked.length ? notMarked.join(', ') : null };
}

module.exports = { preview, send, previewMany, sendMany, history, MAX_RECIPIENTS, MAX_CC };
