// The Adoption dashboard's feature list: every feature of Delphic One that can be measured, where to find it, who is
// expected to use it, how often, and how its use is counted.
//
//   scope   'master'            Delphic Global only (the recruitment layer)
//           'all'               every company
//           '<module>'          companies with that module switched on (zephyr, gulati, trading, portfolio ...)
//           'group'             the holding group (group superadmins)
//   who     letters: A admin, S sales, B bda, R recruiter, E everyone, M managers (and admins), G group superadmin,
//           X people outside the company (vendor portal, public links: counted but no share is worked out)
//   use     D daily, W weekly, M monthly, O occasional (event driven: shown, never flagged as under-used)
//   r       how it is counted from the records it saves (works on past data):
//             { model, actor: 'u:<column>' | 'm:<column>', date, where: [[column, [values]]] }
//             u = the column holds a user id, m = an org_membership id (turned into the person)
//   s       screens that open it, as the app sends them: '/path' or '/path?section=x' (ids as :id)
//
// A feature is "used" by a person when they saved a record (r) or, when it has no record, opened the screen (s).
// The test in tests/adoption.test.js checks every model / column named here against the Prisma schema.

const DAY_THRESHOLDS = { D: 60, W: 40, M: 25 }; // healthy when at least this % of the people who should use it did

const rec = (model, actor, date, where) => ({ model, actor, date, ...(where ? { where } : {}) });
// the change log: who created / edited / deleted records of these kinds (the owner's list of tracked records)
const CL = (entities) => rec('ChangeLog', 'u:actor_id', 'created_at', [['entity_type', entities]]);
// the per-company audit trail of the vertical workspaces
const AUD = (model, entities) => rec(model, 'u:actor_id', 'created_at', [['entity', entities]]);
const hub = (path, key, isDefault) => (isDefault ? [path, `${path}?section=${key}`] : [`${path}?section=${key}`]);

const FEATURES = [];
function F(key, name, group, scope, who, use, extra = {}) {
  FEATURES.push({
    key, name, group, scope, who, use,
    where: extra.w || null,
    records: extra.r ? [].concat(extra.r) : [],
    screens: extra.s || [],
    note: extra.n || null,
  });
}

// ------------------------------------------------------------------ Recruitment
const REC = 'Recruitment';
F('rec.accounts', 'Accounts list (clients and vendors)', REC, 'master', 'ASB', 'D', { w: 'Accounts', s: ['/accounts'] });
F('rec.account-edit', 'Create or edit a client / vendor account', REC, 'master', 'AB', 'W', { w: 'Accounts > Create / Edit', r: CL(['account']), s: ['/accounts/new', '/accounts/:id/edit'] });
F('rec.account-detail', 'Account detail and contacts', REC, 'master', 'ASB', 'W', { w: 'Accounts > open an account', s: ['/accounts/:id'] });
F('rec.account-board', 'Account pipeline board', REC, 'master', 'ASB', 'W', { w: 'Accounts > Board', s: ['/accounts/:id/board', '/pipeline/:id'] });
F('rec.client-meetings', 'Client meetings on active accounts', REC, 'master', 'SB', 'W', { w: 'Accounts / Calendar', r: rec('ClientMeeting', 'u:created_by', 'created_at') });
F('rec.ai-suggestions', 'AI account suggestions', REC, 'master', 'ASB', 'W', { w: 'Accounts > AI suggestions', r: rec('AiClientSuggestion', 'u:created_by', 'created_at'), s: ['/accounts/suggestions'] });
F('rec.pipeline', 'Pipeline (all accounts)', REC, 'master', 'ASB', 'D', { w: 'Pipeline', s: ['/pipeline'] });
F('rec.requirements', 'Requirements list', REC, 'master', 'ASR', 'D', { w: 'Requirements', s: ['/requirements'] });
F('rec.requirement-edit', 'Create or edit a requirement', REC, 'master', 'SA', 'D', { w: 'Requirements > New / Edit', r: CL(['requirement']), s: ['/requirements/new', '/requirements/:id/edit'] });
F('rec.requirement-detail', 'Requirement detail', REC, 'master', 'ASR', 'D', { w: 'Requirements > open', s: ['/requirements/:id'] });
F('rec.requirement-board', 'Requirement pipeline board', REC, 'master', 'ASR', 'D', { w: 'Requirement > Pipeline board', s: ['/requirements/:id/board'] });
F('rec.assign-recruiters', 'Assign recruiter team to a requirement', REC, 'master', 'SA', 'D', { w: 'Requirement > Assign recruiter team', r: rec('RequirementAssignment', 'u:assigned_by', 'assigned_at') });
F('rec.share-vendors', 'Share a requirement with vendors', REC, 'master', 'ASR', 'W', { w: 'Requirement > Vendors', r: rec('VendorRequirementShare', 'u:shared_by', 'created_at') });
F('rec.match-suggestions', 'Suggestion box: Checked / Skip / Ignore', REC, 'master', 'ASR', 'D', { w: 'Requirement > Suggestions for this requirement', r: rec('RequirementMatchMark', 'u:marked_by', 'updated_at') });
F('rec.publish-website', 'Publish a requirement to the careers page', REC, 'master', 'A', 'W', { w: 'Requirement > Website careers page', r: rec('WebsiteJobPosting', 'u:created_by', 'created_at') });
F('rec.notes', 'Notes on records', REC, 'master', 'ASRB', 'W', { w: 'Any record > Notes', r: rec('Comment', 'u:user_id', 'created_at') });
F('rec.files', 'Files on records', REC, 'master', 'ASRB', 'W', { w: 'Any record > Files', r: rec('Document', 'u:uploaded_by', 'uploaded_at') });
F('rec.profiles', 'Profiles list and search', REC, 'master', 'AR', 'D', { w: 'Profiles', s: ['/profiles'] });
F('rec.profile-add', 'Add or edit a profile', REC, 'master', 'RA', 'D', { w: 'Profiles > New / Edit', r: [rec('Profile', 'u:added_by', 'created_at'), CL(['profile'])], s: ['/profiles/new', '/profiles/:id/edit'] });
F('rec.profile-detail', 'Profile detail, resume and history', REC, 'master', 'ARS', 'D', { w: 'Profiles > open', s: ['/profiles/:id'] });
F('rec.vendor-submissions', 'Approve vendor-submitted profiles', REC, 'master', 'AR', 'W', { w: 'Vendor submissions', r: rec('VendorSubmission', 'u:decided_by', 'decided_at') });
F('rec.submissions', 'Submissions list', REC, 'master', 'ASR', 'D', { w: 'Submissions', s: ['/submissions'] });
F('rec.submission-create', 'Submit a profile to a client', REC, 'master', 'R', 'D', { w: 'Submissions > New', r: rec('Submission', 'u:submitted_by', 'created_at'), s: ['/submissions/new'] });
F('rec.submission-detail', 'Submission detail and stage moves', REC, 'master', 'ASR', 'D', { w: 'Submissions > open', r: CL(['submission']), s: ['/submissions/:id'] });
F('rec.rejected', 'Rejected candidates', REC, 'master', 'ASR', 'W', { w: 'Rejected', s: ['/rejected-candidates'] });
F('rec.interview-rounds', 'Interview rounds (schedule, result)', REC, 'master', 'RS', 'D', { w: 'Submission > Rounds', r: [CL(['interview_round']), rec('InterviewRound', 'u:scheduled_by', 'scheduled_at')] });
F('rec.interview-feedback', 'Interview feedback', REC, 'master', 'RM', 'D', { w: 'Interview feedback', s: ['/interview-feedback', '/interview-feedback/:id'] });
F('rec.applicants', 'Applicant pool', REC, 'master', 'AR', 'W', { w: 'Hiring > Applications', r: [rec('JobApplicant', 'u:created_by', 'created_at'), CL(['job_applicant'])], s: ['/hiring?tab=applications'] });
F('rec.hiring-jobs', 'Hiring: jobs', REC, 'master', 'A', 'W', { w: 'Hiring > Jobs', r: rec('CompanyJob', 'u:created_by', 'created_at'), s: ['/hiring', '/hiring?tab=jobs'] });
F('rec.internal-jobs', 'Internal Jobs', REC, 'master', 'E', 'M', { w: 'Internal Jobs', s: ['/internal-jobs'] });

