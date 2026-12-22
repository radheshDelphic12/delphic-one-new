const express = require('express');
const { z } = require('zod');
const prisma = require('../../config/db');
const { authenticate, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./delphicone.service');
const followups = require('../billing/invoiceFollowups.service');
const provisioning = require('../platform/provisioning.service');
const deletion = require('../platform/customerDeletion.service');
const team = require('./team.service');
const passwordReset = require('../platform/passwordReset.service');

// The Delphic One workspace (module key `delphic_one`). Roles come from the org membership: admin does everything, sales / bda work customers and
// leads and read the invoices; everyone else has no access here.
const ALL = ['dashboard', 'customers', 'customersEdit', 'leads', 'leadsEdit', 'assign', 'performance', 'invoices', 'invoicesEdit', 'delete', 'team'];
const CAPS = {
  admin: ALL,
  // Sales works the leads assigned to them and manages their customers; a BDA brings leads, logs the work on them and reads the customers that came from them.
  // Which records each one sees is decided in the service (leadScope / customerScope); the Performance report shows a person only their own row.
  sales: ['dashboard', 'customers', 'customersEdit', 'leads', 'leadsEdit', 'performance', 'invoices'],
  bda: ['dashboard', 'customers', 'leads', 'leadsEdit', 'assign', 'performance'],
};

async function access(req, res, next) {
  try {
    const org = await prisma.org.findUnique({ where: { id: req.user.org_id }, select: { enabled_modules: true } });
    if (!org?.enabled_modules?.includes('delphic_one')) return fail(res, 403, 'This is not the Delphic One workspace');
    const caps = CAPS[req.user.role] || [];
    if (!caps.length) return fail(res, 403, 'No Delphic One access for this account');
    req.dox = { role: req.user.role, caps };
    return next();
  } catch (err) {
    return next(err);
  }
}
const need = (...caps) => (req, res, next) => (caps.some((c) => req.dox?.caps.includes(c)) ? next() : fail(res, 403, 'Insufficient Delphic One role'));

const router = express.Router();
router.use(authenticate, requireOrgMembership, access);

const ERRORS = {
  not_found: [404, 'Not found'],
  locked: [423, 'This lead is Not active and locked. Reactivate it (with a reason) to work on it again'],
  reason_required: [422, 'Give the reason'],
  meeting_fields_required: [422, 'A planned meeting or demo needs the mode (online or offline) and the date and time'],
  meeting_location_required: [422, 'An offline meeting needs the place'],
  not_lost: [409, 'Only a Not active lead can be reactivated'],
  bad_stage: [422, 'Pick an open stage to bring the lead back to'],
  bad_assignee: [422, 'Pick an active BDA (for the BDA) or Sales person (for Sales) of this company'],
  admin_only_bda: [403, 'Only the admin can change who the BDA of a lead is'],
  not_allowed: [403, 'You cannot assign leads'],
  bad_range: [422, 'The From date must not be after the To date'],
  range_too_long: [422, 'Pick at most one year at a time'],
  bad_metric: [422, 'Unknown measure'],
  customer_not_found: [404, 'That customer was not found'],
  has_invoices: [409, 'This customer has invoices: mark them churned instead of deleting'],
  already_won: [409, 'A won lead cannot be moved back'],
  use_convert: [422, 'Use "Convert to customer" to win a lead'],
  already_converted: [409, 'This lead is already a customer'],
  duplicate_number: [409, 'An invoice with this number already exists'],
  cancelled: [409, 'A cancelled invoice cannot be changed'],
  has_payments: [409, 'This invoice has payments: it cannot be cancelled'],
  not_open: [409, 'Payments can be recorded only on a sent invoice'],
  nothing_to_change: [422, 'Nothing to change'],
};
const problem = (res, r) => {
  if (r.error === 'over_balance') return fail(res, 422, `That is more than the invoice still owes (${r.balance})`);
  const [status, message] = ERRORS[r.error] || [400, 'Bad request'];
  return fail(res, status, message);
};
const uuid = z.string().uuid();

router.get('/me', asyncHandler(async (req, res) => ok(res, { role: req.dox.role, caps: req.dox.caps, provisioning: req.dox.role === 'admin' && (await provisioning.enabled()), can_delete_customers: await deletion.isOwnerSuperAdmin(req.user.id), meta: { customer_status: service.CUSTOMER_STATUS, lead_stages: service.LEAD_STAGES, lead_sources: service.LEAD_SOURCES, pay_modes: service.PAY_MODES } })));
router.get('/summary', need('dashboard'), asyncHandler(async (req, res) => ok(res, await service.summary(req.user.org_id))));

// customers
router.get('/customers', need('customers'), asyncHandler(async (req, res) => {
  const query = z.object({ status: z.enum([...service.CUSTOMER_STATUS, 'deleted']).optional(), q: z.string().max(100).optional(), owner: z.union([uuid, z.literal('none')]).optional() }).parse(req.query);
  // the Deleted view (soft-deleted customers, to restore them) is for the owner group's super admins only
  if (query.status === 'deleted') {
    if (!(await deletion.isOwnerSuperAdmin(req.user.id))) return fail(res, 403, 'Only a super admin can see deleted customers');
    return ok(res, await service.listCustomers(req.user.org_id, req.user, { q: query.q, deleted: true }));
  }
  return ok(res, await service.listCustomers(req.user.org_id, req.user, query));
}));

// Team: the people of the Delphic One company itself (admin only). Reuses the People > Users service; only members of this company are ever touched.
const TEAM_ERRORS = {
  email_taken: [409, 'That email already has a login (here or in another company). Existing people are not attached to another company: use another email'],
  bad_role: [422, 'The role must be admin, sales or bda'],
  not_found: [404, 'That person is not in the Delphic One team'],
  protected_user: [409, 'A super admin is managed by a super admin elsewhere, not from here'],
  shared_user: [409, 'This person also works in another company, so their login is shared and is not changed from here'],
  self: [409, 'You cannot change your own role or switch yourself off'],
  last_admin: [409, 'There must be at least one active admin in the Delphic One team'],
  nothing_to_change: [422, 'Nothing to change'],
  forbidden_edit_super_admin: [403, 'Only a super admin can change a super admin'],
  weak_password: [422, 'A password needs at least 8 characters'],
  not_allowed: [403, 'Only a super admin of our own group can reset a customer admin password'],
  customer_not_found: [404, 'That customer was not found'],
  no_workspace: [409, 'This customer has no workspace, so there is no admin login to reset'],
  customer_deleted: [409, 'This customer is deleted. Restore it first'],
  no_admin: [409, 'This workspace has no admin login'],
};
const teamProblem = (res, r) => { const [status, message] = TEAM_ERRORS[r.error] || [400, 'Bad request']; return fail(res, status, message); };
router.get('/team', need('team'), asyncHandler(async (req, res) => ok(res, { members: await team.list(req.user.org_id), roles: team.ROLES, me_id: req.user.id })));
router.post('/team', need('team'), asyncHandler(async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(120), email: z.string().email().max(150), role: z.enum(team.ROLES), phone: z.string().max(40).nullable().optional(), password: z.string().min(8).max(100).optional() }).parse(req.body);
  const r = await team.add(req.user.org_id, req.user, body);
  return r.error ? teamProblem(res, r) : created(res, { id: r.user.id, name: r.user.name, email: r.user.email, role: body.role, temp_password: r.temp_password });
}));
// Reset a member's password: generated (strong) unless one is typed. Shown once in the response, never stored readable or logged; their earlier sessions end.
router.post('/team/:personId/reset-password', need('team'), asyncHandler(async (req, res) => {
  const body = z.object({ password: z.string().max(100).optional() }).parse(req.body || {});
  const r = await passwordReset.resetTeamMember(req.user.org_id, req.user, uuid.parse(req.params.personId), body);
  if (r.error === 'self') return fail(res, 409, 'To change your own password use Settings, which asks for your current one');
  return r.error ? teamProblem(res, r) : ok(res, { email: r.email, password: r.password, shown_once: true });
}));
router.patch('/team/:personId', need('team'), asyncHandler(async (req, res) => {
  const patch = z.object({ role: z.enum(team.ROLES).optional(), active: z.boolean().optional() }).parse(req.body);
  const r = await team.update(req.user.org_id, req.user, uuid.parse(req.params.personId), patch);
  return r.error ? teamProblem(res, r) : ok(res, { id: r.user.id, role: r.user.role, active: r.user.active });
}));

