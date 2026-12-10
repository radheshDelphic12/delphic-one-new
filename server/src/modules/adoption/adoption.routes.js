const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const { groupIdsForSuperadmin } = require('../../lib/groupAccess');
const service = require('./adoption.service');
const ops = require('./adoption.ops.service');

// Adoption dashboard: how much each feature of Delphic One is used. The group admin sees every company of the group; a company's Admin
// sees only their own company. Opening a screen is counted for anyone signed in (POST /visit), which keeps nothing but the screen path.
const router = express.Router();
router.use(authenticate);

const periodQuery = z.object({
  days: z.coerce.number().int().refine((n) => [7, 30, 90].includes(n), 'days must be 7, 30 or 90').default(30),
  org_id: z.string().uuid().optional(),
});

router.post('/visit', asyncHandler(async (req, res) => {
  const body = z.object({ screen: z.string().max(300) }).parse(req.body);
  if (req.user.org_id) await service.recordVisit({ orgId: req.user.org_id, userId: req.user.id, screen: body.screen });
  return ok(res, { counted: true });
}));

// everything below is for the group admin (all companies) or a company Admin (their own company)
router.use(asyncHandler(async (req, res, next) => {
  const groupIds = await groupIdsForSuperadmin(req.user.id);
  if (groupIds.length) {
    req.user.is_group_superadmin = true;
    req.user.org_group_ids = groupIds;
    return next();
  }
  if (req.user.role === 'admin' && req.user.org_id) {
    req.user.is_group_superadmin = false;
    return next();
  }
  return fail(res, 403, 'Only an Admin can open the Adoption dashboard');
}));

router.get('/overview', asyncHandler(async (req, res) => {
  const { days, org_id } = periodQuery.parse(req.query);
  return ok(res, await service.overview(req, { days, orgId: org_id || null }));
}));

router.get('/features/:key/people', asyncHandler(async (req, res) => {
  const { days, org_id } = periodQuery.parse(req.query);
  const result = await service.featurePeople(req, String(req.params.key).slice(0, 80), { days, orgId: org_id || null });
  if (result.error) return fail(res, 404, 'No such feature');
  return ok(res, result);
}));

router.get('/people', asyncHandler(async (req, res) => {
  const { days, org_id } = periodQuery.parse(req.query);
  const search = z.string().max(80).optional().parse(req.query.search);
  return ok(res, await service.peopleView(req, { days, orgId: org_id || null, search: search || '' }));
}));

router.get('/tickets', asyncHandler(async (req, res) => {
  const { org_id } = periodQuery.parse(req.query);
  const stuck = z.coerce.number().int().min(1).max(90).default(7).parse(req.query.stuck_days);
  return ok(res, await ops.tickets(req, { orgId: org_id || null, stuckDays: stuck }));
}));

router.get('/waiting', asyncHandler(async (req, res) => {
  const { org_id } = periodQuery.parse(req.query);
  return ok(res, await ops.waiting(req, { orgId: org_id || null }));
}));

router.get('/checkin', asyncHandler(async (req, res) => {
  const { org_id } = periodQuery.parse(req.query);
  return ok(res, await ops.checkin(req, { orgId: org_id || null }));
}));

module.exports = router;
