/**
 * Which permission each API route needs once a company is on the permission model.
 *
 * One table for every route, checked by lib/access/guard.js on every request (not only in the screens). The first rule whose
 * pattern matches wins. A rule's `need` is:
 *   'open'            any signed-in member (their own records, or a shared lookup; the service still limits what is returned)
 *   'admin'           the company Admin or the Super Admin only
 *   'basic.<item>'    a default basic access item (an Admin can take one away from a person)
 *   '<module>.<act>'  that permission, at any scope (own / team / all are applied inside the service, as before)
 *   [a, b]            any one of them
 * A rule may also split by method: { GET: need, POST: need, ..., '*': need }.
 *
 * Anything no rule matches needs 'admin': a route added later is closed until it gets a rule here (a test lists every route).
 */
const mutating = (need) => ({ GET: 'open', '*': need });

const RULES = [
  // ---- Sign-in, health, self-service and shared lookups
  [/^\/(auth|client-errors|health|public)(\/|$)/, 'open'],
  [/^\/users\/(me|directory)(\/|$)/, 'open'],
  [/^\/notifications(\/|$)/, 'open'],
  [/^\/access(\/|$)/, 'open'], // the module decides (who may read or change what) per endpoint
  [/^\/roles\/catalog$/, 'open'],
  [/^\/roles(\/|$)/, 'admin'],
  [/^\/dashboard(\/|$)/, 'basic.home'],
  [/^\/(comments|documents)(\/|$)/, 'open'], // limited to the record's own people by lib/entityAccess
  [/^\/interviews(\/|$)/, 'basic.calendar'],
  [/^\/tasks\/mine$/, 'open'],
  [/^\/tasks\/[^/]+$/, 'open'],
  [/^\/tasks(\/|$)/, 'admin'],

  // ---- Users, invites
  [/^\/users(\/|$)/, { GET: 'users.view', POST: 'users.create', '*': 'users.update' }],
  [/^\/invites\/outbox$/, 'users.view'],
  [/^\/invites(\/|$)/, 'users.create'],

  // ---- People
  [/^\/orgs\/me(\/|$)/, 'open'],
  [/^\/orgs\/announcements(\/wishes|\/gifs)?$/, 'basic.home'],
  [/^\/orgs\/locations(\/|$)/, { GET: 'basic.offices', '*': 'hr_settings.update' }],
  [/^\/orgs\/personal-email-suggestions$/, 'people.update'],
  [/^\/orgs\/memberships\/[^/]+\/details$/, { GET: 'people.view', '*': 'people.update' }],
  [/^\/orgs\/memberships\/[^/]+\/document-verification$/, 'people.update'],
  [/^\/orgs\/memberships\/[^/]+\/reporting$/, 'open'],
  [/^\/orgs\/memberships\/[^/]+\/joining-date$/, 'people.update'],
  [/^\/orgs\/memberships\/[^/]+$/, { GET: 'basic.people_directory', DELETE: 'people.delete', '*': 'people.update' }],
  [/^\/orgs\/memberships$/, 'basic.people_directory'],
  [/^\/orgs\/bench$/, 'people.view'],
  [/^\/orgs(\/|$)/, 'admin'],
  [/^\/org-chart(\/|$)/, 'basic.org_chart'],
  [/^\/departments(\/|$)/, mutating('hr_settings.update')],
  [/^\/designations(\/|$)/, mutating('hr_settings.update')],
  [/^\/teams(\/|$)/, mutating('hr_settings.update')],
  [/^\/integrations\/teams(\/|$)/, 'open'], // only says whether the Teams meeting option is on
  [/^\/profile-photo(\/|$)/, 'open'], // everyone sets their own picture and sees colleagues' in the same company
  [/^\/vault(\/|$)/, 'open'], // Password Logger: the service decides which logins a person sees and may manage
  [/^\/our-group(\/|$)/, 'open'], // every employee reads; the service decides what they see and who may upload
  [/^\/id-cards\/mine(\/photo)?$/, 'open'], // one's own card, read only
  [/^\/id-cards(\/|$)/, 'people.update'],
  [/^\/door-access(\/|$)/, 'people.update'],
  [/^\/policies(\/|$)/, { GET: 'basic.policies', '*': 'hr_settings.update' }],
  [/^\/internal-jobs(\/|$)/, 'basic.internal_jobs'],
  [/^\/asset-tickets(\/|$)/, 'open'], // own tickets for everyone; working all tickets needs Assets > Edit (the service checks)
  [/^\/subscription-requests\/mine(\/|$)/, 'basic.home'], // anyone asks for a subscription for themselves
  [/^\/subscription-requests(\/|$)/, { GET: 'assets.view', '*': 'assets.update' }], // whoever edits Assets decides
  [/^\/subscriptions(\/|$)/, { GET: 'assets.view', POST: 'assets.create', DELETE: 'assets.delete', '*': 'assets.update' }], // People > Subscriptions: same access as Assets
  [/^\/assets(\/|$)/, { GET: 'assets.view', POST: 'assets.create', DELETE: 'assets.delete', '*': 'assets.update' }],
  [/^\/allocations(\/|$)/, { GET: 'allocations.view', '*': 'allocations.manage' }],

  // ---- Time and attendance
  [/^\/calendars\/me$/, 'open'],
  [/^\/calendars\/[^/]+\/holidays(\/export)?$/, { GET: 'open', '*': 'holidays.update' }],
  [/^\/calendars\/projects\/client-options$/, 'project_calendar.update'],
  [/^\/calendars\/projects(\/|$)/, { GET: 'open', '*': 'project_calendar.update' }], // assigned projects only, unless they hold Project calendar
  [/^\/calendars\/(assignments|members)\/[^/]+$/, 'holidays.view'],
  [/^\/calendars\/[^/]+\/employees$/, 'holidays.view'],
  [/^\/calendars\/?$/, { GET: 'open', '*': 'holidays.update' }],
  [/^\/calendars(\/|$)/, 'holidays.update'],

  [/^\/attendance\/(me|shifts)$/, { GET: 'open', '*': 'hr_settings.update' }],
  [/^\/attendance\/shifts\/[^/]+$/, 'hr_settings.update'],
  [/^\/employee-emails(\/|$)/, 'people.update'], // onboarding / exit emails are HR work
  [/^\/resignations\/(mine|team|settings)$/, { GET: 'open', '*': 'admin' }],
  [/^\/resignations\/[^/]+\/(withdraw|manager-review)$/, 'open'],
  [/^\/resignations\/?$/, { POST: 'open', '*': 'people.update' }],
  [/^\/resignations\/[^/]+\/(approve|reject|start-fnf)$/, 'people.update'],
  [/^\/attendance\/regularization-requests\/mine$/, 'open'],
  [/^\/attendance\/regularization-requests\/[^/]+\/decision$/, 'regularization.approve'],
  [/^\/attendance\/regularization-requests$/, { GET: 'regularization.view', '*': 'open' }],
  [/^\/attendance\/?$/, 'attendance.view'],
  [/^\/attendance(\/|$)/, 'attendance.update'],
  [/^\/attendance-dashboard\/offices$/, { GET: 'open', '*': 'hr_settings.update' }],
  // Work locations away from the base office: anyone may read their own / their reports' (the service checks), admin / HR write.
  [/^\/attendance-dashboard\/work-locations(\/|$)/, { GET: 'open', '*': ['hr_settings.update', 'attendance_dashboard.work_location'] }],
  [/^\/attendance-dashboard\/work-sites(\/|$)/, 'hr_settings.update'],
  // Their own record, or their reports': the service limits it. Holding the Attendance dashboard permission widens it to everyone (see modulesOf).
  [/^\/attendance-dashboard(\/|$)/, 'open'],

  // Location check-in (Delphic Global): the employee's own check-in is open; the report and office points need the report permission.
  [/^\/location-checkin\/(today|check-in|check-out|mine|settings)$/, { GET: 'open', POST: 'open', '*': 'hr_settings.update' }],
  [/^\/location-checkin\/(records|sessions)\/[^/]+\/selfie$/, 'open'], // its owner, or a report reader: the service decides
  [/^\/location-checkin\/(records|sessions)\/[^/]+$/, { '*': 'hr_settings.update' }], // an admin corrects or removes a record
  [/^\/location-checkin\/(offices|shifts)\/[^/]+$/, { '*': 'hr_settings.update' }],
  [/^\/location-checkin(\/|$)/, 'location_checkin.view'],

  // Contractor check-in (Delphic Global, no location): the contractor's own clock is open; the report needs the same permission as the
  // location check-in report, and a correction needs HR settings.
  [/^\/contractor-checkin\/(today|check-in|check-out|mine)$/, 'open'],
  [/^\/contractor-checkin\/sessions\/[^/]+$/, { '*': 'hr_settings.update' }],
  [/^\/contractor-checkin(\/|$)/, 'location_checkin.view'],

  // Whistleblower (Delphic Global): everyone may raise and follow their own concerns; who sees which case is decided in the service
  // from the handlers an admin set for each category. Settings and categories need Whistleblower > manage.
  [/^\/whistleblower\/settings$/, { GET: 'basic.whistleblower', '*': 'whistleblower.manage' }],
  [/^\/whistleblower\/categories(\/|$)/, 'whistleblower.manage'],
  [/^\/whistleblower(\/|$)/, 'basic.whistleblower'],
  // Employee Feedback (Delphic Global): everyone may give and follow their own feedback; only the board (named by an admin) reads it, decided in the
  // service. Naming the board needs Employee Feedback > manage.
  [/^\/employee-feedback\/board$/, 'employee_feedback.manage'],
  [/^\/employee-feedback(\/|$)/, 'basic.employee_feedback'],
  // Team Feedback (Delphic Global): everyone may give feedback about a colleague; only the viewers an admin names (and the admins who manage it) read it,
  // decided in the service. Naming the viewers needs Team Feedback > manage.
  [/^\/team-feedback\/viewers$/, 'team_feedback.manage'],
  [/^\/team-feedback(\/|$)/, 'basic.team_feedback'],
  // Employee projects (People): a view-only register with no money. Anyone may ask whether they can open it; the service decides who reads it
  // (admins, plus the people an admin names). Naming those people needs Employee projects > manage.
  [/^\/employee-projects\/viewers$/, 'employee_projects.manage'],
  [/^\/employee-projects(\/|$)/, 'basic.employee_projects'],

  [/^\/leave\/(types|day-status|balances\/me|requests\/me)$/, { GET: 'open', '*': 'leave.update' }],
  // the employee's own leave history and weekend-holiday comp offs
  [/^\/leave\/(balances\/history\/me|comp-off\/weekend-holidays\/me)$/, { GET: 'open', '*': 'leave.update' }],
  [/^\/leave\/requests$/, { GET: ['leave.view', 'leave.approve'], '*': 'open' }],
  [/^\/leave\/requests\/[^/]+\/cancel$/, 'open'],
  [/^\/leave\/requests(\/|$)/, 'leave.approve'],
  [/^\/leave\/balances\/overview$/, ['leave.view', 'leave.update']],
  [/^\/leave(\/|$)/, { GET: ['leave.view', 'leave.update'], '*': 'leave.update' }],

  [/^\/timesheets\/locks(\/|$)/, 'timesheets.lock'],
  [/^\/timesheets\/entries\/admin(\/|$)/, 'timesheets.update'],
  [/^\/timesheets\/entries\/[^/]+\/admin$/, 'timesheets.update'],
  [/^\/timesheets\/overtime-tickets\/(admin|employee-projects)$/, 'overtime.update'],
  [/^\/timesheets\/overtime-tickets\/[^/]+\/admin$/, 'overtime.update'],
  [/^\/timesheets\/overtime-tickets\/[^/]+$/, { DELETE: 'overtime.update', '*': 'open' }],
  [/^\/timesheets\/(entries|overview)$/, { GET: 'timesheets.view', '*': 'open' }], // POST /entries logs the caller's own hours
  [/^\/timesheets\/regularization-tickets$/, ['timesheets.view', 'regularization.view']],
  [/^\/timesheets\/approval-policy$/, { GET: 'open', '*': 'timesheets.approve' }],
  [/^\/timesheets(\/|$)/, 'open'], // own entries, manager approvals, OT tickets, regularization: limited to own / reports by the service

  // ---- Finance
  // HR letters: templates and the serial number format are Letters > manage; issuing, cancelling and previewing is Letters > create; reading is Letters > view.
  [/^\/letters\/(fields|templates)(\/|$)/, { GET: ['letters.view', 'letters.create'], '*': 'letters.manage' }],
  [/^\/letters(\/|$)/, { GET: 'letters.view', '*': 'letters.create' }],

  // Vendor portal: vendors use their own login (never reaches company auth); the company-side screens use the permissions below.
  [/^\/vendor-portal(\/|$)/, 'open'],
  [/^\/vendor-portal-admin\/vendors\/[^/]+\/users$/, 'vendor_portal.manage'],
  [/^\/vendor-portal-admin\/users\/[^/]+$/, 'vendor_portal.manage'],
  [/^\/vendor-portal-admin\/bank-requests\/[^/]+\/(approve|reject)$/, 'vendor_portal.manage'],
  [/^\/vendor-portal-admin\/vendors(\/|$)/, 'vendor_portal.view'],
  [/^\/vendor-portal-admin\/requirements\/[^/]+\/vendors$/, { GET: ['vendor_portal.view', 'vendor_portal.share'], '*': 'vendor_portal.share' }],
  [/^\/vendor-portal-admin\/submissions(\/|$)/, 'open'], // the point of contact of a vendor may decide without the permission; the service limits what is listed
  [/^\/vendor-portal-admin\/invoices(\/|$)/, { GET: 'vendor_portal.view', '*': 'vendor_portal.manage' }],

  // Document Centre: what is on file for clients, vendors and employees, signing, and storage. Signing is by the signer only (the service checks who).
  [/^\/document-centre\/stamp$/, { GET: ['documents.view', 'documents.sign'], '*': 'documents.manage' }],
  // a document sent to someone is theirs to open and act on; the service keeps each request to its own people
  [/^\/document-centre\/signatures\/me(\/|$)/, 'open'],
  [/^\/document-centre\/sign-requests\/[^/]+\/(sign|seen|decline|original|current|signed)$/, 'open'],
  [/^\/document-centre\/sign-requests\/[^/]+\/sign-and-send$/, 'documents.sign'],
  [/^\/document-centre\/sign-requests$/, { GET: 'open', '*': 'documents.upload' }],
  [/^\/document-centre\/sign-requests(\/|$)/, { GET: ['documents.view', 'documents.sign'], '*': 'documents.upload' }],
  [/^\/document-centre\/signers$/, ['documents.view', 'documents.upload', 'documents.sign']],
  [/^\/document-centre\/sign-templates(\/|$)/, { GET: ['documents.view', 'documents.upload', 'documents.sign'], '*': 'documents.manage' }],
  [/^\/document-centre\/(requirements|cleanup)(\/|$)/, { GET: 'documents.view', '*': 'documents.manage' }],
  [/^\/document-centre(\/|$)/, 'documents.view'],
  [/^\/payroll\/(payslips\/me|salary-structures\/me)$/, 'basic.payslips'],
  [/^\/payroll\/payslips\/[^/]+$/, 'open'], // the service returns only the caller's own payslip unless they hold payroll.view (see payroll.routes)
  [/^\/payroll\/increment-reminders(\/|$)/, 'increments.receive'],
  [/^\/payroll\/runs(\/[^/]+\/(process|refresh))?$/, { GET: 'payroll.view', '*': 'payroll.approve' }],
  [/^\/payroll\/runs\/[^/]+\/(email|mail-status)$/, { GET: 'payroll.view', '*': 'payroll.approve' }],
  [/^\/payroll(\/|$)/, { GET: 'payroll.view', POST: 'payroll.create', '*': 'payroll.update' }],
  [/^\/billing(\/|$)/, { GET: 'billing.view', POST: 'billing.create', DELETE: 'billing.delete', '*': 'billing.update' }],
  [/^\/profitability\/me$/, 'open'],
  [/^\/profitability(\/|$)/, 'analytics.view'],
  [/^\/analytics(\/|$)/, { GET: 'analytics.view', '*': 'analytics.update' }],
  [/^\/financials(\/|$)/, { GET: 'financials.view', POST: 'financials.create', DELETE: 'financials.delete', '*': 'financials.update' }],
  [/^\/calculations(\/|$)/, { GET: ['analytics.view', 'financials.view', 'finance.view'], '*': ['analytics.update', 'financials.update'] }],
  [/^\/expenses\/claims\/approvals$/, 'open'],
  [/^\/expenses\/claims\/[^/]+\/reimburse$/, 'finance.approve'],
  [/^\/expenses\/claims\/[^/]+\/decision$/, 'open'], // the claim's approvers decide; the service checks
  [/^\/expenses\/claims\/me$/, 'basic.expenses'],
  [/^\/expenses\/claims\/[^/]+$/, 'basic.expenses'], // change or withdraw their own claim
  [/^\/expenses\/claims$/, { GET: 'finance.view', '*': 'basic.expenses' }],
  [/^\/expenses\/vendor-payments\/[^/]+\/(decision|pay)$/, 'finance.approve'],
  [/^\/expenses(\/|$)/, { GET: 'finance.view', POST: 'finance.create', '*': 'finance.update' }],
  [/^\/vendor-commissions\/[^/]+\/(decision|pay)$/, 'finance.approve'],
  [/^\/(vendor-commissions|accounting|external-access|wallets)(\/|$)/, { GET: 'finance.view', POST: 'finance.create', DELETE: 'finance.delete', '*': 'finance.update' }],
  [/^\/finance-categories(\/|$)/, mutating('finance.update')],
  [/^\/(trading|contracts|projects)(\/|$)/, { GET: 'business.view', POST: 'business.create', DELETE: 'business.delete', '*': 'business.update' }],
  [/^\/superadmin\/whoami$/, 'open'], // the route itself is Super Admin only (authorizeSuperadmin); the snapshot viewer calls it
  [/^\/adoption\/visit$/, 'open'], // counting that a screen was opened (the route keeps only the screen path)
  [/^\/adoption(\/|$)/, 'admin'], // Adoption dashboard: the group admin (all companies) or a company Admin (their own); the route checks
  [/^\/(group-cash|super-dashboard|hiring|group-offices|group-seating|group-map|group-companies|group-tax|storage)(\/|$)/, 'admin'],
  [/^\/group-teams(\/|$)/, 'admin'], // group superadmin (the route checks)
  [/^\/group-directory(\/|$)/, 'admin'], // group superadmin (the route checks)
  [/^\/month-locks(\/|$)/, 'admin'], // Group Dashboard > Month lock: group superadmin (the route checks)
  [/^\/group-marketing(\/|$)/, 'admin'], // group superadmin (the route checks)
  [/^\/my-campaigns(\/|$)/, 'open'], // campaigns shared with the signed-in email; the service checks the access level
  [/^\/group-expenses\/requests(\/|$)/, 'open'], // the route lets in the listed requesters and the group superadmin
  [/^\/group-expenses(\/|$)/, 'admin'], // group superadmin (the route checks)
  [/^\/seating(\/|$)/, { GET: ['people.view', 'hr_settings.view', 'hr_settings.update'], '*': 'hr_settings.update' }], // People > Seating
  [/^\/meeting-rooms\/bookings(\/|$)/, 'open'], // everyone books; cancelling is the booker's or HR's (the service checks)
  [/^\/meeting-rooms(\/|$)/, { GET: 'open', '*': 'hr_settings.update' }], // People > Meeting rooms: rooms are managed by HR settings
  [/^\/cross-teams(\/|$)/, { GET: 'open', '*': 'people.update' }], // the teams of the company; setting an employee's teams needs People > Edit
  [/^\/portfolio(\/|$)/, { GET: 'open', '*': 'admin' }], // a portfolio company's P&L (Acconcy investee workspace): everyone in it reads, its Admin enters figures and locks months
  // Group Travel > client deployments, the door for everyone else (/deployments): a person's own deployments, onsite logs and expenses,
  // the approval steps that name them, and the Finance queue. The service limits each call to what the person is part of (and the
  // Finance routes to people who hold Finance work); the group admin's door is /super-dashboard/group/deployments (admin above).
  [/^\/deployments(\/|$)/, 'open'],
  // Project Management (Delphic Global only): the route limits it to the master workspace; admin / project lead / member rights are per record.
  [/^\/pm(\/|$)/, 'open'],
  [/^\/escalations(\/|$)/, 'open'], // the route checks the company switch and, per record, who may act
  [/^\/pm-guest(\/|$)/, 'open'], // bearer-token share link (no login); the route checks the token's scope
  // Tracking a company payment in a wallet (POST /payments/track): open here, and the route itself lets in the Admin, the group admin,
  // people holding a finance / billing / payroll permission, and a company workspace's admin / manager / finance role (payments.routes.js).
  [/^\/payments(\/|$)/, 'open'],
  // named payment approvers need not be admins: they see the queue and decide (the routes check who they are)
  [/^\/payment-queue\/me$/, 'open'],
  [/^\/payment-queue\/wallet$/, { GET: 'open', '*': 'admin' }],
  [/^\/platform-wallets(\/|$)/, 'open'], // platform administrators only: the router checks
  [/^\/payment-queue\/requests$/, { GET: 'open', '*': 'admin' }],
  [/^\/payment-queue\/requests\/[^/]+\/(approve|reject)$/, 'open'],
  [/^\/payment-queue(\/|$)/, 'admin'], // the payment queue: approvals by amount, bank file, UTR (payments queue routes also check admin)

  // ---- Reports
  [/^\/reports\/(hr|hiring-funnel|hiring-panels|joining-attrition)(\/|$)/, ['reports.hr']],
  [/^\/reports\/export$/, 'reports.export'],
  [/^\/reports(\/|$)/, 'reports.view'],

  // ---- Recruitment
  [/^\/pipeline(\/|$)/, 'pipeline.view'],
  [/^\/accounts(\/|$)/, { GET: 'accounts.view', '*': ['accounts.create', 'accounts.update', 'meetings.schedule', 'vendors.onboard'] }],
  [/^\/leads(\/|$)/, { GET: 'accounts.view', '*': ['accounts.create', 'accounts.update'] }],
  // AI client suggestions (Accounts > AI suggestions): seeing them is Accounts > View; asking the AI and adding one as a lead is Accounts > Create.
  [/^\/lead-suggestions(\/|$)/, { GET: 'accounts.view', '*': 'accounts.create' }],
  [/^\/match-suggestions\/skills$/, 'open'], // the standard tech-stack list for the dropdowns
  [/^\/match-suggestions\/standardise-vendor-tech$/, 'admin'],
  [/^\/match-suggestions(\/|$)/, { GET: ['requirements.view', 'pipeline.view', 'submissions.create'], '*': ['requirements.update', 'submissions.create'] }], // Requirement > Suggestions
  [/^\/requirements(\/|$)/, { GET: ['requirements.view', 'pipeline.view', 'submissions.create'], '*': ['requirements.create', 'requirements.update', 'requirements.delete'] }],
  [/^\/seats(\/|$)/, ['submissions.update', 'requirements.update']],
  [/^\/assessments(\/|$)/, { GET: ['requirements.view', 'pipeline.view', 'submissions.create'], '*': ['requirements.update', 'submissions.create'] }],
  [/^\/client-cv(\/|$)/, { GET: 'open', '*': 'admin' }], // the on / off switch (Hiring setup > Client CV): everyone reads it, an admin changes it
  [/^\/ai-interviews(\/|$)/, { GET: ['requirements.view', 'pipeline.view', 'submissions.create'], '*': ['requirements.update', 'submissions.create'] }],
  [/^\/interview-templates(\/|$)/, { GET: ['requirements.view', 'pipeline.view', 'submissions.create'], '*': ['requirements.update'] }],
  [/^\/profiles(\/|$)/, { GET: ['profiles.view', 'submissions.create', 'submissions.view', 'pipeline.view'], '*': ['profiles.create', 'profiles.update', 'profiles.delete', 'submissions.create'] }],
  [/^\/submissions(\/|$)/, { GET: ['submissions.view', 'pipeline.view', 'rejected.view', 'profiles.view'], '*': ['submissions.create', 'submissions.update', 'meetings.schedule'] }],
  // PATCH: the service decides (the round's manager, its scheduler, or an interviewer assigned to it); anything else needs the permissions
  [/^\/interview-rounds(\/|$)/, { PATCH: 'open', '*': ['submissions.update', 'meetings.schedule'] }],
  // Interview feedback: everyone may open it (basic access, on by default); the service shows each person only the rounds they took (HR and admins: all).
  [/^\/interview-feedback(\/|$)/, 'basic.interview_feedback'],
  [/^\/applicants(\/|$)/, { GET: ['applicants.view', 'pipeline.view'], '*': 'applicants.update' }],
  [/^\/website(\/|$)/, { GET: 'website.view', '*': 'website.update' }],
  [/^\/vendor-email(\/|$)/, 'email.send'], // one permission: Email > Send emails (no implicit allowance via vendors.onboard / accounts.update)

  // ---- Administration
  [/^\/admin\/(deleted|audit|recycle-bin)$/, 'deleted_records.view'],
  [/^\/admin\/[^/]+\/[^/]+\/restore$/, 'deleted_records.restore'],
  [/^\/admin\/[^/]+\/[^/]+\/unlock$/, ['accounts.update', 'requirements.update']],
  [/^\/admin(\/|$)/, 'admin'],
  [/^\/change-log\/entity$/, 'logs.view'],
  [/^\/change-log(\/|$)/, 'admin'],
];

// Each company workspace (Zephyr, Gulati Industries, ...) has its own roles inside it; they are not governed by this table.
// /platform is the SaaS platform administration: it has its own gate (the platform-admin list) inside the route.
const WORKSPACE = /^\/(zephyr|gulati|acconcy|foundation|zklyrera|valterra|novarex|delphic-one|platform)(\/|$)/;

/** The permission a request needs: 'open' | 'admin' | a key | an array of keys. */
function needFor(method, path) {
  if (WORKSPACE.test(path)) return 'open';
  for (const [pattern, need] of RULES) {
    if (!pattern.test(path)) continue;
    if (typeof need === 'object' && !Array.isArray(need)) return need[method] || need['*'] || 'admin';
    return need;
  }
  return 'admin';
}

/** The rule that decides a route, or null when none matches (the route then needs the Admin). For the coverage test. */
function matchRule(method, path) {
  if (WORKSPACE.test(path)) return 'workspace';
  return RULES.find(([pattern]) => pattern.test(path)) || null;
}

module.exports = { RULES, needFor, matchRule };
