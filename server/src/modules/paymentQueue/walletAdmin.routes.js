const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const platform = require('../platform/platform.service');
const wallet = require('./wallet.service');
const payments = require('./platformPayments.service');

// Payment wallets of all companies (/api/v1/platform-wallets): platform administrators only. They switch a company's wallet on and confirm
// the transfers companies report, after seeing them in the bank.
const router = express.Router();
router.use(authenticate, asyncHandler(async (req, res, next) => ((await platform.isPlatformAdmin(req.user)) ? next() : fail(res, 403, 'Platform administrators only'))));

const ERRORS = { not_found: [404, 'Not found'], own_reload: [403, 'Someone else has to confirm a transfer you reported'], already_decided: [409, 'This transfer has already been decided'], wallet_off: [409, 'Switch on the wallet first'], customer_wallets_off: [409, 'Customer wallets are switched off. Turn on "Customer wallets" on the Platform screen first'], no_price: [409, 'Set the subscription price first'], already_charged: [409, 'This month is already charged'], wallet_short: [409, 'The wallet does not have enough money for the subscription'] };
const send = (res, r) => (r.error ? fail(res, ...ERRORS[r.error]) : ok(res, r));
const uuid = z.string().uuid();
router.param('id', (req, res, next, v) => (uuid.safeParse(v).success ? next() : fail(res, ...ERRORS.not_found)));

router.get('/', asyncHandler(async (req, res) => ok(res, await wallet.platformOverview())));
// every company's approved payments, one bank file from our account, then the bank reference on each
const payError = (res, r) => {
  if (r.error === 'cannot_export') return res.status(422).json({ success: false, error: { message: 'Some payments cannot go in the bank file', problems: r.problems } });
  const known = { nothing_selected: [422, 'Choose at least one approved payment'], not_found: [404, 'Not found'], not_payable: [409, 'Only an approved payment can be marked paid'], already_paid: [409, 'This is already paid'], not_approved: [409, 'The source record is not approved any more'], wallet_short: [409, 'The wallet does not have enough money for this payment'] };
  return fail(res, ...(known[r.error] || [409, 'Could not do this. Open the payment in that company to see why']));
};
const sendFile = (res, file) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${file.batch_ref}.csv"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  return res.send(Buffer.from(file.buffer));
};
router.get('/payments', asyncHandler(async (req, res) => ok(res, await payments.list())));
router.put('/pay-account', asyncHandler(async (req, res) => {
  const { account_number: account } = z.object({ account_number: z.string().trim().regex(/^\d{6,20}$/, 'Enter the account number, digits only') }).parse(req.body || {});
  return ok(res, await payments.setAccount(req.user, account));
}));
router.post('/payments/export', asyncHandler(async (req, res) => {
  const { ids } = z.object({ ids: z.array(uuid).min(1).max(500) }).parse(req.body || {});
  const r = await payments.exportBatch(req.user, ids);
  return r.error ? payError(res, r) : sendFile(res, r);
}));
router.get('/payments/batches/:ref/file', asyncHandler(async (req, res) => {
  const r = await payments.batchFile(req.params.ref);
  return r.error ? payError(res, r) : sendFile(res, r);
}));
router.post('/payments/:id/paid', asyncHandler(async (req, res) => {
  const body = z.object({ utr: z.string().trim().min(4, 'Enter the bank reference (UTR)').max(60), paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body || {});
  const r = await payments.markPaid(req.user, req.params.id, body);
  return r.error ? payError(res, r) : ok(res, r.request);
}));
router.get('/reloads/:id/receipt', asyncHandler(async (req, res) => {
  const file = await wallet.receipt(req.params.id, null);
  if (!file) return fail(res, 404, 'No receipt was attached');
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Disposition', `inline; filename="${String(file.name).replace(/[^A-Za-z0-9._ -]/g, '_')}"`);
  return res.send(file.buffer);
}));
router.put('/companies/:id', asyncHandler(async (req, res) => {
  const body = z.object({ enabled: z.boolean(), note: z.string().trim().max(500).optional() }).parse(req.body || {});
  return send(res, await wallet.platformSet(req.params.id, req.user, body));
}));
router.put('/companies/:id/subscription', asyncHandler(async (req, res) => {
  const body = z.object({ basis: z.enum(['per_employee', 'fixed']), rate: z.number().min(0).max(9999999).nullable() }).parse(req.body || {});
  return send(res, await wallet.setSubscription(req.params.id, req.user, body));
}));
router.post('/companies/:id/charge', asyncHandler(async (req, res) => send(res, await wallet.chargeSubscription(req.params.id, req.user))));
router.post('/reloads/:id/confirm', asyncHandler(async (req, res) => send(res, await wallet.platformDecide(req.user, req.params.id, { confirm: true }))));
router.post('/reloads/:id/reject', asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(300) }).parse(req.body || {});
  return send(res, await wallet.platformDecide(req.user, req.params.id, { confirm: false, reason }));
}));

module.exports = router;
