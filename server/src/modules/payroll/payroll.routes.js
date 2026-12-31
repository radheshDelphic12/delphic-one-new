const express = require('express');
const { canMethod } = require('../../lib/permissions');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./payroll.service');
const adjustmentsService = require('./salaryAdjustments.service');
const paymentsService = require('./salaryPayments.service');
const fnfService = require('./fnf.service');
const fnfStatement = require('./fnfStatement.service');
const incrementService = require('./incrementReminders.service');
const previousDues = require('./previousDues.service');
const pfRegister = require('./pfRegister.service');
const salaryTemplate = require('./salaryTemplate.service');
const fs = require('fs');
const multer = require('multer');
const path = require('path');
const env = require('../../config/env');
const { z } = require('zod');
const {
  createSalaryStructureSchema,
  updateSalaryStructureSchema,
  listSalaryStructuresQuerySchema,
  payrollFiltersSchema,
  attendanceSalaryQuerySchema,
  setPayBasisSchema,
  createRunSchema,
  refreshRunSchema,
  listRunsQuerySchema,
  listPayslipsQuerySchema,
  salaryAdjustmentSchema,
  updateSalaryAdjustmentSchema,
  listSalaryAdjustmentsQuerySchema,
  deleteSalaryAdjustmentSchema,
  salaryPaymentsQuerySchema,
  salaryPaymentSchema,
} = require('./payroll.validation');

const router = express.Router();
router.use(authenticate, requireOrgMembership);

const ERRORS = {
  ...require('../cashPosition/cash.hooks').HOOK_ERRORS,
  membership_not_found: [404, 'Org membership not found'],
  not_found: [404, 'Not found'],
  already_processed: [409, 'That payroll run has already been processed'],
  not_processed: [409, 'Process the payroll run first - only a processed run can be updated'],
  bad_range: [422, 'Choose a valid month range (at most 24 months)'],
  future_paid_on: [422, 'The payment date cannot be in the future'],
  paid_on_required: [422, 'Enter the date the salary was paid'],
  nobody_selected: [422, 'Pick at least one person, or the IT department'],
  bad_kind: [422, 'Choose the payslip or the salary credited mail'],
};

function failFor(res, error) {
  const mapped = ERRORS[error];
  return mapped ? fail(res, mapped[0], mapped[1]) : fail(res, 500, 'Unexpected error');
}

router.post(
  '/salary-structures',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = createSalaryStructureSchema.parse(req.body);
    const result = await service.createSalaryStructure(req.user.org_id, req.user.id, body);
    if (result.error) return failFor(res, result.error);
    return created(res, result.structure);
  })
);

router.patch(
  '/salary-structures/:id',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = updateSalaryStructureSchema.parse(req.body);
    const result = await service.updateSalaryStructure(req.user.org_id, req.user.id, req.params.id, body);
    if (result.error === 'not_found') return fail(res, 404, 'Salary structure not found');
    if (result.error === 'components_mismatch') {
      return fail(res, 422, `Components total ${result.total} but CTC is ${result.ctc} — they must match exactly`);
    }
    return ok(res, result.structure);
  })
);

router.delete(
  '/salary-structures/:id',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await service.deleteSalaryStructure(req.user.org_id, req.user.id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Salary structure not found');
    return ok(res, result);
  })
);

router.get(
  '/salary-structures',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listSalaryStructuresQuerySchema.parse(req.query);
    const rows = await service.listSalaryStructures(req.user.org_id, query);
    return ok(res, rows);
  })
);

// Current employees with no salary structure in force today (payroll skips them).
router.get(
  '/salary-structures/missing',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await service.missingSalaryStructures(req.user.org_id, listSalaryStructuresQuerySchema.parse(req.query))))
);

router.get(
  '/salary-structures/me',
  asyncHandler(async (req, res) => {
    const rows = await service.listMySalaryStructures(req.user.org_id, req.user.org_membership_id);
    return ok(res, rows);
  })
);

