const express = require('express');
const { authenticate, authorize, authorizeGroupSuperadmin, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./orgs.service');
const { WORKER_ERRORS } = require('../../lib/workerType');
const { approverScope } = require('../../lib/claimApprovers');
const prisma = require('../../config/db');
const { adminPower } = require('../../lib/access/guard');
const { restrictMembership } = require('../../lib/access/fields');
const accessService = require('../access/access.service');
const {
  createOrgSchema,
  createLocationSchema,
  wishSchema,
  gifSearchSchema,
  updateLocationSchema,
  membershipListQuerySchema,
  personalDetailsSchema,
  updateMembershipSchema,
  joiningDateSchema,
  updateValuationSchema,
  updateOrgSettingsSchema,
} = require('./orgs.validation');

const { z } = require('zod');

const router = express.Router();

const JOINED_AFTER_EXIT = 'The joining date cannot be after the last working day';

// Admins, and members of the HR department (same rule as HR claim approval).
async function canEditJoiningDate(user) {
  if (adminPower(user, 'people.update')) return true;
  return (await approverScope(user)).hr;
}
router.use(authenticate);

router.get(
  '/me/memberships',
  asyncHandler(async (req, res) => {
    const rows = await service.listMyMemberships(req.user.id);
    return ok(res, rows);
  })
);

// --- Bank + emergency contact: the employee's own (portal), or anyone's for an admin. ---

// Bank, identity numbers and emergency contact: the employee, or someone holding the People permission (the Admin always).
const canSeePersonal = (req, membershipId, key = 'people.view') => adminPower(req.user, key) || membershipId === req.user.org_membership_id;

// Nobody but the Super Admin edits or removes the Super Admin's membership.
async function superAdminTargetBlocked(req) {
  const m = await prisma.orgMembership.findFirst({ where: { id: req.params.id, org_id: req.user.org_id }, select: { person: { select: { is_group_superadmin: true } } } });
  if (!m?.person?.is_group_superadmin) return false;
  return (await accessService.actorLevel(req.user.id, req.user.role)) !== 'super_admin';
}

router.get(
  '/me/details',
  requireOrgMembership,
  asyncHandler(async (req, res) => ok(res, await service.getPersonalDetails(req.user.org_id, req.user.org_membership_id)))
);

router.put(
  '/me/details',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const body = personalDetailsSchema.parse(req.body);
    return ok(res, await service.updatePersonalDetails(req.user.org_id, req.user.org_membership_id, body));
  })
);

router.get(
  '/personal-email-suggestions',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    if (!adminPower(req.user, 'people.update')) return fail(res, 403, 'Only an admin can see these suggestions');
    const id = z.string().uuid().optional().parse(req.query.membership_id);
    return ok(res, await service.personalEmailSuggestions(req.user.org_id, id));
  })
);

router.get(
  '/memberships/:id/details',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    if (!canSeePersonal(req, req.params.id)) return fail(res, 403, 'Only an admin or the employee can see these details');
    const row = await service.getPersonalDetails(req.user.org_id, req.params.id);
    if (!row) return fail(res, 404, 'Org membership not found');
    return ok(res, row);
  })
);

router.put(
  '/memberships/:id/details',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    if (!canSeePersonal(req, req.params.id, 'people.update')) return fail(res, 403, 'Only an admin or the employee can change these details');
    const body = personalDetailsSchema.parse(req.body);
    const row = await service.updatePersonalDetails(req.user.org_id, req.params.id, body);
    if (!row) return fail(res, 404, 'Org membership not found');
    return ok(res, row);
  })
);

// HR's check of the person's documents (done / not done).
router.put(
  '/memberships/:id/document-verification',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    if (!adminPower(req.user, 'people.update')) return fail(res, 403, 'Only an admin or HR can mark documents as verified');
    if (typeof req.body?.verified !== 'boolean') return fail(res, 422, 'Say whether the documents are verified');
    const row = await service.setDocumentVerification(req.user.org_id, req.params.id, req.body.verified, req.user.id);
    if (!row) return fail(res, 404, 'Org membership not found');
    return ok(res, row);
  })
);

