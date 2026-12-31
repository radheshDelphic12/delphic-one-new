const prisma = require('../../config/db');
const { ensureGroupAdminMemberships } = require('../../lib/groupAccess');
const { withWorkspaceKind } = require('../../lib/workspaceKind');
const { MODULES } = require('./orgs.validation');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');
const { resolveWorkerFields, WORKER_FIELDS } = require('../../lib/workerType');
const { nextEmployeeCode, withEmployeeCodeRetry } = require('../../lib/employeeCode');
const allocationsService = require('../allocations/allocations.service');

const MEMBERSHIP_SELECT = {
  id: true,
  org_id: true,
  role: true,
  employment_status: true,
  employee_code: true,
  joined_at: true,
  worker_type: true,
  org: { select: { id: true, name: true, slug: true, logo_url: true, status: true, enabled_modules: true, is_master_workspace: true } },
};

// Powers the org switcher UI: every org the caller currently belongs to.
async function listMyMemberships(userId) {
  // Group superadmins see (and can switch to) every company of their group.
  await ensureGroupAdminMemberships(userId);
  const rows = await prisma.orgMembership.findMany({
    // a workspace removed from the group (Org.deleted_at) is not offered, whichever way the list is asked for
    where: { person_id: userId, employment_status: { in: WORKING_STATUSES }, org: { deleted_at: null } },
    orderBy: { joined_at: 'asc' },
    select: MEMBERSHIP_SELECT,
  });
  await withWorkspaceKind(rows.map((m) => m.org));
  return rows;
}

// Group-superadmin only (see authorizeGroupSuperadmin) — the org picker for
// cross-org admin screens / the future super dashboard.
async function listOrgs(orgGroupIds) {
  return prisma.org.findMany({
    where: { org_group_id: { in: orgGroupIds } },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      slug: true,
      logo_url: true,
      status: true,
      timezone: true,
      default_currency: true,
      valuation: true,
      valuation_method: true,
      valuation_multiple: true,
      enabled_modules: true,
    },
  });
}

// Group superadmin, Group Overview dashboard — manually set/clear a
// subsidiary's valuation figure. Scoped to the caller's own holding
// group(s), same posture as listOrgs.
async function updateValuation(orgGroupIds, orgId, valuation) {
  const org = await prisma.org.findFirst({ where: { id: orgId, org_group_id: { in: orgGroupIds } } });
  if (!org) return { error: 'not_found' };
  const updated = await prisma.org.update({
    where: { id: orgId },
    data: { valuation },
    select: { id: true, name: true, valuation: true },
  });
  return { org: updated };
}

async function updateSettings(orgGroupIds, orgId, patch) {
  const org = await prisma.org.findFirst({ where: { id: orgId, org_group_id: { in: orgGroupIds } } });
  if (!org) return { error: 'not_found' };
  const { coming_soon: comingSoon, ...rest } = patch;
  const data = { ...rest };
  if (rest.enabled_modules !== undefined || comingSoon !== undefined) {
    // Only the optional verticals are edited here; markers such as 'gulati' / 'zephyr' / 'coming_soon' are kept.
    const verticals = rest.enabled_modules !== undefined ? rest.enabled_modules : org.enabled_modules.filter((m) => MODULES.includes(m));
    const markers = org.enabled_modules.filter((m) => !MODULES.includes(m) && m !== 'coming_soon');
    const soon = comingSoon !== undefined ? comingSoon : org.enabled_modules.includes('coming_soon');
    data.enabled_modules = [...verticals, ...markers, ...(soon ? ['coming_soon'] : [])];
  }
  const updated = await prisma.org.update({
    where: { id: orgId },
    data,
    select: { id: true, name: true, enabled_modules: true, valuation_method: true, valuation_multiple: true, valuation: true },
  });
  return { org: updated };
}

