import { ROLE_COPY } from '../../pages/dashboard/dashboardWidgets.js';
import { DELPHIC_ONE_TITLES } from '../../lib/delphicone/sections.js';

const ZEPHYR_TITLES = {
  '/zephyr': ['Dashboard', 'Your business at a glance.'],
  '/zephyr/leads': ['Leads', 'Opportunities from first contact to won or lost.'],
  '/zephyr/parties': ['Client / Vendor', 'Clients, vendors and subcontractors in one directory.'],
  '/zephyr/projects': ['Projects', 'Own and client projects, milestones and work orders.'],
  '/zephyr/properties': ['Properties', 'Properties and units: investment, valuation, loans, tenants and sales.'],
  '/zephyr/rent': ['Rent', 'Monthly rent due, collected, pending and overdue.'],
  '/zephyr/wages': ['Daily Wages', 'Attendance and payouts of daily-wage workers, by project.'],
  '/zephyr/tasks': ['Tasks', 'Operational tasks for employees and contractors.'],
  '/zephyr/overview': ['Revenue & Profit', 'Revenue, expense, salaries, profit and valuation.'],
  '/zephyr/people': ['Employee / Contractor', 'People roster, project assignments and monthly salary slips.'],
  '/zephyr/financials': ['Financials', 'Revenue, profit and valuation, month on month.'],
  '/zephyr/my-work': ['My work', 'Your assigned projects, profile and salary slips.'],
  '/zephyr/settings': ['Zephyr setup', 'Services, valuation, categories and the audit log.'],
};
const zephyrEntry = (pathname) => {
  if (/^\/zephyr\/projects\/[^/]+$/.test(pathname)) return ['Project', 'Milestones, vendor work orders and documents.'];
  if (/^\/zephyr\/properties\/[^/]+$/.test(pathname)) return ['Property', 'Units, tenants, rent, finance and timeline.'];
  return ZEPHYR_TITLES[pathname] || ZEPHYR_TITLES['/zephyr'];
};
const zephyrTitle = (pathname) => zephyrEntry(pathname)[0];
const zephyrSubtitle = (pathname) => zephyrEntry(pathname)[1];

const GULATI_TITLES = {
  '/gulati': ['Dashboard', 'Lead pipeline, active trading and company performance.'],
  '/gulati/leads': ['Leads', 'Client requirements from first contact to a won trading deal.'],
  '/gulati/parties': ['Client / Vendor', 'Clients and the vendors you source from.'],
  '/gulati/deals': ['Trading Deals', 'Purchases, sales, quantities, payments and profit.'],
  '/gulati/finance': ['Finance', 'P&L, trading-type reports, expenses and month close.'],
  '/gulati/financials': ['Financials', 'Revenue, profit and valuation, month on month.'],
  '/gulati/stocks': ['Stock trading', 'Share buys and sells, holdings, average cost, realized and unrealized profit.'],
  '/gulati/tasks': ['Tasks', 'Follow-ups, sourcing and delivery work.'],
  '/gulati/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/gulati/my-work': ['My work', 'Your assigned leads, deals and tasks.'],
  '/gulati/settings': ['Gulati setup', 'Trading types, units, categories, valuation and audit log.'],
};
const gulatiEntry = (pathname) => (/^\/gulati\/deals\/[^/]+/.test(pathname) ? ['Trading Deal', 'Purchases, sales, expenses and profit for one deal.'] : GULATI_TITLES[pathname] || GULATI_TITLES['/gulati']);