router.get(
  '/memberships',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const query = membershipListQuerySchema.parse(req.query);
    const rows = await service.listMemberships(req.user.org_id, query);
    return ok(res, rows.map((r) => restrictMembership(req.user, r)));
  })
);

// Manager, direct reports and team members — the same directory-level info
// the org chart shows, so open to any member of the org.
router.get(
  '/me/reporting',
  requireOrgMembership,
  asyncHandler(async (req, res) => ok(res, await service.getReporting(req.user.org_id, req.user.org_membership_id)))
);

router.get(
  '/memberships/:id/reporting',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const row = await service.getReporting(req.user.org_id, req.params.id);
    if (!row) return fail(res, 404, 'Org membership not found');
    return ok(res, row);
  })
);

// Birthdays and work anniversaries in the next N days (default 14): People highlights and the dashboard's Announcements card.
router.get(
  '/announcements',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
    return ok(res, await require('./announcements.service').upcoming(req.user.org_id, { days, viewerMembershipId: req.user.org_membership_id }));
  })
);

// GIF suggestions for the message being typed (Giphy via the server; {enabled:false} when no key is configured).
router.get(
  '/announcements/gifs',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const { q } = gifSearchSchema.parse(req.query);
    return ok(res, await require('./announcements.service').searchGifs(q));
  })
);

// Wish a colleague on their birthday / work anniversary (today only; one wish per person per celebration; never yourself).
router.post(
  '/announcements/wishes',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const body = wishSchema.parse(req.body);
    const result = await require('./announcements.service').sendWish(req.user.org_id, req.user, body);
    if (result.error === 'self') return fail(res, 422, 'You cannot wish yourself');
    if (result.error === 'not_today') return fail(res, 422, 'You can only wish someone on the day of their birthday or work anniversary');
    if (result.error === 'already_wished') return fail(res, 409, 'You have already wished them');
    return created(res, { ok: true });
  })
);

// Employees currently on the bench (not allocated to any project today), with the days left: the dashboard section.
router.get(
  '/bench',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => ok(res, await require('../bench/bench.service').onBench(req.user.org_id)))
);

router.get(
  '/memberships/:id',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const row = await service.getMembership(req.user.org_id, req.params.id);
    if (!row) return fail(res, 404, 'Org membership not found');
    return ok(res, { ...restrictMembership(req.user, row), can_edit_joining_date: await canEditJoiningDate(req.user) });
  })
);

router.get(
  '/',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const rows = await service.listOrgs(req.user.org_group_ids);
    return ok(res, rows);
  })
);

router.post(
  '/',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = createOrgSchema.parse(req.body);
    const result = await service.createOrganization(req.user.id, req.user.org_id, body);
    if (result.error === 'slug_taken') return fail(res, 409, 'Organization slug already in use');
    if (result.error === 'org_not_found') return fail(res, 404, 'Active organization not found');
    return created(res, result);
  })
);

router.get(
  '/locations/overview',
  requireOrgMembership,
  asyncHandler(async (req, res) => ok(res, await service.officesOverview(req.user.org_id, { work_mode: req.query.work_mode, status: req.query.status, user_type: req.query.user_type, department_id: req.query.department_id })))
);

router.get(
  '/locations',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const rows = await service.listLocations(req.user.org_id);
    return ok(res, rows);
  })
);

router.post(
  '/locations',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = createLocationSchema.parse(req.body);
    const result = await service.createLocation(req.user.org_id, body);
    if (result.error === 'name_taken') return fail(res, 409, 'Location name already in use');
    return created(res, result.location);
  })
);

