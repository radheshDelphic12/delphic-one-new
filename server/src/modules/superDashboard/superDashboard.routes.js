const express = require('express');
const { z } = require('zod');
const { authenticate, authorizeGroupSuperadmin } = require('../../middleware/auth');
const { ok, created: respondCreated } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const profitabilityService = require('../profitability/profitability.service');
const superDashboardService = require('./superDashboard.service');
const { computeSchema, rollupQuerySchema, financialsRollupQuerySchema } = require('./superDashboard.validation');
const financialsService = require('../financials/financials.service');
const groupFinance = require('./groupFinance.service');
const groupTasks = require('./groupTasks.service');
const groupNotebook = require('./groupNotebook.service');
const groupTravel = require('./groupTravel.service');
const groupDebt = require('./groupDebt.service');
const groupInvoiceNumbers = require('./groupInvoiceNumbers.service');
const { fail } = require('../../utils/response');

// HLD §7: a single cross-org read API, org_id-agnostic by design, gated to
// authorizeGroupSuperadmin only — deliberately never requireOrgMembership
// (this isn't a self-org action), mirroring the orgs module's `GET /orgs`.
// Reads exclusively from DailyEmployeeProfitability via
// profitability.service.rollup, never live OLTP tables directly.
const router = express.Router();
router.use(authenticate, authorizeGroupSuperadmin);
// nothing before the group's reports start month is shown in its reports (Group Dashboard > Group reports from)
router.use(require('../../lib/groupReportStart').clampGroupQuery);
// Group travel > deployments (client onsite deployments, budgets, approvals, expenses): its own module
router.use('/group/deployments', require('../deployments/deployments.routes').groupRouter);

router.post(
  '/compute',
  asyncHandler(async (req, res) => {
    const { date_from, date_to } = computeSchema.parse(req.body);
    const result = await profitabilityService.computeAllOrgsForDateRange(date_from, date_to, req.user.org_group_ids);
    return ok(res, result);
  })
);

router.get(
  '/rollup',
  asyncHandler(async (req, res) => {
    const { from, to, group_by, org_id } = rollupQuerySchema.parse(req.query);
    // Per-company drill-in reuses the exact same rollup — org_id just stops
    // being fixed to "mine" (HLD §7). Omitted, it's a group-wide total.
    const rows = await profitabilityService.rollup({
      orgId: org_id,
      orgGroupIds: req.user.org_group_ids,
      from,
      to,
      groupBy: group_by,
    });
    return ok(res, rows);
  })
);

// Group Dashboard > Invoice numbers: the latest invoice number of every company, by invoice date
router.get(
  '/group/invoice-numbers',
  asyncHandler(async (req, res) => ok(res, await groupInvoiceNumbers.latestInvoiceNumbers(req.user.org_group_ids)))
);

router.get(
  '/subsidiaries',
  asyncHandler(async (req, res) => {
    const rows = await superDashboardService.listSubsidiaries(req.user.org_group_ids);
    return ok(res, rows);
  })
);

router.get(
  '/financials-rollup',
  asyncHandler(async (req, res) => {
    const { from, to, group_by, org_id } = financialsRollupQuerySchema.parse(req.query);
    const rows = await superDashboardService.financialsRollup({
      orgId: org_id,
      orgGroupIds: req.user.org_group_ids,
      from,
      to,
      groupBy: group_by,
    });
    return ok(res, rows);
  })
);

// Live projections + dynamic valuation for every active company in the group.
router.get(
  '/projections',
  asyncHandler(async (req, res) => {
    const opts = financialsService.projectionQuerySchema.parse(req.query);
    return ok(res, await financialsService.groupProjection(req.user.org_group_ids, opts));
  })
);

// Group Dashboard: consolidated + per-company revenue, expenses, profit, assets and valuation, with trends,
// contribution, rankings and alerts. Reads each company's own finance service (see groupFinance.service).
router.get(
  '/group/overview',
  asyncHandler(async (req, res) => ok(res, await groupFinance.overview(req.user.org_group_ids, req.query)))
);

router.get(
  '/group/projection',
  asyncHandler(async (req, res) => ok(res, await groupFinance.projection(req.user.org_group_ids, req.query)))
);

