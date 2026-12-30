const express = require('express');
const { z } = require('zod');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./paymentQueue.service');
const paymentsService = require('../payments/payments.service');
const cashHooks = require('../cashPosition/cash.hooks');

// Payment queue (Business wallet & payments, phase 1). Admin only; who may approve, and how many approvers a payment needs, is decided here.
const router = express.Router();
router.use(authenticate, requireOrgMembership, authorize('admin'));

const ERRORS = {
  not_found: [404, 'Payment not found'],
  not_pending: [409, 'This payment is no longer waiting for approval'],
  maker_is_checker: [403, 'The person who queued a payment cannot approve it. Another admin has to'],
  already_decided: [409, 'You have already decided on this payment'],
  cannot_cancel: [409, 'A paid or closed payment cannot be cancelled'],
  nothing_selected: [422, 'Choose at least one approved payment'],
  not_payable: [409, 'Only an approved payment can be marked paid'],
  tiers_need_open_top: [422, 'Exactly one level must have no upper limit (the highest level)'],
  tiers_duplicate: [422, 'Two levels have the same limit'],
  ...paymentsService.PAYMENT_ERRORS,
  not_approved: [409, 'The source record is not approved any more'],
  already_paid: [409, 'The source record is already paid'],
  paid_on_required: [422, 'Enter the payment date'],
  future_paid_on: [422, 'The payment date cannot be in the future'],
  membership_not_found: [404, 'Employee not found'],
  ...cashHooks.HOOK_ERRORS,
};
const failFor = (res, code) => { const m = ERRORS[code] || [400, 'Could not complete this']; return fail(res, m[0], m[1]); };

const itemSchema = z.object({ kind: z.enum(service.KINDS), key: z.string().trim().min(1).max(100) });

router.get('/eligible', asyncHandler(async (req, res) => ok(res, await service.eligible(req.user.org_id, z.object({ month: z.string().optional() }).parse(req.query).month))));

router.post('/requests', asyncHandler(async (req, res) => {
  const { items } = z.object({ items: z.array(itemSchema).min(1).max(300) }).parse(req.body || {});
  return created(res, await service.enqueue(req.user.org_id, req.user, items));
}));

router.get('/requests', asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id, z.object({ status: z.string().optional() }).parse(req.query)))));

router.post('/requests/:id/approve', asyncHandler(async (req, res) => {
  const body = z.object({ comment: z.string().trim().max(500).optional() }).parse(req.body || {});
  const r = await service.decide(req.user.org_id, req.user, req.params.id, { decision: 'approve', comment: body.comment });
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/reject', asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).parse(req.body || {});
  const r = await service.decide(req.user.org_id, req.user, req.params.id, { decision: 'reject', comment: body.reason });
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/cancel', asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).parse(req.body || {});
  const r = await service.cancel(req.user.org_id, req.user, req.params.id, body.reason);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/paid', asyncHandler(async (req, res) => {
  const body = z.object({
    utr: z.string().trim().min(4, 'Enter the bank reference (UTR)').max(60),
    paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
    wallet_payment: cashHooks.walletPaymentSchema.optional(),
  }).parse(req.body || {});
  const r = await service.markPaid(req.user.org_id, req.user, req.params.id, body);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

const sendFile = (res, file) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file.batch_ref}.xlsx"`);
  res.setHeader('X-Batch-Ref', file.batch_ref);
  res.setHeader('Access-Control-Expose-Headers', 'X-Batch-Ref, Content-Disposition');
  return res.send(Buffer.from(file.buffer));
};

router.post('/export', asyncHandler(async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body || {});
  const r = await service.exportBatch(req.user.org_id, req.user, ids);
  if (r.error === 'cannot_export') return res.status(422).json({ success: false, error: { message: 'Some payments cannot go in the bank file', problems: r.problems } });
  return r.error ? failFor(res, r.error) : sendFile(res, r);
}));

router.get('/batches/:ref/file', asyncHandler(async (req, res) => {
  const r = await service.batchFile(req.user.org_id, req.params.ref);
  return r.error ? failFor(res, r.error) : sendFile(res, r);
}));

router.get('/tiers', asyncHandler(async (req, res) => ok(res, await service.getTiers(req.user.org_id))));
router.put('/tiers', asyncHandler(async (req, res) => {
  const { tiers } = z.object({
    tiers: z.array(z.object({ up_to: z.number().positive().max(9999999999999).nullable(), approvals_required: z.number().int().min(1).max(5) })).min(1).max(6),
  }).parse(req.body || {});
  const r = await service.setTiers(req.user.org_id, tiers);
  return r.error ? failFor(res, r.error) : ok(res, r);
}));

router.get('/settings', asyncHandler(async (req, res) => ok(res, await service.getSettings(req.user.org_id))));
router.put('/settings', asyncHandler(async (req, res) => {
  const body = z.object({
    bank_name: z.string().trim().min(2).max(80),
    account_name: z.string().trim().max(120).optional().or(z.literal('')),
    account_number: z.string().trim().max(40).optional().or(z.literal('')),
    ifsc: z.string().trim().max(15).optional().or(z.literal('')),
  }).parse(req.body || {});
  return ok(res, await service.setSettings(req.user.org_id, req.user, body));
}));

module.exports = router;