// Edit a location; is_default: true makes it THE default (the flag moves).
// Settings > Company: our team addresses that are always copied (CC) on emails sent to clients, vendors and candidates.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.get(
  '/current/email-cc',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => ok(res, { emails: (await prisma.org.findUnique({ where: { id: req.user.org_id }, select: { email_team_cc: true } })).email_team_cc }))
);
router.put(
  '/current/email-cc',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const raw = Array.isArray(req.body?.emails) ? req.body.emails : null;
    if (!raw) return fail(res, 422, 'Send the list of email addresses');
    const emails = [...new Set(raw.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (bad) return fail(res, 422, `"${bad}" is not a valid email address`);
    if (emails.length > 15) return fail(res, 422, 'At most 15 addresses');
    await prisma.org.update({ where: { id: req.user.org_id }, data: { email_team_cc: emails } });
    await prisma.auditLog.create({ data: { org_id: req.user.org_id, actor_id: req.user.id, action: 'email_team_cc_set', entity_type: 'org', entity_id: req.user.org_id, reason: 'Settings > Company', snapshot: { emails } } });
    return ok(res, { emails });
  })
);

// Settings > Company: the open workspace's logo (shown in the sidebar, the workspace menu and letters). Its Admin (and a Super Admin, who is
// Admin of every group company) sets it: a PNG / JPEG / WebP image of up to ~65 KB, sent as a data URL; null removes it.
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
router.patch(
  '/current/logo',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const logo = req.body ? req.body.logo_url : undefined;
    if (logo !== null && (typeof logo !== 'string' || logo.length > 90000 || !LOGO_RE.test(logo))) return fail(res, 422, 'Upload a PNG, JPEG or WebP image of up to 65 KB');
    const org = await prisma.org.update({ where: { id: req.user.org_id }, data: { logo_url: logo }, select: { id: true, name: true, logo_url: true } });
    await prisma.auditLog.create({ data: { org_id: org.id, actor_id: req.user.id, action: logo ? 'company_logo_set' : 'company_logo_remove', entity_type: 'org', entity_id: org.id, reason: 'Settings > Company', snapshot: { has_logo: Boolean(logo) } } });
    return ok(res, org);
  })
);

router.patch(
  '/locations/:id',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = updateLocationSchema.parse(req.body);
    const result = await service.updateLocation(req.user.org_id, req.params.id, body);
    if (result.error === 'not_found') return fail(res, 404, 'Location not found');
    if (result.error === 'name_taken') return fail(res, 409, 'Location name already in use');
    return ok(res, result.location);
  })
);

router.delete(
  '/locations/:id',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const result = await service.deleteLocation(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Location not found');
    if (result.error === 'in_use') {
      const uses = [[result.employees, 'employee'], [result.calendars, 'calendar'], [result.claims, 'expense claim']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
      return fail(res, 409, `This location is still used by ${uses.join(', ')} — move them to another location first`);
    }
    return ok(res, { deleted: true });
  })
);

// Soft delete of an employee (restorable from Group Dashboard > Logs). A person with locked attendance months or a processed
// payroll cannot be deleted: reopen those first. Terminating someone (the normal way to let a person go) is a status, not this.
router.delete(
  '/memberships/:id',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3) return fail(res, 422, 'Give a reason of at least 3 characters');
    if (req.params.id === req.user.org_membership_id) return fail(res, 422, 'You cannot delete your own membership');
    if (await superAdminTargetBlocked(req)) return fail(res, 403, 'Only the Super Admin can change the Super Admin');
    const result = await require('../admin/admin.service').softDeleteRecord('employee', req.params.id, reason.slice(0, 500), req.user, { orgId: req.user.org_id });
    if (result.error === 'not_found') return fail(res, 404, 'Org membership not found');
    if (result.error === 'already_deleted') return fail(res, 409, 'Already deleted');
    if (result.error) return fail(res, ...(require('../../lib/softDeleteErrors')[result.error] || [400, 'Cannot delete']));
    return ok(res, { deleted: true, dependency: result.result.dependency });
  })
);