const HS = 'Hiring Setup';
F('hs.templates', 'Interview templates', HS, 'master', 'A', 'O', { w: 'Hiring Setup > Interview templates', s: [...hub('/hiring-setup', 'templates', true)] });
F('hs.questions', 'Question bank', HS, 'master', 'A', 'O', { w: 'Hiring Setup > Question bank', r: rec('AssessmentQuestion', 'u:created_by', 'created_at'), s: hub('/hiring-setup', 'questions') });
F('hs.tests', 'Tests (assessments)', HS, 'master', 'AR', 'W', { w: 'Hiring Setup > Tests', r: rec('AssessmentTest', 'u:created_by', 'created_at'), s: hub('/hiring-setup', 'tests') });
F('hs.sent-tests', 'Send tests to candidates', HS, 'master', 'AR', 'W', { w: 'Hiring Setup > Tests & interviews', r: rec('AssessmentAttempt', 'u:invited_by', 'invited_at'), s: hub('/hiring-setup', 'analytics') });
F('hs.ai-interview', 'AI interview', HS, 'master', 'AR', 'W', { w: 'Hiring Setup > AI interview', r: rec('AiInterview', 'u:invited_by', 'invited_at'), s: hub('/hiring-setup', 'ai') });
F('hs.client-cv', 'Client CV', HS, 'master', 'AR', 'W', { w: 'Hiring Setup > Client CV', s: hub('/hiring-setup', 'client-cv') });

// ------------------------------------------------------------------ Workspace basics
const WB = 'Workspace basics';
F('wb.dashboard', 'Dashboard (home)', WB, 'all', 'E', 'D', { w: 'Dashboard', s: ['/'] });
F('wb.calendar', 'Calendar', WB, 'all', 'E', 'D', { w: 'Calendar', s: ['/calendar'] });
F('wb.notifications', 'Notifications', WB, 'all', 'E', 'D', { w: 'Notifications', s: ['/notifications'] });
F('wb.notification-prefs', 'Notification preferences', WB, 'all', 'E', 'O', { w: 'Notifications > preferences', s: ['/notifications/preferences'] });
F('wb.sign-documents', 'Sign documents', WB, 'all', 'E', 'M', { w: 'Sign documents', r: rec('SignatureRequest', 'u:signer_user_id', 'signed_at'), s: ['/sign-documents'] });
F('wb.offices', 'Offices', WB, 'group', 'G', 'O', { w: 'Offices', s: ['/offices'] });
F('wb.speak-up', 'Speak Up (confidential reporting)', WB, 'master', 'E', 'O', { w: 'Speak Up', r: rec('WhistleCase', 'm:reporter_membership_id', 'created_at'), s: ['/speak-up'] });
F('wb.employee-feedback', 'Employee Feedback', WB, 'master', 'E', 'M', { w: 'Employee Feedback', r: rec('EmployeeFeedback', 'm:submitter_membership_id', 'created_at'), s: ['/employee-feedback'] });
F('wb.team-feedback', 'Team Feedback', WB, 'master', 'E', 'M', { w: 'Time & Attendance > Team feedback', r: rec('TeamFeedback', 'm:from_membership_id', 'created_at'), s: ['/attendance?section=team-feedback'] });
F('wb.settings-account', 'Settings: Account', WB, 'all', 'E', 'O', { w: 'Settings > Account', s: ['/settings', '/settings?tab=account'] });
F('wb.settings-details', 'Settings: My details', WB, 'all', 'E', 'O', { w: 'Settings > My details', s: ['/settings?tab=details'] });
F('wb.settings-security', 'Settings: Security', WB, 'all', 'E', 'O', { w: 'Settings > Security', s: ['/settings?tab=security'] });
F('wb.settings-activity', 'Settings: Activity', WB, 'all', 'E', 'O', { w: 'Settings > Activity', s: ['/settings?tab=activity'] });
F('wb.resignation', 'Resignation request', WB, 'all', 'E', 'O', { w: 'Settings > Account > Resign', r: rec('ResignationRequest', 'm:org_membership_id', 'created_at') });
F('wb.resignations-admin', 'Resignations (approve)', WB, 'all', 'A', 'O', { w: 'Settings > Resignations', r: rec('ResignationRequest', 'u:decided_by', 'decided_at'), s: ['/settings?tab=resignations'] });
F('wb.roles', 'Roles and permissions', WB, 'all', 'A', 'O', { w: 'Settings > Roles & permissions', r: rec('PermissionGrant', 'u:granted_by', 'created_at'), s: ['/settings?tab=roles', '/settings?tab=permissions'] });
F('wb.recycle-bin', 'Deleted records (recycle bin)', WB, 'all', 'A', 'O', { w: 'Settings > Deleted records', r: rec('DeletedRecord', 'u:restored_by', 'restored_at'), s: ['/settings?tab=deleted'] });
F('wb.company-settings', 'Company settings', WB, 'all', 'A', 'O', { w: 'Settings > Company', s: ['/settings?tab=company'] });