// Payroll > OT & hours: normal and overtime hours paid, per employee, month and project (at most 12 months).
const otMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const otQuery = z.object({ from: otMonth, to: otMonth, org_membership_id: z.string().uuid().optional(), department_id: z.string().uuid().optional(), team_id: z.string().uuid().optional(), account_id: z.string().uuid().optional() })
  .refine((q) => q.from <= q.to, { message: 'The "from" month must not be after the "to" month' });
router.get('/ot-dashboard', canMethod('financials', 'admin'), asyncHandler(async (req, res) => ok(res, await require('./otDashboard.service').otDashboard(req.user.org_id, otQuery.parse(req.query)))));

router.get(
  '/attendance-salary',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await service.attendanceSalary(req.user.org_id, attendanceSalaryQuerySchema.parse(req.query))))
);

// People appointed in the last 7 working days of a month: highlighted while its payroll is run.
router.get(
  '/late-appointments',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await require('./lateAppointments.service').lateAppointments(req.user.org_id, attendanceSalaryQuerySchema.parse(req.query))))
);

// What each person would be paid under each basis (timesheet vs attendance) for a month - check before switching.
router.get(
  '/pay-basis',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await service.payBasisComparison(req.user.org_id, attendanceSalaryQuerySchema.parse(req.query))))
);

router.post(
  '/pay-basis',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = setPayBasisSchema.parse(req.body);
    // Salary is calculated from attendance for everyone; the timesheet option is switched off.
    if (body.pay_basis === 'timesheet') return fail(res, 422, 'Salary is calculated from attendance only - the timesheet option is switched off');
    const result = await service.setPayBasis(req.user.org_id, req.user.id, body);
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

router.post(
  '/runs',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = createRunSchema.parse(req.body);
    const result = await service.createRun(req.user.org_id, body);
    if (result.error === 'run_exists') return fail(res, 409, 'A payroll run already exists for that period');
    return created(res, result.run);
  })
);

router.get(
  '/runs',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listRunsQuerySchema.parse(req.query);
    const rows = await service.listRuns(req.user.org_id, query);
    return ok(res, rows);
  })
);

router.post(
  '/runs/:id/process',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await service.processRun(req.user.org_id, req.params.id, req.user.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { run: result.run, payslips_generated: result.payslips_generated, skipped: result.skipped });
  })
);

// Bring a processed run up to date after salary changed: payslips whose figures moved are updated in place
// (each change kept as a revision with the reason), new eligible employees get a payslip.
router.post(
  '/runs/:id/refresh',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await service.refreshRun(req.user.org_id, req.params.id, req.user, refreshRunSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

router.get(
  '/runs/:id/payslips',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await service.listRunPayslips(req.user.org_id, req.params.id, payrollFiltersSchema.parse(req.query));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.data);
  })
);

// Mail the payslips (PDF) or the "salary credited" notice of a processed run to everyone or to the people picked.
const payslipMail = require('./payslipMail.service');
const runMailSchema = z.object({ kind: z.enum(['payslip', 'salary_credit']), membership_ids: z.array(z.string().uuid()).max(2000).optional(), resend: z.boolean().optional() });
router.get('/runs/:id/mail-status', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await payslipMail.status(req.user.org_id, req.params.id);
  return result.error ? failFor(res, result.error) : ok(res, result);
}));
router.post('/runs/:id/email', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await payslipMail.send(req.user.org_id, req.user, req.params.id, runMailSchema.parse(req.body || {}));
  return result.error ? failFor(res, result.error) : ok(res, result);
}));

router.get(
  '/payslips/me',
  asyncHandler(async (req, res) => {
    const query = listPayslipsQuerySchema.parse(req.query);
    const result = await service.listMyPayslips(req.user.org_id, req.user.org_membership_id, query);
    return ok(res, result.data, { pagination: result.pagination });
  })
);

router.get(
  '/payslips/:id',
  asyncHandler(async (req, res) => {
    const result = await service.getPayslip(req.user.org_id, req.params.id, {
      orgMembershipId: req.user.org_membership_id,
      isAdmin: req.user.role === 'admin',
    });
    if (result.error) return failFor(res, result.error);
    return ok(res, result.payslip);
  })
);

