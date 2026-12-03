const express = require('express');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./assetTickets.service');

// /api/v1/asset-tickets: every employee raises and follows their own tickets (/mine); the people who manage assets see and work all
// of them (the service checks: Assets > Edit on a company with permissions, else an admin).
const router = express.Router();
router.use(authenticate, requireOrgMembership);
const ERRORS = {
  not_allowed: [403, 'Only the people who manage assets can do this'],
  not_found: [404, 'Ticket not found'],
  no_membership: [403, 'You are not an employee of this company'],
  asset_required: [422, 'Pick the asset that has the problem'],
  asset_not_yours: [422, 'That asset is not issued to you'],
  asset_type_required: [422, 'Say what kind of asset you need'],
  reason_required: [422, 'Write why the ticket is rejected'],
  ticket_closed: [409, 'This ticket was withdrawn'],
  not_open: [409, 'Only an open ticket can be withdrawn'],
};
const problem = (res, r) => { const [s, m] = ERRORS[r.error] || [400, 'Bad request']; return fail(res, s, m); };
const uuid = z.string().uuid();

router.get('/mine', asyncHandler(async (req, res) => ok(res, await service.mine(req.user.org_id, req.user))));
router.post('/', asyncHandler(async (req, res) => {
  const r = await service.raise(req.user.org_id, req.user, service.raiseSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.ticket);
}));
router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const r = await service.cancel(req.user.org_id, req.user, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r.ticket);
}));
router.get('/', asyncHandler(async (req, res) => {
  const r = await service.list(req.user.org_id, req.user, service.listSchema.parse(req.query || {}));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.patch('/:id', asyncHandler(async (req, res) => {
  const r = await service.update(req.user.org_id, req.user, uuid.parse(req.params.id), service.updateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.ticket);
}));

module.exports = router;