// ------------------------------------------------------------------ People
const PE = 'People';
F('pe.directory', 'Directory', PE, 'all', 'E', 'W', { w: 'People > Directory', s: hub('/people', 'directory', true) });
F('pe.org-chart', 'Org Chart', PE, 'all', 'E', 'M', { w: 'People > Org Chart', s: hub('/people', 'org-chart') });
F('pe.policies', 'Policies', PE, 'all', 'E', 'M', { w: 'People > Policies', r: rec('Policy', 'u:created_by', 'created_at'), s: hub('/people', 'policies') });
F('pe.rooms', 'Meeting rooms', PE, 'all', 'E', 'D', { w: 'People > Meeting rooms', r: rec('RoomBooking', 'u:booked_by', 'created_at'), s: hub('/people', 'rooms') });
F('pe.my-assets', 'My assets', PE, 'all', 'E', 'O', { w: 'People > My assets', s: hub('/people', 'my-assets') });
F('pe.asset-requests', 'Asset requests (tickets)', PE, 'all', 'E', 'O', { w: 'People > Asset requests', r: rec('AssetTicket', 'u:raised_by', 'created_at'), s: hub('/people', 'asset-requests') });
F('pe.assets', 'Assets register', PE, 'all', 'A', 'M', { w: 'People > Assets', s: hub('/people', 'assets') });
F('pe.capacity', 'Capacity and Allocation', PE, 'all', 'AM', 'W', { w: 'People > Capacity & Allocation (6 views)', s: hub('/people', 'capacity') });
F('pe.employee-projects', 'Employee projects (view only)', PE, 'all', 'AM', 'O', { w: 'People > Employee projects', s: hub('/people', 'employee-projects') });
F('pe.allocation', 'Assign people to projects', PE, 'all', 'AM', 'W', { w: 'Capacity / Projects', r: rec('ProjectMemberAssignment', 'u:created_by', 'created_at') });
F('pe.users', 'Users and logins', PE, 'all', 'A', 'W', { w: 'People > Users', s: [...hub('/people', 'users'), '/users'] });
F('pe.letters', 'Letters (templates, issue, sign)', PE, 'all', 'A', 'W', { w: 'People > Letters', r: rec('Letter', 'u:created_by', 'created_at'), s: hub('/people', 'letters') });
F('pe.documents', 'Documents on file', PE, 'all', 'A', 'W', { w: 'People > Documents', s: [...hub('/people', 'documents'), '/documents', '/documents?section=overview', '/documents?section=storage'] });
F('pe.seating', 'Seating plan', PE, 'all', 'A', 'M', { w: 'People > Seating', s: hub('/people', 'seating') });
F('pe.hr-settings', 'HR Settings (departments, designations, teams, locations, shifts, calendars)', PE, 'all', 'A', 'O', { w: 'People > HR Settings', s: hub('/people', 'hr-settings') });
F('pe.announcements', 'Announcements', PE, 'all', 'AE', 'M', { w: 'People > Announcements', s: hub('/people', 'announcements') });
F('pe.person', 'Person profile page', PE, 'all', 'AE', 'W', { w: 'People > open a person', s: ['/people/:id'] });
F('pe.people-settings', 'People settings', PE, 'all', 'A', 'O', { w: 'People > settings', s: ['/people/settings'] });
F('pe.org-membership', 'Add / edit an employee', PE, 'all', 'A', 'W', { w: 'People > Users / Directory', r: CL(['employee']) });
F('pe.teams', 'Teams', PE, 'all', 'A', 'O', { w: 'HR Settings > Teams', r: CL(['team']) });
F('pe.work-sites', 'Work sites and work locations', PE, 'all', 'A', 'O', { w: 'Time & Attendance', r: CL(['work_site', 'work_location']) });

// ------------------------------------------------------------------ Time and Attendance
const TA = 'Time and Attendance';
F('ta.attendance', 'Check in / check out', TA, 'all', 'E', 'D', { w: 'Time & Attendance > Attendance', r: rec('AttendanceRecord', 'm:org_membership_id', 'check_in_at'), s: hub('/attendance', 'attendance', true) });
F('ta.location-checkin', 'Workplace (location) check-in', TA, 'all', 'E', 'D', { w: 'Time & Attendance > Workplace Check-in', r: rec('LocationCheckinSession', 'm:org_membership_id', 'in_at'), s: hub('/attendance', 'location-checkin') });
F('ta.contractor-checkin', 'Contractor check-in', TA, 'all', 'X', 'D', { w: 'Time & Attendance > Contractor Check-in', r: rec('ContractorCheckin', 'm:org_membership_id', 'in_at'), s: hub('/attendance', 'contractor-checkin') });
F('ta.regularization', 'Attendance correction request', TA, 'all', 'E', 'W', { w: 'Attendance > request a correction', r: rec('AttendanceRegularizationRequest', 'u:requested_by', 'created_at') });
F('ta.leave', 'Apply for leave', TA, 'all', 'E', 'O', { w: 'Time & Attendance > Leave', r: rec('LeaveRequest', 'm:org_membership_id', 'created_at'), s: hub('/attendance', 'leave') });
F('ta.comp-off', 'Comp off', TA, 'all', 'E', 'O', { w: 'Leave > comp off', r: rec('CompOffGrant', 'm:org_membership_id', 'date') });
F('ta.timesheet', 'Log time (timesheet)', TA, 'all', 'E', 'D', { w: 'Time & Attendance > Log time', r: rec('TimesheetEntry', 'm:org_membership_id', 'created_at'), s: hub('/attendance', 'log') });
F('ta.timesheet-approval', 'Timesheet approval', TA, 'all', 'M', 'W', { w: 'Timesheet approvals', r: [rec('TimesheetEntry', 'u:approved_by', 'approved_at'), rec('TimesheetEntry', 'u:manager_approved_by', 'manager_approved_at')] });
F('ta.attendance-dashboard', 'Attendance Dashboard', TA, 'all', 'AM', 'W', { w: 'Time & Attendance > Attendance Dashboard', s: hub('/attendance', 'attendance-dashboard') });
F('ta.team-availability', 'Team availability', TA, 'all', 'E', 'D', { w: 'Time & Attendance > Team availability', s: hub('/attendance', 'team-availability') });
F('ta.project-calendar', 'Project Calendar', TA, 'all', 'E', 'W', { w: 'Time & Attendance > Project Calendar', s: hub('/attendance', 'project-calendar') });
F('ta.project-team', 'Project Team', TA, 'all', 'E', 'W', { w: 'Time & Attendance > Project Team', s: hub('/attendance', 'project-team') });
F('ta.holidays', 'Holiday Calendar', TA, 'all', 'E', 'M', { w: 'Time & Attendance > Holiday Calendar', s: hub('/attendance', 'holidays') });
F('ta.overtime', 'Overtime tickets', TA, 'all', 'E', 'W', { w: 'Time & Attendance > OT Tickets', r: rec('OvertimeTicket', 'm:org_membership_id', 'created_at'), s: hub('/attendance', 'overtime') });
F('ta.timesheet-correction', 'Timesheet correction request', TA, 'all', 'E', 'O', { w: 'Timesheet > request a correction', r: rec('TimesheetRegularizationTicket', 'u:requested_by', 'created_at') });
F('ta.project-holidays', 'Project holidays', TA, 'all', 'A', 'O', { w: 'Projects', r: rec('ProjectHoliday', 'u:created_by', 'created_at') });