// Monthly salary adjustments (TDS, OT adjustment, variable pay, reimbursement, other additions / deductions).
// Admin only; each change is audited and flags a locked month for recalculation.
router.get(
  '/adjustments',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await adjustmentsService.list(req.user.org_id, listSalaryAdjustmentsQuerySchema.parse(req.query))))
);
router.post(
  '/adjustments',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await adjustmentsService.create(req.user.org_id, req.user, salaryAdjustmentSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.adjustment);
  })
);
router.patch(
  '/adjustments/:id',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await adjustmentsService.update(req.user.org_id, req.user, req.params.id, updateSalaryAdjustmentSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.adjustment);
  })
);
router.delete(
  '/adjustments/:id',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await adjustmentsService.remove(req.user.org_id, req.user, req.params.id, deleteSalaryAdjustmentSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Salary payment status (paid or not, plus the transaction details) for every employee and month. Admin only.
router.get(
  '/salary-payments',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await paymentsService.dashboard(req.user.org_id, salaryPaymentsQuerySchema.parse(req.query));
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);
router.put(
  '/salary-payments',
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await paymentsService.save(req.user.org_id, req.user, salaryPaymentSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.payment);
  })
);

// --- FnF (full and final settlement of exited employees) ---
const fnfPatch = z.object({
  amount: z.coerce.number().min(0).max(1e12).nullable().optional(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : v)),
  fnf_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : v)),
  status: z.enum(['pending', 'in_progress', 'settled']).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
router.get('/fnf', canMethod('financials', 'admin'), asyncHandler(async (req, res) => ok(res, await fnfService.list(req.user.org_id, { status: typeof req.query.status === 'string' ? req.query.status : undefined }))));
router.patch('/fnf/:membershipId', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfService.upsert(req.user.org_id, req.user.id, req.params.membershipId, fnfPatch.parse(req.body));
  if (result.error === 'not_found') return fail(res, 404, 'Employee not found');
  if (result.error === 'not_exited') return fail(res, 422, 'FnF applies to employees who have exited');
  return ok(res, result.record);
}));

// Put the final payment into any month's payroll (it is a normal salary adjustment of kind fnf, so it shows on that month's payslip).
const fnfPayrollBody = z.object({ period_month: z.number().int().min(1).max(12), period_year: z.number().int().min(2000).max(2100), amount: z.coerce.number().positive().max(1e10), note: z.string().trim().max(300).optional() });
router.put('/fnf/:membershipId/payroll-entry', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfService.setPayrollEntry(req.user.org_id, req.user, req.params.membershipId, fnfPayrollBody.parse(req.body));
  if (result.error === 'not_found') return fail(res, 404, 'Employee not found');
  if (result.error === 'not_exited') return fail(res, 422, 'FnF applies to employees who have exited');
  if (result.error) return fail(res, 400, result.error);
  return ok(res, result.entry, { needs_refresh: result.needs_refresh });
}));
router.delete('/fnf/:membershipId/payroll-entry', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfService.clearPayrollEntry(req.user.org_id, req.user, req.params.membershipId);
  if (result.error) return fail(res, 404, 'No FnF payment is set in payroll');
  return ok(res, { removed: result.removed });
}));