// Delete (soft: everything is kept) and restore, owner super admin only. Step 1 = preview (what will be hidden, which users are switched off, a token);
// step 2 = the real thing, with the company name typed again and the token.
const DELETE_ERRORS = {
  not_allowed: [403, 'Only a super admin of our own group can delete or restore customers'],
  customer_not_found: [404, 'That customer was not found'],
  already_deleted: [409, 'This customer is already deleted'],
  not_deleted: [409, 'This customer is not deleted'],
  owner_group: [409, 'This belongs to our own group and can never be deleted here'],
  no_company: [409, 'This customer has no company to switch off'],
  wrong_confirmation: [422, 'Type the customer\'s exact company name to confirm'],
  stale_token: [409, 'This preview is out of date: something changed. Run the preview again'],
};
const deleteProblem = (res, r) => {
  if (r.error === 'shared_users') return res.status(409).json({ success: false, message: `Cannot delete: ${r.users.map((u) => `${u.name} (${u.email}) ${u.reasons.join(', ')}`).join('; ')}. Those users are never touched.`, data: { users: r.users } });
  const [status, message] = DELETE_ERRORS[r.error] || [400, 'Bad request'];
  return fail(res, status, message);
};
// A customer's first admin login: new one-time password (owner super admin only; not for deleted customers).
router.post('/customers/:id/reset-admin-password', asyncHandler(async (req, res) => {
  const body = z.object({ password: z.string().max(100).optional() }).parse(req.body || {});
  const r = await passwordReset.resetCustomerAdmin({ doxCustomerId: uuid.parse(req.params.id), doxOrgId: req.user.org_id }, req.user.id, body);
  if (r.error === 'shared_user' || r.error === 'protected_user') return fail(res, 409, 'This admin also works in another company or is a super admin, so their login is not reset from here');
  return r.error ? teamProblem(res, r) : ok(res, { email: r.email, password: r.password, customer: r.customer, shown_once: true });
}));
const confirmBody = z.object({ confirm_name: z.string().max(200), token: z.string().max(200), reason: z.string().max(300).optional() });
for (const [path, action] of [['delete', 'delete'], ['restore', 'restore']]) {
  router.post(`/customers/:id/${path}-preview`, asyncHandler(async (req, res) => {
    const r = await deletion.preview(action, { doxCustomerId: uuid.parse(req.params.id), doxOrgId: req.user.org_id }, req.user.id);
    return r.error ? deleteProblem(res, r) : ok(res, r);
  }));
  router.post(`/customers/:id/${path}`, asyncHandler(async (req, res) => {
    const r = await deletion.execute(action, { doxCustomerId: uuid.parse(req.params.id), doxOrgId: req.user.org_id }, req.user.id, confirmBody.parse(req.body || {}));
    return r.error ? deleteProblem(res, r) : ok(res, { done: true, soft: true });
  }));
}

