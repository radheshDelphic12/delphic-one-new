const express = require('express');
const { authenticate, authorizeGroupSuperadmin } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./groupMap.service');

// Group Dashboard > Map (group superadmin): /api/v1/group-map
const router = express.Router();
router.use(authenticate, authorizeGroupSuperadmin);
router.get('/', asyncHandler(async (req, res) => ok(res, await service.points(req.user.org_group_ids))));
router.put('/coordinates', asyncHandler(async (req, res) => {
  const r = await service.setCoordinates(req.user.org_group_ids, service.coordinatesSchema.parse(req.body || {}));
  return r.error ? fail(res, 404, 'Not found in this group') : ok(res, r);
}));

module.exports = router;
