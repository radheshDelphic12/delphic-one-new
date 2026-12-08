const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { authenticate, authorize, authorizeGroupSuperadmin } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const env = require('../../config/env');
const { ALLOWED_EXT } = require('../documents/documents.validation');
const prisma = require('../../config/db');
const service = require('./cash.service');
const reports = require('./cash.reports');
const { z } = require('zod');
const v = require('./cash.validation');
const hooks = require('./cash.hooks');
const invoices = require('../groupInvoices/invoices.service');
const invoicePdf = require('../groupInvoices/invoices.pdf');
const iv = require('../groupInvoices/invoices.validation');
const invoiceEmail = require('../groupInvoices/invoiceEmail.service');

// Group cash API. Everything that changes or shows a whole bank account is for the group superadmin only
// (/api/v1/group-cash); a workspace admin gets a read-only view of the wallets their own workspace owns (/api/v1/wallets).

const ERRORS = {
  not_found: [404, 'Not found'],
  entity_not_found: [422, 'That legal entity is not in this group'],
  workspace_not_found: [422, 'That company is not in this group'],
  owner_not_found: [422, 'That owner is not in this group'],
  account_not_found: [404, 'Bank account not found'],
  account_inactive: [409, 'That bank account is not active'],
  duplicate_entity: [409, 'A legal entity with this name already exists'],
  one_owner: [422, 'A wallet has at most one owner: a company or a legal entity'],
  entity_in_use: [409, 'This legal entity still has bank accounts, wallets or invoices: switch it off instead of deleting it'],
  account_has_wallets: [409, 'Wallets are still mapped to this bank account: map them elsewhere (or to none) first'],
  wallet_has_balance: [409, 'This wallet still holds a balance: bring its opening balance to zero (or switch it off) before deleting it'],
  wallet_in_use: [409, 'This wallet has entries, transfers or invoices: switch it off instead of deleting it'],
  wallet_inactive: [409, 'That wallet is not active'],
  balance_not_zero: [409, 'The balance is not zero: move the money to another wallet first'],
  unallocated_locked: [409, 'The Unallocated wallet cannot be renamed to another purpose or switched off'],
  same_wallet: [422, 'Pick two different wallets'],
  currency_mismatch: [422, 'Wallets of different currencies cannot be transferred between yet'],
  entity_inactive: [409, 'That legal entity is switched off'],
  entity_has_accounts: [409, 'This legal entity still has active bank accounts: switch those off first (move their money out)'],
  prefix_required: [422, 'Give the legal entity an invoice prefix first (Setup > Legal entities)'],
  entity_gstin_required: [422, "Add the legal entity's GSTIN first (Setup > Legal entities)"],
  entity_state_required: [422, "Add the legal entity's GST state code first (Setup > Legal entities)"],
  place_of_supply_required: [422, "Enter the buyer's state code (place of supply)"],
  hsn_required: [422, 'Every line of a GST invoice needs an HSN / SAC code'],
  bank_details_required: [422, 'An export invoice needs bank and SWIFT details (on the bank account or on the invoice)'],
  wallet_not_in_entity: [422, "The receiving wallet must be in one of this legal entity's bank accounts"],
  wallet_currency: [422, 'The receiving wallet is not in the currency of this invoice (GST and non-GST: INR, export: USD or AED, as chosen on the invoice)'],
  already_cancelled: [409, 'This invoice is already cancelled'],
  has_payments: [409, 'Remove the payments first, then cancel the invoice'],
  cancelled: [409, 'A cancelled invoice takes no payments'],
  date_outside_series: [422, 'The invoice date must stay in the same financial year as its number (April to March)'],
  contract_not_found: [404, 'That contract or project was not found in this group'],
  contract_month_incomplete: [422, 'Choose both the month and the year of the contract period, or neither'],
  number_taken:[409, 'That invoice number is already used by this legal entity'],
  has_payments_locked:[409, 'Payments are recorded on this invoice: its currency and receiving wallet cannot change'],
  total_below_paid: [422, 'The new total is less than what has already been received on this invoice'],
  overpayment: [422, 'That is more than what is still due on this invoice'],
  currency_required: [422, 'This holds wallets in more than one currency: choose a currency'],
};
const result = (res, r, status = 200) => {
  if (r.error) { const m = ERRORS[r.error] || [400, 'Bad request']; return fail(res, m[0], m[1]); }
  return ok(res, r, {}, status);
};