const ACCONCY_TITLES = {
  '/acconcy': ['Dashboard', 'Lead pipeline, deals, finance and company valuation.'],
  '/acconcy/leads': ['Leads', 'Business opportunities across the company services, from first contact to won.'],
  '/acconcy/parties': ['Client / Vendor', 'Clients and the vendors you work with.'],
  '/acconcy/deals': ['Deals', 'Engagements after a lead is won: revenue, expenses and profit.'],
  '/acconcy/finance': ['Revenue & Expenses', 'Profit and loss and every revenue and expense entry, with filters.'],
  '/acconcy/financials': ['Financials & Valuation', 'Service-wise reports, company valuation and month close.'],
  '/acconcy/investments': ['Investments', 'Gold, silver and venture holdings, assets and realised / unrealised gain.'],
  '/acconcy/assets': ['Assets', 'Equipment and other assets the company owns; their value counts in the company valuation.'],
  '/acconcy/salaries': ['Salaries', 'Monthly salary sheet for employees and contractors.'],
  '/acconcy/reports': ['Reports', 'Lead, deal and service reports with filters.'],
  '/acconcy/tasks': ['Tasks', 'Meetings, analysis, due diligence and follow-ups.'],
  '/acconcy/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/acconcy/my-work': ['My work', 'Your assigned leads, deals and tasks.'],
  '/acconcy/settings': ['Company setup', 'Valuation formula, categories, numbering and audit log.'],
};
const FOUNDATION_TITLES = {
  '/foundation': ['Dashboard', 'Campaigns, budgets, spending and projections for the foundation.'],
  '/foundation/campaigns': ['Campaigns', 'Every campaign with its location, dates, budget, spending and projection.'],
  '/foundation/funds': ['Funds & Expenses', 'Investments, expenses, donations and transfers, with approvals.'],
  '/foundation/initiatives': ['Initiatives & Categories', 'Child care, education, healthcare ... and the categories of spending and funding.'],
  '/foundation/reports': ['Reports', 'Budget, spending, funding and projection reports.'],
  '/foundation/financials': ['Financials', 'Income, expenses and fund balance by month, with month close.'],
  '/foundation/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/foundation/settings': ['Foundation setup', 'Budget rules, projection method and the audit log.'],
};
const ZKLYRERA_TITLES = {
  '/zklyrera': ['Overview', 'Investments, returns, income, expenses and salaries of Zklyrera Spirits.'],
  '/zklyrera/investments': ['Investments', 'Capital placed, principal returned and earnings, investment by investment.'],
  '/zklyrera/income': ['Income & Returns', 'Investment earnings, principal recovered and other income received.'],
  '/zklyrera/expenses': ['Expenses', 'Operating and other business expenses by category.'],
  '/zklyrera/salaries': ['Salaries', 'Salary paid and payable, by employee.'],
  '/zklyrera/reports': ['Monthly Reports', 'The monthly financial report and every other report, with export.'],
  '/zklyrera/projections': ['Projections', 'Plan future months and compare them with the actuals.'],
  '/zklyrera/transactions': ['Transactions', 'Every movement of money in one searchable register.'],
  '/zklyrera/financials': ['Financials', 'Income, expenses and capital by month, with month close.'],
  '/zklyrera/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/zklyrera/settings': ['Zklyrera setup', 'Opening balance, financial year, categories and the audit log.'],
};
const zklyreraEntry = (pathname) => ZKLYRERA_TITLES[pathname] || ZKLYRERA_TITLES['/zklyrera'];
const VALTERRA_TITLES = {
  '/valterra': ['Overview', 'Mining sites, investments, revenue, expenses and salaries of Valterra Resources.'],
  '/valterra/sites': ['Mining Sites', 'Every site with its location, mining type, material and status.'],
  '/valterra/investments': ['Investments', 'Capital placed, principal recovered and earnings, outlet by outlet.'],
  '/valterra/income': ['Revenue & Returns', 'Sales revenue, franchise fees, investment earnings, principal recovered and other income.'],
  '/valterra/expenses': ['Expenses', 'Site operating costs and company overheads by category.'],
  '/valterra/salaries': ['Salaries', 'Salary and labour cost paid and payable, by employee and outlet.'],
  '/valterra/reports': ['Monthly Reports', 'The monthly financial report, outlet-wise results and every other report, with export.'],
  '/valterra/projections': ['Projections', 'Plan future months by outlet and compare them with the actuals.'],
  '/valterra/transactions': ['Transactions', 'Every movement of money in one searchable register.'],
  '/valterra/financials': ['Financials', 'Valuation, income, expenses and capital by month, with month close.'],
  '/valterra/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/valterra/settings': ['Valterra setup', 'Opening balance, financial year, categories, ownership types and the audit log.'],
};
const valterraEntry = (pathname) => (pathname.startsWith('/valterra/sites/') ? ['Mining site', 'The outlet profile, its dashboard, investments and transactions.'] : VALTERRA_TITLES[pathname] || VALTERRA_TITLES['/valterra']);
const NOVAREX_TITLES = {
  '/novarex': ['Overview', 'Outlets, investments, sales, expenses and salaries of Novarex Pharmaceuticals.'],
  '/novarex/operations': ['Operations', 'Sales, gross profit, stock value, receivables, franchise fees and logistics, with live filters and reports.'],
  '/novarex/products': ['Products', 'The pharmaceutical product master with tax, price and handling.'],
  '/novarex/purchasing': ['Purchasing', 'Suppliers, purchase orders and goods receipts.'],
  '/novarex/stock': ['Stock', 'Stock by batch and location, expiry, transfers, adjustments and alerts.'],
  '/novarex/sales': ['Sales orders', 'Customers, outlets and sales orders.'],
  '/novarex/logistics': ['Shipments', 'Dispatch, delivery, freight, partners and vehicles.'],
  '/novarex/invoices': ['Invoices', 'Sales, purchase and franchise invoices, credit notes and payments.'],
  '/novarex/returns': ['Returns and recalls', 'Returns, inspection of returned goods and product recalls.'],
  '/novarex/franchise': ['Franchise', 'Agreements, fees, royalties and settlements.'],
  '/novarex/outlets': ['Outlets', 'Every outlet with its location, ownership type, format and status.'],
  '/novarex/investments': ['Investments', 'Capital placed, principal recovered and earnings, outlet by outlet.'],
  '/novarex/income': ['Revenue & Returns', 'Sales revenue, franchise fees, investment earnings, principal recovered and other income.'],
  '/novarex/expenses': ['Expenses', 'Outlet operating costs and company overheads by category.'],
  '/novarex/salaries': ['Salaries', 'Salary and labour cost paid and payable, by employee and outlet.'],
  '/novarex/reports': ['Monthly Reports', 'The monthly financial report, outlet-wise results and every other report, with export.'],
  '/novarex/projections': ['Projections', 'Plan future months by outlet and compare them with the actuals.'],
  '/novarex/transactions': ['Transactions', 'Every movement of money in one searchable register.'],
  '/novarex/financials': ['Financials', 'Valuation, income, expenses and capital by month, with month close.'],
  '/novarex/people': ['Employee / Contractor', 'People roster, logins and access roles.'],
  '/novarex/settings': ['Novarex setup', 'Opening balance, financial year, categories, ownership types and the audit log.'],
};
const novarexEntry = (pathname) => (pathname.startsWith('/novarex/outlets/') ? ['Outlet', 'The outlet profile, its dashboard, investments and transactions.'] : NOVAREX_TITLES[pathname] || NOVAREX_TITLES['/novarex']);
const foundationEntry = (pathname) => (/^\/foundation\/campaigns\/[^/]+/.test(pathname) ? ['Campaign', 'Budget, spending, timeline and projection for one campaign.'] : FOUNDATION_TITLES[pathname] || FOUNDATION_TITLES['/foundation']);
const acconcyEntry = (pathname) => (/^\/acconcy\/deals\/[^/]+/.test(pathname) ? ['Deal', 'Revenue, expenses and profit for one deal.'] : ACCONCY_TITLES[pathname] || ACCONCY_TITLES['/acconcy']);