// ------------------------------------------------------------------ Finance
const FI = 'Finance';
F('fi.my-claims', 'Expense claims (my claims)', FI, 'all', 'E', 'M', { w: 'Finance > Expenses > My claims', r: rec('ExpenseClaim', 'm:org_membership_id', 'created_at'), s: hub('/finance', 'expenses', true) });
F('fi.claim-approvals', 'Expense approvals', FI, 'all', 'M', 'W', { w: 'Finance > Expenses > Approvals', r: rec('ExpenseClaim', 'u:decided_by', 'decided_at') });
F('fi.invoices', 'Tax invoices (GST / USD / AED)', FI, 'all', 'A', 'W', { w: 'Finance > GST / USD invoices', r: [rec('ClientInvoice', 'u:created_by', 'created_at'), CL(['invoice'])], s: hub('/finance', 'tax-invoices') });
F('fi.projects', 'Billing projects', FI, 'all', 'A', 'W', { w: 'Finance > Projects', s: hub('/finance', 'projects') });
F('fi.project-pnl', 'Project P&L', FI, 'all', 'A', 'M', { w: 'Finance > Project P&L', s: hub('/finance', 'project-pnl') });
F('fi.month-view', 'Month View', FI, 'all', 'A', 'M', { w: 'Finance > Month View', s: hub('/finance', 'month-view') });
F('fi.invoicing', 'Invoicing (billable days)', FI, 'all', 'A', 'M', { w: 'Finance > Invoicing', s: hub('/finance', 'invoicing') });
F('fi.billing-setup', 'Billing Setup (rates, rules)', FI, 'all', 'A', 'M', { w: 'Finance > Billing Setup', r: [rec('BillingRate', 'u:created_by', 'created_at'), rec('ResourceBillingRate', 'u:created_by', 'created_at')], s: hub('/finance', 'billing-setup') });
F('fi.vendor-invoices', 'Vendor Invoices', FI, 'all', 'A', 'W', { w: 'Finance > Vendor Invoices', r: [rec('VendorPurchase', 'u:created_by', 'created_at'), rec('ProjectVendorInvoice', 'u:created_by', 'created_at')], s: hub('/finance', 'vendor-invoices') });
F('fi.vendor-payments', 'Vendor payments', FI, 'all', 'A', 'W', { w: 'Finance > Vendor Invoices > pay', r: rec('VendorPayment', 'u:created_by', 'created_at') });
F('fi.payment-tracker', 'Payment Tracker', FI, 'all', 'A', 'M', { w: 'Finance > Payment Tracker', s: hub('/finance', 'payment-tracker') });
F('fi.group-charges', 'Group Charges', FI, 'all', 'A', 'M', { w: 'Finance > Group Charges', s: hub('/finance', 'group-charges') });
F('fi.categories', 'Finance categories', FI, 'all', 'A', 'O', { w: 'Finance > Categories', s: hub('/finance', 'categories') });
F('fi.payment-records', 'Payments with wallet linking', FI, 'all', 'A', 'W', { w: 'Payment popup', r: rec('PaymentRecord', 'u:created_by', 'created_at') });
F('fi.credit-notes', 'Credit notes', FI, 'all', 'A', 'O', { w: 'Finance > invoices', r: rec('CreditNote', 'u:created_by', 'created_at') });

// ------------------------------------------------------------------ Payroll
const PA = 'Payroll';
F('pa.payslips', 'My Payslips', PA, 'all', 'E', 'M', { w: 'Payroll > My Payslips', s: hub('/payroll', 'my-payslips', true) });
F('pa.salary-payments', 'Salary Payments', PA, 'all', 'A', 'M', { w: 'Payroll > Salary Payments', r: rec('SalaryPayment', 'u:updated_by', 'updated_at'), s: hub('/payroll', 'salary-payments') });
F('pa.attendance-salary', 'Attendance Salary', PA, 'all', 'A', 'M', { w: 'Payroll > Attendance Salary', s: hub('/payroll', 'attendance-salary') });
F('pa.ot', 'OT & Hours', PA, 'all', 'A', 'M', { w: 'Payroll > OT & Hours', s: hub('/payroll', 'ot') });
F('pa.salary-structures', 'Salary Structures', PA, 'all', 'A', 'O', { w: 'Payroll > Salary Structures', r: rec('SalaryStructure', 'u:updated_by', 'updated_at'), s: hub('/payroll', 'salary-structures') });
F('pa.adjustments', 'Adjustments', PA, 'all', 'A', 'M', { w: 'Payroll > Adjustments', r: rec('SalaryAdjustment', 'u:created_by', 'created_at'), s: hub('/payroll', 'adjustments') });
F('pa.runs', 'Payroll Runs', PA, 'all', 'A', 'M', { w: 'Payroll > Payroll Runs', r: rec('PayrollRun', 'u:processed_by', 'run_at'), s: hub('/payroll', 'runs') });
F('pa.pf', 'PF register and challans', PA, 'all', 'A', 'M', { w: 'Payroll > PF', r: rec('PfEntry', 'u:created_by', 'created_at'), s: hub('/payroll', 'pf') });
F('pa.fnf', 'Full and final (FnF)', PA, 'all', 'A', 'O', { w: 'Payroll > FnF', r: rec('FnfRecord', 'u:updated_by', 'updated_at'), s: hub('/payroll', 'fnf') });
F('pa.increments', 'Increment Reminders', PA, 'all', 'A', 'M', { w: 'Payroll > Increment Reminders', s: hub('/payroll', 'increments') });

// ------------------------------------------------------------------ Analytics and Financials
const AN = 'Analytics and Financials';
F('an.sales', 'Live Analytics: Billing & sales', AN, 'master', 'A', 'W', { w: 'Live Analytics > Billing & sales', s: [...hub('/analytics', 'sales', true)] });
F('an.invoices', 'Live Analytics: Invoice tracker', AN, 'master', 'A', 'W', { w: 'Live Analytics > Invoice tracker', s: hub('/analytics', 'invoices') });
F('an.resources', 'Live Analytics: Resource revenue', AN, 'master', 'A', 'M', { w: 'Live Analytics > Resource revenue', s: hub('/analytics', 'resources') });
F('an.salary', 'Live Analytics: Salary', AN, 'master', 'A', 'M', { w: 'Live Analytics > Salary', s: hub('/analytics', 'salary') });
F('an.expenses', 'Live Analytics: Expenses', AN, 'master', 'A', 'M', { w: 'Live Analytics > Expenses', s: hub('/analytics', 'expenses') });
F('an.vendors', 'Live Analytics: Vendors', AN, 'master', 'A', 'M', { w: 'Live Analytics > Vendors', s: hub('/analytics', 'vendors') });
F('an.earnings', 'Live Analytics: Earnings & profit', AN, 'master', 'A', 'M', { w: 'Live Analytics > Earnings & profit', s: hub('/analytics', 'earnings') });
F('an.locked', 'Live Analytics: Locked', AN, 'master', 'A', 'M', { w: 'Live Analytics > Locked', s: hub('/analytics', 'locked') });
F('an.financials', 'Financials', AN, 'master', 'A', 'M', { w: 'Financials', s: [...hub('/financials', 'finalized', true)] });
F('an.trends', 'Financial trends', AN, 'master', 'A', 'M', { w: 'Financials > Financial trends', s: hub('/financials', 'trends') });
F('an.live-trend', 'Live trend', AN, 'master', 'A', 'M', { w: 'Financials > Live trend', s: hub('/financials', 'overview') });
F('an.plan', 'Plan vs actual', AN, 'master', 'A', 'M', { w: 'Financials > Plan vs actual', s: hub('/financials', 'plan') });
F('an.projection', 'Projection and valuation', AN, 'master', 'A', 'M', { w: 'Financials > Projection & valuation', s: hub('/financials', 'projection') });