// Remove a workspace from the group (soft delete). Nothing is erased: it leaves the Group Dashboard and the company switcher, nobody
// can work in it, and it can be restored. The recruitment workspace and the one you are standing in cannot be removed.
async function removeWorkspace(orgGroupIds, orgId, { reason, confirm_name: confirmName }, user) {
  const org = await prisma.org.findFirst({ where: { id: orgId, org_group_id: { in: orgGroupIds } } });
  if (!org) return { error: 'not_found' };
  if (org.is_master_workspace) return { error: 'master_workspace' };
  if (org.id === user.org_id) return { error: 'current_workspace' };
  if (confirmName.trim().toLowerCase() !== org.name.trim().toLowerCase()) return { error: 'name_mismatch' };
  await prisma.org.update({ where: { id: orgId }, data: { deleted_at: new Date(), deleted_by: user.id, delete_reason: reason, status: 'inactive' } });
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'workspace_removed', entity_type: 'org', entity_id: orgId, reason, snapshot: { name: org.name, status_before: org.status } } });
  return { removed: true };
}

async function removedWorkspaces(orgGroupIds) {
  const rows = await prisma.org.findMany({
    where: { org_group_id: { in: orgGroupIds }, deleted_at: { not: null } },
    select: { id: true, name: true, deleted_at: true, deleted_by: true, delete_reason: true },
    orderBy: { deleted_at: 'desc' },
  });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.deleted_by).filter(Boolean) } }, select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ id: r.id, name: r.name, removed_at: r.deleted_at, removed_by: names.get(r.deleted_by) || null, reason: r.delete_reason }));
}

async function restoreWorkspace(orgGroupIds, orgId, user) {
  const org = await prisma.org.findFirst({ where: { id: orgId, org_group_id: { in: orgGroupIds }, deleted_at: { not: null } } });
  if (!org) return { error: 'not_found' };
  await prisma.org.update({ where: { id: orgId }, data: { deleted_at: null, deleted_by: null, delete_reason: null, status: 'active' } });
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'workspace_restored', entity_type: 'org', entity_id: orgId, reason: 'Restored from Group Settings', snapshot: { name: org.name } } });
  return { restored: true };
}

async function createOrganization(userId, currentOrgId, { name, slug, logo_url, timezone, default_currency }) {
  const currentOrg = await prisma.org.findUnique({ where: { id: currentOrgId }, select: { org_group_id: true } });
  if (!currentOrg) return { error: 'org_not_found' };
  const existing = await prisma.org.findUnique({ where: { slug } });
  if (existing) return { error: 'slug_taken' };

  const result = await withEmployeeCodeRetry(() => prisma.$transaction(async (tx) => {
    const org = await tx.org.create({
      data: { org_group_id: currentOrg.org_group_id, name, slug, logo_url: logo_url || null, timezone, default_currency },
      select: { id: true, name: true, slug: true, logo_url: true, status: true, timezone: true, default_currency: true },
    });
    const membership = await tx.orgMembership.create({
      data: { person_id: userId, org_id: org.id, role: 'admin', employee_code: await nextEmployeeCode(tx, org.id) },
      select: { id: true, org_id: true, role: true, employment_status: true, employee_code: true },
    });
    return { org, membership };
  }));
  return result;
}

// Client brief: default (Ahmedabad/Indore/Gurgaon) + custom locations, an
// Org-scoped directory used by calendars (holiday sets) and OrgMembership
// (an employee's office).
async function listLocations(orgId) {
  return prisma.location.findMany({ where: { org_id: orgId }, orderBy: { name: 'asc' } });
}

