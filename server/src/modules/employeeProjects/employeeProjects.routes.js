const express = require('express');
const { z } = require('zod');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const { optionalDate } = require('../../lib/zodDate');
const service = require('./employeeProjects.service');

// Employee projects (People): a view-only register. Anyone signed in may ask whether they can open it (`/meta`); the service decides who reads it
// (admins, plus the people an admin names), not the route table.

const ERRORS = {
  forbidden: [403, 'You do not have access to this register'],
  bad_people: [422, 'Pick people who are in this company'],
};
const result = (res, r) => (r.error ? fail(res, ...(ERRORS[r.error] || [400, r.error])) : ok(res, r));

const uuid = z.string().uuid();
const idList = (item) => z.string().optional().transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined)).pipe(z.array(item).optional());
const flag = z.enum(['1', '0', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true');
const common = {
  department_ids: idList(z.union([uuid, z.literal('none')])),
  account_id: uuid.optional(),
  client_account_id: uuid.optional(),
  status: z.enum(['running', 'upcoming', 'ended', 'all']).optional(),
  from: optionalDate,
  to: optionalDate,
  include_left: flag,
  q: z.string().trim().max(100).optional(),
};
const employeesQuery = z.object({ ...common, team_ids: idList(z.union([uuid, z.literal('none')])), show: z.enum(['with', 'without', 'all']).optional() });
const teamsQuery = z.object(common);
const viewersBody = z.object({ membership_ids: z.array(uuid).max(100) });

const router = express.Router();
router.use(authenticate, requireOrgMembership);

router.get('/meta', asyncHandler(async (req, res) => ok(res, await service.meta(req.user))));
router.get('/employees', asyncHandler(async (req, res) => result(res, await service.employees(req.user, employeesQuery.parse(req.query)))));
router.get('/teams', asyncHandler(async (req, res) => result(res, await service.teams(req.user, teamsQuery.parse(req.query)))));
router.get('/viewers', asyncHandler(async (req, res) => result(res, await service.getViewers(req.user))));
router.put('/viewers', asyncHandler(async (req, res) => result(res, await service.setViewers(req.user, viewersBody.parse(req.body).membership_ids))));

module.exports = router;
