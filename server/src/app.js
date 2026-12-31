const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const requestLogger = require('./middleware/requestLogger');
const errorHandler = require('./middleware/errorHandler');

const authRoutes = require('./modules/auth/auth.routes');
const usersRoutes = require('./modules/users/users.routes');
const accountsRoutes = require('./modules/accounts/accounts.routes');
const requirementsRoutes = require('./modules/requirements/requirements.routes');
const seatsRoutes = require('./modules/requirements/seats.routes');
const profilesRoutes = require('./modules/profiles/profiles.routes');
const submissionsRoutes = require('./modules/submissions/submissions.routes');
const interviewRoundsRoutes = require('./modules/submissions/interviewRounds.routes');
const interviewFeedbackRoutes = require('./modules/submissions/interviewFeedback.routes');
const interviewTemplatesRoutes = require('./modules/interviewTemplates/interviewTemplates.routes');
const { router: assessmentsRoutes, publicRouter: publicAssessmentsRoutes } = require('./modules/assessments/assessments.routes');
const matchingRoutes = require('./modules/matching/matching.routes');
const adoptionRoutes = require('./modules/adoption/adoption.routes');
const { router: aiInterviewsRoutes, publicRouter: publicAiInterviewsRoutes } = require('./modules/aiInterviews/aiInterviews.routes');
const aiInterviewFeedbackRoutes = require('./modules/aiInterviews/aiInterviewFeedback.routes');
const clientCvRoutes = require('./modules/clientCv/clientCv.routes');
const documentsRoutes = require('./modules/documents/documents.routes');
const commentsRoutes = require('./modules/comments/comments.routes');
const adminRoutes = require('./modules/admin/admin.routes');
const reportsRoutes = require('./modules/reports/reports.routes');
const dashboardRoutes = require('./modules/dashboard/dashboard.routes');
const departmentsRoutes = require('./modules/departments/departments.routes');
const pipelineRoutes = require('./modules/pipeline/pipeline.routes');
const applicantsRoutes = require('./modules/applicants/applicants.routes');
const notificationsRoutes = require('./modules/notifications/notifications.routes');
const interviewsRoutes = require('./modules/interviews/interviews.routes');
const orgsRoutes = require('./modules/orgs/orgs.routes');
const calendarsRoutes = require('./modules/calendars/calendars.routes');
const attendanceRoutes = require('./modules/attendance/attendance.routes');
const resignationRoutes = require('./modules/resignations/resignations.routes');
const employeeEmailRoutes = require('./modules/employeeEmails/employeeEmails.routes');
const locationCheckinRoutes = require('./modules/locationCheckin/locationCheckin.routes');
const contractorCheckinRoutes = require('./modules/contractorCheckin/contractorCheckin.routes');
const employeeFeedbackRoutes = require('./modules/employeeFeedback/employeeFeedback.routes');
const teamFeedbackRoutes = require('./modules/teamFeedback/teamFeedback.routes');
const employeeProjectsRoutes = require('./modules/employeeProjects/employeeProjects.routes');
const aiClientSuggestionsRoutes = require('./modules/aiClientSuggestions/aiClientSuggestions.routes');
const { router: whistleblowerRoutes, publicRouter: publicWhistleblowerRoutes } = require('./modules/whistleblower/whistleblower.routes');
const leaveRoutes = require('./modules/leave/leave.routes');
const designationsRoutes = require('./modules/designations/designations.routes');
const assetsRoutes = require('./modules/assets/assets.routes');
const policiesRoutes = require('./modules/policies/policies.routes');
const changeLogRoutes = require('./modules/changeLog/changeLog.routes');
const rolesRoutes = require('./modules/roles/roles.routes');
const accessRoutes = require('./modules/access/access.routes');
const vendorEmailRoutes = require('./modules/vendorEmail/vendorEmail.routes');
const clientErrorsRoutes = require('./modules/clientErrors/clientErrors.routes');
const teamsRoutes = require('./modules/teams/teams.routes');
const allocationsRoutes = require('./modules/allocations/allocations.routes');
const attendanceDashboardRoutes = require('./modules/attendanceDashboard/attendanceDashboard.routes');
const timesheetsRoutes = require('./modules/timesheets/timesheets.routes');
const payrollRoutes = require('./modules/payroll/payroll.routes');
const billingRoutes = require('./modules/billing/billing.routes');
const profitabilityRoutes = require('./modules/profitability/profitability.routes');
const superDashboardRoutes = require('./modules/superDashboard/superDashboard.routes');
const groupCashRoutes = require('./modules/cashPosition/cash.routes');
const expensesRoutes = require('./modules/expenses/expenses.routes');
const paymentQueueRoutes = require('./modules/paymentQueue/paymentQueue.routes');
const vendorCommissionsRoutes = require('./modules/vendorCommissions/vendorCommissions.routes');
const tasksRoutes = require('./modules/tasks/tasks.routes');
const { requireFinanceModule } = require('./middleware/financeScope');
const accountingRoutes = require('./modules/accounting/accounting.routes');
const externalAccessRoutes = require('./modules/externalAccess/externalAccess.routes');
const orgChartRoutes = require('./modules/orgChart/orgChart.routes');
const groupOfficesRoutes = require('./modules/groupOffices/groupOffices.routes');
const groupCompaniesRoutes = require('./modules/groupCompanies/groupCompanies.routes');
const groupTaxRoutes = require('./modules/groupTax/groupTax.routes');
const storageRoutes = require('./modules/storage/storage.routes');
const lettersRoutes = require('./modules/letters/letters.routes');
const delphicOneRoutes = require('./modules/delphicone/delphicone.routes');
const platformRoutes = require('./modules/platform/platform.routes');
const trialRequestRoutes = require('./modules/platform/trialRequest.routes');
const saasWebhookRoutes = require('./modules/platform/saasWebhook.routes');
const tradingRoutes = require('./modules/trading/trading.routes');
const leadsRoutes = require('./modules/leads/leads.routes');
const zephyrRoutes = require('./modules/zephyr/zephyr.routes');
const gulatiRoutes = require('./modules/gulati/gulati.routes');
const acconcyRoutes = require('./modules/acconcy/acconcy.routes');
const foundationRoutes = require('./modules/foundation/foundation.routes');
const portfolioRoutes = require('./modules/portfolio/portfolio.routes');
const zklyreraRoutes = require('./modules/zklyrera/zklyrera.routes');
const valterraRoutes = require('./modules/valterra/valterra.routes');
const novarexRoutes = require('./modules/novarex/novarex.routes');
const contractsRoutes = require('./modules/contracts/contracts.routes');
const projectsRoutes = require('./modules/projects/projects.routes');
const pmRoutes = require('./modules/pm/pm.routes');
const pmGuestRoutes = require('./modules/pm/pmGuest.routes');
const escalationRoutes = require('./modules/escalations/escalations.routes');
const financialsRoutes = require('./modules/financials/financials.routes');
const analyticsRoutes = require('./modules/analytics/analytics.routes');
const calculationsRoutes = require('./modules/calculations/calculations.routes');
const financeCategoriesRoutes = require('./modules/financeCategories/financeCategories.routes');
const invitesRoutes = require('./modules/invites/invites.routes');
const uploadsRoutes = require('./modules/uploads/uploads.routes');
const websiteRoutes = require('./modules/website/website.routes');
const publicJobsRoutes = require('./modules/publicJobs/publicJobs.routes');
const careerPagesRoutes = require('./modules/careerPages/careerPages.routes');
const hiringRoutes = require('./modules/hiring/hiring.routes');
const internalJobsRoutes = require('./modules/internalJobs/internalJobs.routes');

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: env.corsOrigin, credentials: true }));
// Notebook pages, letter templates and policies are formatted text: pasted from Word or a web page they carry a lot of styling (stripped
// before storing), so they need more than the 100 kB default. Registered first: the general parser below skips a body that is already read.
app.use(['/api/v1/super-dashboard/group/notebook', '/api/v1/letters/templates', '/api/v1/policies', '/api/v1/document-centre/signatures', '/api/v1/document-centre/stamp'], express.json({ limit: '3mb' }));
// the signature picture of a person signing a letter through their private link
app.use('/api/v1/public/letter-sign', express.json({ limit: '1mb' }));
app.use('/api/v1/public/zephyr-automation', express.json({ limit: '1mb' }));
app.use(express.json());
app.use(requestLogger);
// Stored files are never served statically — each download is authorized
// against the record that owns it. See modules/uploads.
app.use('/uploads', uploadsRoutes);