/** Page title shown in the app header for the active route. */
export function headerTitleForPath(pathname, user) {
  if (pathname === '/') return 'Dashboard';
  if (pathname.startsWith('/zephyr')) return zephyrTitle(pathname);
  if (pathname.startsWith('/gulati')) return gulatiEntry(pathname)[0];
  if (pathname.startsWith('/foundation')) return foundationEntry(pathname)[0];
  if (pathname.startsWith('/zklyrera')) return zklyreraEntry(pathname)[0];
  if (pathname.startsWith('/valterra')) return valterraEntry(pathname)[0];
  if (pathname.startsWith('/delphic-one')) return (DELPHIC_ONE_TITLES[pathname] || DELPHIC_ONE_TITLES['/delphic-one'])[0];
  if (pathname.startsWith('/novarex')) return novarexEntry(pathname)[0];
  if (pathname.startsWith('/acconcy')) return acconcyEntry(pathname)[0];
  if (pathname.startsWith('/pipeline')) return 'Pipeline';
  if (pathname.startsWith('/accounts')) return 'Clients & vendors';
  if (pathname.startsWith('/requirements')) return 'Requirements';
  if (pathname.startsWith('/profiles')) return 'Candidates';
  if (pathname.startsWith('/submissions')) return 'Submissions';
  if (pathname.startsWith('/rejected-candidates')) return 'Rejected candidates';
  if (pathname.startsWith('/calendar')) return 'Calendar';
  if (pathname.startsWith('/notifications')) return 'Notifications';
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname.startsWith('/escalations')) return 'Escalations';
  if (pathname.startsWith('/reports')) return 'Reports';
  if (pathname === '/group-overview/settings') return 'Group Settings';
  if (pathname.startsWith('/group-overview')) return 'Group Dashboard';
  if (pathname.startsWith('/finance')) return 'Finance';
  if (pathname.startsWith('/payroll')) return 'Payroll';
  if (pathname.startsWith('/analytics')) return 'Live Analytics';
  if (pathname.startsWith('/financials')) return 'Company Financials';
  if (pathname.startsWith('/trading')) return 'Trading';
  if (pathname.startsWith('/leads')) return 'Leads';
  if (pathname.startsWith('/contracts')) return 'Contracts';
  if (/^\/projects\/[^/]+$/.test(pathname)) return 'Project';
  if (pathname.startsWith('/projects')) return 'Self Projects';
  if (/^\/people\/[^/]+$/.test(pathname)) return 'Employee profile';
  if (pathname.startsWith('/people')) return 'People';
  if (pathname.startsWith('/sign-documents')) return 'Sign documents';
  if (pathname.startsWith('/our-group')) return 'Our Group';
  if (pathname.startsWith('/password-vault')) return 'Password Logger';
  if (pathname.startsWith('/payment-approvals')) return 'Payment Approvals';
  if (pathname.startsWith('/attendance')) return 'Time & Attendance';
  return user?.active_org?.name || 'Workspace';
}