// --- Group task management: one-time and recurring tasks across the companies, and the weekly company-day table ---
const TASK_ERRORS = {
  not_found: [404, 'Task not found'],
  company_not_found: [422, 'That company is not in this group'],
  due_date_required: [422, 'A one-time task needs a due date'],
  frequency_required: [422, 'A recurring task needs a frequency'],
  start_date_required: [422, 'A recurring task needs a start date'],
  weekdays_required: [422, 'Pick at least one weekday for a weekly task'],
  bad_dates: [422, 'The end date must be on or after the start date'],
  bad_date: [422, 'Use YYYY-MM-DD'],
  not_an_occurrence: [422, 'That task does not fall due on that date'],
};
const taskResult = (res, r, key, status = 200) => {
  if (r.error) { const m = TASK_ERRORS[r.error] || [400, 'Bad request']; return fail(res, m[0], m[1]); }
  return key ? ok(res, r[key], {}, status) : ok(res, r, {}, status);
};
// --- Group debt management: loans and credit limits with their repayment schedules, and the loan ratio against the group's size ---
const DEBT_ERRORS = {
  not_found: [404, 'Loan not found'],
  installment_not_found: [404, 'That instalment does not exist'],
  company_not_in_group: [422, 'That company is not in this group'],
};
const debtResult = (res, r, key, status = 200) => {
  if (r.error === 'invalid') return fail(res, 422, r.message || 'Invalid request');
  if (r.error) { const m = DEBT_ERRORS[r.error] || [400, 'Bad request']; return fail(res, m[0], m[1]); }
  return key ? ok(res, r[key], {}, status) : ok(res, r, {}, status);
};
// what a loan of one company can be against (its properties and deals); feeds the "Against" picker
router.get('/group/debt/link-options', asyncHandler(async (req, res) => {
  const { org_id: orgId } = z.object({ org_id: z.string().uuid() }).parse(req.query);
  return debtResult(res, await groupDebt.linkOptions(req.user.org_group_ids, orgId), 'options');
}));
router.get('/group/debt', asyncHandler(async (req, res) => ok(res, await groupDebt.overview(req.user.org_group_ids, req.query))));
router.get('/group/debt/loans/:id', asyncHandler(async (req, res) => debtResult(res, await groupDebt.get(req.user.org_group_ids, req.params.id), 'loan')));
router.post('/group/debt/loans', asyncHandler(async (req, res) => debtResult(res, await groupDebt.create(req.user.org_group_ids, req.user.id, groupDebt.createSchema.parse(req.body)), 'loan', 201)));
router.patch('/group/debt/loans/:id', asyncHandler(async (req, res) => debtResult(res, await groupDebt.update(req.user.org_group_ids, req.user.id, req.params.id, groupDebt.updateSchema.parse(req.body)), 'loan')));
router.delete('/group/debt/loans/:id', asyncHandler(async (req, res) => debtResult(res, await groupDebt.remove(req.user.org_group_ids, req.params.id))));
router.put('/group/debt/loans/:id/installments/:seq', asyncHandler(async (req, res) => debtResult(res, await groupDebt.setInstallment(req.user.org_group_ids, req.params.id, Number(req.params.seq), groupDebt.installmentSchema.parse(req.body)), 'loan')));
router.put('/group/debt/settings', asyncHandler(async (req, res) => ok(res, await groupDebt.saveSettings(req.user.org_group_ids, req.user.id, groupDebt.settingsSchema.parse(req.body)))));
// --- Group travel: trips by anyone in the group, one total budget, linked to Delphic Global meetings ---
const TRAVEL_ERRORS = {
  not_found: [404, 'Trip not found'],
  company_not_found: [422, 'That company is not in this group'],
  bad_dates: [422, 'The end date must be on or after the start date'],
  bad_date: [422, 'Enter a valid date and time'],
  bad_meeting: [422, 'Not a valid calendar meeting'],
  meeting_not_found: [404, 'That meeting no longer exists'],
  client_not_found: [422, 'Pick a client or vendor of that company'],
  bad_feedback: [422, 'Write the feedback (and pick valid dates)'],
  contact_not_found: [422, 'Pick a person from the Directory'],
};
const travelResult = (res, r, key, status = 200) => {
  if (r.error) { const m = TRAVEL_ERRORS[r.error] || [400, 'Bad request']; return fail(res, m[0], m[1]); }
  return key ? ok(res, r[key], {}, status) : ok(res, r, {}, status);
};
router.get('/group/travel', asyncHandler(async (req, res) => ok(res, await groupTravel.list(req.user.org_group_ids, req.query))));
router.get('/group/travel/options',asyncHandler(async (req, res) => ok(res, await groupTravel.options(req.user.org_group_ids))));
router.get('/group/travel/:id', asyncHandler(async (req, res) => {
  const trip = await groupTravel.one(req.user.org_group_ids, req.params.id);
  return trip ? ok(res, trip) : fail(res, 404, 'Trip not found');
}));
router.post('/group/travel', asyncHandler(async (req, res) => travelResult(res, await groupTravel.create(req.user.org_group_ids, req.user.id, req.body), 'trip', 201)));
router.patch('/group/travel/:id', asyncHandler(async (req, res) => travelResult(res, await groupTravel.update(req.user.org_group_ids, req.user.id, req.params.id, req.body), 'trip')));
router.delete('/group/travel/:id', asyncHandler(async (req, res) => travelResult(res, await groupTravel.remove(req.user.org_group_ids, req.user.id, req.params.id))));
router.post('/group/travel/:id/meetings', asyncHandler(async (req, res) => travelResult(res, await groupTravel.linkMeeting(req.user.org_group_ids, req.user.id, req.params.id, req.body?.meeting_key), 'trip', 201)));
router.post('/group/travel/:id/meetings/new', asyncHandler(async (req, res) => travelResult(res, await groupTravel.createMeeting(req.user.org_group_ids, req.user.id, req.params.id, req.body), 'trip', 201)));
router.patch('/group/travel/:id/meetings/:key', asyncHandler(async (req, res) => travelResult(res, await groupTravel.updateMeeting(req.user.org_group_ids, req.user.id, req.params.id, req.params.key, req.body), 'trip')));
router.put('/group/travel/:id/meetings/:key/feedback', asyncHandler(async (req, res) => travelResult(res, await groupTravel.saveFeedback(req.user.org_group_ids, req.user.id, req.params.id, req.params.key, req.body), 'trip')));
router.delete('/group/travel/:id/meetings/:key/feedback', asyncHandler(async (req, res) => travelResult(res, await groupTravel.removeFeedback(req.user.org_group_ids, req.user.id, req.params.id, req.params.key), 'trip')));
router.delete('/group/travel/:id/meetings/:key', asyncHandler(async (req, res) => travelResult(res, await groupTravel.unlinkMeeting(req.user.org_group_ids, req.user.id, req.params.id, req.params.key), 'trip')));

