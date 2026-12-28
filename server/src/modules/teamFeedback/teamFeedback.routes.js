const express = require('express');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { requireProductWorkspace } = require('../../middleware/requireMasterWorkspace');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./teamFeedback.service');

// Team Feedback: Delphic Global (the master workspace). Everyone signed in may give feedback about a colleague and follow what they gave; only the
// viewers an admin names (and the admins who manage it) read it - the service decides that, not the route table.

const ERRORS = {
  forbidden: [403, 'You do not have access to this feedback'],
  not_found: [404, 'Not found'],
  self: [422, 'Pick a colleague - feedback about yourself is not needed'],
  bad_person: [422, 'Pick a person who is in this company'],
  bad_people: [422, 'Pick people who are in this company'],
};
const failFor = (res, code) => fail(res, ...(ERRORS[code] || [400, code]));
const result = (res, r, status = 200) => (r.error ? failFor(res, r.error) : status === 201 ? created(res, r) : ok(res, r));

const submitBody = z.object({
  about_membership_id: z.string().uuid(),
  kind: z.enum(service.KIND_IDS),
  kind_other: z.string().trim().max(60).nullish(),
  rating: z.number().int().min(1).max(5).nullish(),
  message: z.string().trim().min(10, 'Write a little more so it is useful').max(3000),
}).refine((b) => b.kind !== 'other' || (b.kind_other && b.kind_other.length >= 2), { message: 'Write what kind of feedback it is', path: ['kind_other'] });
const listQuery = z.object({ about: z.string().uuid().optional(), from: z.string().uuid().optional(), kind: z.enum(service.KIND_IDS).optional() });
const viewersBody = z.object({ membership_ids: z.array(z.string().uuid()).max(100) });

const router = express.Router();
router.use(authenticate, requireOrgMembership, requireProductWorkspace);

router.get('/meta', asyncHandler(async (req, res) => ok(res, await service.meta(req.user))));
router.post('/', asyncHandler(async (req, res) => result(res, await service.submit(req.user, submitBody.parse(req.body)), 201)));
router.get('/mine', asyncHandler(async (req, res) => ok(res, await service.mine(req.user))));

router.get('/viewers', asyncHandler(async (req, res) => result(res, await service.getViewers(req.user))));
router.put('/viewers', asyncHandler(async (req, res) => result(res, await service.setViewers(req.user, viewersBody.parse(req.body).membership_ids))));

router.get('/', asyncHandler(async (req, res) => result(res, await service.list(req.user, listQuery.parse(req.query)))));
router.delete('/:id', asyncHandler(async (req, res) => result(res, await service.remove(req.user, req.params.id))));

module.exports = router;
