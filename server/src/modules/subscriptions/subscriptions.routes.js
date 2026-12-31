const express = require('express');
const { z } = require('zod');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./subscriptions.service');

// People > Subscriptions (/api/v1/subscriptions): the AI / tool subscriptions and who uses them. Same access as the Assets register
// (see routeRules.js): view, add, change, delete.
const ERRORS = {
  not_found: [404, 'Not found'],
  bad_category: [422, 'Choose a category of this company'],
  bad_people: [422, 'Pick people who are in this company'],
  too_many_users: [422, 'More people than slots. Add slots first, or take someone off'],
  bad_dates: [422, 'The end date is before the start date'],
  purchaser_required: [422, 'Pick the employee who paid and will claim it back'],
  category_exists: [409, 'There is already a category with this name'],
  category_in_use: [409, 'This category still has subscriptions. Move or delete them first'],
};
const send = (res, r, key, respond = ok) => (r.error ? fail(res, ...(ERRORS[r.error] || [400, r.error])) : respond(res, key ? r[key] : r));
const uuid = z.string().uuid();

const router = express.Router();
router.use(authenticate, requireOrgMembership, authorize('admin'));

router.get('/', asyncHandler(async (req, res) => ok(res, await service.list(req.user.org_id, service.listQuery.parse(req.query)))));
router.get('/people', asyncHandler(async (req, res) => ok(res, await service.byPerson(req.user.org_id, { includeExpired: req.query.include_expired === '1' }))));
router.post('/', asyncHandler(async (req, res) => send(res, await service.create(req.user.org_id, service.createSchema.parse(req.body)), 'subscription', created)));
router.patch('/:id', asyncHandler(async (req, res) => send(res, await service.update(req.user.org_id, uuid.parse(req.params.id), service.updateSchema.parse(req.body)), 'subscription')));
router.delete('/:id', asyncHandler(async (req, res) => send(res, await service.remove(req.user.org_id, uuid.parse(req.params.id)))));

router.post('/categories', asyncHandler(async (req, res) => send(res, await service.createCategory(req.user.org_id, service.categorySchema.parse(req.body)), 'category', created)));
router.patch('/categories/:id', asyncHandler(async (req, res) => send(res, await service.renameCategory(req.user.org_id, uuid.parse(req.params.id), service.categorySchema.parse(req.body)), 'category')));
router.delete('/categories/:id', asyncHandler(async (req, res) => send(res, await service.removeCategory(req.user.org_id, uuid.parse(req.params.id)))));

module.exports = router;