router.patch(
  '/memberships/:id',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => {
    const body = updateMembershipSchema.parse(req.body);
    if (await superAdminTargetBlocked(req)) return fail(res, 403, 'Only the Super Admin can change the Super Admin');
    const result = await service.updateMembership(req.user.org_id, req.params.id, body, req.user.id);
    if (result.error === 'not_found') return fail(res, 404, 'Org membership not found');
    if (result.error === 'future_team_change') return fail(res, 422, 'A team change can be effective today or earlier, not in the future');
    if (result.error === 'manager_not_found') return fail(res, 404, 'Manager membership not found in this org');
    if (result.error === 'team_not_found') return fail(res, 404, 'Team not found in this org');
    if (WORKER_ERRORS[result.error]) return fail(res, ...WORKER_ERRORS[result.error]);
    if (result.error === 'self_manager') return fail(res, 422, 'A membership cannot be its own manager');
    if (result.error === 'lwd_before_notice') return fail(res, 422, 'The last working day cannot be before the notice date');
    if (result.error === 'employee_code_taken') return fail(res, 409, 'Another employee in this company already has that employee code');
    if (result.error === 'joined_after_exit') return fail(res, 422, JOINED_AFTER_EXIT);
    if (result.error === 'appointed_after_exit') return fail(res, 422, 'The appointment date cannot be after the last working day');
    if (result.error === 'bench_end_before_start') return fail(res, 422, 'The bench end date cannot be before the start date');
    if (result.error === 'bench_end_without_start') return fail(res, 422, 'Set the bench start date first');
    return ok(res, { ...result.membership, can_edit_joining_date: true });
  })
);

// Date of joining: admins (also via the full edit above) and anyone in the HR
// department — HR may change this field only.
router.patch(
  '/memberships/:id/joining-date',
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    if (!(await canEditJoiningDate(req.user))) return fail(res, 403, 'Only admins and HR can change the joining date');
    const body = joiningDateSchema.parse(req.body);
    const result = await service.updateMembership(req.user.org_id, req.params.id, { joined_at: body.joined_at, ...(body.appointment_date !== undefined ? { appointment_date: body.appointment_date } : {}) }, req.user.id);
    if (result.error === 'not_found') return fail(res, 404, 'Org membership not found');
    if (result.error === 'joined_after_exit') return fail(res, 422, JOINED_AFTER_EXIT);
    if (result.error === 'appointed_after_exit') return fail(res, 422, 'The appointment date cannot be after the last working day');
    return ok(res, { ...result.membership, can_edit_joining_date: true });
  })
);

// Group Dashboard > Settings: remove a workspace from the group (soft delete) and bring it back.
const WORKSPACE_ERRORS = {
  not_found: [404, 'Company not found in your holding group'],
  master_workspace: [409, 'The main recruitment workspace cannot be removed'],
  current_workspace: [409, 'You are working in this company right now. Switch to another one first'],
  name_mismatch: [422, 'Type the company name exactly to confirm'],
};
router.get('/removed', authorizeGroupSuperadmin, asyncHandler(async (req, res) => ok(res, await service.removedWorkspaces(req.user.org_group_ids))));
router.delete(
  '/:id/workspace',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    const confirmName = typeof req.body?.confirm_name === 'string' ? req.body.confirm_name : '';
    if (reason.length < 3) return fail(res, 422, 'Give a reason of at least 3 characters');
    const result = await service.removeWorkspace(req.user.org_group_ids, req.params.id, { reason, confirm_name: confirmName }, req.user);
    return result.error ? fail(res, ...WORKSPACE_ERRORS[result.error]) : ok(res, result);
  })
);
router.post(
  '/:id/restore',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const result = await service.restoreWorkspace(req.user.org_group_ids, req.params.id, req.user);
    return result.error ? fail(res, ...WORKSPACE_ERRORS[result.error]) : ok(res, result);
  })
);

router.patch(
  '/:id/valuation',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const body = updateValuationSchema.parse(req.body);
    const result = await service.updateValuation(req.user.org_group_ids, req.params.id, body.valuation);
    if (result.error === 'not_found') return fail(res, 404, 'Organization not found in your holding group');
    return ok(res, result.org);
  })
);

router.patch(
  '/:id/settings',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const body = updateOrgSettingsSchema.parse(req.body);
    const result = await service.updateSettings(req.user.org_group_ids, req.params.id, body);
    if (result.error === 'not_found') return fail(res, 404, 'Organization not found in your holding group');
    return ok(res, result.org);
  })
);

module.exports = router;