// Group Dashboard > "Group reports from": the month the group's reports start at. Every group superadmin of the group reads it and may change it;
// null clears it (everything shown again). Each change is in the audit log.
router.get('/group/report-start', asyncHandler(async (req, res) => {
  const rs = require('../../lib/groupReportStart');
  return ok(res, { month: await rs.startMonthFor(req.user.org_group_ids) });
}));
router.put('/group/report-start', asyncHandler(async (req, res) => {
  const rs = require('../../lib/groupReportStart');
  const prismaDb = require('../../config/db');
  const month = req.body ? req.body.month : undefined;
  if (month !== null && (typeof month !== 'string' || !rs.MONTH_RE.test(month))) return fail(res, 422, 'Pick a month (YYYY-MM), or clear it');
  const groups = await prismaDb.orgGroup.findMany({ where: { id: { in: req.user.org_group_ids } }, select: { id: true, reports_start_month: true } });
  await prismaDb.orgGroup.updateMany({ where: { id: { in: groups.map((g) => g.id) } }, data: { reports_start_month: month } });
  const anyOrg = await prismaDb.org.findFirst({ where: { org_group_id: { in: groups.map((g) => g.id) } }, select: { id: true } });
  await prismaDb.auditLog.create({ data: { org_id: anyOrg ? anyOrg.id : null, actor_id: req.user.id, action: 'group_reports_start_month', entity_type: 'org_group', entity_id: groups[0] ? groups[0].id : req.user.id, reason: month ? `Group reports start at ${month}` : 'Group reports start month cleared', snapshot: { before: groups.map((g) => g.reports_start_month), after: month } } });
  rs.forget();
  return ok(res, { month });
}));
router.get('/group/tasks', asyncHandler(async (req, res) => ok(res, await groupTasks.listMonth(req.user.org_group_ids, req.query))));
router.get('/group/tasks/upcoming', asyncHandler(async (req, res) => ok(res, await groupTasks.upcoming(req.user.org_group_ids, req.query))));
router.post('/group/tasks', asyncHandler(async (req, res) => taskResult(res, await groupTasks.create(req.user.org_group_ids, req.user.id, req.body), 'task', 201)));
router.patch('/group/tasks/:id', asyncHandler(async (req, res) => taskResult(res, await groupTasks.update(req.user.org_group_ids, req.user.id, req.params.id, req.body), 'task')));
router.delete('/group/tasks/:id', asyncHandler(async (req, res) => taskResult(res, await groupTasks.remove(req.user.org_group_ids, req.user.id, req.params.id))));
router.put('/group/tasks/:id/occurrences/:date', asyncHandler(async (req, res) => taskResult(res, await groupTasks.setDone(req.user.org_group_ids, req.user.id, req.params.id, req.params.date, req.body))));
// Group Dashboard > Notebook: the caller's own multi-page notebook (private to them).
const NOTEBOOK_ERRORS = { not_found: [404, 'That page was not found'], too_long: [422, 'This page is too long to save. Move part of the text to a new page'],too_many_pages: [422, 'The notebook is full - delete a page you no longer need'], stale: [409, 'This page was changed somewhere else (another tab?). Reload it to see the latest text'] };
function notebookResult(res, r, status = 200) {
  if (r.error) { const [code, message] = NOTEBOOK_ERRORS[r.error] || [422, r.error]; return fail(res, code, message, r.page ? { page: r.page } : undefined); }
  return status === 201 ? respondCreated(res, r.page || r) : ok(res, r.page || r);
}
router.get('/group/notebook', asyncHandler(async (req, res) => ok(res, await groupNotebook.list(req.user.org_group_ids, req.user.id, req.query))));
router.put('/group/notebook/order', asyncHandler(async (req, res) => notebookResult(res, await groupNotebook.reorder(req.user.org_group_ids, req.user.id, req.body))));
router.post('/group/notebook', asyncHandler(async (req, res) => notebookResult(res, await groupNotebook.create(req.user.org_group_ids, req.user.id, req.body), 201)));
router.get('/group/notebook/:id', asyncHandler(async (req, res) => notebookResult(res, await groupNotebook.get(req.user.org_group_ids, req.user.id, req.params.id))));
router.patch('/group/notebook/:id', asyncHandler(async (req, res) => notebookResult(res, await groupNotebook.update(req.user.org_group_ids, req.user.id, req.params.id, req.body))));
router.delete('/group/notebook/:id', asyncHandler(async (req, res) => notebookResult(res, await groupNotebook.remove(req.user.org_group_ids, req.user.id, req.params.id))));
router.get('/group/weekly-plan', asyncHandler(async (req, res) => ok(res, await groupTasks.weeklyPlan(req.user.org_group_ids, req.query))));
router.put('/group/weekly-plan', asyncHandler(async (req, res) => { const r = await groupTasks.setWeeklyPlan(req.user.org_group_ids, req.user.id, req.body); return r.error ? taskResult(res, r) : ok(res, r); }));

