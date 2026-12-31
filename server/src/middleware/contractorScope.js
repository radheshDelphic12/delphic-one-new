// Contractors get a simplified portal: their assigned projects, the holiday
// calendar(s) that apply to them, and their monthly timesheet — nothing else.
// Checked inside authenticate() (every protected router goes through it), so
// a new router is closed to contractors by default rather than by opt-in.
// Role-level gates still apply on top: a contractor is always role 'employee',
// so admin-only timesheet routes (approvals, overview, locks) stay 403.

const CONTRACTOR_ALLOWED = [
  ['GET', /^\/api\/v1\/users\/me$/],
  ['GET', /^\/api\/v1\/orgs\/me\/memberships$/],
  ['POST', /^\/api\/v1\/auth\/(change-password|switch-org)$/],
  ['*', /^\/api\/v1\/notifications(\/|$)/],
  ['GET', /^\/api\/v1\/calendars\/me$/],
  ['*', /^\/api\/v1\/timesheets(\/|$)/],
  // The timesheet grid checks whether the day is a leave day.
  ['GET', /^\/api\/v1\/leave\/day-status$/],
  // Location check-in: open to a contractor only when an admin switches "full-time only" off (the service refuses otherwise).
  ['GET', /^\/api\/v1\/location-checkin\/(today|mine)$/],
  ['POST', /^\/api\/v1\/location-checkin\/check-(in|out)$/],
  // Contractor check-in / check-out: a plain clock, no location.
  ['GET', /^\/api\/v1\/contractor-checkin\/(today|mine)$/],
  ['POST', /^\/api\/v1\/contractor-checkin\/check-(in|out)$/],
  ['GET', /^\/api\/v1\/tasks\/mine$/],
  // Their own ID card (Settings > My ID card).
  ['GET', /^\/api\/v1\/id-cards\/mine(\/photo)?$/],
  ['PATCH', /^\/api\/v1\/tasks\/[^/]+$/],
  // Password Logger: only the logins shared with them, to view (the service checks the grant).
  ['GET', /^\/api\/v1\/vault$/],
  ['POST', /^\/api\/v1\/vault\/[0-9a-f-]+\/reveal$/],
];

function contractorMayAccess(method, originalUrl) {
  const path = originalUrl.split('?')[0].replace(/\/+$/, '');
  return CONTRACTOR_ALLOWED.some(([m, pattern]) => (m === '*' || m === method) && pattern.test(path));
}

module.exports = { contractorMayAccess, CONTRACTOR_ALLOWED };