// FnF statement and the documents package (the statement + every salary slip since joining): view, edit the lines, download, email.
const fnfItemsSchema = z.object({ items: z.array(z.object({ label: z.string().trim().min(1).max(120), kind: z.enum(['earning', 'deduction']), amount: z.coerce.number().positive().max(1e10), note: z.string().trim().max(200).optional() })).max(40) });
const fnfEmailSchema = z.object({ to_email: require('../../lib/personalEmail').emailList, note: z.string().trim().max(500).optional(), salutation: z.string().max(200).optional() });
const fnfProblem = (res, r) => {
  if (r.error === 'not_found') return fail(res, 404, 'Employee not found');
  if (r.error === 'not_exited') return fail(res, 422, 'The FnF statement is for employees who have exited');
  if (r.error === 'too_large') return fail(res, 413, 'The documents are too large to email (over 3 MB). Download the package and share it instead.');
  return fail(res, 400, 'Could not do that');
};
router.get('/fnf/:membershipId/statement', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfStatement.build(req.user.org_id, req.params.membershipId);
  return result.error ? fnfProblem(res, result) : ok(res, result);
}));
router.put('/fnf/:membershipId/items', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfStatement.setItems(req.user.org_id, req.user.id, req.params.membershipId, fnfItemsSchema.parse(req.body).items);
  return result.error ? fnfProblem(res, result) : ok(res, result);
}));
router.get('/fnf/:membershipId/statement.pdf', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfStatement.statementPdf(req.user.org_id, req.params.membershipId);
  if (result.error) return fnfProblem(res, result);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${result.name}"`, 'Cache-Control': 'private, no-store' });
  return res.send(result.buffer);
}));
router.get('/fnf/:membershipId/documents.zip', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfStatement.packageZip(req.user.org_id, req.params.membershipId);
  if (result.error) return fnfProblem(res, result);
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${result.name}"`, 'Cache-Control': 'private, no-store' });
  return res.send(result.buffer);
}));
router.post('/fnf/:membershipId/email', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await fnfStatement.emailPackage(req.user.org_id, req.user, req.params.membershipId, fnfEmailSchema.parse(req.body));
  return result.error ? fnfProblem(res, result) : ok(res, result);
}));

// --- Increment reminders (Super Admin users only) ---
router.get('/increment-reminders', asyncHandler(async (req, res) => {
  const result = await incrementService.list(req.user, { status: ['pending', 'completed', 'ignored', 'all'].includes(req.query.status) ? req.query.status : 'pending' });
  if (result.error) return fail(res, 403, 'Only Super Admin users see increment reminders');
  return ok(res, result.rows);
}));
router.post('/increment-reminders/:id/decision', asyncHandler(async (req, res) => {
  const { status } = z.object({ status: z.enum(['completed', 'ignored']) }).parse(req.body);
  const result = await incrementService.decide(req.user, req.params.id, status);
  if (result.error === 'forbidden') return fail(res, 403, 'Only Super Admin users can decide increment reminders');
  if (result.error) return fail(res, 404, 'Reminder not found');
  return ok(res, result.reminder);
}));

// --- Previous months' unpaid salary, offered when a month is prepared ---
router.get('/runs/:id/previous-dues', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await previousDues.forRun(req.user.org_id, req.params.id);
  if (result.error) return fail(res, 404, 'Payroll run not found');
  return ok(res, result.dues, { run: result.run });
}));
router.post('/runs/:id/previous-dues/add', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const body = z.object({ org_membership_id: z.string().uuid(), due_month: z.number().int().min(1).max(12), due_year: z.number().int().min(2000).max(2100) }).parse(req.body);
  const result = await previousDues.add(req.user.org_id, req.user, req.params.id, body);
  if (result.error === 'not_found') return fail(res, 404, 'Payroll run not found');
  if (result.error === 'not_due') return fail(res, 409, 'That amount is no longer due (it was added already or the figures changed)');
  if (result.error) return failFor(res, result.error, result);
  return ok(res, result.due, { needs_refresh: result.needs_refresh });
}));