// The Offices page: every location with how many working people sit there and how many expense claims and calendars point at it.
// CCTV and biometric devices are not connected yet: each office reports them as "not_connected" until the integration exists.
// The people counted on an office card can be narrowed: work mode (remote / onsite / hybrid / not set), employee status (the default is
// everyone still working; 'working' | 'active' | 'on_leave' | 'pending_onboarding' | 'notice_period' | 'terminated' | 'all'), user type
// (full_time_employee | contractor) and department.
const OFFICE_STATUSES = ['working', 'active', 'on_leave', 'pending_onboarding', 'notice_period', 'terminated', 'all'];
const OFFICE_WORK_MODES = ['remote', 'onsite', 'hybrid', 'not_set'];
const OFFICE_USER_TYPES = ['full_time_employee', 'contractor'];
function officePeopleWhere(orgId, f = {}) {
  const status = OFFICE_STATUSES.includes(f.status) ? f.status : 'working';
  return {
    org_id: orgId,
    location_id: { not: null },
    ...(status === 'all' ? {} : { employment_status: status === 'working' ? { in: WORKING_STATUSES } : status }),
    ...(OFFICE_WORK_MODES.includes(f.work_mode) ? { work_mode: f.work_mode === 'not_set' ? null : f.work_mode } : {}),
    ...(OFFICE_USER_TYPES.includes(f.user_type) ? { worker_type: f.user_type } : {}),
    // the department of the membership, or (when the membership has none) the person's own
    ...(f.department_id ? { OR: [{ department_id: f.department_id }, { department_id: null, person: { department_id: f.department_id } }] } : {}),
  };
}

async function officesOverview(orgId, filters = {}) {
  const rows = await prisma.location.findMany({
    where: { org_id: orgId },
    orderBy: [{ is_default: 'desc' }, { name: 'asc' }],
    include: { _count: { select: { calendars: true, expense_claims: true } } },
  });
  const people = await prisma.orgMembership.groupBy({
    by: ['location_id'],
    where: officePeopleWhere(orgId, filters),
    _count: { _all: true },
  });
  const headcount = new Map(people.map((p) => [p.location_id, p._count._all]));
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    city: l.city,
    country: l.country,
    is_default: l.is_default,
    people_count: headcount.get(l.id) || 0,
    calendars: l._count.calendars,
    expense_claims: l._count.expense_claims,
    cctv: { status: 'not_connected', cameras: 0 },
    biometric: { status: 'not_connected', devices: 0 },
  }));
}

// An org has ONE default location: marking a location as the default moves
// the flag, so two defaults never coexist.
async function createLocation(orgId, { name, city, country, address, legal_name, letter_prefix, registration_info, is_default }) {
  const existing = await prisma.location.findUnique({ where: { org_id_name: { org_id: orgId, name } } });
  if (existing) return { error: 'name_taken' };
  const location = await prisma.$transaction(async (tx) => {
    if (is_default) await tx.location.updateMany({ where: { org_id: orgId, is_default: true }, data: { is_default: false } });
    return tx.location.create({ data: { org_id: orgId, name, city, country, address, legal_name: legal_name || null, letter_prefix: letter_prefix ? letter_prefix.toUpperCase() : null, registration_info: registration_info || null, is_default } });
  });
  return { location };
}

async function updateLocation(orgId, locationId, patch) {
  const location = await prisma.location.findFirst({ where: { id: locationId, org_id: orgId } });
  if (!location) return { error: 'not_found' };
  if (patch.name && patch.name !== location.name) {
    const taken = await prisma.location.findUnique({ where: { org_id_name: { org_id: orgId, name: patch.name } } });
    if (taken) return { error: 'name_taken' };
  }
  const updated = await prisma.$transaction(async (tx) => {
    if (patch.is_default) await tx.location.updateMany({ where: { org_id: orgId, is_default: true, id: { not: locationId } }, data: { is_default: false } });
    const data = { ...patch, ...(patch.letter_prefix ? { letter_prefix: patch.letter_prefix.toUpperCase() } : {}), ...(patch.letter_prefix === '' ? { letter_prefix: null } : {}), ...(patch.legal_name === '' ? { legal_name: null } : {}), ...(patch.registration_info === '' ? { registration_info: null } : {}) };
    return tx.location.update({ where: { id: locationId }, data });
  });
  return { location: updated };
}