router.get(
  '/group/activity',
  asyncHandler(async (req, res) => ok(res, await groupFinance.activity(req.user.org_group_ids, Number(req.query.limit) || 30, Number(req.query.days) || 7)))
);

// Monthly asset value per company (history kept, a revised month is audited with the previous value).
router.get(
  '/companies/:orgId/asset-values',
  asyncHandler(async (req, res) => {
    const org = await groupFinance.companyInGroup(req.user.org_group_ids, req.params.orgId);
    if (!org) return fail(res, 404, 'Company not found');
    return ok(res, await groupFinance.listAssetValues(org));
  })
);

// The values set for a date (any day up to today), newest first.
router.get(
  '/companies/:orgId/asset-value-dates',
  asyncHandler(async (req, res) => {
    const org = await groupFinance.companyInGroup(req.user.org_group_ids, req.params.orgId);
    if (!org) return fail(res, 404, 'Company not found');
    return ok(res, await groupFinance.listAssetValueDates(org));
  })
);

router.get(
  '/companies/:orgId/drilldown',
  asyncHandler(async (req, res) => {
    const org = await groupFinance.companyInGroup(req.user.org_group_ids, req.params.orgId);
    if (!org) return fail(res, 404, 'Company not found');
    return ok(res, await groupFinance.drilldown(org, req.query));
  })
);

router.put(
  '/companies/:orgId/asset-values',
  asyncHandler(async (req, res) => {
    const body = groupFinance.assetBodySchema.parse(req.body);
    const result = await groupFinance.setAssetValue(req.user.org_group_ids, req.user.id, req.params.orgId, body);
    if (result.error === 'not_found') return fail(res, 404, 'Company not found');
    if (result.error === 'managed_in_company') return fail(res, 422, "This company's asset value is calculated inside its own workspace (Acconcy: assets and investments; Gulati Foundation: the fund balance); change it there");
    if (result.error === 'future_month') return fail(res, 422, 'An asset value can only be recorded for today or an earlier date');
    return ok(res, result);
  })
);

module.exports = router;