// ------------------------------------------------------------------ Business modules
const BM = 'Business modules';
F('bm.trading-overview', 'Trading: Overview', BM, 'trading', 'A', 'W', { w: 'Trading > Overview', s: ['/trading', '/trading?section=overview'] });
F('bm.trading-partners', 'Trading: Suppliers and consumers', BM, 'trading', 'A', 'W', { w: 'Trading > Suppliers & consumers', r: rec('TradingPartner', 'u:owner_id', 'created_at'), s: ['/trading?section=partners'] });
F('bm.trading-rates', 'Trading: Items and rate cards', BM, 'trading', 'A', 'M', { w: 'Trading > Items & rate cards', s: ['/trading?section=rates'] });
F('bm.trading-transactions', 'Trading: Transactions', BM, 'trading', 'A', 'W', { w: 'Trading > Transactions', r: rec('TradeTransaction', 'u:created_by', 'created_at'), s: ['/trading?section=transactions'] });
F('bm.leads', 'Leads', BM, 'leads', 'SA', 'D', { w: 'Leads', r: rec('Lead', 'u:owner_id', 'created_at'), s: ['/leads'] });
F('bm.contracts', 'Contracts', BM, 'contracts', 'A', 'M', { w: 'Contracts', r: rec('Contract', 'u:created_by', 'created_at'), s: ['/contracts'] });
F('bm.self-projects', 'Self Projects', BM, 'projects', 'A', 'W', { w: 'Self Projects', r: [rec('SelfProject', 'u:created_by', 'created_at'), CL(['self_project', 'project_finance_entry'])], s: ['/projects', '/projects/:id', '/projects?section=projects'] });
F('bm.project-documents', 'Legal and site documents', BM, 'projects', 'A', 'O', { w: 'Self Projects > Legal & site documents', s: ['/projects?section=documents'] });
F('bm.company-pnl', 'Company P&L (portfolio)', BM, 'portfolio', 'AG', 'M', { w: 'Company P&L', s: ['/portfolio'] });

// ------------------------------------------------------------------ Project Management (tickets)
const PM = 'Project Management';
F('pm.projects', 'Projects', PM, 'master', 'AM', 'W', { w: 'Project Management', r: rec('PmProject', 'u:created_by', 'created_at'), s: ['/pm', '/pm?tab=projects'] });
F('pm.project-detail', 'Project detail and ticket board', PM, 'master', 'AM', 'D', { w: 'Project Management > open a project', s: ['/pm/projects/:id'] });
F('pm.tickets', 'Create or update tickets', PM, 'master', 'AME', 'D', { w: 'Project > tickets', r: rec('PmTicket', 'u:created_by', 'created_at') });
F('pm.my-tickets', 'My tickets', PM, 'master', 'E', 'D', { w: 'Project Management > My tickets', s: ['/pm?tab=mine'] });
F('pm.ticket-comments', 'Ticket comments', PM, 'master', 'AME', 'D', { w: 'Ticket > comments', r: rec('PmTicketComment', 'u:author_user_id', 'created_at') });
F('pm.statuses', 'Ticket statuses setup', PM, 'master', 'A', 'O', { w: 'Project Management > Ticket statuses', s: ['/pm?tab=statuses'] });
F('pm.releases', 'Releases', PM, 'master', 'AM', 'M', { w: 'Project > Releases', r: rec('PmRelease', 'u:created_by', 'created_at') });

// ------------------------------------------------------------------ Reports
const RP = 'Reports';
const REPORTS = [
  ['pipeline-explorer', 'Pipeline explorer', 'ASRB', 'W'], ['clients-without-requirements', 'Clients without requirements', 'ASB', 'W'],
  ['recruiter-vendor-gaps', 'Recruiter-vendor gaps', 'AR', 'W'], ['hr', 'HR reports', 'A', 'M'], ['hiring-funnel', 'Hiring funnel', 'A', 'M'],
  ['joining-attrition', 'Joining and attrition', 'A', 'M'], ['closure-rate', 'Closure rate', 'ASBR', 'W'], ['skills-trend', 'Skills trend', 'ASBR', 'W'], ['client-wins', 'Client-wise closures', 'ASB', 'M'],
  ['vendor-joinings', 'Vendor-wise joinings', 'ASB', 'M'], ['ai-interviews', 'AI interviews report', 'ASR', 'W'], ['day-schedule', 'Day schedule (24h)', 'ASBR', 'D'],
  ['contact-gaps', 'Missing contact details', 'ASB', 'M'], ['monthly-review', 'Monthly performance review', 'A', 'M'], ['joinings', 'Joinings', 'AS', 'M'],
  ['time-to-submit', 'Time to submit', 'AS', 'W'], ['bda-reports', 'BDA reports', 'AB', 'W'], ['sales-reports', 'Sales reports', 'AS', 'W'], ['recruiter-reports', 'Recruiter reports', 'AR', 'W'],
];
for (const [k, name, who, use] of REPORTS) F(`rp.${k}`, `Report: ${name}`, RP, 'master', who, use, { w: `Reports > ${name}`, s: [`/reports?report=${k}`] });

// ------------------------------------------------------------------ Website
const WS = 'Website';
F('ws.submissions', 'Website form submissions', WS, 'master', 'A', 'W', { w: 'Website > Form submissions', r: rec('WebsiteSubmission', 'u:handled_by', 'handled_at'), s: ['/website', '/website?section=submissions'] });
F('ws.postings', 'Job postings', WS, 'master', 'A', 'W', { w: 'Website > Job postings', r: rec('WebsiteJobPosting', 'u:updated_by', 'updated_at'), s: ['/website?section=postings'] });