fs.mkdirSync(env.uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `wallet-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (ALLOWED_EXT.includes(path.extname(file.originalname).toLowerCase()) ? cb(null, true) : cb(new Error('Unsupported file type'))),
}).single('file');
const takeFile = (req, res, next) => upload(req, res, (err) => (err ? fail(res, 422, err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large' : 'That file type is not allowed') : next()));

/** Sends a wallet's entries as JSON, CSV or PDF. */
async function sendEntries(res, data, format) {
  if (!data) return fail(res, 404, 'Wallet not found');
  const name = `${data.wallet.name}`.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'wallet';
  if (format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'private, no-store' });
    return res.send(reports.entriesCsv(data));
  }
  if (format === 'pdf') {
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}.pdf"`, 'Cache-Control': 'private, no-store' });
    return res.send(await reports.entriesPdf(data));
  }
  return ok(res, data);
}

// ------------------------------------------------------------------------------------------------ group superadmin
const group = express.Router();
group.use(authenticate, authorizeGroupSuperadmin, require('../../lib/groupReportStart').clampGroupQuery);
const A = asyncHandler;
const gids = (req) => req.user.org_group_ids;

group.get('/position', A(async (req, res) => ok(res, await service.position(gids(req), v.positionQuery.parse(req.query)))));
group.get('/options', A(async (req, res) => ok(res, await service.options(gids(req)))));

group.get('/entities', A(async (req, res) => ok(res, await service.listEntities(gids(req)))));
group.post('/entities/seed-defaults', A(async (req, res) => ok(res, await service.seedDefaultEntities(gids(req), req.user.id), {}, 201)));
group.post('/entities', A(async (req, res) => result(res, await service.createEntity(gids(req), req.user.id, v.entityBody.parse(req.body)), 201)));
group.patch('/entities/:id', A(async (req, res) => result(res, await service.updateEntity(gids(req), req.user.id, req.params.id, v.entityBody.partial().parse(req.body)))));
group.delete('/entities/:id', A(async (req, res) => result(res, await service.removeEntity(gids(req), req.user.id, req.params.id))));

group.post('/accounts', A(async (req, res) => result(res, await service.createAccount(gids(req), req.user.id, v.accountBody.parse(req.body)), 201)));
group.patch('/accounts/:id', A(async (req, res) => result(res, await service.updateAccount(gids(req), req.user.id, req.params.id, v.accountUpdate.parse(req.body)))));
group.delete('/accounts/:id', A(async (req, res) => result(res, await service.removeAccount(gids(req), req.user.id, req.params.id))));
// a bank account's statement: the entries of every wallet mapped to it, date-wise
group.get('/accounts/:id/entries', A(async (req, res) => {
  const q = v.entriesQuery.parse(req.query);
  return sendEntries(res, await service.accountEntries(gids(req), req.params.id, q), q.format);
}));

// a statement for any scope: bank account, wallet, company or legal entity (JSON, CSV or PDF)
group.get('/statement', A(async (req, res) => {
  const q = v.statementQuery.parse(req.query);
  const r = await service.statement(gids(req), q);
  if (r.error) return r.error === 'not_found' ? fail(res, 404, 'Nothing found for that selection') : result(res, r);
  return sendEntries(res, r.data, q.format);
}));

group.post('/wallets', A(async (req, res) => result(res, await service.createWallet(gids(req), req.user.id, v.walletBody.parse(req.body)), 201)));
group.patch('/wallets/:id', A(async (req, res) => result(res, await service.updateWallet(gids(req), req.user.id, req.params.id, v.walletUpdate.parse(req.body)))));
group.delete('/wallets/:id', A(async (req, res) => result(res, await service.removeWallet(gids(req), req.user.id, req.params.id))));
group.get('/wallets/:id/entries', A(async (req, res) => {
  const q = v.entriesQuery.parse(req.query);
  return sendEntries(res, await service.walletEntries(gids(req), req.params.id, q), q.format);
}));
group.post('/wallets/:id/transactions', takeFile, A(async (req, res) => {
  const drop = () => { if (req.file) fs.rmSync(req.file.path, { force: true }); };
  let r;
  try {
    const body = v.txBody.parse(req.body);
    const attachment = req.file ? { url: `/uploads/${req.file.filename}`, name: path.basename(req.file.originalname).slice(0, 150) } : null;
    r = await service.createTransaction(gids(req), req.user.id, req.params.id, body, attachment);
  } catch (err) { drop(); throw err; }
  if (r.error) drop();
  return result(res, r, 201);
}));
group.patch('/transactions/:id', A(async (req, res) => result(res, await service.updateTransaction(gids(req), req.user.id, req.params.id, v.txUpdate.parse(req.body)))));
group.delete('/transactions/:id', A(async (req, res) => result(res, await service.removeTransaction(gids(req), req.user.id, req.params.id))));

