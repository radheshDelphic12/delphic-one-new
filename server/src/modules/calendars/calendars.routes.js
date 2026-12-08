const express = require('express');
const { z } = require('zod');
const projectHolidays = require('./projectHolidays.service');
const { authenticate, authorize, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./calendars.service');
const {
  createCalendarSchema,
  updateCalendarSchema,
  addHolidaySchema,
  shareHolidaySchema,
  updateHolidaySchema,
  assignCalendarSchema,
  createProjectSchema,
  setProjectCalendarSchema,
} = require('./calendars.validation');

const router = express.Router();
router.use(authenticate, requireOrgMembership);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await service.list(req.user.org_id);
    return ok(res, rows);
  })
);

// The caller's own holiday calendars for a year: their standard calendar
// plus the calendar each assigned project follows (a client calendar where
// the project has one). Any member — including contractors.
router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const year = Number(req.query.year) || new Date().getUTCFullYear();
    if (year < 2000 || year > 2100) return fail(res, 400, 'Invalid year');
    return ok(res, await service.myCalendars(req.user.org_id, req.user.org_membership_id, year));
  })
);

// The same view for any employee (admin): their standard calendar and, for IT
// staff / contractors, the calendar each assigned project follows.
router.get(
  '/members/:orgMembershipId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const year = Number(req.query.year) || new Date().getUTCFullYear();
    if (year < 2000 || year > 2100) return fail(res, 400, 'Invalid year');
    const member = await service.memberExists(req.user.org_id, req.params.orgMembershipId);
    if (!member) return fail(res, 404, 'Org membership not found');
    return ok(res, await service.myCalendars(req.user.org_id, req.params.orgMembershipId, year));
  })
);

// Project <-> Calendar mapping (People → Calendar section). Declared before
// the '/:id' routes so 'projects' is never read as a calendar id.
router.get(
  '/projects',
  asyncHandler(async (req, res) => {
    const rows = await service.listProjects(req.user.org_id);
    return ok(res, rows);
  })
);

// Client-name picker for Add / Edit Project: this org's client accounts.
router.get(
  '/projects/client-options',
  authorize('admin'),
  asyncHandler(async (req, res) => ok(res, await service.listLeadClientOptions(req.user.org_id)))
);

// Public holidays of one project: the calendar's, plus the ones marked on the project.
const holidayMonthSchema = z.object({ year: z.coerce.number().int().min(2000).max(2100), month: z.coerce.number().int().min(1).max(12) });
const projectHolidaySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'), label: z.string().trim().min(1).max(80).default('Public holiday') });
router.get(
  '/projects/:accountId/holidays',
  asyncHandler(async (req, res) => {
    const result = await projectHolidays.list(req.user.org_id, z.string().uuid().parse(req.params.accountId), holidayMonthSchema.parse(req.query));
    return result.error ? fail(res, 404, 'Project not found') : ok(res, result);
  })
);
router.post(
  '/projects/:accountId/holidays',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await projectHolidays.add(req.user.org_id, req.user, z.string().uuid().parse(req.params.accountId), projectHolidaySchema.parse(req.body));
    return result.error ? fail(res, 404, 'Project not found') : created(res, result.holiday);
  })
);
router.delete(
  '/projects/:accountId/holidays/:holidayId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await projectHolidays.remove(req.user.org_id, req.user, z.string().uuid().parse(req.params.accountId), z.string().uuid().parse(req.params.holidayId));
    return result.error ? fail(res, 404, 'Holiday not found') : ok(res, result);
  })
);

router.post(
  '/projects',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = createProjectSchema.parse(req.body);
    const result = await service.createProject(req.user.org_id, req.user.id, body);
    if (result.error === 'client_not_lead') return fail(res, 422, 'Client must be one of this company\'s client accounts');
    if (result.error === 'category_not_available') return fail(res, 422, 'Recruitment projects are not available yet — choose Manage Services or Projects');
    if (result.error === 'calendar_not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'no_calendar_available') return fail(res, 422, 'Create a calendar first — every project must be mapped to one');
    return created(res, result.project);
  })
);

router.put(
  '/projects/:accountId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const { calendar_id } = setProjectCalendarSchema.parse(req.body);
    const result = await service.setProjectCalendar(req.user.org_id, req.params.accountId, calendar_id);
    if (result.error === 'project_not_found') return fail(res, 404, 'Project not found');
    if (result.error === 'calendar_not_found') return fail(res, 404, 'Calendar not found');
    return ok(res, result.project);
  })
);