// ------------------------------------------------------------------ Group Overview (group superadmin)
const GR = 'Group Overview';
const go = (k, isDefault) => hub('/group-overview', k, isDefault);
F('gr.finance', 'Group Finance', GR, 'group', 'G', 'W', { w: 'Group Overview > Group Finance', s: go('finance', true) });
F('gr.dashboard', 'Group Dashboard', GR, 'group', 'G', 'D', { w: 'Group Overview > Dashboard', s: go('dashboard') });
F('gr.cash', 'Book Keeping (group cash wallets)', GR, 'group', 'G', 'W', { w: 'Group Overview > Book Keeping', r: rec('WalletTransaction', 'u:created_by', 'created_at'), s: go('cash') });
F('gr.taxes', 'GST and TDS tracking', GR, 'group', 'G', 'M', { w: 'Group Overview > GST & TDS', r: [rec('TaxChallan', 'u:created_by', 'created_at'), rec('TdsReceipt', 'u:created_by', 'created_at')], s: go('taxes') });
F('gr.invoice-numbers', 'Invoice numbers', GR, 'group', 'G', 'M', { w: 'Group Overview > Invoice numbers', s: go('invoice-numbers') });
F('gr.projections', 'Projections and valuation', GR, 'group', 'G', 'M', { w: 'Group Overview > Projections & Valuation', s: go('projections') });
F('gr.tasks', 'Tasks and weekly plan', GR, 'group', 'G', 'W', { w: 'Group Overview > Tasks & Weekly plan', r: [rec('GroupTask', 'u:created_by', 'created_at'), rec('GroupCompanyDay', 'u:updated_by', 'updated_at')], s: go('tasks') });
F('gr.notebook', 'Notebook', GR, 'group', 'G', 'W', { w: 'Group Overview > Notebook', r: rec('GroupNotebookPage', 'u:user_id', 'updated_at'), s: go('notebook') });
F('gr.travel', 'Group travel and deployments', GR, 'group', 'G', 'M', { w: 'Group Overview > Travel', r: rec('GroupTravel', 'u:created_by', 'created_at'), s: go('travel') });
F('gr.org-chart', 'Group Org Chart', GR, 'group', 'G', 'M', { w: 'Group Overview > Org Chart', s: go('org-chart') });
F('gr.marketing', 'Marketing', GR, 'group', 'G', 'M', { w: 'Group Overview > Marketing', r: rec('GroupCampaign', 'u:created_by', 'created_at'), s: go('marketing') });
F('gr.directory', 'Group Directory', GR, 'group', 'G', 'M', { w: 'Group Overview > Directory', r: rec('GroupDirectoryContact', 'u:created_by', 'created_at'), s: go('directory') });
F('gr.cross-teams', 'Cross-functional teams', GR, 'group', 'G', 'M', { w: 'Group Overview > Cross-functional teams', r: rec('CrossFunctionalTeam', 'u:created_by', 'created_at'), s: go('cross-teams') });
F('gr.headcount', 'Headcount and hiring', GR, 'group', 'G', 'M', { w: 'Group Overview > Headcount & Hiring', s: go('headcount') });
F('gr.companies', 'Companies and stakes', GR, 'group', 'G', 'O', { w: 'Group Overview > Companies & Stakes', s: go('companies') });
F('gr.offices', 'Group offices', GR, 'group', 'G', 'O', { w: 'Group Overview > Offices', s: go('offices') });
F('gr.map', 'Map', GR, 'group', 'G', 'M', { w: 'Group Overview > Map', s: go('map') });
F('gr.seating', 'Group seating', GR, 'group', 'G', 'O', { w: 'Group Overview > Seating', s: go('seating') });
F('gr.group-charges', 'Group billing charges', GR, 'group', 'G', 'M', { w: 'Group Overview > Billing Charges', s: go('group-charges') });
F('gr.month-lock', 'Month lock', GR, 'group', 'G', 'M', { w: 'Group Overview > Month lock', r: rec('MonthLock', 'u:locked_by', 'locked_at'), s: go('month-lock') });
F('gr.logs', 'Group change log', GR, 'group', 'G', 'W', { w: 'Group Overview > Logs', s: go('logs') });
F('gr.debt', 'Debt management', GR, 'group', 'G', 'M', { w: 'Group Overview > Debt Management', r: rec('GroupLoan', 'u:created_by', 'created_at'), s: go('debt') });
F('gr.settings', 'Group settings', GR, 'group', 'G', 'O', { w: 'Group Overview > Settings', s: [...go('settings'), '/group-overview/settings'] });
F('gr.adoption', 'Adoption dashboard', GR, 'group', 'G', 'W', { w: 'Group Overview > Adoption', s: go('adoption') });

// ------------------------------------------------------------------ Company workspaces (each counted from its own audit trail)
const ZX = 'Zephyr Infrastructure';
F('zx.overview', 'Zephyr: Overview', ZX, 'zephyr', 'A', 'W', { w: 'Zephyr > Overview', s: ['/zephyr', '/zephyr/overview'] });
F('zx.leads', 'Zephyr: Leads', ZX, 'zephyr', 'AS', 'D', { w: 'Zephyr > Leads', r: AUD('ZxAudit', ['lead']), s: ['/zephyr/leads'] });
F('zx.parties', 'Zephyr: Client / Vendor parties', ZX, 'zephyr', 'A', 'W', { w: 'Zephyr > Parties', r: AUD('ZxAudit', ['party']), s: ['/zephyr/parties'] });
F('zx.projects', 'Zephyr: Projects (milestones, work orders, money)', ZX, 'zephyr', 'A', 'D', { w: 'Zephyr > Projects', r: AUD('ZxAudit', ['project', 'milestone', 'work_order', 'assignment']), s: ['/zephyr/projects', '/zephyr/projects/:id'] });
F('zx.properties', 'Zephyr: Properties', ZX, 'zephyr', 'A', 'W', { w: 'Zephyr > Properties', r: AUD('ZxAudit', ['property', 'property_unit', 'property_valuation', 'property_loan', 'property_sale', 'property_event', 'property_acquisition']), s: ['/zephyr/properties', '/zephyr/properties/:id'] });
F('zx.rent', 'Zephyr: Rent and leases', ZX, 'zephyr', 'A', 'M', { w: 'Zephyr > Rent', r: AUD('ZxAudit', ['lease', 'tenant', 'rent_payment', 'rent_due']), s: ['/zephyr/rent'] });
F('zx.wages', 'Zephyr: Daily wages', ZX, 'zephyr', 'A', 'D', { w: 'Zephyr > Wages', r: AUD('ZxAudit', ['wage_worker', 'wage_advance', 'wage_payout', 'wage_attendance']), s: ['/zephyr/wages'] });
F('zx.tasks', 'Zephyr: Tasks', ZX, 'zephyr', 'AE', 'D', { w: 'Zephyr > Tasks', r: AUD('ZxAudit', ['task']), s: ['/zephyr/tasks'] });
F('zx.finance', 'Zephyr: Revenue, profit and ledger', ZX, 'zephyr', 'A', 'W', { w: 'Zephyr > Financials', r: AUD('ZxAudit', ['ledger', 'period', 'asset_value']), s: ['/zephyr/financials'] });
F('zx.people', 'Zephyr: Employee / Contractor', ZX, 'zephyr', 'A', 'M', { w: 'Zephyr > People', r: AUD('ZxAudit', ['person', 'salary']), s: ['/zephyr/people'] });
F('zx.my-work', 'Zephyr: My work', ZX, 'zephyr', 'E', 'D', { w: 'Zephyr > My work', s: ['/zephyr/my-work'] });
F('zx.settings', 'Zephyr: Settings', ZX, 'zephyr', 'A', 'O', { w: 'Zephyr > Settings', r: AUD('ZxAudit', ['setting', 'category', 'service_type', 'company']), s: ['/zephyr/settings'] });

