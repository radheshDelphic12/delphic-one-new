const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { enqueue } = require('../../lib/email/outbox');
const { signatureFor, applySignature } = require('../../lib/email/signature');
const { applySalutation } = require('../../lib/email/salutation');
const { accountContacts, cleanRecipients, greetingName, internalCc, isEmail } = require('../../lib/email/accountContacts');
const invoices = require('./invoices.service');
const invoicePdf = require('./invoices.pdf');
const batch = require('../../lib/email/invoiceBatch');

// "Email invoice" on Book Keeping > Invoices (group dashboard): the same mail as Finance > Invoicing, for an invoice a legal entity issued.
// The buyer is typed text on these invoices, so the contacts come from the group's accounts of that name (or the project's client). The
// text is built here from the invoice, never taken from the browser; every send goes into the invoice's audit trail.

const MAX_EMAIL_BYTES = 3 * 1024 * 1024;
const MAX_RECIPIENTS = 6;
const MAX_CC = 10;

const label = (v) => String(v || '').trim();
const money = (n, currency) => `${currency} ${Number(n || 0).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fileName = (inv) => `${label(inv.number).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'invoice'}.pdf`;
const ACCOUNT = { id: true, org_id: true, name: true, owner_id: true, poc_name: true, poc_email: true, poc_designation: true, additional_contacts: true, invoice_email_defaults: true };

/** The group's accounts behind this invoice: those with the buyer's name, then the client of the linked project. */
async function buyerAccounts(groupIds, inv) {
  const inGroup = { org: { org_group_id: { in: groupIds } } };
  const named = await prisma.account.findMany({ where: { ...inGroup, deleted_at: null, is_project: false, name: { equals: label(inv.buyer_name), mode: 'insensitive' } }, select: ACCOUNT, orderBy: { created_at: 'asc' }, take: 10 });
  const project = inv.contract_id ? await prisma.account.findFirst({ where: { ...inGroup, id: inv.contract_id }, select: { ...ACCOUNT, client_account: { select: ACCOUNT } } }) : null;
  const linked = project ? project.client_account || project : null;
  return linked && !named.some((a) => a.id === linked.id) ? [...named, linked] : named;
}

function defaultList(account) {
  const list = Array.isArray(account?.invoice_email_defaults) ? account.invoice_email_defaults : [];
  const seen = new Set();
  return list.map((p) => ({ email: String(p?.email || '').trim().toLowerCase(), name: label(p?.name) || null })).filter((p) => isEmail(p.email) && !seen.has(p.email) && seen.add(p.email));
}

function contactsOf(accounts) {
  const out = [];
  const add = (c) => { if (!out.some((x) => x.email === c.email)) out.push(c); };
  for (const a of accounts) accountContacts(a).forEach(add);
  for (const d of defaultList(accounts[0])) add({ ...d, role: 'Default list' });
  return out;
}

function composeText({ inv, recipientName, message, sender }) {
  const what = `${inv.number} dated ${inv.invoice_date} for ${money(inv.total, inv.currency)}`;
  return [
    `Dear ${label(recipientName) || 'Sir / Madam'},`, '',
    label(message) || `Please find attached invoice ${what}.`,
    ...(inv.due_date ? ['', `Due date: ${inv.due_date}`] : []),
    '', 'The payment details are on the invoice. Please write to us if you have any questions.',
    '', 'Regards,', label(sender?.name) || 'Accounts team', label(inv.seller?.name),
  ].join('\n');
}

const defaultSubject = (inv) => `Invoice ${inv.number}${inv.seller?.name ? ` from ${inv.seller.name}` : ''}`.replace(/\s+/g, ' ').trim();

async function history(invoiceId) {
  const rows = await prisma.walletAudit.findMany({ where: { entity_type: 'invoice', entity_id: invoiceId, action: 'emailed' }, orderBy: { created_at: 'desc' }, take: 20 });
  const ids = rows.map((r) => r.after?.outbox_id).filter(Boolean);
  const status = new Map((await prisma.emailOutbox.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((o) => [o.id, o.status]));
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const state = status.get(r.after?.outbox_id);
    return { id: r.id, at: r.created_at, by: actors.get(r.actor_id) || null, kind: 'invoice', to: r.after?.to || [], cc: r.after?.cc || [], delivery: ['sent', 'failed', 'skipped'].includes(state) ? state : 'queued' };
  });
}

async function load(groupIds, id) {
  const inv = await invoices.get(groupIds, id);
  if (!inv) return { error: 'not_found' };
  if (inv.status === 'cancelled') return { error: 'invoice_cancelled' };
  return { inv, accounts: await buyerAccounts(groupIds, inv) };
}

/** What the email screen needs: the buyer's contacts, who is kept in CC, the exact text, the PDF name and the earlier emails. */
async function preview(groupIds, user, id) {
  const got = await load(groupIds, id);
  if (got.error) return got;
  const { inv, accounts } = got;
  const customer = accounts[0] || null;
  const contacts = contactsOf(accounts);
  return {
    invoice: { id: inv.id, number: inv.number, due_date: inv.due_date, currency: inv.currency, total_amount: inv.total },
    customer: customer ? { id: customer.id, name: customer.name } : { id: null, name: inv.buyer_name },
    contacts,
    default_to: defaultList(customer).map((d) => d.email),
    can_save_default: Boolean(customer),
    cc_suggestions: await internalCc(prisma, user, [{ id: customer?.owner_id, role: 'Account owner' }]),
    subject: defaultSubject(inv),
    message_default: composeText({ inv, recipientName: '', message: '', sender: user }).split('\n')[2],
    body_text: composeText({ inv, recipientName: contacts[0]?.name || '', message: '', sender: user }),
    signature_default: await signatureFor(inv.workspace_id || user.org_id, user, inv.seller?.name || ''),
    pdf_name: fileName(inv),
    history: await history(inv.id),
  };
}

/** Queues ONE email to every recipient (CC on it) with the invoice PDF attached. */
async function send(groupIds, user, id, { to, cc, subject, message, signature, salutation, save_default }) {
  const got = await load(groupIds, id);
  if (got.error) return got;
  const { inv, accounts } = got;
  const customer = accounts[0] || null;
  const nameOf = new Map([...contactsOf(accounts), ...(await internalCc(prisma, user, [{ id: customer?.owner_id, role: 'Account owner' }]))].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients' };
  const ccClean = cleanRecipients([...(cc || []), ...(user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const ccPeople = ccClean.people.filter((p) => !recipients.some((r) => r.email === p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc' };

  const pdf = await invoicePdf.invoicePdf(inv);
  if (pdf.length > MAX_EMAIL_BYTES) return { error: 'pdf_too_large' };
  const mailSubject = label(subject) || defaultSubject(inv);
  fs.mkdirSync(env.uploadDir, { recursive: true });
  const file = path.join(env.uploadDir, `group-invoice-${inv.id}-${Date.now()}.pdf`); // the outbox deletes it once the mail is sent
  fs.writeFileSync(file, pdf);
  const row = await enqueue(prisma, {
    orgId: inv.workspace_id || user.org_id || null,
    kind: 'invoice_email',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(composeText({ inv, recipientName: greetingName(recipients), message, sender: user }), salutation), signature),
    attachment: { path: file, name: fileName(inv) },
  });
  if (!row) { fs.promises.unlink(file).catch(() => {}); return { error: 'not_queued' }; }

  // the mail is already queued: a failure from here on must not look like "not sent" (it would be sent twice)
  const emails = { to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email) };
  let defaultSaved = false;
  try {
    if (save_default && customer) {
      await prisma.account.update({ where: { id: customer.id }, data: { invoice_email_defaults: recipients.map((r) => ({ email: r.email, name: r.name || null })) } });
      defaultSaved = true;
    }
    const { org_group_id: groupId } = await prisma.groupInvoice.findUnique({ where: { id: inv.id }, select: { org_group_id: true } });
    await prisma.walletAudit.create({ data: { org_group_id: groupId, entity_type: 'invoice', entity_id: inv.id, action: 'emailed', after: { ...emails, subject: mailSubject, pdf: fileName(inv), outbox_id: row.id }, actor_id: user.id } });
  } catch (err) {
    logger.error('group_invoice_email_log_failed', { invoice_id: inv.id, err });
  }
  return { queued: 1, ...emails, default_saved: defaultSaved };
}

// ---- several invoices of one buyer in one email -----------------------------------------------------------------------------

/** The chosen invoices: one buyer and one issuing company (a mail must never carry another buyer's invoice), none cancelled. */
async function loadMany(groupIds, ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return { error: 'not_found' };
  if (unique.length > batch.MAX_INVOICES) return { error: 'too_many_invoices' };
  const list = [];
  for (const id of unique) {
    const inv = await invoices.get(groupIds, id);
    if (!inv) return { error: 'not_found' };
    if (inv.status === 'cancelled') return { error: 'invoice_cancelled' };
    const first = list[0];
    if (first && (label(inv.buyer_name).toLowerCase() !== label(first.buyer_name).toLowerCase() || inv.legal_entity_id !== first.legal_entity_id)) return { error: 'different_customers' };
    list.push(inv);
  }
  return { list, accounts: await buyerAccounts(groupIds, list[0]) };
}

const rowOf = (inv) => ({ number: inv.number, date: inv.invoice_date, due_date: inv.due_date, currency: inv.currency, amount: inv.total, about: '' });
const filesFor = (list, formats) => batch.buildFiles(batch.fileNames(list.map(rowOf)), (i) => invoicePdf.invoicePdf(list[i]), () => invoicePdf.invoicesPdf(list), formats);

async function previewMany(groupIds, user, ids) {
  const got = await loadMany(groupIds, ids);
  if (got.error) return got;
  const { list, accounts } = got;
  const customer = accounts[0] || null;
  const contacts = contactsOf(accounts);
  const rows = list.map(rowOf);
  const names = batch.fileNames(rows);
  const fromName = list[0].seller?.name || '';
  const text = (recipientName) => batch.composeText({ rows, recipientName, sender: user, fromName });
  return {
    invoices: rows.map((r, i) => ({ ...r, id: list[i].id, pdf_name: names[i] })),
    customer: customer ? { id: customer.id, name: customer.name } : { id: null, name: list[0].buyer_name },
    contacts,
    default_to: defaultList(customer).map((d) => d.email),
    can_save_default: Boolean(customer),
    cc_suggestions: await internalCc(prisma, user, [{ id: customer?.owner_id, role: 'Account owner' }]),
    subject: batch.subjectFor(rows, fromName),
    message_default: text('').split('\n')[2],
    body_text: text(contacts[0]?.name || ''),
    signature_default: await signatureFor(list[0].workspace_id || user.org_id, user, fromName),
    bytes: (await filesFor(list)).bytes,
    max_bytes: batch.MAX_TOTAL_BYTES,
    history: [],
  };
}

async function sendMany(groupIds, user, { ids, format = 'separate', to, cc, subject, message, signature, salutation, save_default }) {
  const got = await loadMany(groupIds, ids);
  if (got.error) return got;
  const { list, accounts } = got;
  const customer = accounts[0] || null;
  const nameOf = new Map([...contactsOf(accounts), ...(await internalCc(prisma, user, [{ id: customer?.owner_id, role: 'Account owner' }]))].map((c) => [c.email, c.name]));
  const toClean = cleanRecipients(to, nameOf);
  if (toClean.error) return toClean;
  const recipients = toClean.people;
  if (!recipients.length) return { error: 'no_recipients' };
  if (recipients.length > MAX_RECIPIENTS) return { error: 'too_many_recipients' };
  const ccClean = cleanRecipients([...(cc || []), ...(user.email ? [user.email] : [])], nameOf);
  if (ccClean.error) return ccClean;
  const ccPeople = ccClean.people.filter((p) => !recipients.some((r) => r.email === p.email));
  if (ccPeople.length > MAX_CC) return { error: 'too_many_cc' };

  const files = await filesFor(list, [format]);
  if (files.bytes[format] > batch.MAX_TOTAL_BYTES) return { error: 'attachments_too_large' };
  const rows = list.map(rowOf);
  const fromName = list[0].seller?.name || '';
  const mailSubject = label(subject) || batch.subjectFor(rows, fromName);
  const written = batch.writeFiles(files[format]);
  const row = await enqueue(prisma, {
    orgId: list[0].workspace_id || user.org_id || null,
    kind: 'invoice_email',
    to: recipients,
    cc: ccPeople,
    subject: mailSubject,
    text: applySignature(applySalutation(batch.composeText({ rows, recipientName: greetingName(recipients), message, sender: user, fromName }), salutation), signature),
    attachments: written,
  });
  if (!row) { batch.removeFiles(written); return { error: 'not_queued' }; }

  const emails = { to: recipients.map((r) => r.email), cc: ccPeople.map((r) => r.email) };
  try {
    if (save_default && customer) await prisma.account.update({ where: { id: customer.id }, data: { invoice_email_defaults: recipients.map((r) => ({ email: r.email, name: r.name || null })) } });
    const { org_group_id: groupId } = await prisma.groupInvoice.findUnique({ where: { id: list[0].id }, select: { org_group_id: true } });
    await prisma.walletAudit.createMany({ data: list.map((inv) => ({ org_group_id: groupId, entity_type: 'invoice', entity_id: inv.id, action: 'emailed', after: { ...emails, subject: mailSubject, format, outbox_id: row.id }, actor_id: user.id })) });
  } catch (err) {
    logger.error('group_invoice_email_log_failed', { invoice_id: list[0].id, err });
  }
  return { queued: 1, invoices: list.length, ...emails };
}

module.exports = { preview, send, previewMany, sendMany };
