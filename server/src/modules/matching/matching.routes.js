const express = require('express');
const { z } = require('zod');
const prisma = require('../../config/db');
const { authenticate, authorize } = require('../../middleware/auth');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const asyncHandler = require('../../utils/asyncHandler');
const { ok, fail } = require('../../utils/response');
const { catalog } = require('../../lib/skills');
const service = require('./matching.service');

const router = express.Router();
router.use(authenticate, requireProductWorkspace);

const idParam = z.string().uuid();
const markSchema = z.object({
  kind: z.enum(service.KINDS),
  target_id: z.string().uuid(),
  status: z.enum(service.STATUSES),
  note: z.string().trim().max(500).optional().nullable(),
});
const clearSchema = z.object({ kind: z.enum(service.KINDS), target_id: z.string().uuid() });

/** A recruiter works only on the requirements they are assigned to (the same rule as the requirement page itself). */
async function visible(req, requirementId) {
  const requirement = await service.requirementAccess(requirementId);
  if (!requirement) return { error: 'not_found' };
  if (req.user.role === 'recruiter' && !requirement.assignments.some((a) => a.user_id === req.user.id)) return { error: 'forbidden' };
  return { ok: true };
}
/**
 * Does this person see only their own profiles? Decided from who they are, not from the role of this one request: on a company with
 * permissions the access check may hand a recruiter another plain role for a route.
 */
async function ownProfilesOnly(user) {
  const fullAdmin = user.access?.mode === 'permissions' ? user.access.level !== 'employee' : user.role === 'admin';
  if (fullAdmin) return false;
  if (user.role === 'recruiter') return true;
  const [person, membership] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { role: true } }),
    user.org_membership_id ? prisma.orgMembership.findUnique({ where: { id: user.org_membership_id }, select: { role: true } }) : null,
  ]);
  return person?.role === 'recruiter' || membership?.role === 'recruiter';
}
const refuse = (res, error) => (error === 'forbidden' ? fail(res, 403, 'You do not own this record') : fail(res, 404, 'Not found'));

// The standard list of tech stacks (names, categories, other spellings) for the dropdowns.
router.get('/skills', asyncHandler(async (req, res) => ok(res, catalog())));

// Admin: rewrite every vendor's tech stack in the standard names. apply=false (default) only shows what would change.
router.post('/standardise-vendor-tech', authorize('admin'), asyncHandler(async (req, res) => {
  const { apply } = z.object({ apply: z.boolean().optional() }).parse(req.body || {});
  return ok(res, await service.standardiseVendorTechStacks({ apply: Boolean(apply) }));
}));

// Suggested profiles and vendors for a requirement, best match first.
router.get('/requirements/:id', asyncHandler(async (req, res) => {
  const id = idParam.parse(req.params.id);
  const gate = await visible(req, id);
  if (gate.error) return refuse(res, gate.error);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const q = String(req.query.q || '').trim().slice(0, 120);
  const result = await service.suggestionsFor(id, { includeMarked: req.query.include_marked === 'true', limit, viewer: { id: req.user.id, mine: await ownProfilesOnly(req.user) }, q });
  const { requirement_row: _row, ...body } = result;
  return ok(res, body);
}));

// Checked / skipped / ignored: takes the suggestion out of the list (it stays under "Show marked").
router.put('/requirements/:id/marks', asyncHandler(async (req, res) => {
  const id = idParam.parse(req.params.id);
  const gate = await visible(req, id);
  if (gate.error) return refuse(res, gate.error);
  const body = markSchema.parse(req.body);
  const result = await service.setMark({ orgId: req.user.org_id, userId: req.user.id, requirementId: id, kind: body.kind, targetId: body.target_id, status: body.status, note: body.note });
  if (result.error) return fail(res, 404, 'That profile or vendor no longer exists');
  return ok(res, { status: result.mark.status });
}));

// Take a mark back: the suggestion shows again.
router.delete('/requirements/:id/marks', asyncHandler(async (req, res) => {
  const id = idParam.parse(req.params.id);
  const gate = await visible(req, id);
  if (gate.error) return refuse(res, gate.error);
  const body = clearSchema.parse(req.query);
  await service.clearMark({ requirementId: id, kind: body.kind, targetId: body.target_id });
  return ok(res, { cleared: true });
}));

module.exports = router;