router.post(
  '/',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = createCalendarSchema.parse(req.body);
    const result = await service.create(req.user.org_id, body);
    if (result.error === 'location_not_found') return fail(res, 404, 'Location not found');
    if (result.error === 'department_not_found') return fail(res, 404, 'Department not found');
    return created(res, result.calendar);
  })
);

router.patch(
  '/:id',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = updateCalendarSchema.parse(req.body);
    const result = await service.update(req.user.org_id, req.params.id, body);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'location_not_found') return fail(res, 404, 'Location not found');
    if (result.error === 'department_not_found') return fail(res, 404, 'Department not found');
    return ok(res, result.calendar);
  })
);

router.delete(
  '/:id',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await service.remove(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'in_use') {
      return fail(res, 409, `This calendar is still mapped to ${result.count} employee(s)/project(s) — reassign them to a different calendar first`);
    }
    return ok(res, { deleted: true });
  })
);

router.get(
  '/:id/holidays',
  asyncHandler(async (req, res) => {
    const result = await service.listHolidays(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    return ok(res, result.holidays);
  })
);

router.get(
  '/:id/holidays/export',
  asyncHandler(async (req, res) => {
    const result = await service.buildHolidaysWorkbook(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    const safeName = result.calendar.name.replace(/[^\w.-]+/g, '-').toLowerCase();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-holidays.xlsx"`);
    await result.workbook.xlsx.write(res);
    return res.end();
  })
);

router.post(
  '/:id/holidays',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = addHolidaySchema.parse(req.body);
    const result = await service.addHoliday(req.user.org_id, req.params.id, body);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'already_exists') return fail(res, 409, 'Holiday already exists on that date');
    return created(res, result.holiday);
  })
);

router.patch(
  '/:id/holidays/:holidayId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = updateHolidaySchema.parse(req.body);
    const result = await service.updateHoliday(req.user.org_id, req.params.id, req.params.holidayId, body);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'holiday_not_found') return fail(res, 404, 'Holiday not found');
    if (result.error === 'already_exists') return fail(res, 409, 'Another holiday already exists on that date');
    return ok(res, result.holiday);
  })
);

router.post(
  '/:id/holidays/:holidayId/share',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const { share } = shareHolidaySchema.parse(req.body);
    const result = await service.shareHoliday(req.user.org_id, req.params.id, req.params.holidayId, share);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'holiday_not_found') return fail(res, 404, 'Holiday not found');
    if (result.error === 'working_day_not_shareable') return fail(res, 422, 'Only a holiday can be shared, not a working-day exception');
    if (result.error === 'is_a_copy') return fail(res, 422, 'This holiday is a copy of a shared holiday: change it from the calendar it was shared from');
    return ok(res, result.holiday, { copied: result.copied, kept: result.kept });
  })
);

router.delete(
  '/:id/holidays/:holidayId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await service.removeHoliday(req.user.org_id, req.params.id, req.params.holidayId);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'holiday_not_found') return fail(res, 404, 'Holiday not found');
    return ok(res, { deleted: true });
  })
);

router.post(
  '/:id/assign',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const { org_membership_id, account_id } = assignCalendarSchema.parse(req.body);
    const result = await service.assign(req.user.org_id, req.params.id, org_membership_id, account_id || null);
    if (result.error === 'calendar_not_found') return fail(res, 404, 'Calendar not found');
    if (result.error === 'membership_not_found') return fail(res, 404, 'Org membership not found');
    if (result.error === 'account_not_found') return fail(res, 404, 'Account not found');
    return ok(res, result.assignment);
  })
);

router.delete(
  '/:id/assign/:orgMembershipId',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await service.unassign(req.user.org_id, req.params.id, req.params.orgMembershipId);
    if (result.error === 'not_found') return fail(res, 404, 'This employee is not directly assigned to that calendar');
    return ok(res, { deleted: true });
  })
);

// Who follows this calendar as their standard calendar — explicitly assigned
// or inherited through department / office location / org default.
router.get(
  '/:id/employees',
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await service.listCalendarEmployees(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Calendar not found');
    return ok(res, result.employees);
  })
);

router.get(
  '/assignments/:orgMembershipId',
  asyncHandler(async (req, res) => {
    const rows = await service.listAssignments(req.user.org_id, req.params.orgMembershipId);
    return ok(res, rows);
  })
);

module.exports = router;