// Blocked while anything still points at the location (employees, calendars,
// expense claims) — reassign them first rather than leave them dangling.
async function deleteLocation(orgId, locationId) {
  const location = await prisma.location.findFirst({ where: { id: locationId, org_id: orgId } });
  if (!location) return { error: 'not_found' };
  const [employees, calendars, claims] = await Promise.all([
    prisma.orgMembership.count({ where: { location_id: locationId } }),
    prisma.calendar.count({ where: { location_id: locationId } }),
    prisma.expenseClaim.count({ where: { location_id: locationId } }),
  ]);
  if (employees || calendars || claims) return { error: 'in_use', employees, calendars, claims };
  await prisma.location.delete({ where: { id: locationId } });
  return { deleted: true };
}

const MEMBERSHIP_DETAIL_SELECT = {
  id: true,
  org_id: true,
  employee_code: true,
  joined_at: true,
  appointment_date: true,
  probation_end_date: true,
  left_at: true,
  notice_start_date: true,
  notice_end_date: true,
  bench_start_date: true,
  bench_end_date: true,
  role: true,
  employment_status: true,
  person: { select: { id: true, name: true, email: true, phone: true, active: true, is_group_superadmin: true } },
  location: { select: { id: true, name: true } },
  shift: { select: { id: true, name: true, start_minutes: true, end_minutes: true, grace_minutes: true } },
  manager: { select: { id: true, person: { select: { id: true, name: true } } } },
  hr_poc: { select: { id: true, name: true } },
  sourcing_poc: { select: { id: true, name: true } },
  referred_by: true,
  department: { select: { id: true, name: true } },
  designation: { select: { id: true, name: true } },
  custom_role: { select: { id: true, name: true } },
  legacy_role: true,
  legacy_locked_until: true,
  team: { select: { id: true, name: true } },
  work_mode: true,
  worker_type: true,
  vendor_account: { select: { id: true, name: true } },
  vendor_rate: true,
  vendor_rate_currency: true,
};

// A person as shown in the reporting view: enough to recognise and link them.
const PERSON_CARD_SELECT = {
  id: true,
  employee_code: true,
  employment_status: true,
  person: { select: { name: true, email: true } },
  designation: { select: { name: true } },
  department: { select: { name: true } },
};

function personCard(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.person?.name || null,
    email: row.person?.email || null,
    employee_code: row.employee_code,
    designation: row.designation?.name || null,
    department: row.department?.name || null,
    employment_status: row.employment_status,
  };
}

// An employee's reporting view: their manager, their direct reports, and
// their team (lead + members). Directory-level info — the same people the org
// chart shows every member — so any member of the org may read it.
async function getReporting(orgId, membershipId) {
  const me = await prisma.orgMembership.findFirst({
    where: { id: membershipId, org_id: orgId },
    select: { id: true, manager_id: true, team_id: true },
  });
  if (!me) return null;
  const active = { employment_status: { not: 'terminated' } };
  const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
  const [manager, reports, team] = await Promise.all([
    me.manager_id ? prisma.orgMembership.findFirst({ where: { id: me.manager_id, org_id: orgId }, select: PERSON_CARD_SELECT }) : null,
    prisma.orgMembership.findMany({ where: { org_id: orgId, manager_id: me.id, ...active }, select: PERSON_CARD_SELECT }),
    me.team_id
      ? prisma.team.findFirst({
        where: { id: me.team_id, org_id: orgId },
        select: {
          id: true,
          name: true,
          lead: { select: PERSON_CARD_SELECT },
          members: { where: active, select: PERSON_CARD_SELECT },
        },
      })
      : null,
  ]);
  return {
    manager: personCard(manager),
    direct_reports: reports.map(personCard).sort(byName),
    team: team
      ? { id: team.id, name: team.name, lead: personCard(team.lead), members: team.members.map(personCard).sort(byName) }
      : null,
  };
}

