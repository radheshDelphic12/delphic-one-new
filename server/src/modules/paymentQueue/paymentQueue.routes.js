const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./paymentQueue.service');
const wallet = require('./wallet.service');
const bankTemplate = require('./bankTemplate');
const paymentsService = require('../payments/payments.service');
const cashHooks = require('../cashPosition/cash.hooks');

// Payment queue (Business wallet & payments). Admins run it. Named approvers who are not admins can see it and approve or reject.
const router = express.Router();
router.use(authenticate, requireOrgMembership);
const admin = authorize('admin');
const viewer = asyncHandler(async (req, res, next) => ((await service.roleOf(req.user.org_id, req.user)).can_view ? next() : fail(res, 403, "You don't have access to payments")));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const ERRORS = {
  not_found: [404, 'Payment not found'],
  not_pending: [409, 'This payment is no longer waiting for approval'],
  maker_is_checker: [403, 'The person who queued a payment cannot approve it. Another approver has to'],
  not_approver: [403, 'You are not a payment approver for this company'],
  not_final_approver: [403, 'This payment is waiting for the management approval, and you are not named for it'],
  cannot_change: [409, 'A paid or closed payment cannot be changed'],
  bad_approver: [422, 'Choose people who work in this company'],
  too_few_approvers: [422, 'Name at least as many approvers as the highest level needs, or name none so that any admin can approve'],
  final_needs_people: [422, 'Name who gives the management approval, or clear the amount'],
  wallet_short: [409, 'The wallet does not have enough money for this payment. Add money to the wallet first'],
  wallet_off: [409, 'The wallet is not switched on for this company'],
  reference_used: [409, 'This bank reference has already been reported'],
  bad_template: [422, 'Upload the bank template as an Excel (.xlsx) or CSV file with its column headings'],
  no_template: [404, 'Upload a template first'],
  template_needs_columns: [422, 'Choose at least the columns for beneficiary name, account number and amount'],
  already_decided: [409, 'You have already decided on this payment'],
  cannot_cancel: [409, 'A paid or closed payment cannot be cancelled'],
  paid_by_platform: [409, 'Delphic One makes these payments from your wallet'],
  bad_receipt: [422, 'Attach the receipt as a PDF, PNG or JPG'],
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

router.get('/me', asyncHandler(async (req, res) => ok(res, await service.roleOf(req.user.org_id, req.user))));

router.get('/eligible', admin, asyncHandler(async (req, res) => ok(res, await service.eligible(req.user.org_id, z.object({ month: z.string().optional() }).parse(req.query).month))));

router.post('/requests/sync', admin, asyncHandler(async (req, res) => ok(res, await service.syncDue(req.user.org_id))));
router.get('/due-unqueued', admin, asyncHandler(async (req, res) => ok(res, await service.dueUnqueued(req.user.org_id))));

router.post('/requests', admin, asyncHandler(async (req, res) => {
  const { items, due_date: dueDate } = z.object({ items: z.array(itemSchema).min(1).max(300), due_date: day.optional() }).parse(req.body || {});
  return created(res, await service.enqueue(req.user.org_id, req.user, items, dueDate));
}));

router.get('/requests', viewer, asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id, z.object({ status: z.enum(['open', 'due', 'all', 'pending_approval', 'pending_final', 'approved', 'exported', 'paid', 'rejected', 'cancelled']).optional() }).parse(req.query), req.user))));

router.post('/requests/manual', admin, asyncHandler(async (req, res) => {
  const body = z.object({
    payee_name: z.string().trim().min(2, 'Enter who is paid').max(150), amount: z.number().positive().max(9999999999999), narration: z.string().trim().min(3, 'Say what it is for').max(300),
    due_date: day.optional(), payee_email: z.string().trim().email('Enter a valid email').max(200).optional().or(z.literal('')),
    payee_bank_name: z.string().trim().max(80).optional(), payee_account_number: z.string().trim().max(40).optional(), payee_ifsc: z.string().trim().max(15).optional(),
  }).parse(req.body || {});
  return created(res, (await service.addManual(req.user.org_id, req.user, body)).request);
}));

router.get('/wallet', viewer, asyncHandler(async (req, res) => ok(res, await wallet.view(req.user.org_id))));
const receiptUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 900 * 1024, files: 1 } });
router.post('/wallet/reloads', admin, (req, res, next) => receiptUpload.single('receipt')(req, res, (err) => (err ? fail(res, 422, 'The receipt must be under 900 KB') : next())), asyncHandler(async (req, res) => {
  const body = z.object({ amount: z.coerce.number().positive().max(9999999999999), reference: z.string().trim().min(4, 'Enter the bank reference (UTR)').max(60), paid_on: day.optional(), note: z.string().trim().max(300).optional() }).parse(req.body || {});
  const r = await wallet.reportReload(req.user.org_id, req.user, body, req.file);
  return r.error ? failFor(res, r.error) : created(res, r.entry);
}));
router.get('/wallet/reloads/:id/receipt', admin, asyncHandler(async (req, res) => {
  const file = await wallet.receipt(z.string().uuid().parse(req.params.id), req.user.org_id);
  if (!file) return fail(res, 404, 'No receipt was attached');
  res.setHeader('Content-Type', file.type);
  res.setHeader('Content-Disposition', `inline; filename="${String(file.name).replace(/[^A-Za-z0-9._ -]/g, '_')}"`);
  return res.send(file.buffer);
}));

