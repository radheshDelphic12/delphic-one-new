// Month lock (Group Dashboard > Month lock). Once a month is locked, nothing dated in that month or any month before it can be
// added, changed or deleted: attendance, timesheets and OT, leave, payroll and salary, reimbursements, group charges, invoices,
// vendor bills and payments, Book Keeping wallets and invoices, and the ledgers of every company. A lock is for the whole group
// (org_id null) or for one company.
//
// It is enforced in ONE place: config/db.js runs `guard` for every write that Prisma makes, so no screen, import or job can go
// around it. Reads are never touched. The table list below says, per table, which date the record belongs to and which company.

const LOCK_ERROR_STATUS = 423;
const TTL_MS = 10000;

// Fields that may still change on a record of a locked month: collecting the money of an old invoice (follow-ups, the payment
// date and the paid status). Everything else on that record is frozen.
const COLLECTION_FIELDS = new Set(['next_followup_date', 'paid_at', 'updated_at']);
const PAID_STATUS = /^(paid|part_paid|partially_paid|partial)$/;

const P = (y, m) => ({ year: y, month: m });

/** A date (Date / 'YYYY-MM-DD' / ISO) as { year, month }, or null. */
function fromDate(v) {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : P(v.getUTCFullYear(), v.getUTCMonth() + 1);
  const m = String(v).match(/^(\d{4})-(\d{2})/);
  return m ? P(Number(m[1]), Number(m[2])) : null;
}
const fromPeriod = (row) => (row.period_year && row.period_month ? P(Number(row.period_year), Number(row.period_month)) : null);
const fromMonthText = (v) => fromDate(v); // 'YYYY-MM'

/**
 * Per table: `dates(row)` lists the months the record belongs to (any of them locked = locked); `org(row)` resolves
 * { groupId?, orgId? } (async allowed). `pick` is what to read of an existing row.
 */
const byOrg = (row) => ({ orgId: row.org_id });
const T = (dates, pick, org = byOrg) => ({ dates, pick: [...pick, 'org_id'], org });
const dateField = (f) => T((r) => [fromDate(r[f])], [f]);
const periodOr = (f) => T((r) => [fromPeriod(r) || fromDate(r[f])], ['period_year', 'period_month', f]);

