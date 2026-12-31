const fs = require('fs');
const express = require('express');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { can, canAny } = require('../../lib/permissions');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const prisma = require('../../config/db');
const service = require('./letters.service');
const letterSend = require('./letterSend.service');
const { letterPdf, logoFor } = require('./letters.pdf');

// HR letters. Which permission each route needs is in lib/access/routeRules.js (letters.view / letters.create / letters.manage).
const router = express.Router();
router.use(authenticate, requireOrgMembership);

// In a company on the permission model the central route table decides; in a company still on the old roles these guards do (admin only).
const mayRead = canAny(['letters.view', 'letters.create'], 'admin');
const mayIssue = can('letters.create', 'admin');
const mayManage = can('letters.manage', 'admin');

const ERRORS = {
  not_found: [404, 'Not found'],
  template_not_found: [404, 'That template was not found'],
  template_inactive: [409, 'That template is switched off'],
  office_not_found: [404, 'That office is not part of this company'],
  recipient_required: [422, 'Choose who the letter is for'],
  recipient_not_found: [404, 'That person or vendor is not part of this company'],
  already_cancelled: [409, 'This letter is already cancelled'],
  letter_cancelled: [409, 'This letter is cancelled; issue a new one'],
  already_signed: [409, 'This letter is already signed or sent, so it cannot be edited. Cancel it and issue a new one'],
  empty_letter: [422, 'The letter text is empty'],
  already_waiting: [409, 'This letter is already waiting for a signature'],
  signer_not_found: [404, 'That signatory is not part of this company'],
  signer_has_no_signature: [422, 'The signatory has not saved a signature yet (Documents > Sign documents > My signature)'],
  no_stamp: [422, 'No company stamp is uploaded yet (Documents > Sign documents)'],
  signed_by_both: [409, 'This letter is already signed by both parties. Download it with PDF'],
  nothing_to_resend: [409, 'There is no signed copy of this letter to send. Use Sign & send to have it signed again'],
  mail_not_queued: [500, 'The email could not be queued. Try again'],
};
const problem = (res, r) => {
  if (r.error === 'missing_fields') return fail(res, 422, `Fill these first: ${r.missing.join(', ')}`, { missing: r.missing });
  if (r.error === 'bad_serial_format') return fail(res, 422, r.message);
  if (r.error === 'not_named_signatory') return fail(res, 422, `This letter names ${r.name} as the signatory, so only ${r.name} can sign it`);
  if (r.error === 'bad_email') return fail(res, 422, `"${r.email}" is not a valid email address`);
  const [status, message] = ERRORS[r.error] || [400, 'Bad request'];
  return fail(res, status, message);
};
const uuid = z.string().uuid();
const dayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const listQuery = z.object({
  kind: z.string().max(40).optional(),
  status: z.enum(['issued', 'cancelled']).optional(),
  org_membership_id: uuid.optional(),
  account_id: uuid.optional(),
  q: z.string().max(100).optional(),
  from: dayStr.optional(),
  to: dayStr.optional(),
});