group.post('/transfers', A(async (req, res) => result(res, await service.createTransfer(gids(req), req.user.id, v.transferBody.parse(req.body)), 201)));
group.patch('/transfers/:id', A(async (req, res) => result(res, await service.updateTransfer(gids(req), req.user.id, req.params.id, v.transferUpdate.parse(req.body)))));
group.delete('/transfers/:id', A(async (req, res) => result(res, await service.removeTransfer(gids(req), req.user.id, req.params.id))));

// every company's payments (payment popup / wallet tracking), INR value, bank charges and deductions
group.get('/payments', A(async (req, res) => {
  const q = v.paymentsReportQuery.parse(req.query);
  const orgs = await prisma.org.findMany({ where: { org_group_id: { in: gids(req) } }, select: { id: true } });
  const data = await require('../payments/payments.service').report(orgs.map((o) => o.id), q);
  if (q.format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="payments.csv"', 'Cache-Control': 'private, no-store' });
    return res.send(reports.paymentsCsv(data));
  }
  return ok(res, data);
}));

group.get('/receipts', A(async (req, res) => {
  const q = v.receiptsQuery.parse(req.query);
  const data = await service.receipts(gids(req), q);
  if (q.format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="receipts.csv"', 'Cache-Control': 'private, no-store' });
    return res.send(reports.receiptsCsv(data));
  }
  return ok(res, data);
}));

group.get('/reconciliations', A(async (req, res) => ok(res, await service.listReconciliations(gids(req), { bank_account_id: req.query.bank_account_id }))));
group.post('/reconciliations/preview', A(async (req, res) => result(res, await service.previewReconciliation(gids(req), v.reconciliationBody.parse(req.body)))));
group.post('/reconciliations', A(async (req, res) => result(res, await service.createReconciliation(gids(req), req.user.id, v.reconciliationBody.parse(req.body)), 201)));

// Go-live date: payments of records created on or after it must name the wallet they went through (Phase 2).
group.get('/settings', A(async (req, res) => ok(res, await hooks.getSetting(gids(req)[0]))));
group.put('/settings', A(async (req, res) => ok(res, await hooks.setGoLive(gids(req), req.user.id, v.settingsBody.parse(req.body).go_live_date))));