/**
 * Who is working at a client site today (Group Travel > Deployments): a person on an approved / active deployment, still active on it, whose
 * dates cover today and who works at the client's office (or hybrid), not remotely. Keyed by user id.
 */
async function clientSiteByUser(userIds) {
  if (!userIds.length) return new Map();
  const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const people = await prisma.groupDeploymentPerson.findMany({
    where: {
      user_id: { in: userIds }, status: 'active',
      deployment: { status: { in: ['approved', 'active'] }, deleted_at: null, start_date: { lte: today }, actual_end_date: null },
    },
    select: { user_id: true, arrangement: true, start_date: true, end_date: true, deployment: { select: { id: true, code: true, title: true, client_name: true, client_location: true, working_arrangement: true, expected_end_date: true } } },
  });
  const out = new Map();
  for (const p of people) {
    const arrangement = p.arrangement === 'inherit' ? p.deployment.working_arrangement : p.arrangement;
    if (arrangement === 'remote') continue;
    if (p.start_date && p.start_date > today) continue;
    const until = p.end_date || p.deployment.expected_end_date;
    if (until && until < today) continue;
    out.set(p.user_id, { deployment_id: p.deployment.id, code: p.deployment.code, title: p.deployment.title, client_name: p.deployment.client_name, location: p.deployment.client_location || null, arrangement, until: until ? until.toISOString().slice(0, 10) : null });
  }
  return out;
}

async function listMemberships(orgId, { search, include_terminated }) {
  const rows = await prisma.orgMembership.findMany({
    where: {
      org_id: orgId,
      ...(include_terminated ? {} : { employment_status: { not: 'terminated' } }),
      ...(search
        ? { person: { name: { contains: search, mode: 'insensitive' } } }
        : {}),
    },
    orderBy: { joined_at: 'asc' },
    select: MEMBERSHIP_DETAIL_SELECT,
  });
  const sites = await clientSiteByUser([...new Set(rows.map((r) => r.person?.id).filter(Boolean))]);
  return rows.map((r) => ({ ...r, client_site: sites.get(r.person?.id) || null }));
}

async function getMembership(orgId, membershipId) {
  return prisma.orgMembership.findFirst({
    where: { id: membershipId, org_id: orgId },
    select: MEMBERSHIP_DETAIL_SELECT,
  });
}