// ---- templates (letters.manage to change) ------------------------------------------------------------------------------
router.get('/fields', mayRead, asyncHandler(async (req, res) => ok(res, await service.fieldCatalog(req.user.org_id))));
router.get('/templates', mayRead, asyncHandler(async (req, res) => ok(res, await service.listTemplates(req.user.org_id, { includeInactive: req.query.all === '1' }))));
router.post('/templates', mayManage, asyncHandler(async (req, res) => {
  const r = await service.createTemplate(req.user.org_id, req.user, service.templateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.template);
}));
// blanks (________) of a form turned into {{fields}}: one text (editor button, nothing saved) or all the company's templates
router.post('/templates/blanks', mayManage, asyncHandler(async (req, res) => ok(res, await service.blanksPreview(req.user.org_id, z.object({ body: z.string().max(2000000), custom_fields: z.array(z.object({ key: z.string(), label: z.string(), hint: z.string().nullable().optional() })).optional() }).parse(req.body || {})))));
router.post('/templates/convert-blanks', mayManage, asyncHandler(async (req, res) => ok(res, await service.convertBlanks(req.user.org_id, req.user, z.object({ apply: z.boolean().optional(), ids: z.array(uuid).max(200).optional() }).parse(req.body || {})))));
router.patch('/templates/:id', mayManage, asyncHandler(async (req, res) => {
  const r = await service.updateTemplate(req.user.org_id, uuid.parse(req.params.id), service.templateUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.template);
}));
router.delete('/templates/:id', mayManage, asyncHandler(async (req, res) => {
  const r = await service.removeTemplate(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

// ---- issuing (letters.create) and reading (letters.view) ---------------------------------------------------------------
router.get('/recipients', mayIssue, asyncHandler(async (req, res) => ok(res, await service.searchRecipients(req.user.org_id, { type: ['vendor', 'candidate'].includes(req.query.type) ? req.query.type : 'employee', q: req.query.q }))));
router.post('/preview', mayIssue, asyncHandler(async (req, res) => {
  const r = await service.preview(req.user.org_id, service.letterInputSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.preview);
}));
router.post('/', mayIssue, asyncHandler(async (req, res) => {
  const r = await service.issue(req.user.org_id, req.user, service.letterInputSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.letter);
}));
router.get('/', mayRead, asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id, listQuery.parse(req.query)))));
router.get('/:id', mayRead, asyncHandler(async (req, res) => {
  const r = await service.get(req.user.org_id, uuid.parse(req.params.id));
  return r ? ok(res, r.letter) : problem(res, { error: 'not_found' });
}));
router.get('/:id/pdf', mayRead, asyncHandler(async (req, res) => {
  const r = await service.get(req.user.org_id, uuid.parse(req.params.id));
  if (!r) return problem(res, { error: 'not_found' });
  const org = await prisma.org.findUnique({ where: { id: req.user.org_id }, select: { name: true, logo_url: true, is_master_workspace: true } });
  // once both parties have signed, "PDF" is that signed copy (a cancelled letter shows its CANCELLED stamp instead)
  const both = r.raw.status === 'issued' ? await letterSend.signedByBoth(req.user.org_id, r.raw.id) : null;
  const pdf = both?.signed_path && fs.existsSync(both.signed_path) ? fs.readFileSync(both.signed_path) : await letterPdf(r.raw, { companyName: org?.name || '', logo: logoFor(org) });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${r.raw.serial_number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`, 'Cache-Control': 'private, no-store' });
  return res.send(pdf);
}));
// "Sign & send": the signed letter is emailed to the person it is for (see letterSend.service.js)
// Correcting an issued letter that nobody has signed or received yet.
router.get('/:id/edit', mayIssue, asyncHandler(async (req, res) => {
  const r = await service.editForm(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r.form);
}));
router.post('/:id/preview', mayIssue, asyncHandler(async (req, res) => {
  const r = await service.previewEdit(req.user.org_id, uuid.parse(req.params.id), service.letterInputSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.preview);
}));
router.patch('/:id', mayIssue, asyncHandler(async (req, res) => {
  const { body, subject } = z.object({ body: z.string().max(2000000).optional(), subject: z.string().max(200).optional() }).parse(req.body || {});
  const r = await service.update(req.user.org_id, req.user, uuid.parse(req.params.id), service.letterInputSchema.parse(req.body || {}), { body, subject });
  return r.error ? problem(res, r) : ok(res, r.letter);
}));
router.get('/:id/send', mayIssue, asyncHandler(async (req, res) => {
  const r = await letterSend.preview(req.user.org_id, req.user, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.post('/:id/send', mayIssue, asyncHandler(async (req, res) => {
  const r = await letterSend.send(req.user.org_id, req.user, uuid.parse(req.params.id), letterSend.sendSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.post('/:id/resend-sign-link', mayIssue, asyncHandler(async (req, res) => {
  const body = z.object({ to: z.array(z.string().trim().toLowerCase().max(200)).max(5).optional(), cc: z.array(z.string().trim().toLowerCase().max(200)).max(10).optional() }).parse(req.body || {});
  const r = await letterSend.resend(req.user.org_id, req.user, uuid.parse(req.params.id), body);
  return r.error ? problem(res, r) : ok(res, r);
}));
router.post('/:id/cancel', mayIssue, asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Write why it is cancelled').max(300) }).parse(req.body || {});
  const r = await service.cancel(req.user.org_id, req.user, uuid.parse(req.params.id), reason);
  return r.error ? problem(res, r) : ok(res, r.letter);
}));
router.delete('/:id', mayIssue, asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Write why it is deleted').max(300) }).parse(req.body || {});
  const r = await service.remove(req.user.org_id, req.user, uuid.parse(req.params.id), reason);
  return r.error ? problem(res, r) : ok(res, r);
}));

module.exports = router;