// Invoices issued by a legal entity (Phase 3).
group.get('/invoices', A(async (req, res) => ok(res, await invoices.list(gids(req), iv.listQuery.parse(req.query)))));
group.post('/invoices', A(async (req, res) => result(res, await invoices.create(gids(req), req.user.id, iv.invoiceBody.parse(req.body)), 201)));
group.get('/invoices/:id', A(async (req, res) => { const inv = await invoices.get(gids(req), req.params.id); return inv ? ok(res, inv) : fail(res, 404, 'Invoice not found'); }));
group.get('/invoices/:id/pdf', A(async (req, res) => {
  const inv = await invoices.get(gids(req), req.params.id);
  if (!inv) return fail(res, 404, 'Invoice not found');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${inv.number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`, 'Cache-Control': 'private, no-store' });
  return res.send(await invoicePdf.invoicePdf(inv));
}));
// Email the invoice PDF to the buyer. GET: their contacts, who is kept in CC, the exact text and earlier emails; POST: send one email.
const EMAIL_ERRORS = { not_found: [404, 'Invoice not found'], invoice_cancelled: [409, 'A cancelled invoice cannot be emailed'], bad_email: [422, 'One of the email addresses is not valid'], no_recipients: [422, 'Add who the email goes to'], too_many_recipients: [422, 'Send to 6 people at most'], too_many_cc: [422, 'Keep 10 people in CC at most'], pdf_too_large: [422, 'The invoice PDF is too large to email'], not_queued: [500, 'The email could not be queued'], too_many_invoices: [422, 'Email 10 invoices at most in one mail'], different_customers: [422, 'Pick invoices of one buyer from one company only: one email must not carry another buyer\'s invoice'], attachments_too_large: [422, 'These invoices are over 3 MB together. Send fewer in one email'] };
const emailed = (res, r) => (r.error ? fail(res, ...(EMAIL_ERRORS[r.error] || [400, 'Bad request'])) : ok(res, r));
const emailAddresses = z.array(z.string().trim().max(200));
const emailBody = z.object({ to: emailAddresses.min(1).max(10), cc: emailAddresses.max(15).optional(), subject: z.string().trim().max(200).optional(), message: z.string().trim().max(2000).optional(), signature: z.string().max(800).optional(), salutation: z.string().max(200).optional(), save_default: z.boolean().optional() });
const batchIds = z.array(z.string().uuid()).min(1).max(10);
group.get('/invoices-email', A(async (req, res) => emailed(res, await invoiceEmail.previewMany(gids(req), req.user, batchIds.parse(String(req.query.ids || '').split(',').filter(Boolean))))));
group.post('/invoices-email', A(async (req, res) => emailed(res, await invoiceEmail.sendMany(gids(req), req.user, emailBody.extend({ ids: batchIds, format: z.enum(['separate', 'single']).default('separate') }).parse(req.body || {})))));
group.get('/invoices/:id/email', A(async (req, res) => emailed(res, await invoiceEmail.preview(gids(req), req.user, req.params.id))));
group.post('/invoices/:id/email', A(async (req, res) => emailed(res, await invoiceEmail.send(gids(req), req.user, req.params.id, emailBody.parse(req.body || {})))));
group.post('/invoices/pdf', A(async (req, res) => {
  const ids = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(req.body).ids;
  const found = [];
  for (const id of ids) {
    const inv = await invoices.get(gids(req), id);
    if (inv) found.push(inv);
  }
  if (!found.length) return fail(res, 404, 'No invoices found');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="invoices.pdf"', 'Cache-Control': 'private, no-store' });
  return res.send(await invoicePdf.invoicesPdf(found));
}));
group.patch('/invoices/:id', A(async (req, res) => result(res, await invoices.update(gids(req), req.user.id, req.params.id, iv.invoiceBody.omit({ legal_entity_id: true }).parse(req.body)))));
group.patch('/invoices/:id/payments/:paymentId', A(async (req, res) => result(res, await invoices.updatePayment(gids(req), req.user.id, req.params.id, req.params.paymentId, iv.paymentBody.parse(req.body)))));
// Payment collection (due date, next follow-up date, chase notes) on a group invoice.
const followupsService = require('../billing/invoiceFollowups.service');
const followupResult = (res, r, status = 200) => (r.error ? fail(res, r.error === 'not_found' ? 404 : r.error === 'cancelled' ? 409 : 422, r.error === 'not_found' ? 'Invoice not found' : r.error === 'cancelled' ? 'A cancelled invoice cannot be changed' : 'Nothing to change') : ok(res, r.followup || (r.followups ? r : r.terms), {}, status));
group.patch('/invoices/:id/collection', A(async (req, res) => followupResult(res, await followupsService.setTerms('group_invoice', { groupIds: gids(req) }, req.params.id, followupsService.termsSchema.parse(req.body || {})))));
group.get('/invoices/:id/followups', A(async (req, res) => followupResult(res, await followupsService.list('group_invoice', { groupIds: gids(req) }, req.params.id))));
group.post('/invoices/:id/followups', A(async (req, res) => followupResult(res, await followupsService.add('group_invoice', { groupIds: gids(req) }, req.user, req.params.id, followupsService.followupSchema.parse(req.body || {})), 201)));
group.post('/invoices/:id/cancel', A(async (req, res) => result(res, await invoices.cancel(gids(req), req.user.id, req.params.id, iv.cancelBody.parse(req.body)))));
group.post('/invoices/:id/payments', A(async (req, res) => result(res, await invoices.addPayment(gids(req), req.user.id, req.params.id, iv.paymentBody.parse(req.body)), 201)));
group.delete('/invoices/:id/payments/:paymentId', A(async (req, res) => result(res, await invoices.removePayment(gids(req), req.user.id, req.params.id, req.params.paymentId))));

group.patch('/reconciliations/:id', A(async (req, res) => result(res, await service.updateReconciliation(gids(req), req.user.id, req.params.id, v.reconciliationUpdate.parse(req.body)))));
group.delete('/reconciliations/:id', A(async (req, res) => result(res, await service.removeReconciliation(gids(req), req.user.id, req.params.id))));
group.get('/setup', A(async (req, res) => ok(res, await service.setupLists(gids(req)))));

group.get('/audit', A(async (req, res) => ok(res, await service.listAudit(gids(req), v.auditQuery.parse(req.query)))));

// ------------------------------------------------------------------------------------------------ one workspace, read only
const company = express.Router();
company.use(authenticate, authorize('admin'));
company.get('/mine', A(async (req, res) => (req.user.org_id ? ok(res, await service.myWallets(req.user.org_id)) : fail(res, 403, 'Active organization membership required'))));
company.get('/mine/:id/entries', A(async (req, res) => {
  if (!req.user.org_id) return fail(res, 403, 'Active organization membership required');
  const q = v.entriesQuery.parse(req.query);
  return sendEntries(res, await service.myWalletEntries(req.user.org_id, req.params.id, q), q.format);
}));

module.exports = { group, company };