const TABLES = {
  // time and attendance
  AttendanceRecord: dateField('date'),
  AttendanceRegularizationRequest: dateField('date'),
  TimesheetEntry: dateField('date'),
  TimesheetDayOvertime: dateField('date'),
  OvertimeTicket: dateField('date'),
  ZxWageAttendance: dateField('work_date'),
  // leave (a leave across a month end belongs to both months)
  LeaveRequest: T((r) => [fromDate(r.from_date), fromDate(r.to_date)], ['from_date', 'to_date']),
  // a yearly balance is frozen once the whole year (its December) is locked
  LeaveBalance: {
    dates: (r) => [r.year ? P(Number(r.year), 12) : null],
    pick: ['year', 'org_membership_id'],
    org: async (r, prisma) => {
      const m = r.org_membership_id ? await prisma.orgMembership.findUnique({ where: { id: r.org_membership_id }, select: { org_id: true } }) : null;
      return { orgId: m?.org_id };
    },
  },
  // payroll and salary
  PayrollRun: periodOr('run_at'),
  Payslip: {
    dates: (r) => [r._period],
    pick: ['payroll_run_id', 'org_id'],
    org: byOrg,
    load: async (r, prisma) => {
      const run = r.payroll_run_id ? await prisma.payrollRun.findUnique({ where: { id: r.payroll_run_id }, select: { period_year: true, period_month: true } }) : null;
      return { ...r, _period: run ? fromPeriod(run) : null };
    },
  },
  SalaryAdjustment: periodOr('created_at'),
  SalaryPayment: periodOr('paid_on'),
  ZxSalaryRecord: T((r) => [fromMonthText(r.month)], ['month']),
  AxSalary: T((r) => [fromMonthText(r.month)], ['month']),
  // reimbursements and expenses
  ExpenseClaim: dateField('expense_date'),
  // group charges and client / vendor billing
  GroupBillingCharge: periodOr('payment_date'),
  BillingAdjustment: periodOr('created_at'),
  VendorAdjustment: periodOr('created_at'),
  ClientInvoice: T((r) => [fromDate(r.invoice_date) || fromPeriod(r)], ['invoice_date', 'period_year', 'period_month'], byOrg),
  ProjectVendorInvoice: T((r) => [fromDate(r.invoice_date) || fromPeriod(r)], ['invoice_date', 'period_year', 'period_month']),
  VendorPurchase: T((r) => [fromDate(r.bill_date) || fromPeriod(r)], ['bill_date', 'period_year', 'period_month']),
  VendorPayment: periodOr('paid_at'),
  VendorPortalInvoice: periodOr('invoice_date'),
  VendorResourcePayment: periodOr('paid_on'),
  PaymentRecord: dateField('paid_on'),
  LedgerEntry: dateField('date'),
  TradeTransaction: dateField('txn_date'),
  ProjectFinanceEntry: dateField('entry_date'),
  DoxInvoice: dateField('invoice_date'),
  DoxInvoicePayment: dateField('date'),
  // company workspaces: sales, purchases, payments and ledgers
  GxPurchase: dateField('purchase_date'),
  GxSale: dateField('sale_date'),
  GxPayment: dateField('paid_date'),
  GxLedgerEntry: dateField('entry_date'),
  ZxLedgerEntry: dateField('entry_date'),
  ZxRentPayment: dateField('paid_on'),
  ZxPropertySale: dateField('sale_date'),
  AxLedgerEntry: dateField('entry_date'),
  FxEntry: dateField('entry_date'),
  ZkEntry: dateField('entry_date'),
  VtEntry: dateField('entry_date'),
  NxEntry: dateField('entry_date'),
  NxPurchaseOrder: dateField('order_date'),
  NxSalesOrder: dateField('order_date'),
  NxInvoice: dateField('issue_date'),
  NxPayment: dateField('pay_date'),
  // Book Keeping (group level): invoices, their payments, wallet entries and transfers
  GroupInvoice: { dates: (r) => [fromDate(r.invoice_date)], pick: ['invoice_date', 'org_group_id', 'workspace_id'], org: (r) => ({ groupId: r.org_group_id, orgId: r.workspace_id || null }) },
  GroupInvoicePayment: {
    dates: (r) => [fromDate(r.date)],
    pick: ['date', 'invoice_id'],
    org: async (r, prisma) => {
      const inv = r.invoice_id ? await prisma.groupInvoice.findUnique({ where: { id: r.invoice_id }, select: { org_group_id: true, workspace_id: true } }) : null;
      return { groupId: inv?.org_group_id, orgId: inv?.workspace_id || null };
    },
  },
  WalletTransaction: {
    dates: (r) => [fromDate(r.date)],
    pick: ['date', 'wallet_id'],
    org: async (r, prisma) => walletOrg(prisma, r.wallet_id),
  },
  WalletTransfer: {
    dates: (r) => [fromDate(r.date)],
    pick: ['date', 'from_wallet_id'],
    org: async (r, prisma) => walletOrg(prisma, r.from_wallet_id),
  },
  GroupDeploymentExpense: {
    dates: (r) => [fromDate(r.expense_date) || fromMonthText(r.month)],
    pick: ['expense_date', 'month', 'deployment_id'],
    org: async (r, prisma) => {
      const d = r.deployment_id ? await prisma.groupDeployment.findUnique({ where: { id: r.deployment_id }, select: { org_group_id: true, org_id: true } }) : null;
      return { groupId: d?.org_group_id, orgId: d?.org_id || null };
    },
  },
};

async function walletOrg(prisma, walletId) {
  const w = walletId ? await prisma.wallet.findUnique({ where: { id: walletId }, select: { org_group_id: true, owner_org_id: true } }) : null;
  return { groupId: w?.org_group_id, orgId: w?.owner_org_id || null };
}

// ---- locks, cached per group

let cache = new Map(); // groupId -> { at, rows }
const orgGroup = new Map(); // orgId -> groupId
// "is anything locked anywhere": checked at most every TTL, and again straight after a lock or unlock
let anyAt = 0;
let anyLocks = false;
const clearCache = () => { cache = new Map(); anyAt = 0; };

