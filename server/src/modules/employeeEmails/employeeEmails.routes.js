const express = require('express');
const { z } = require('zod');
const { can } = require('../../lib/permissions');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./employeeEmails.service');
const { emailList } = require('../../lib/personalEmail');

const router = express.Router();
router.use(authenticate, requireOrgMembership, can('people.update', 'admin'));

const kind = z.enum(service.KINDS);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const subject = z.string().trim().min(3).max(200);
const body = z.string().trim().min(10).max(6000);
const email = z.string().trim().email().max(200);

const templateSchema = z.object({ subject, body });
const settingsSchema = z.object({ fnf_days_after_lwd: z.coerce.number().int().min(0).max(180) });
const draftSchema = z.object({ org_membership_id: z.string().uuid(), kind, fnf_date: date.optional() });
const sendSchema = z.object({ org_membership_id: z.string().uuid(), kind, to_email: emailList, cc_email: z.union([email, z.literal('')]).optional(), subject, body, fnf_date: date.nullable().optional() });

const ERRORS = {
  not_found: [404, 'Employee not found'],
  exited: [422, 'This person has already left, so there is no welcome email to send'],
  not_leaving: [422, 'This email is for someone serving notice or already exited. Set the last working day first'],
  unfilled: [422, 'The email still has a {{placeholder}} in it. Fill in the missing detail before sending'],
  not_queued: [500, 'The email could not be queued'],
};
const send = (res, result, pick = (r) => r) => {
  if (!result.error) return ok(res, pick(result));
  if (result.error === 'unknown_placeholder') return fail(res, 422, `Unknown placeholder: ${result.detail.map((d) => `{{${d}}}`).join(', ')}`);
  const [code, message] = ERRORS[result.error] || [422, 'Unexpected error'];
  return fail(res, code, message);
};

router.get('/templates', asyncHandler(async (req, res) => ok(res, await service.templates(req.user.org_id))));
router.put('/templates/:kind', asyncHandler(async (req, res) => send(res, await service.saveTemplate(req.user.org_id, req.user.id, kind.parse(req.params.kind), templateSchema.parse(req.body)))));
router.delete('/templates/:kind', asyncHandler(async (req, res) => send(res, await service.resetTemplate(req.user.org_id, kind.parse(req.params.kind)))));
router.put('/settings', asyncHandler(async (req, res) => ok(res, await service.saveSettings(req.user.org_id, settingsSchema.parse(req.body)))));
router.get('/people', asyncHandler(async (req, res) => ok(res, await service.people(req.user.org_id))));
router.post('/draft', asyncHandler(async (req, res) => send(res, await service.draft(req.user.org_id, req.user, draftSchema.parse(req.body)), (r) => r.draft)));
router.post('/preview', asyncHandler(async (req, res) => ok(res, service.preview(templateSchema.parse(req.body)))));
router.post('/send', asyncHandler(async (req, res) => send(res, await service.send(req.user.org_id, req.user, sendSchema.parse(req.body)))));

module.exports = router;