const GX = 'Gulati Industries';
F('gx.leads', 'Gulati: Leads', GX, 'gulati', 'AS', 'D', { w: 'Gulati > Leads', r: AUD('GxAudit', ['lead']), s: ['/gulati/leads'] });
F('gx.parties', 'Gulati: Client / Vendor parties', GX, 'gulati', 'A', 'W', { w: 'Gulati > Parties', r: AUD('GxAudit', ['party']), s: ['/gulati/parties'] });
F('gx.deals', 'Gulati: Trading deals (purchases, sales, expenses)', GX, 'gulati', 'A', 'D', { w: 'Gulati > Deals', r: AUD('GxAudit', ['deal', 'purchase', 'sale', 'payment']), s: ['/gulati', '/gulati/deals', '/gulati/deals/:id'] });
F('gx.finance', 'Gulati: Finance (P&L, expenses, month close)', GX, 'gulati', 'A', 'W', { w: 'Gulati > Finance', r: AUD('GxAudit', ['expense', 'period', 'ledger']), s: ['/gulati/finance'] });
F('gx.tasks', 'Gulati: Tasks', GX, 'gulati', 'AE', 'D', { w: 'Gulati > Tasks', r: AUD('GxAudit', ['task']), s: ['/gulati/tasks'] });
F('gx.financials', 'Gulati: Financials', GX, 'gulati', 'A', 'M', { w: 'Gulati > Financials', r: AUD('GxAudit', ['asset_value']), s: ['/gulati/financials'] });
F('gx.people', 'Gulati: Employee / Contractor', GX, 'gulati', 'A', 'M', { w: 'Gulati > People', r: AUD('GxAudit', ['person']), s: ['/gulati/people'] });
F('gx.my-work', 'Gulati: My work', GX, 'gulati', 'E', 'D', { w: 'Gulati > My work', s: ['/gulati/my-work'] });
F('gx.settings', 'Gulati: Settings', GX, 'gulati', 'A', 'O', { w: 'Gulati > Settings', r: AUD('GxAudit', ['setting', 'category', 'unit', 'trading_type', 'company']), s: ['/gulati/settings'] });