/** Subtitle shown directly under the header title on the same canvas background. */
export function headerSubtitleForPath(pathname, user) {
  if (pathname.startsWith('/zephyr')) return zephyrSubtitle(pathname);
  if (pathname.startsWith('/gulati')) return gulatiEntry(pathname)[1];
  if (pathname.startsWith('/foundation')) return foundationEntry(pathname)[1];
  if (pathname.startsWith('/zklyrera')) return zklyreraEntry(pathname)[1];
  if (pathname.startsWith('/valterra')) return valterraEntry(pathname)[1];
  if (pathname.startsWith('/delphic-one')) return (DELPHIC_ONE_TITLES[pathname] || DELPHIC_ONE_TITLES['/delphic-one'])[1];
  if (pathname.startsWith('/novarex')) return novarexEntry(pathname)[1];
  if (pathname.startsWith('/acconcy')) return acconcyEntry(pathname)[1];
  if (pathname === '/') return ROLE_COPY[user?.role || 'admin']?.subtitle || ROLE_COPY.admin.subtitle;
  if (/^\/pipeline\/[^/]+/.test(pathname)) {
    return 'Requirements as rows, candidates by stage. Drag or use stage buttons.';
  }
  if (pathname.startsWith('/pipeline')) {
    return 'Your role pipeline - leads, jobs, or candidates by stage.';
  }
  if (pathname.startsWith('/accounts')) return 'Track lead ownership, meetings, and account stage.';
  if (pathname.startsWith('/requirements')) return 'Open jobs, seats, and recruiter assignments.';
  if (pathname.startsWith('/profiles')) return 'Profiles with skills, CTC, and resume attachments.';
  if (pathname.startsWith('/submissions')) return 'Candidates put forward for jobs, by pipeline stage.';
  if (pathname.startsWith('/rejected-candidates')) return 'Candidates who were rejected, with the reason. Reactivate one to put it back in the pipeline.';
  if (pathname.startsWith('/calendar')) return 'Your interviews and client meetings by day, week, month or agenda.';
  if (pathname.startsWith('/notifications')) return 'Assignments, interviews, and stage changes across your work.';
  if (pathname.startsWith('/settings')) return 'Your profile, password, notifications, and account history.';
  if (pathname.startsWith('/escalations')) return 'What needs immediate attention: who has it and by when.';
  if (pathname.startsWith('/reports')) return 'Pick filters and export Excel or PDF.';
  if (pathname === '/group-overview/settings') return 'Your account, the companies in the group and the dashboard alert thresholds.';
  if (pathname.startsWith('/group-overview')) {
    return 'All companies in one place: compare revenue, profit and valuation, then open any company.';
  }
  if (pathname.startsWith('/finance')) return 'Expenses, vendor payments, billing rates, accounting, group charges, and CA/audit access.';
  if (pathname.startsWith('/payroll')) return 'Salary structures, payroll runs, and payslips.';
  if (pathname.startsWith('/analytics')) return 'Real-time billing, resource revenue, salary, expenses, and vendor amounts. Click any row to open the record.';
  if (pathname.startsWith('/financials')) return 'Finalized financials by category, with revenue, profit and valuation trends month on month.';
  if (pathname.startsWith('/trading')) return 'Suppliers, consumers, goods, rate cards, and current transactions.';
  if (pathname.startsWith('/leads')) return 'Lead pipeline, categorised by self project, client project, or other.';
  if (pathname.startsWith('/contracts')) return 'Construction and recurring-revenue contracts, with monthly expected revenue.';
  if (/^\/projects\/[^/]+$/.test(pathname)) return 'Finance, legal and site documents, and contracts for this project.';
  if (pathname.startsWith('/projects')) return 'Self projects: finance, legal and site documents, and contracts.';
  if (/^\/people\/[^/]+$/.test(pathname)) return 'Employee directory, organization details, and reporting context.';
  if (pathname.startsWith('/sign-documents')) return 'Documents sent to you to sign or read.';
  if (pathname.startsWith('/our-group')) return 'The companies of our group and the documents shared with you.';
  if (pathname.startsWith('/password-vault')) return 'Company and client platform logins: your own and the ones shared with you.';
  if (pathname.startsWith('/payment-approvals')) return 'Payments waiting for your approval.';
  if (pathname.startsWith('/people')) {
    return 'Directory, org chart, users, and HR settings in one place.';
  }
  if (pathname.startsWith('/attendance')) return 'Attendance, leave, and timesheets in one place.';
  return '';
}