// Login is stricter than the general API (brute-force); both are per-IP windows.
// The general limit is generous: the dashboard is request-dense (many widgets per
// page) and a whole office often shares one egress IP, so it must not trip in
// normal use. Read-only GETs don't count toward the budget.
const loginLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
});

app.get('/api/v1/health', (req, res) => res.json({ success: true, data: { status: 'ok' } }));
app.use('/api/v1/client-errors', clientErrorsRoutes);

// Rate limit login and general API traffic outside the Jest suite.
if (env.nodeEnv !== 'test') {
  app.use('/api/v1/auth/login', loginLimiter);
  // Public + GET (so the general limiter skips it): throttle separately to make
  // enumerating workspace slugs slow.
  app.use('/api/v1/auth/workspace', rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));
  app.use('/api/v1', apiLimiter);
}

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', usersRoutes);
app.use('/api/v1/accounts', accountsRoutes);
app.use('/api/v1/requirements', requirementsRoutes);
app.use('/api/v1/seats', seatsRoutes);
app.use('/api/v1/profiles', profilesRoutes);
app.use('/api/v1/submissions', submissionsRoutes);
app.use('/api/v1/interview-rounds', interviewRoundsRoutes);
app.use('/api/v1/interview-feedback', interviewFeedbackRoutes);
app.use('/api/v1/interview-templates', interviewTemplatesRoutes);
app.use('/api/v1/assessments', assessmentsRoutes);
app.use('/api/v1/match-suggestions', matchingRoutes);
app.use('/api/v1/adoption', adoptionRoutes);
app.use('/api/v1/ai-interviews', aiInterviewsRoutes);
app.use('/api/v1/ai-interviews', aiInterviewFeedbackRoutes);
app.use('/api/v1/client-cv', clientCvRoutes);
app.use('/api/v1/documents', documentsRoutes);
app.use('/api/v1/comments', commentsRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/reports', reportsRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/departments', departmentsRoutes);
app.use('/api/v1/pipeline', pipelineRoutes);
app.use('/api/v1/applicants', applicantsRoutes);
app.use('/api/v1/notifications', notificationsRoutes);
app.use('/api/v1/interviews', interviewsRoutes);
app.use('/api/v1/orgs', orgsRoutes);
app.use('/api/v1/calendars', calendarsRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/resignations', resignationRoutes);
app.use('/api/v1/employee-emails', employeeEmailRoutes);
app.use('/api/v1/attendance-dashboard', attendanceDashboardRoutes);
app.use('/api/v1/location-checkin', locationCheckinRoutes);
app.use('/api/v1/contractor-checkin', contractorCheckinRoutes);
app.use('/api/v1/whistleblower', whistleblowerRoutes);
app.use('/api/v1/employee-feedback', employeeFeedbackRoutes);
app.use('/api/v1/team-feedback', teamFeedbackRoutes);
app.use('/api/v1/employee-projects', employeeProjectsRoutes);
app.use('/api/v1/subscriptions', require('./modules/subscriptions/subscriptions.routes'));
app.use('/api/v1/subscription-requests', require('./modules/subscriptions/subscriptionRequests.routes'));
app.use('/api/v1/lead-suggestions', aiClientSuggestionsRoutes);
app.use('/api/v1/leave', leaveRoutes);
app.use('/api/v1/designations', designationsRoutes);
app.use('/api/v1/assets', assetsRoutes);
app.use('/api/v1/asset-tickets', require('./modules/assets/assetTickets.routes'));
app.use('/api/v1/policies', policiesRoutes);
app.use('/api/v1/change-log', changeLogRoutes);
app.use('/api/v1/roles', rolesRoutes);
app.use('/api/v1/access', accessRoutes);
app.use('/api/v1/vendor-email', vendorEmailRoutes);
app.use('/api/v1/teams', teamsRoutes);
app.use('/api/v1/allocations', allocationsRoutes);
app.use('/api/v1/timesheets', timesheetsRoutes);
app.use('/api/v1/payroll', payrollRoutes);
app.use('/api/v1/billing', billingRoutes);
app.use('/api/v1/profitability', profitabilityRoutes);
app.use('/api/v1/super-dashboard', superDashboardRoutes);
app.use('/api/v1/superadmin', require('./modules/superadmin/superadmin.routes'));
app.use('/api/v1/hiring', hiringRoutes);
// Group cash: bank accounts + wallets (group superadmin), and a read-only view of a workspace's own wallets.
app.use('/api/v1/group-cash', groupCashRoutes.group);
app.use('/api/v1/payments', require('./modules/payments/payments.routes'));
app.use('/api/v1/wallets', groupCashRoutes.company);
// Group Travel > Deployments: a person's own deployments, onsite logs, expenses, approval steps and the Finance queue.
app.use('/api/v1/deployments', require('./modules/deployments/deployments.routes').router);
// Finance scope reduction — see middleware/financeScope.js. Expense claims stay
// on; only the vendor-payment sub-routes of /expenses are switched off.
app.use('/api/v1/expenses/vendor-payments', requireFinanceModule('vendor_payments'));
app.use('/api/v1/expenses', expensesRoutes);
app.use('/api/v1/payment-queue', paymentQueueRoutes);
app.use('/api/v1/vendor-commissions', requireFinanceModule('vendor_ledger'), vendorCommissionsRoutes);
app.use('/api/v1/tasks', tasksRoutes);
app.use('/api/v1/accounting', requireFinanceModule('accounting'), accountingRoutes);
app.use('/api/v1/external-access', requireFinanceModule('external_access'), externalAccessRoutes);
app.use('/api/v1/org-chart', orgChartRoutes);
app.use('/api/v1/group-offices', groupOfficesRoutes);
app.use('/api/v1/group-companies', groupCompaniesRoutes);
app.use('/api/v1/our-group', require('./modules/groupShare/groupShare.routes'));
app.use('/api/v1/platform-wallets', require('./modules/paymentQueue/walletAdmin.routes'));
app.use('/api/v1/vault', require('./modules/vault/vault.routes'));
app.use('/api/v1/id-cards', require('./modules/idCards/idCards.routes'));
app.use('/api/v1/profile-photo', require('./modules/profilePhoto/profilePhoto.routes'));
app.use('/api/v1/integrations/teams', require('./modules/teamsIntegration/teams.routes'));
app.use('/api/v1/door-access', require('./modules/doorAccess/doorAccess.routes'));
const crossTeams = require('./modules/crossTeams/crossTeams.routes');
app.use('/api/v1/group-teams', crossTeams.group);
app.use('/api/v1/cross-teams', crossTeams.company);
app.use('/api/v1/seating', require('./modules/seating/seating.routes'));
app.use('/api/v1/group-seating', require('./modules/seating/seating.routes').group);
app.use('/api/v1/meeting-rooms', require('./modules/seating/rooms.routes'));
app.use('/api/v1/group-map', require('./modules/groupMap/groupMap.routes'));
app.use('/api/v1/group-directory', require('./modules/groupDirectory/groupDirectory.routes'));
app.use('/api/v1/month-locks', require('./modules/monthLocks/monthLocks.routes'));
app.use('/api/v1/group-marketing', require('./modules/groupMarketing/groupMarketing.routes'));
app.use('/api/v1/my-campaigns', require('./modules/groupMarketing/groupMarketing.routes').mine);
app.use('/api/v1/group-expenses', require('./modules/groupExpenses/groupExpenses.routes'));
app.use('/api/v1/group-tax', groupTaxRoutes);
app.use('/api/v1/storage', storageRoutes);
app.use('/api/v1/letters', lettersRoutes);
app.use('/api/v1/document-centre', require('./modules/documentCentre/documentCentre.routes'));
const vendorPortal = require('./modules/vendorPortal/vendorPortal.routes');
app.use('/api/v1/vendor-portal', vendorPortal.portal);
app.use('/api/v1/vendor-portal-admin', vendorPortal.admin);
app.use('/api/v1/delphic-one', delphicOneRoutes);
// SaaS platform administration: its own gate (the platform-admin list), not the company roles
app.use('/api/v1/platform', platformRoutes);
app.use('/api/v1/trading', tradingRoutes);
app.use('/api/v1/leads', leadsRoutes);
app.use('/api/v1/zephyr', zephyrRoutes);
app.use('/api/v1/gulati', gulatiRoutes);
app.use('/api/v1/acconcy', acconcyRoutes);
app.use('/api/v1/foundation', foundationRoutes);
app.use('/api/v1/portfolio', portfolioRoutes);
app.use('/api/v1/zklyrera', zklyreraRoutes);
app.use('/api/v1/valterra', valterraRoutes);
app.use('/api/v1/novarex', novarexRoutes);
app.use('/api/v1/contracts', contractsRoutes);
app.use('/api/v1/projects', projectsRoutes);
app.use('/api/v1/pm', pmRoutes);
app.use('/api/v1/pm-guest', pmGuestRoutes);
app.use('/api/v1/escalations', escalationRoutes);
app.use('/api/v1/financials', financialsRoutes);
app.use('/api/v1/analytics', analyticsRoutes);
app.use('/api/v1/calculations', calculationsRoutes);
app.use('/api/v1/finance-categories', financeCategoriesRoutes);
app.use('/api/v1/invites', invitesRoutes);
app.use('/api/v1/website', websiteRoutes);
app.use('/api/v1/public', publicJobsRoutes);
app.use('/api/v1/public', require('./modules/delphicone/leadForm.public.routes'));
app.use('/api/v1/public', publicAssessmentsRoutes);
app.use('/api/v1/public', publicAiInterviewsRoutes);
app.use('/api/v1/public', publicWhistleblowerRoutes);
app.use('/api/v1/public', saasWebhookRoutes); // SaaS payment webhook stub (signature-checked, closed without SAAS_WEBHOOK_SECRET)
app.use('/api/v1/public', require('./modules/zephyr/automation.public.routes')); // n8n lead generation -> Zephyr prospects (key-checked, closed without ZEPHYR_AUTOMATION_KEY)
app.use('/api/v1/public', require('./modules/letters/letterSign.public.routes')); // the person a letter is for signs it (private link)
app.use('/api/v1/public', require('./modules/idCards/officeContact.public.routes')); // the page an ID card's QR opens: office contact and email
app.use('/api/v1/public', trialRequestRoutes); // website "Request a trial" -> a lead in Delphic One (closed until a platform admin opens it)
// Public careers pages (HTML), e.g. /delphic/career/. Only reachable where the web server forwards /<org>/career to the API.
app.use('/:orgSlug([a-z0-9-]+)/career', careerPagesRoutes);
app.use('/api/v1/internal-jobs', internalJobsRoutes);

app.use((req, res) => res.status(404).json({ success: false, message: 'Not found' }));
app.use(errorHandler);

module.exports = app;