async function locksOf(prisma, groupId) {
  const hit = cache.get(groupId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const rows = await prisma.monthLock.findMany({ where: { org_group_id: groupId }, select: { org_id: true, year: true, month: true } });
  cache.set(groupId, { at: Date.now(), rows });
  return rows;
}

async function groupOf(prisma, orgId) {
  if (!orgId) return null;
  if (orgGroup.has(orgId)) return orgGroup.get(orgId);
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  orgGroup.set(orgId, org?.org_group_id || null);
  return org?.org_group_id || null;
}

const idx = (p) => p.year * 12 + p.month;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (p) => `${MONTHS[p.month - 1]} ${p.year}`;

/** The lock that covers this month for this company (a lock on a month covers it and every month before it), or null. */
async function coveringLock(prisma, { groupId, orgId }, period) {
  const gid = groupId || (await groupOf(prisma, orgId));
  if (!gid || !period) return null;
  const rows = await locksOf(prisma, gid);
  const want = idx(period);
  return rows.find((l) => (!l.org_id || l.org_id === orgId) && idx(l) >= want) || null;
}

function lockedError(period) {
  const err = new Error(`${label(period)} is locked. Nothing in a locked month can be added, changed or deleted (Group Dashboard > Month lock).`);
  err.status = LOCK_ERROR_STATUS;
  err.code = 'month_locked';
  return err;
}

async function check(prisma, table, row) {
  const full = table.load ? await table.load(row, prisma) : row;
  const where = await table.org(full, prisma);
  for (const period of table.dates(full).filter(Boolean)) {
    if (await coveringLock(prisma, where, period)) throw lockedError(period);
  }
}

/** Only the collection of an old invoice (follow-up date, payment date, paid status) changes: allowed on a locked month. */
function onlyCollection(data) {
  if (!data || typeof data !== 'object') return false;
  const keys = Object.keys(data);
  return keys.length > 0 && keys.every((k) => COLLECTION_FIELDS.has(k) || (k === 'status' && PAID_STATUS.test(String(data[k]))));
}

const plain = (data) => {
  // unwrap { set: value } and keep scalars only (nested writes are checked by their own table)
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v && typeof v === 'object' && !(v instanceof Date) && 'set' in v) out[k] = v.set;
    else if (v === null || typeof v !== 'object' || v instanceof Date || typeof v.toFixed === 'function') out[k] = v;
  }
  return out;
};

// A compound unique key ({ a_b: { a, b } }) as plain fields, so findFirst accepts it.
function flatten(where) {
  if (!where || typeof where !== 'object') return where;
  const out = {};
  for (const [k, v] of Object.entries(where)) {
    const compound = v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && typeof v.toFixed !== 'function'
      && !['equals', 'in', 'notIn', 'not', 'contains', 'startsWith', 'endsWith', 'lt', 'lte', 'gt', 'gte'].some((op) => op in v) && !['AND', 'OR', 'NOT'].includes(k);
    if (compound) Object.assign(out, v); else out[k] = v;
  }
  return out;
}

const WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

/**
 * Prisma middleware body: throws a 423 when a write touches a locked month. `prisma` is the client (for its own lookups).
 * Skipped when nothing is locked anywhere (one cheap count per TTL), so it costs nothing until the first lock.
 */
async function guard(prisma, params) {
  const table = TABLES[params.model];
  if (!table || !WRITES.has(params.action)) return;
  if (Date.now() - anyAt > TTL_MS) { anyLocks = (await prisma.monthLock.count()) > 0; anyAt = Date.now(); }
  if (!anyLocks) return;
  const args = params.args || {};
  const select = Object.fromEntries([...new Set(table.pick)].map((f) => [f, true]));
  const model = prisma[params.model.charAt(0).toLowerCase() + params.model.slice(1)];

  if (params.action === 'create') return check(prisma, table, plain(args.data));
  if (params.action === 'createMany') {
    for (const row of [].concat(args.data || [])) await check(prisma, table, plain(row));
    return;
  }
  const data = plain(args.data || args.update);
  const existing = params.action === 'updateMany' || params.action === 'deleteMany'
    ? await model.findMany({ where: args.where, select, take: 5000 })
    : [await model.findFirst({ where: flatten(args.where), select })].filter(Boolean);
  if (params.action === 'upsert' && !existing.length) return check(prisma, table, plain(args.create));
  const collecting = (params.action === 'update' || params.action === 'updateMany') && onlyCollection(data);
  if (collecting) return;
  for (const row of existing) {
    await check(prisma, table, row);
    // moving a record INTO a locked month is a change of that month too
    if (data && Object.keys(data).length) await check(prisma, table, { ...row, ...data });
  }
}

module.exports = { guard, coveringLock, clearCache, TABLES, LOCK_ERROR_STATUS, label, fromDate };