// --- PF: contributions per employee per month and the challans that deposited them (pfRegister.service.js) ---
const pfMonth = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM');
const pfSummaryQuery = z.object({ from: pfMonth.optional(), to: pfMonth.optional() });
const pfMonthQuery = z.object({ org_membership_id: z.string().uuid().optional(), department_id: z.string().uuid().optional(), team_id: z.string().uuid().optional() });
const pfOptional = (schema) => z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());
// The challan comes as a form (with the challan file): `parties` is a JSON list of { id, amount? } (employees).
const pfParties = z.preprocess((v) => {
  if (v === undefined || v === '') return undefined;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return 'invalid'; }
}, z.array(z.object({ id: z.string().uuid(), amount: z.coerce.number().positive().max(1e12).optional() })).max(2000).optional());
const pfChallanFields = z.object({
  challan_number: pfOptional(z.string().trim().max(60)),
  bank: pfOptional(z.string().trim().max(80)),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  amount: z.coerce.number().positive().max(1e12),
  paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((d) => d <= new Date(Date.now() + 19800000).toISOString().slice(0, 10), 'The payment date cannot be in the future'),
  note: pfOptional(z.string().trim().max(500)),
  parties: pfParties,
});
const pfChallanPatch = pfChallanFields.partial().refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Change at least one field' });
const PF_EXT = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'];
const pfUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, env.uploadDir),
    filename: (req, file, cb) => cb(null, `pf-challan-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: env.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (PF_EXT.includes(path.extname(file.originalname).toLowerCase()) ? cb(null, true) : cb(new Error('Unsupported file type'))),
}).single('file');
const pfTakeFile = (req, res, next) => pfUpload(req, res, (err) => (err ? fail(res, 422, err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large' : 'Upload the challan as a PDF or an image (PDF, PNG, JPG, WEBP)') : next()));
const pfProblem = (res, result) => {
  if (result.error === 'party_not_found') return fail(res, 422, 'One of the chosen employees is not part of this company');
  return failFor(res, result.error);
};

// The PF register (/pf) and the ESIC register (/esi) work the same way; ESIC exists only for a company that switched it on in the salary template.
function registerRoutes(base, reg) {
  router.get(base, canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
    const result = await reg.summary(req.user.org_id, pfSummaryQuery.parse(req.query));
    return result.error ? pfProblem(res, result) : ok(res, result);
  }));
  router.get(`${base}/months/:month`, canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
    const key = pfMonth.parse(req.params.month);
    return ok(res, await reg.month(req.user.org_id, Number(key.slice(0, 4)), Number(key.slice(5)), pfMonthQuery.parse(req.query)));
  }));
  router.post(`${base}/challans`, canMethod('financials', 'admin'), pfTakeFile, asyncHandler(async (req, res) => {
    const result = await reg.createChallan(req.user.org_id, req.user, pfChallanFields.parse(req.body), req.file);
    return result.error ? pfProblem(res, result) : created(res, result.challan);
  }));
  router.patch(`${base}/challans/:id`, canMethod('financials', 'admin'), pfTakeFile, asyncHandler(async (req, res) => {
    const result = await reg.updateChallan(req.user.org_id, req.user, z.string().uuid().parse(req.params.id), pfChallanPatch.parse(req.body), req.file);
    return result.error ? pfProblem(res, result) : ok(res, result.challan);
  }));
  router.delete(`${base}/challans/:id`, canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body || {});
    const result = await reg.removeChallan(req.user.org_id, req.user, z.string().uuid().parse(req.params.id), reason);
    return result.error ? pfProblem(res, result) : ok(res, result);
  }));
  router.get(`${base}/challans/:id/file`, canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
    const file = await reg.challanFile(req.user.org_id, z.string().uuid().parse(req.params.id));
    if (!file || !fs.existsSync(file.path)) return fail(res, 404, 'No challan file was uploaded for this entry');
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.download(file.path, file.name);
  }));
}
registerRoutes('/pf', pfRegister);
registerRoutes('/esi', pfRegister.esi);

// ---- Salary template: the company's component split and its PF / ESIC rules --------------------------------------------
// Read by anyone who can see payroll (the salary structure form fills itself from it); changed by the company admin / finance, or by a holder of
// payroll.update in a permission company (the general /payroll rule in routeRules).
router.get('/salary-template', asyncHandler(async (req, res) => ok(res, await salaryTemplate.getTemplate(req.user.org_id))));
router.get('/salary-template/components', asyncHandler(async (req, res) => {
  const { ctc } = z.object({ ctc: z.coerce.number().min(0).max(1000000000) }).parse(req.query);
  const template = await salaryTemplate.getTemplate(req.user.org_id);
  return ok(res, { ctc, components: salaryTemplate.componentsFor(template, ctc) });
}));
router.put('/salary-template', canMethod('financials', 'admin'), asyncHandler(async (req, res) => {
  const result = await salaryTemplate.saveTemplate(req.user.org_id, req.user, req.body);
  if (result.error === 'percent_total') return fail(res, 422, `The component percentages add up to ${result.total}%: they must add up to 100%`);
  if (result.error === 'duplicate_component') return fail(res, 422, 'Two components have the same name');
  return ok(res, result.template);
}));

module.exports = router;