const AX = 'Acconcy Finance';
F('ax.leads', 'Acconcy: Leads', AX, 'acconcy', 'AS', 'D', { w: 'Acconcy > Leads', r: AUD('AxAudit', ['lead']), s: ['/acconcy/leads'] });
F('ax.parties', 'Acconcy: Client / Vendor parties', AX, 'acconcy', 'A', 'W', { w: 'Acconcy > Parties', r: AUD('AxAudit', ['party']), s: ['/acconcy/parties'] });
F('ax.deals', 'Acconcy: Deals', AX, 'acconcy', 'A', 'D', { w: 'Acconcy > Deals', r: AUD('AxAudit', ['deal']), s: ['/acconcy', '/acconcy/deals', '/acconcy/deals/:id'] });
F('ax.finance', 'Acconcy: Revenue and expenses', AX, 'acconcy', 'A', 'W', { w: 'Acconcy > Finance', r: AUD('AxAudit', ['expense', 'period']), s: ['/acconcy/finance'] });
F('ax.investments', 'Acconcy: Investments and funds', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > Investments', r: AUD('AxAudit', ['investment', 'fund', 'fund_investor', 'investee']), s: ['/acconcy/investments'] });
F('ax.assets', 'Acconcy: Assets', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > Assets', r: AUD('AxAudit', ['asset', 'valuation']), s: ['/acconcy/assets'] });
F('ax.salaries', 'Acconcy: Salaries', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > Salaries', r: AUD('AxAudit', ['salary']), s: ['/acconcy/salaries'] });
F('ax.reports', 'Acconcy: Reports', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > Reports', s: ['/acconcy/reports'] });
F('ax.tasks', 'Acconcy: Tasks', AX, 'acconcy', 'AE', 'D', { w: 'Acconcy > Tasks', r: AUD('AxAudit', ['task']), s: ['/acconcy/tasks'] });
F('ax.financials', 'Acconcy: Financials and valuation', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > Financials', s: ['/acconcy/financials'] });
F('ax.people', 'Acconcy: Employee / Contractor', AX, 'acconcy', 'A', 'M', { w: 'Acconcy > People', r: AUD('AxAudit', ['person']), s: ['/acconcy/people'] });
F('ax.my-work', 'Acconcy: My work', AX, 'acconcy', 'E', 'D', { w: 'Acconcy > My work', s: ['/acconcy/my-work'] });
F('ax.settings', 'Acconcy: Settings', AX, 'acconcy', 'A', 'O', { w: 'Acconcy > Settings', r: AUD('AxAudit', ['setting', 'category', 'company']), s: ['/acconcy/settings'] });

const FO = 'Gulati Foundation';
F('fx.campaigns', 'Foundation: Campaigns', FO, 'foundation', 'A', 'W', { w: 'Foundation > Campaigns', r: AUD('FxAudit', ['campaign', 'plan']), s: ['/foundation', '/foundation/campaigns', '/foundation/campaigns/:id'] });
F('fx.funds', 'Foundation: Funds and expenses', FO, 'foundation', 'A', 'W', { w: 'Foundation > Funds', r: AUD('FxAudit', ['entry']), s: ['/foundation/funds'] });
F('fx.initiatives', 'Foundation: Initiatives and categories', FO, 'foundation', 'A', 'M', { w: 'Foundation > Initiatives', s: ['/foundation/initiatives'] });
F('fx.reports', 'Foundation: Reports', FO, 'foundation', 'A', 'M', { w: 'Foundation > Reports', s: ['/foundation/reports'] });
F('fx.financials', 'Foundation: Financials', FO, 'foundation', 'A', 'M', { w: 'Foundation > Financials', s: ['/foundation/financials'] });
F('fx.people', 'Foundation: Employee / Contractor', FO, 'foundation', 'A', 'M', { w: 'Foundation > People', r: AUD('FxAudit', ['person']), s: ['/foundation/people'] });
F('fx.settings', 'Foundation: Settings', FO, 'foundation', 'A', 'O', { w: 'Foundation > Settings', s: ['/foundation/settings'] });

const ZK = 'Zklyrera Spirits';
F('zk.investments', 'Zklyrera: Investments', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Investments', r: AUD('ZkAudit', ['investment']), s: ['/zklyrera', '/zklyrera/investments'] });
F('zk.income', 'Zklyrera: Income and returns', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Income', r: AUD('ZkAudit', ['return']), s: ['/zklyrera/income'] });
F('zk.expenses', 'Zklyrera: Expenses', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Expenses', r: AUD('ZkAudit', ['entry']), s: ['/zklyrera/expenses'] });
F('zk.salaries', 'Zklyrera: Salaries', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Salaries', s: ['/zklyrera/salaries'] });
F('zk.transactions', 'Zklyrera: Transactions', ZK, 'zklyrera', 'A', 'W', { w: 'Zklyrera > Transactions', s: ['/zklyrera/transactions'] });
F('zk.projections', 'Zklyrera: Projections', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Projections', r: AUD('ZkAudit', ['projection']), s: ['/zklyrera/projections'] });
F('zk.reports', 'Zklyrera: Monthly reports', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Reports', s: ['/zklyrera/reports'] });
F('zk.financials', 'Zklyrera: Financials', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > Financials', s: ['/zklyrera/financials'] });
F('zk.people', 'Zklyrera: Employee / Contractor', ZK, 'zklyrera', 'A', 'M', { w: 'Zklyrera > People', r: AUD('ZkAudit', ['person']), s: ['/zklyrera/people'] });
F('zk.settings', 'Zklyrera: Settings', ZK, 'zklyrera', 'A', 'O', { w: 'Zklyrera > Settings', s: ['/zklyrera/settings'] });

const VT = 'Valterra Resources';
F('vt.sites', 'Valterra: Mining sites', VT, 'valterra', 'A', 'W', { w: 'Valterra > Sites', r: AUD('VtAudit', ['site']), s: ['/valterra', '/valterra/sites', '/valterra/sites/:id'] });
F('vt.investments', 'Valterra: Investments', VT, 'valterra', 'A', 'M', { w: 'Valterra > Investments', r: AUD('VtAudit', ['investment']), s: ['/valterra/investments'] });
F('vt.income', 'Valterra: Revenue and returns', VT, 'valterra', 'A', 'M', { w: 'Valterra > Income', r: AUD('VtAudit', ['return']), s: ['/valterra/income'] });
F('vt.expenses', 'Valterra: Expenses', VT, 'valterra', 'A', 'M', { w: 'Valterra > Expenses', r: AUD('VtAudit', ['entry']), s: ['/valterra/expenses'] });
F('vt.salaries', 'Valterra: Salaries', VT, 'valterra', 'A', 'M', { w: 'Valterra > Salaries', s: ['/valterra/salaries'] });
F('vt.transactions', 'Valterra: Transactions', VT, 'valterra', 'A', 'W', { w: 'Valterra > Transactions', s: ['/valterra/transactions'] });
F('vt.projections', 'Valterra: Projections', VT, 'valterra', 'A', 'M', { w: 'Valterra > Projections', r: AUD('VtAudit', ['projection']), s: ['/valterra/projections'] });
F('vt.reports', 'Valterra: Monthly reports', VT, 'valterra', 'A', 'M', { w: 'Valterra > Reports', s: ['/valterra/reports'] });
F('vt.financials', 'Valterra: Financials', VT, 'valterra', 'A', 'M', { w: 'Valterra > Financials', s: ['/valterra/financials'] });
F('vt.people', 'Valterra: Employee / Contractor', VT, 'valterra', 'A', 'M', { w: 'Valterra > People', r: AUD('VtAudit', ['person']), s: ['/valterra/people'] });
F('vt.settings', 'Valterra: Settings', VT, 'valterra', 'A', 'O', { w: 'Valterra > Settings', s: ['/valterra/settings'] });

const NX = 'Novarex Pharmaceuticals';
F('nx.operations', 'Novarex: Operations', NX, 'novarex', 'A', 'D', { w: 'Novarex > Operations', s: ['/novarex', '/novarex/operations'] });
F('nx.outlets', 'Novarex: Outlets', NX, 'novarex', 'A', 'W', { w: 'Novarex > Outlets', r: AUD('NxAudit', ['outlet', 'warehouse']), s: ['/novarex/outlets', '/novarex/outlets/:id'] });
F('nx.products', 'Novarex: Products', NX, 'novarex', 'A', 'W', { w: 'Novarex > Products', r: AUD('NxAudit', ['product']), s: ['/novarex/products'] });
F('nx.purchasing', 'Novarex: Purchasing', NX, 'novarex', 'A', 'W', { w: 'Novarex > Purchasing', r: AUD('NxAudit', ['purchase_order', 'goods_receipt', 'supplier']), s: ['/novarex/purchasing'] });
F('nx.stock', 'Novarex: Stock', NX, 'novarex', 'A', 'D', { w: 'Novarex > Stock', r: AUD('NxAudit', ['transfer']), s: ['/novarex/stock'] });
F('nx.sales', 'Novarex: Sales orders', NX, 'novarex', 'A', 'D', { w: 'Novarex > Sales', r: AUD('NxAudit', ['sales_order', 'customer']), s: ['/novarex/sales'] });
F('nx.logistics', 'Novarex: Shipments', NX, 'novarex', 'A', 'W', { w: 'Novarex > Logistics', r: AUD('NxAudit', ['shipment', 'trip', 'vehicle', 'logistics_partner', 'rate_card']), s: ['/novarex/logistics'] });
F('nx.invoices', 'Novarex: Invoices', NX, 'novarex', 'A', 'W', { w: 'Novarex > Invoices', r: AUD('NxAudit', ['invoice', 'payment']), s: ['/novarex/invoices'] });
F('nx.returns', 'Novarex: Returns and recalls', NX, 'novarex', 'A', 'O', { w: 'Novarex > Returns', r: AUD('NxAudit', ['goods_return']), s: ['/novarex/returns'] });
F('nx.franchise', 'Novarex: Franchise', NX, 'novarex', 'A', 'M', { w: 'Novarex > Franchise', r: AUD('NxAudit', ['franchise_agreement', 'franchise_settlement']), s: ['/novarex/franchise'] });
F('nx.finance', 'Novarex: Investments, income and expenses', NX, 'novarex', 'A', 'M', { w: 'Novarex > finance tabs', r: AUD('NxAudit', ['investment', 'entry']), s: ['/novarex/investments', '/novarex/income', '/novarex/expenses', '/novarex/salaries', '/novarex/transactions'] });
F('nx.reports', 'Novarex: Reports, projections, financials', NX, 'novarex', 'A', 'M', { w: 'Novarex > report tabs', r: AUD('NxAudit', ['projection']), s: ['/novarex/reports', '/novarex/projections', '/novarex/financials'] });
F('nx.people', 'Novarex: Employee / Contractor', NX, 'novarex', 'A', 'M', { w: 'Novarex > People', r: AUD('NxAudit', ['person']), s: ['/novarex/people'] });
F('nx.settings', 'Novarex: Settings', NX, 'novarex', 'A', 'O', { w: 'Novarex > Settings', s: ['/novarex/settings'] });

const DO = 'Delphic One (product company)';
F('dx.customers', 'Delphic One: Customers', DO, 'delphic_one', 'A', 'W', { w: 'Delphic One > Customers', r: rec('DoxCustomer', 'u:created_by', 'created_at'), s: ['/delphic-one', '/delphic-one/customers'] });
F('dx.leads', 'Delphic One: Leads', DO, 'delphic_one', 'AS', 'D', { w: 'Delphic One > Leads', r: rec('DoxLead', 'u:created_by', 'created_at'), s: ['/delphic-one/leads'] });
F('dx.invoices', 'Delphic One: Invoices', DO, 'delphic_one', 'A', 'W', { w: 'Delphic One > Invoices', r: rec('DoxInvoice', 'u:created_by', 'created_at'), s: ['/delphic-one/invoices'] });
F('dx.team', 'Delphic One: Team', DO, 'delphic_one', 'A', 'M', { w: 'Delphic One > Team', s: ['/delphic-one/team'] });

// ------------------------------------------------------------------ People outside the company (counted, no share worked out)
const EX = 'External surfaces';
F('ex.vendor-portal-invoices', 'Vendor portal: invoices uploaded by vendors', EX, 'master', 'X', 'M', { w: 'Vendor portal', r: rec('VendorPortalInvoice', 'x:portal_user_id', 'created_at') });
F('ex.vendor-portal-profiles', 'Vendor portal: profiles submitted by vendors', EX, 'master', 'X', 'W', { w: 'Vendor portal', r: rec('VendorSubmission', 'x:portal_user_id', 'created_at') });

module.exports = { FEATURES, DAY_THRESHOLDS };
