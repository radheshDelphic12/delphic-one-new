const express = require('express');
const { z } = require('zod');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./subscriptionRequests.service');
const prisma = require('../../config/db');

// /api/v1/subscription-requests. Everyone asks for their own subscription (/mine); whoever edits Assets decides (see routeRules.js).
const ERRORS = {
  no_membership: [403, 'Only a member of this company can ask for a subscription'],
  bad_dates: [422, 'The end date is before the start date'],
  bad_category: [422, 'Choose a category of this company'],
  not_found: [404, 'Not found'],
  not_pending: [409, 'This request is already decided'],
  other_category: [422, 'That subscription is in another category'],
  no_free_slot: [409, 'That subscription has no free slot'],
  too_many_users: [422, 'More people than slots. Add slots first'],
  bad_people: [422, 'Pick people who are in this company'],
  purchaser_required: [422, 'Pick the employee who paid'],
};
const send = (res, r, respond = ok) => (r.error ? fail(res, ...(ERRORS[r.error] || [400, r.error])) : respond(res, r));
const uuid = z.string().uuid();

const router = express.Router();
router.use(authenticate, requireOrgMembership);

// the requester's own side
router.get('/mine', asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id, { status: 'all' }, req.user.org_membership_id))));
router.get('/mine/subscriptions', asyncHandler(async (req, res) => ok(res, await service.mySubscriptions(req.user.org_id, req.user.org_membership_id))));
router.get('/mine/categories', asyncHandler(async (req, res) => ok(res, { categories: await prisma.subscriptionCategory.findMany({ where: { org_id: req.user.org_id }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) })));
router.post('/mine', asyncHandler(async (req, res) => {
  const r = await service.create(req.user.org_id, req.user.org_membership_id, service.requestSchema.parse(req.body));
  return r.error ? send(res, r) : created(res, r.request);
}));
router.post('/mine/:id/cancel', asyncHandler(async (req, res) => send(res, await service.cancel(req.user.org_id, req.user.org_membership_id, uuid.parse(req.params.id)))));

// the approver's side
const admin = authorize('admin');
router.get('/', admin, asyncHandler(async (req, res) => ok(res, { ...(await service.list(req.user.org_id, service.listQuery.parse(req.query))), pending: await service.pendingCount(req.user.org_id) })));
router.get('/count', admin, asyncHandler(async (req, res) => ok(res, { pending: await service.pendingCount(req.user.org_id) })));
router.post('/:id/approve', admin, asyncHandler(async (req, res) => send(res, await service.approve(req.user.org_id, req.user, uuid.parse(req.params.id), service.approveSchema.parse(req.body || {})))));
router.post('/:id/reject', admin, asyncHandler(async (req, res) => send(res, await service.reject(req.user.org_id, req.user, uuid.parse(req.params.id), service.rejectSchema.parse(req.body || {})))));

module.exports = router;