// HR/Sourcing POC + location/shift/manager/directory mapping — client brief
// "Stakeholder & HR POC mapping". A manager must be a membership in the
// same org (can't report to someone at a different company).
async function updateMembership(orgId, membershipId, patch, actorUserId = null) {
  const membership = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId } });
  if (!membership) return { error: 'not_found' };

  if (patch.manager_id) {
    if (patch.manager_id === membershipId) return { error: 'self_manager' };
    const manager = await prisma.orgMembership.findFirst({ where: { id: patch.manager_id, org_id: orgId } });
    if (!manager) return { error: 'manager_not_found' };
  }

  if (patch.team_id) {
    const team = await prisma.team.findFirst({ where: { id: patch.team_id, org_id: orgId } });
    if (!team) return { error: 'team_not_found' };
  }

  if (patch.employee_code) {
    const clash = await prisma.orgMembership.findFirst({
      where: { org_id: orgId, employee_code: patch.employee_code, NOT: { id: membershipId } },
      select: { id: true },
    });
    if (clash) return { error: 'employee_code_taken' };
  }

  const worker = await resolveWorkerFields(orgId, membership, patch);
  if (worker.error) return worker;
  const data = { ...patch };
  for (const key of WORKER_FIELDS) delete data[key];
  Object.assign(data, worker.data);
  // Team is effective-dated: the change goes through TeamMembershipPeriod
  // (which also moves the team_id pointer), never a plain overwrite.
  // Notice period: LWD can't precede the notice date; exiting records left_at
  // (the LWD, else today) so reports stop counting the person after it.
  const noticeStart = data.notice_start_date !== undefined ? data.notice_start_date : membership.notice_start_date;
  const lwd = data.notice_end_date !== undefined ? data.notice_end_date : membership.notice_end_date;
  if (noticeStart && lwd && lwd < noticeStart) return { error: 'lwd_before_notice' };
  const benchFix = require('../bench/bench.service').normalizeBench(membership, data);
  if (benchFix.error) return benchFix;
  // Joining date: can't come after the person's last working day / exit date.
  const lastDay = lwd || membership.left_at;
  if (data.joined_at && lastDay && data.joined_at > lastDay) return { error: 'joined_after_exit' };
  if (data.appointment_date && lastDay && data.appointment_date > lastDay) return { error: 'appointed_after_exit' };
  // The appointment date follows the joining date while the two are the same (or no appointment date was set) and none was given.
  if (data.joined_at && data.appointment_date === undefined) {
    const same = !membership.appointment_date || String(membership.appointment_date.toISOString()).slice(0, 10) === String(membership.joined_at.toISOString()).slice(0, 10);
    if (same) data.appointment_date = data.joined_at;
  }
  if (data.appointment_date === null) data.appointment_date = data.joined_at || membership.joined_at;
  if (data.employment_status === 'terminated' && membership.employment_status !== 'terminated' && !membership.left_at) {
    data.left_at = lwd || new Date(new Date().toISOString().slice(0, 10));
  }
  if (data.employment_status && data.employment_status !== 'terminated' && membership.employment_status === 'terminated') data.left_at = null;

  const teamChange = data.team_id !== undefined && data.team_id !== membership.team_id;
  const teamEffective = data.team_effective_date;
  delete data.team_id;
  delete data.team_effective_date;

  const updated = await prisma.$transaction(async (tx) => {
    if (teamChange) {
      const result = await allocationsService.changeTeam(orgId, actorUserId, membershipId, patch.team_id, teamEffective, tx);
      if (result.error) throw Object.assign(new Error(result.error), { code: result.error });
    }
    // A contractor is always a self-service 'employee' in the portal, on the
    // User row too (the role a membership-less login falls back to).
    if (data.role) await tx.user.update({ where: { id: membership.person_id }, data: { role: data.role } });
    return tx.orgMembership.update({ where: { id: membershipId }, data, select: MEMBERSHIP_DETAIL_SELECT });
  }).catch((err) => {
    if (err.code === 'future_team_change') return { error: 'future_team_change' };
    throw err;
  });
  if (updated.error) return updated;
  // an employee marked exited by hand gets the same FnF record the nightly job creates
  if (data.employment_status === 'terminated' && membership.employment_status !== 'terminated') {
    await require('../../lib/fnf').ensureFnf(prisma, orgId, membershipId, updated.left_at || data.left_at || null);
  }
  return { membership: updated };
}

// Bank + emergency contact. Kept out of MEMBERSHIP_DETAIL_SELECT on purpose:
// that read is open to every member of the org; this one is admin-or-self.
const PERSONAL_SELECT = {
  id: true,
  person: { select: { name: true, personal_email: true } },
  bank_account_holder: true,
  bank_name: true,
  bank_account_number: true,
  bank_ifsc: true,
  bank_branch: true,
  aadhaar_number: true,
  pan_number: true,
  emergency_contact_name: true,
  emergency_contact_relation: true,
  emergency_contact_phone: true,
  emergency_contact_email: true,
  date_of_birth: true,
  personal_details_updated_at: true,
  documents_verified_at: true,
  documents_verified_by: true,
};

/** The stored verifier id is shown as a name. */
async function withVerifier(row) {
  if (!row) return row;
  const { documents_verified_by: by, person, ...rest } = row;
  const user = by ? await prisma.user.findUnique({ where: { id: by }, select: { name: true } }) : null;
  return { ...rest, person: { name: person?.name }, personal_email: person?.personal_email || null, documents_verified_by_name: user?.name || null };
}

