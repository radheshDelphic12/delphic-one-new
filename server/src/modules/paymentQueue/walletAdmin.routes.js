const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const platform = require('../platform/platform.service');
const wallet = require('./wallet.service');

// Payment wallets of all companies (/api/v1/platform-wallets): platform administrators only. They switch a company's wallet on and confirm
// the transfers companies report, after seeing them in the bank.
const router = express.Router();
router.use(authenticate, asyncHandler(async (req, res, next) => ((await platform.isPlatformAdmin(req.user)) ? next() : fail(res, 403, 'Platform administrators only'))));

const ERRORS = { not_found: [404, 'Not found'], own_reload: [403, 'Someone else has to confirm a transfer you reported'], already_decided: [409, 'This transfer has already been decided'], wallet_off: [409, 'Switch on the wallet first'], no_price: [409, 'Set the subscription price first'], already_charged: [409, 'This month is already charged'], wallet_short: [409, 'The wallet does not have enough money for the subscription'] };
const send = (res, r) => (r.error ? fail(res, ...ERRORS[r.error]) : ok(res, r));
const uuid = z.string().uuid();
router.param('id', (req, res, next, v) => (uuid.safeParse(v).success ? next() : fail(res, ...ERRORS.not_found)));

router.get('/', asyncHandler(async (req, res) => ok(res, await wallet.platformOverview())));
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