router.patch('/requests/:id/due', admin, asyncHandler(async (req, res) => {
  const body = z.object({ due_date: day }).parse(req.body || {});
  const r = await service.setDueDate(req.user.org_id, req.user, req.params.id, body.due_date);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.get('/approvers', admin, asyncHandler(async (req, res) => ok(res, { ...(await service.getApprovers(req.user.org_id)), people: await service.approverPeople(req.user.org_id) })));
router.put('/approvers', admin, asyncHandler(async (req, res) => {
  const body = z.object({ approvers: z.array(z.string().uuid()).max(50), final: z.array(z.string().uuid()).max(20), management_above: z.number().min(0).max(9999999999999).nullable() }).parse(req.body || {});
  const r = await service.setApprovers(req.user.org_id, req.user, body);
  return r.error ? failFor(res, r.error) : ok(res, r);
}));

router.post('/requests/:id/approve', viewer, asyncHandler(async (req, res) => {
  const body = z.object({ comment: z.string().trim().max(500).optional() }).parse(req.body || {});
  const r = await service.decide(req.user.org_id, req.user, req.params.id, { decision: 'approve', comment: body.comment });
  if (r.error === 'wallet_short') return fail(res, 409, `The wallet is short by INR ${r.short.toLocaleString('en-IN')}. Add money to the wallet, then approve`);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/reject', viewer, asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).parse(req.body || {});
  const r = await service.decide(req.user.org_id, req.user, req.params.id, { decision: 'reject', comment: body.reason });
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/cancel', admin, asyncHandler(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).parse(req.body || {});
  const r = await service.cancel(req.user.org_id, req.user, req.params.id, body.reason);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

router.post('/requests/:id/paid', admin, asyncHandler(async (req, res) => {
  const body = z.object({
    utr: z.string().trim().min(4, 'Enter the bank reference (UTR)').max(60),
    paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
    wallet_payment: cashHooks.walletPaymentSchema.optional(),
  }).parse(req.body || {});
  const r = await service.markPaid(req.user.org_id, req.user, req.params.id, body);
  return r.error ? failFor(res, r.error) : ok(res, r.request);
}));

const sendFile = (res, file) => {
  res.setHeader('Content-Type', file.ext === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file.batch_ref}.${file.ext}"`);
  res.setHeader('X-Batch-Ref', file.batch_ref);
  res.setHeader('Access-Control-Expose-Headers', 'X-Batch-Ref, Content-Disposition');
  return res.send(Buffer.from(file.buffer));
};

router.post('/export', admin, asyncHandler(async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body || {});
  const r = await service.exportBatch(req.user.org_id, req.user, ids);
  if (r.error === 'cannot_export') return res.status(422).json({ success: false, error: { message: 'Some payments cannot go in the bank file', problems: r.problems } });
  return r.error ? failFor(res, r.error) : sendFile(res, r);
}));

router.get('/batches/:ref/file', admin, asyncHandler(async (req, res) => {
  const r = await service.batchFile(req.user.org_id, req.params.ref);
  return r.error ? failFor(res, r.error) : sendFile(res, r);
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 900 * 1024, files: 1 } });
const sendTemplate = (res, r) => (r.error ? failFor(res, r.error) : ok(res, r));
router.get('/template', admin, asyncHandler(async (req, res) => ok(res, await bankTemplate.view(req.user.org_id))));
router.post('/template', admin, (req, res, next) => upload.single('file')(req, res, (err) => (err ? fail(res, 422, 'The template file must be under 900 KB') : next())), asyncHandler(async (req, res) => (req.file ? sendTemplate(res, await bankTemplate.save(req.user.org_id, req.user, req.file)) : failFor(res, 'bad_template'))));
router.put('/template', admin, asyncHandler(async (req, res) => {
  const { map } = z.object({ map: z.array(z.object({ field: z.string().max(30), value: z.string().max(120).optional() })).max(200) }).parse(req.body || {});
  return sendTemplate(res, await bankTemplate.setMap(req.user.org_id, req.user, map));
}));
router.delete('/template', admin, asyncHandler(async (req, res) => ok(res, await bankTemplate.remove(req.user.org_id, req.user))));

router.get('/tiers', admin, asyncHandler(async (req, res) => ok(res, await service.getTiers(req.user.org_id))));
router.put('/tiers', admin, asyncHandler(async (req, res) => {
  const { tiers } = z.object({
    tiers: z.array(z.object({ up_to: z.number().positive().max(9999999999999).nullable(), approvals_required: z.number().int().min(1).max(5) })).min(1).max(6),
  }).parse(req.body || {});
  const r = await service.setTiers(req.user.org_id, tiers);
  return r.error ? failFor(res, r.error) : ok(res, r);
}));

router.get('/settings', admin, asyncHandler(async (req, res) => ok(res, await service.getSettings(req.user.org_id))));
router.put('/settings', admin, asyncHandler(async (req, res) => {
  const body = z.object({
    bank_name: z.string().trim().min(2).max(80),
    account_name: z.string().trim().max(120).optional().or(z.literal('')),
    account_number: z.string().trim().max(40).optional().or(z.literal('')),
    ifsc: z.string().trim().max(15).optional().or(z.literal('')),
    auto_due: z.boolean().optional(), salary_due_day: z.number().int().min(1).max(28).optional(),
  }).parse(req.body || {});
  return ok(res, await service.setSettings(req.user.org_id, req.user, body));
}));

module.exports = router;