async function getPersonalDetails(orgId, membershipId) {
  return withVerifier(await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: PERSONAL_SELECT }));
}

async function setDocumentVerification(orgId, membershipId, verified, actorId) {
  const existing = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: { id: true, documents_verified_at: true } });
  if (!existing) return null;
  if (Boolean(existing.documents_verified_at) !== verified) {
    await prisma.$transaction([
      prisma.orgMembership.update({ where: { id: membershipId }, data: { documents_verified_at: verified ? new Date() : null, documents_verified_by: verified ? actorId : null } }),
      prisma.auditLog.create({ data: { actor_id: actorId, org_id: orgId, action: verified ? 'documents_verified' : 'documents_unverified', entity_type: 'org_membership', entity_id: membershipId, reason: 'Employee profile', snapshot: { verified } } }),
    ]);
  }
  return getPersonalDetails(orgId, membershipId);
}

async function updatePersonalDetails(orgId, membershipId, patch) {
  const existing = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: { id: true, person_id: true } });
  if (!existing) return null;
  const { personal_email: personalEmail, ...rest } = patch;
  const data = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  // the personal address belongs to the person, not to one company's membership
  if (personalEmail !== undefined) await prisma.user.update({ where: { id: existing.person_id }, data: { personal_email: personalEmail } });
  return withVerifier(await prisma.orgMembership.update({ where: { id: membershipId }, data: { ...data, personal_details_updated_at: new Date() }, select: PERSONAL_SELECT }));
}

/**
 * Personal addresses found on candidate profiles (Profiles) for people of this company who have none saved. The two records are not
 * linked, so a match is only a suggestion: by phone number (last 10 digits), else by exactly the same name. HR confirms each one.
 */
async function personalEmailSuggestions(orgId, membershipId) {
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true, is_master_workspace: true } });
  const members = await prisma.orgMembership.findMany({
    where: { org_id: orgId, ...(membershipId ? { id: membershipId } : { employment_status: { not: 'terminated' } }), person: { personal_email: null } },
    select: { id: true, employee_code: true, person: { select: { name: true, email: true, phone: true } } },
  });
  if (!members.length) return [];
  const groupOrgs = await prisma.org.findMany({ where: { org_group_id: org.org_group_id }, select: { id: true } });
  const inGroup = { org_id: { in: groupOrgs.map((o) => o.id) } };
  const profiles = await prisma.profile.findMany({
    where: { deleted_at: null, email: { not: null }, ...(org.is_master_workspace ? { OR: [inGroup, { org_id: null }] } : inGroup) },
    select: { name: true, email: true, phone: true },
  });
  const digits = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
  const words = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return members.map((m) => {
    const phone = digits(m.person.phone);
    const found = new Map();
    for (const p of profiles) {
      const email = p.email.trim().toLowerCase();
      if (!email || email === m.person.email.toLowerCase()) continue;
      const match = phone && digits(p.phone) === phone ? 'phone' : words(p.name) === words(m.person.name) ? 'name' : null;
      if (match && found.get(email)?.match !== 'phone') found.set(email, { email, match });
    }
    const suggestions = [...found.values()].sort((a, b) => Number(b.match === 'phone') - Number(a.match === 'phone')).slice(0, 3);
    return { org_membership_id: m.id, name: m.person.name, employee_code: m.employee_code, suggestions };
  }).filter((r) => r.suggestions.length).sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  personalEmailSuggestions,
  removeWorkspace,
  removedWorkspaces,
  restoreWorkspace,
  officesOverview,
  getReporting,
  getPersonalDetails,
  updatePersonalDetails,
  setDocumentVerification,
  updateSettings,
  listMyMemberships,
  listOrgs,
  createOrganization,
  listMemberships,
  getMembership,
  listLocations,
  createLocation,
  updateLocation,
  deleteLocation,
  updateMembership,
  updateValuation,
};