router.post('/customers', need('customersEdit'), asyncHandler(async (req, res) => created(res, (await service.createCustomer(req.user.org_id, req.user, service.customerSchema.parse(req.body || {}))).customer)));
router.patch('/customers/:id', need('customersEdit'), asyncHandler(async (req, res) => {
  const r = await service.updateCustomer(req.user.org_id, req.user, uuid.parse(req.params.id), service.customerUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.customer);
}));
// Create the customer's own workspace (a new trial group with one clean company, 15 days, 2 users). Off unless SAAS_CUSTOMER_PROVISIONING=true; Delphic One admins only.
router.post('/customers/:id/provision', need('delete'), asyncHandler(async (req, res) => {
  const r = await provisioning.provision({ doxCustomerId: uuid.parse(req.params.id), doxOrgId: req.user.org_id, actorId: req.user.id });
  if (r.error) {
    const [status, message] = {
      disabled: [404, 'Customer workspaces are not switched on yet'],
      customer_not_found: [404, 'That customer was not found'],
      no_email: [422, 'Add the customer contact email first: it becomes the first admin login'],
      already_provisioned: [409, 'This customer already has a workspace'],
      email_in_use: [409, 'That email already has a login; use another contact email for the trial admin'],
      email_reserved_deleted: [409, 'That email belongs to a deleted customer and stays reserved. Restore that customer (Customers > Deleted) or use another email'],
    }[r.error] || [400, 'Bad request'];
    return fail(res, status, message);
  }
  return created(res, r);
}));
router.delete('/customers/:id', need('delete'), asyncHandler(async (req, res) => {
  const r = await service.removeCustomer(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

// the shareable lead form (Leads > Lead form): see it, make / replace the link, change its title / intro or switch it off
const leadForm = require('./leadForm.service');
router.get('/lead-form', need('leadsEdit'), asyncHandler(async (req, res) => ok(res, await leadForm.current(req.user.org_id))));
router.post('/lead-form', need('leadsEdit'), asyncHandler(async (req, res) => created(res, await leadForm.renew(req.user.org_id, req.user.id))));
router.patch('/lead-form', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await leadForm.update(req.user.org_id, leadForm.settingsSchema.parse(req.body || {}));
  return r.error ? fail(res, 404, 'Make the form link first') : ok(res, r.form);
}));

// leads
router.get('/leads', need('leads'), asyncHandler(async (req, res) => ok(res, await service.listLeads(req.user.org_id, req.user, z.object({
  stage: z.enum(service.LEAD_STAGES).optional(), q: z.string().max(100).optional(), followup: z.enum(['due']).optional(),
  bda: z.union([uuid, z.literal('none')]).optional(), sales: z.union([uuid, z.literal('none')]).optional(), unassigned: z.enum(['bda', 'sales']).optional(), stuck: z.enum(['stuck', 'not_stuck']).optional(),
}).parse(req.query)))));
// planned meetings and demos, soonest first (the Delphic One calendar)
router.get('/schedule', need('leads'), asyncHandler(async (req, res) => ok(res, await service.schedule(req.user.org_id, req.user, z.object({ from: z.string().max(10).optional(), to: z.string().max(10).optional() }).parse(req.query)))));
// who a lead can be given to, for the Assign and filter dropdowns
router.get('/people', need('leads', 'customers'), asyncHandler(async (req, res) => ok(res, await service.people(req.user.org_id))));
// give one or more leads a BDA and / or a Sales person (admin: either; a BDA: the Sales person, on the leads they brought)
router.post('/leads/assign', need('assign'), asyncHandler(async (req, res) => {
  const r = await service.assignLeads(req.user.org_id, req.user, service.assignSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.post('/leads', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await service.createLead(req.user.org_id, req.user, service.leadSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.lead);
}));
router.patch('/leads/:id', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await service.updateLead(req.user.org_id, req.user, uuid.parse(req.params.id), service.leadUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.lead);
}));
router.get('/leads/:id/notes', need('leads'), asyncHandler(async (req, res) => {
  const r = await service.listLeadNotes(req.user.org_id, req.user, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r.notes);
}));
router.post('/leads/:id/notes', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await service.addLeadNote(req.user.org_id, req.user, uuid.parse(req.params.id), service.leadNoteSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r);
}));
// change a meeting or demo in place: its details, its attendees, planned -> done / cancelled
router.patch('/leads/:id/notes/:noteId', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await service.updateLeadNote(req.user.org_id, req.user, uuid.parse(req.params.id), uuid.parse(req.params.noteId), service.noteUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.note);
}));
// bring a Not active lead back (with a reason)
router.post('/leads/:id/reactivate', need('leadsEdit'), asyncHandler(async (req, res) => {
  const r = await service.reactivateLead(req.user.org_id, req.user, uuid.parse(req.params.id), service.reactivateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.lead);
}));
router.post('/leads/:id/convert', need('customersEdit'), asyncHandler(async (req, res) => {
  const r = await service.convertLead(req.user.org_id, req.user, uuid.parse(req.params.id), service.convertSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r);
}));
router.delete('/leads/:id', need('delete'), asyncHandler(async (req, res) => {
  const r = await service.removeLead(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));

// Performance: per BDA / Sales person and per day, what was done with leads (the admin sees everyone, others only themselves)
const performance = require('./performance.service');
const perfQuery = z.object({ from: z.string().max(10).optional(), to: z.string().max(10).optional(), user_id: uuid.optional() });
router.get('/performance', need('performance'), asyncHandler(async (req, res) => {
  const r = await performance.report(req.user.org_id, req.user, perfQuery.parse(req.query));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.get('/performance/details', need('performance'), asyncHandler(async (req, res) => {
  const r = await performance.details(req.user.org_id, req.user, perfQuery.extend({ metric: z.string().max(40), day: z.string().max(10).optional() }).parse(req.query));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.get('/performance/export.pdf', need('performance'), asyncHandler(async (req, res) => {
  const r = await performance.exportPdf(req.user.org_id, req.user, perfQuery.parse(req.query));
  if (r.error) return problem(res, r);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="delphic-one-performance-${r.from}-to-${r.to}.pdf"`, 'Cache-Control': 'private, no-store' });
  r.doc.pipe(res);
  return undefined;
}));
router.get('/performance/export', need('performance'), asyncHandler(async (req, res) => {
  const r = await performance.exportWorkbook(req.user.org_id, req.user, perfQuery.parse(req.query));
  if (r.error) return problem(res, r);
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="delphic-one-performance-${r.from}-to-${r.to}.xlsx"`, 'Cache-Control': 'private, no-store' });
  await r.workbook.xlsx.write(res);
  return res.end();
}));

// invoices, payments and collection follow-ups
router.get('/invoices', need('invoices'), asyncHandler(async (req, res) => ok(res, await service.listInvoices(req.user.org_id, z.object({ customer_id: uuid.optional(), filter: z.enum(['open', 'overdue', 'followup_due', 'no_due_date', 'paid']).optional(), q: z.string().max(100).optional() }).parse(req.query)))));
router.post('/invoices', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await service.createInvoice(req.user.org_id, req.user, service.invoiceSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.invoice);
}));
router.patch('/invoices/:id', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await service.updateInvoice(req.user.org_id, uuid.parse(req.params.id), service.invoiceUpdateSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.invoice);
}));
router.post('/invoices/:id/cancel', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body || {});
  const r = await service.cancelInvoice(req.user.org_id, uuid.parse(req.params.id), reason);
  return r.error ? problem(res, r) : ok(res, r.invoice);
}));
// the invoice as a GST tax-invoice PDF (download)
router.get('/invoices/:id/pdf', need('invoices'), asyncHandler(async (req, res) => {
  const r = await require('./invoices.pdf').doxInvoicePdf(req.user.org_id, uuid.parse(req.params.id));
  if (!r) return fail(res, 404, 'Invoice not found');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${r.filename}"`, 'Cache-Control': 'private, no-store' });
  return res.send(r.pdf);
}));
router.get('/invoices/:id/payments', need('invoices'), asyncHandler(async (req, res) => {
  const r = await service.listPayments(req.user.org_id, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r.payments);
}));
router.post('/invoices/:id/payments', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await service.addPayment(req.user.org_id, req.user, uuid.parse(req.params.id), service.paymentSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.invoice);
}));
router.delete('/invoices/:id/payments/:paymentId', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await service.removePayment(req.user.org_id, uuid.parse(req.params.id), uuid.parse(req.params.paymentId));
  return r.error ? problem(res, r) : ok(res, r.invoice);
}));
router.patch('/invoices/:id/collection', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await followups.setTerms('dox_invoice', { orgId: req.user.org_id }, uuid.parse(req.params.id), followups.termsSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : ok(res, r.terms);
}));
router.get('/invoices/:id/followups', need('invoices'), asyncHandler(async (req, res) => {
  const r = await followups.list('dox_invoice', { orgId: req.user.org_id }, uuid.parse(req.params.id));
  return r.error ? problem(res, r) : ok(res, r);
}));
router.post('/invoices/:id/followups', need('invoicesEdit'), asyncHandler(async (req, res) => {
  const r = await followups.add('dox_invoice', { orgId: req.user.org_id }, req.user, uuid.parse(req.params.id), followups.followupSchema.parse(req.body || {}));
  return r.error ? problem(res, r) : created(res, r.followup);
}));

module.exports = router;
