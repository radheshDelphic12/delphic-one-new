const prisma = require('../../config/db');

// The services of a company that runs on this workspace. Acconcy Finance keeps its six; Aurenza Advisory (a management
// consulting firm on the same workspace, marked by the `aurenza` module) has its own services (consulting and compliance). Leads, deals and
// investments carry one of these keys. `investment` services hold investments (Investments section).
const ACCONCY_SERVICES = [
  { key: 'gold_silver', label: 'Investment in Gold & Silver', short: 'Gold & Silver', investment: true },
  { key: 'financial_consulting', label: 'Financial Consulting', short: 'Consulting', investment: false },
  { key: 'venture_capital', label: 'Venture Capitalist', short: 'Venture Capital', investment: true },
  { key: 'corporate_finance', label: 'Corporate Finance', short: 'Corporate Finance', investment: false },
  { key: 'transaction_advisory', label: 'Transaction Advisory', short: 'Transaction Advisory', investment: false },
  { key: 'valuation', label: 'Valuation', short: 'Valuation', investment: false },
];
const AURENZA_SERVICES = [
  { key: 'management_consulting', label: 'Management Consulting', short: 'Management', investment: false },
  { key: 'strategy_consulting', label: 'Strategy Consulting', short: 'Strategy', investment: false },
  { key: 'operations_consulting', label: 'Operations Consulting', short: 'Operations', investment: false },
  { key: 'statutory_compliance', label: 'Statutory Compliance', short: 'Statutory', investment: false },
  { key: 'finance_accounting', label: 'Finance & Accounting', short: 'Finance & Accounting', investment: false },
  { key: 'tax_regulatory_compliance', label: 'Tax & Regulatory Compliance', short: 'Tax & Regulatory', investment: false },
];

/** Every key any company may use: request schemas accept these; the company check (assertService) narrows it. */
const ALL_SERVICES = [...ACCONCY_SERVICES, ...AURENZA_SERVICES];
const SERVICE_KEYS = ALL_SERVICES.map((s) => s.key);
// Kept for older callers: Acconcy's list.
const SERVICE_TYPES = ACCONCY_SERVICES;
const labelOf = (key) => ALL_SERVICES.find((s) => s.key === key)?.label || key;

const isAurenza = (modules) => Boolean(modules?.includes('aurenza'));
const servicesForModules = (modules) => (isAurenza(modules) ? AURENZA_SERVICES : ACCONCY_SERVICES);

// A company's modules rarely change; remember them for a minute so every report does not read the org row again.
const cache = new Map();
async function modulesOf(orgId) {
  const hit = cache.get(orgId);
  if (hit && hit.at > Date.now() - 60000) return hit.modules;
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { enabled_modules: true } });
  const modules = org?.enabled_modules || [];
  cache.set(orgId, { modules, at: Date.now() });
  return modules;
}

/** The services of this company. */
async function serviceTypesFor(orgId) {
  return servicesForModules(await modulesOf(orgId));
}

/** Does this company hold investments at all (Acconcy: yes; Aurenza: no)? */
async function hasInvestments(orgId) {
  return (await serviceTypesFor(orgId)).some((s) => s.investment);
}

/** Error code when a service key is not one of this company's services. */
async function serviceError(orgId, key) {
  if (!key) return null;
  return (await serviceTypesFor(orgId)).some((s) => s.key === key) ? null : 'service_not_offered';
}

module.exports = { SERVICE_TYPES, SERVICE_KEYS, ACCONCY_SERVICES, AURENZA_SERVICES, labelOf, isAurenza, servicesForModules, modulesOf, serviceTypesFor, hasInvestments, serviceError };
