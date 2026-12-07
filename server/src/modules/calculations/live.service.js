// Live Analytics queries (Billing & Sales, Salary, Resource Revenue, Vendor
// Payments, the month's Financials). Live Analytics is dynamic: an open month
// is always computed from the latest operational data. A LOCKED month is shown
// from its locked version (so it can't drift), with the live figure alongside
// only when a change has been detected since the lock.

const { z } = require('zod');
const prisma = require('../../config/db');
const exchangeRates = require('../billing/exchangeRates.service');
const billingEngine = require('./engines/billing.engine');
const salaryEngine = require('./engines/salary.engine');
const vendorEngine = require('./engines/vendorPayment.engine');
const resourceEngine = require('./engines/resourceRevenue.engine');
const calculations = require('./calculations.service');
const { round2, periodMonths, liveAsOf, todayIst, ymd, monthBounds } = require('./period');
const { overlaps, periodShares, byMembership } = require('../../lib/allocations');
const invoiceStatus = require('./invoiceStatus');

const bool = z.preprocess((v) => (v === undefined || v === '' ? undefined : v === true || v === 'true' || v === '1'), z.boolean().optional());
const uuid = z.string().uuid().optional();

const monthSchema = z.object({
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
});

const billingQuerySchema = monthSchema.extend({
  period: z.enum(['month', 'quarter']).default('month'),
  quarter: z.coerce.number().int().min(1).max(4).optional(),
  project_type: z.enum(['all', 'managed_services', 'project', 'none']).default('all'),
  client_account_id: uuid,
  account_id: uuid,
  org_membership_id: uuid,
  status: z.enum(['all', 'approved', 'pending', 'rejected']).default('all'),
  // Finance: which invoices to list (generated / not generated / paid / unpaid / sent / unsent) and the billing type.
  invoice_status: z.enum(invoiceStatus.FILTERS).default('all'),
  billing_type: z.enum(['all', 'monthly', 'hourly', 'one_time', 'mixed']).default('all'),
  include_overtime: bool.default(true),
  date_from: z.coerce.date().optional(),
  date_to: z.coerce.date().optional(),
});

const salaryQuerySchema = monthSchema.extend({ org_membership_id: uuid, department_id: uuid, team_id: uuid });
const resourceQuerySchema = monthSchema.extend({
  org_membership_id: uuid,
  account_id: uuid,
  client_account_id: uuid,
  project_type: z.enum(['all', 'managed_services', 'project', 'none']).default('all'),
});
const vendorQuerySchema = monthSchema.extend({ vendor_account_id: uuid });

const STATUS_RANK = { rejected: 5, pending: 4, no_entry: 3, approved: 2, non_working: 1, outside_contract: 0 };

async function frozenCalcs(orgId, kind, months) {
  const rows = await prisma.financialCalculation.findMany({
    where: { org_id: orgId, kind, status: { in: calculations.FROZEN_STATUSES }, OR: months.map((m) => ({ period_month: m.period_month, period_year: m.period_year })) },
  });
  const versions = rows.length
    ? await prisma.financialCalculationVersion.findMany({ where: { OR: rows.map((r) => ({ calculation_id: r.id, version: r.current_version })) } })
    : [];
  const versionBy = new Map(versions.map((v) => [v.calculation_id, v]));
  const map = new Map();
  for (const r of rows) map.set(`${r.scope_key}|${r.period_year}-${r.period_month}`, { calc: r, version: versionBy.get(r.id) });
  return map;
}

function lockInfo(frozen) {
  if (!frozen) return { status: 'draft', version: 0 };
  return {
    status: frozen.calc.status,
    version: frozen.calc.current_version,
    locked_amount: frozen.version ? Number(frozen.version.amount) : null,
    locked_at: frozen.calc.locked_at,
    change_detected_at: frozen.calc.change_detected_at,
  };
}

async function draftStatuses(orgId, kind, months) {
  const rows = await prisma.financialCalculation.findMany({
    where: { org_id: orgId, kind, status: { in: calculations.LIVE_STATUSES }, OR: months.map((m) => ({ period_month: m.period_month, period_year: m.period_year })) },
    select: { scope_key: true, period_month: true, period_year: true, status: true, current_version: true, reviewed_at: true },
  });
  return new Map(rows.map((r) => [`${r.scope_key}|${r.period_year}-${r.period_month}`, r]));
}

// Billing & Sales — every matching project for the month (or the quarter's
// three months), date-wise rows (a date with nothing billable shows as zero),
// per-project totals, lock state and lock readiness.
async function billingOverview(orgId, q, now = new Date()) {
  const months = periodMonths(q);
  const [projects, fx, frozen, drafts] = await Promise.all([
    billingEngine.listProjects(orgId, q),
    exchangeRates.inrRates(orgId),
    frozenCalcs(orgId, 'billing', months),
    draftStatuses(orgId, 'billing', months),
  ]);
  const invoices = await invoiceStatus.load(orgId, projects.map((p) => p.id), months);
  const missing = new Set();
  const toInr = (amount, currency) => {
    const cur = currency || 'INR';
    if (!fx.has(cur)) { missing.add(cur); return null; }
    return round2(amount * fx.get(cur));
  };
  const filters = { org_membership_id: q.org_membership_id, include_overtime: q.include_overtime, status: q.status, date_from: q.date_from, date_to: q.date_to };

  const rows = [];
  const byDate = new Map();
  for (const m of months) {
    const monthStart = new Date(Date.UTC(m.period_year, m.period_month - 1, 1));
    const monthEnd = new Date(Date.UTC(m.period_year, m.period_month, 0));
    for (const account of projects) {
      const key = `${account.id}|${m.period_year}-${m.period_month}`;
      const lock = frozen.get(key);
      // A project is billed only for the months its start / end dates overlap (an already locked month stays visible).
      if (!lock?.version && !billingEngine.overlapsMonth(account, monthStart, monthEnd)) continue;
      let raw;
      let liveAmount = null;
      if (lock?.version) {
        raw = lock.version.snapshot;
        if (lock.calc.status === 'change_detected') {
          const live = await billingEngine.computeProjectMonth(orgId, account, m, now);
          liveAmount = billingEngine.lockedAmount(live);
        }
      } else {
        raw = await billingEngine.computeProjectMonth(orgId, account, m, now);
      }
      const view = billingEngine.viewOf(raw, filters);
      if (q.org_membership_id && !view.days.some((d) => d.entries.length)) continue;
      // Approval filter: only projects with hours in the chosen state.
      if (q.status && q.status !== 'all' && !view.days.some((d) => d.entries.length)) continue;
      const draft = drafts.get(key);
      const estimate = billingEngine.estimateFor(account, raw, view.totals);
      const row = {
        id: key,
        project: raw.project,
        period_month: m.period_month,
        period_year: m.period_year,
        engine: raw.engine,
        supported: raw.supported,
        note: raw.note,
        billing_type: raw.billing_type,
        rate: raw.rate,
        currency: raw.currency,
        working_days: raw.working_days,
        calendar: raw.calendar,
        overtime: raw.overtime,
        totals: view.totals,
        amount: view.totals.final_amount,
        adjustment_amount: view.totals.adjustment_amount,
        adjustments: view.adjustments.items,
        amount_inr: toInr(view.totals.final_amount, raw.currency),
        estimate: estimate ? { ...estimate, amount_inr: toInr(estimate.amount, raw.currency) } : null,
        minimum: billingEngine.minimumFor(account, raw, view.totals),
        source: lock?.version ? 'locked' : 'live',
        live_amount: liveAmount,
        lock: lock ? lockInfo(lock) : { status: draft?.status || 'draft', version: draft?.current_version || 0, reviewed_at: draft?.reviewed_at || null },
        readiness: lock?.version ? null : raw.readiness,
        resources: view.resources,
        resource_rates: raw.resource_rates || [],
        invoice: invoiceStatus.annotate(invoices.get(invoiceStatus.keyOf(account.id, m.period_month, m.period_year)) || invoiceStatus.describe(null), raw, now),
      };
      // Finance filters: invoice state and billing type.
      if (!invoiceStatus.matches(row.invoice, q.invoice_status)) continue;
      if (q.billing_type && q.billing_type !== 'all' && invoiceStatus.billingTypeOf(row) !== q.billing_type) continue;
      rows.push(row);
      for (const d of view.days) {
        if (!byDate.has(d.date)) {
          byDate.set(d.date, { date: d.date, is_working_day: d.is_working_day, holiday: d.holiday, status: d.status, hours: { approved: 0, overtime_approved: 0, pending: 0, rejected: 0 }, base_inr: 0, overtime_inr: 0, amount_inr: 0, approvers: [], projects: 0 });
        }
        const agg = byDate.get(d.date);
        if ((STATUS_RANK[d.status] ?? 0) > (STATUS_RANK[agg.status] ?? 0)) agg.status = d.status;
        agg.is_working_day = agg.is_working_day || d.is_working_day;
        for (const k of Object.keys(agg.hours)) agg.hours[k] = round2(agg.hours[k] + d.hours[k]);
        agg.base_inr = round2(agg.base_inr + (toInr(d.base_amount, raw.currency) || 0));
        agg.overtime_inr = round2(agg.overtime_inr + (toInr(d.overtime_amount, raw.currency) || 0));
        agg.amount_inr = round2(agg.amount_inr + (toInr(d.amount, raw.currency) || 0));
        if (d.entries.length) agg.projects += 1;
        for (const a of d.approvers) if (!agg.approvers.some((x) => x.id === a.id)) agg.approvers.push(a);
      }
    }
  }
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const sum = (key) => round2(rows.reduce((s, r) => s + (r[key] || 0), 0));
  return {
    period: q.period,
    months,
    projects: rows,
    days,
    totals: {
      amount_inr: sum('amount_inr'),
      // Hourly projects with a client estimate only — a forecast, not billing.
      estimated_inr: round2(rows.reduce((s, r) => s + (r.estimate?.amount_inr || 0), 0)),
      estimated_projects: rows.filter((r) => r.estimate).length,
      base_inr: round2(days.reduce((s, d) => s + d.base_inr, 0)),
      overtime_inr: round2(days.reduce((s, d) => s + d.overtime_inr, 0)),
      approved_hours: round2(days.reduce((s, d) => s + d.hours.approved, 0)),
      overtime_hours: round2(days.reduce((s, d) => s + d.hours.overtime_approved, 0)),
      pending_hours: round2(days.reduce((s, d) => s + d.hours.pending, 0)),
      rejected_hours: round2(days.reduce((s, d) => s + d.hours.rejected, 0)),
      locked_projects: rows.filter((r) => r.source === 'locked').length,
      projects: rows.length,
      // What Finance still has to do: invoices not generated, not sent, not paid.
      invoice_summary: invoiceStatus.summarize(rows.map((r) => r.invoice)),
    },
    missing_rates: [...missing],
  };
}

// One project's month: every date with its entries, approver and time.
async function billingProject(orgId, accountId, q, now = new Date()) {
  const period = { period_month: q.period_month, period_year: q.period_year };
  const account = await prisma.account.findFirst({ where: { id: accountId, org_id: orgId, type: 'client' }, select: billingEngine.PROJECT_SELECT });
  if (!account) return { error: 'not_found' };
  const locked = await calculations.lockedVersion(orgId, 'billing', accountId, period);
  const raw = locked ? locked.snapshot : await billingEngine.computeProjectMonth(orgId, account, period, now);
  const view = billingEngine.viewOf(raw, { org_membership_id: q.org_membership_id, include_overtime: q.include_overtime, status: q.status, date_from: q.date_from, date_to: q.date_to });
  const { state } = await calculations.getState(orgId, 'billing', accountId, period, { withLive: true });
  // which days an invoice covers: a day nobody invoiced (billable, already past) is flagged so Finance sees what is still to be invoiced
  const invoiceInfo = invoiceStatus.annotate((await invoiceStatus.load(orgId, [accountId], [period])).get(invoiceStatus.keyOf(accountId, period.period_month, period.period_year)) || invoiceStatus.describe(null), raw, now);
  const billableSet = new Set(raw.fixed_bid ? [] : invoiceStatus.billableDates(raw));
  const ranges = invoiceInfo.ranges || [];
  const todayText = ymd(todayIst(now));
  const dayView = view.days.map((d) => {
    const billable = billableSet.has(d.date);
    const invoiced = ranges.some((r) => d.date >= r.from && d.date <= r.to);
    return { ...d, billable, invoiced, uninvoiced: billable && !invoiced && d.date < todayText };
  });
  return {
    project: raw.project,
    engine: raw.engine,
    supported: raw.supported,
    note: raw.note,
    billing_type: raw.billing_type,
    rate: raw.rate,
    currency: raw.currency,
    benchmark_hours: raw.benchmark_hours,
    working_days: raw.working_days,
    calendar: raw.calendar,
    overtime: raw.overtime,
    agreement_start_date: raw.agreement_start_date,
    agreement_end_date: raw.agreement_end_date,
    source: locked ? 'locked' : 'live',
    estimate: billingEngine.estimateFor(account, raw, view.totals),
    minimum: billingEngine.minimumFor(account, raw, view.totals),
    ...view,
    days: dayView,
    invoice_coverage: raw.fixed_bid ? null : {
      invoices: ranges,
      uncovered_days: dayView.filter((d) => d.uninvoiced).length,
      uncovered_ranges: invoiceStatus.uncoveredRuns(invoiceStatus.billableDates(raw), ranges, { before: todayText }),
    },
    calculation: state,
  };
}

const coverageQuerySchema = monthSchema.extend({
  // how many months, ending at period_month / period_year
  months: z.coerce.number().int().min(1).max(12).default(6),
  account_id: uuid,
  client_account_id: uuid,
});

// Invoice tracker: for every project and month, how many billable days there are, how many an invoice covers and which are still
// not invoiced (already past), with what those days are worth. Fixed-bid projects are invoiced by amount, so they are not listed.
async function invoiceCoverage(orgId, q, now = new Date()) {
  const months = [];
  for (let i = q.months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(q.period_year, q.period_month - 1 - i, 1));
    months.push({ period_month: d.getUTCMonth() + 1, period_year: d.getUTCFullYear() });
  }
  const [projects, fx, frozen] = await Promise.all([
    billingEngine.listProjects(orgId, { project_type: 'all', account_id: q.account_id, client_account_id: q.client_account_id }),
    exchangeRates.inrRates(orgId),
    frozenCalcs(orgId, 'billing', months),
  ]);
  const invoices = await invoiceStatus.load(orgId, projects.map((p) => p.id), months);
  const todayText = ymd(todayIst(now));
  const missing = new Set();
  const rows = [];
  for (const account of projects) {
    const cells = [];
    let described = null;
    for (const m of months) {
      const key = `${account.id}|${m.period_year}-${m.period_month}`;
      const lock = frozen.get(key);
      const { start, end } = monthBounds(m.period_month, m.period_year);
      if (!lock?.version && !billingEngine.overlapsMonth(account, start, end)) { cells.push(null); continue; }
      const raw = lock?.version ? lock.version.snapshot : await billingEngine.computeProjectMonth(orgId, account, m, now);
      if (!raw.supported || !raw.billing_type || raw.fixed_bid || raw.billing_type === 'one_time') { cells.push(null); continue; }
      const dates = invoiceStatus.billableDates(raw);
      const info = invoices.get(invoiceStatus.keyOf(account.id, m.period_month, m.period_year));
      const ranges = info?.ranges || [];
      const covered = (d) => ranges.some((r) => d >= r.from && d <= r.to);
      const pending = new Set(dates.filter((d) => d < todayText && !covered(d)));
      const currency = raw.currency || 'INR';
      const amount = round2(raw.days.filter((d) => pending.has(d.date)).reduce((s, d) => s + Number(d.base_amount || 0) + (raw.overtime?.enabled ? Number(d.overtime_amount || 0) : 0), 0));
      if (amount && !fx.has(currency)) missing.add(currency);
      if (dates.length) described = { project: raw.project, currency };
      cells.push(dates.length ? {
        ...m,
        billable_days: dates.length,
        invoiced_days: dates.filter(covered).length,
        uninvoiced_days: pending.size,
        uninvoiced_ranges: invoiceStatus.uncoveredRuns(dates, ranges, { before: todayText }),
        uninvoiced_amount: amount,
        uninvoiced_inr: fx.has(currency) ? round2(amount * fx.get(currency)) : null,
        invoices: ranges,
      } : null);
    }
    if (!described) continue;
    const sum = (pick) => round2(cells.reduce((s, c) => s + (c ? Number(pick(c) || 0) : 0), 0));
    rows.push({
      id: account.id,
      ...described,
      cells,
      totals: { billable_days: sum((c) => c.billable_days), invoiced_days: sum((c) => c.invoiced_days), uninvoiced_days: sum((c) => c.uninvoiced_days), uninvoiced_amount: sum((c) => c.uninvoiced_amount), uninvoiced_inr: sum((c) => c.uninvoiced_inr) },
    });
  }
  const total = (list, key) => round2(list.reduce((s, c) => s + Number(c?.[key] || 0), 0));
  return {
    months: months.map((m, i) => {
      const column = rows.map((r) => r.cells[i]);
      return { ...m, billable_days: total(column, 'billable_days'), invoiced_days: total(column, 'invoiced_days'), uninvoiced_days: total(column, 'uninvoiced_days'), uninvoiced_inr: total(column, 'uninvoiced_inr') };
    }),
    projects: rows,
    totals: {
      projects: rows.length,
      pending_projects: rows.filter((r) => r.totals.uninvoiced_days > 0).length,
      invoiced_days: total(rows.map((r) => r.totals), 'invoiced_days'),
      uninvoiced_days: total(rows.map((r) => r.totals), 'uninvoiced_days'),
      uninvoiced_inr: total(rows.map((r) => r.totals), 'uninvoiced_inr'),
    },
    missing_rates: [...missing],
  };
}

function salaryTotals(result, lines) {
  const sum = (key) => round2(lines.reduce((s, l) => s + Number(l[key] || 0), 0));
  return { ...result.totals, employees: lines.length, ctc: sum('ctc'), deductions: sum('deductions'), net: sum('net'), earned_to_date: sum('earned_to_date'), projected_net: sum('projected_net'), pending_amount: sum('pending_amount'), ot_amount: sum('ot_amount') };
}

function filterSalary(result, { org_membership_id, department_id, team_id }) {
  const lines = result.lines.filter((l) => (!org_membership_id || l.org_membership_id === org_membership_id) && (!department_id || l.department_id === department_id) && (!team_id || l.team_id === team_id));
  return { ...result, lines, totals: salaryTotals(result, lines) };
}

// A record's lock for the Live Analytics tables.
function recordLock(rec, scope = 'record') {
  return rec ? { status: rec.status, version: rec.version, locked_at: rec.calc?.locked_at || null, scope } : { status: 'draft', version: 0, scope };
}

// Salary this month from approved timesheets — each employee lockable on
// their own (salary_employee); a locked employee shows their locked figures.
// An older whole-month lock still freezes everyone.
async function salaryLive(orgId, q, now = new Date()) {
  const period = { period_month: q.period_month, period_year: q.period_year };
  const locked = await calculations.lockedVersion(orgId, 'salary', 'org', period);
  const filters = { org_membership_id: q.org_membership_id, department_id: q.department_id, team_id: q.team_id };
  if (locked) {
    const result = filterSalary(locked.snapshot, filters);
    const lines = result.lines.map((l) => ({ ...l, lock: { status: locked.status, version: locked.version, scope: 'month' } }));
    return { ...result, lines, source: 'locked', locked_version: locked.version, lock_status: locked.status };
  }
  const [result, individual] = await Promise.all([
    salaryEngine.computeSalary(orgId, { ...period, asOf: liveAsOf(period.period_month, period.period_year, now), filters }),
    calculations.lockedRecords(orgId, 'salary_employee', period),
  ]);
  const lines = result.lines.map((l) => {
    const rec = individual.get(l.org_membership_id);
    const lockedLine = rec?.snapshot?.lines?.find((x) => x.org_membership_id === l.org_membership_id);
    return lockedLine ? { ...lockedLine, source: 'locked', lock: recordLock(rec) } : { ...l, source: 'live', lock: recordLock(null) };
  });
  return {
    ...result,
    lines,
    totals: { ...salaryTotals(result, lines), locked: lines.filter((l) => l.source === 'locked').length },
    source: 'live',
    locked_version: null,
    lock_status: null,
  };
}

async function resourceRevenueLive(orgId, q, now = new Date()) {
  const period = { period_month: q.period_month, period_year: q.period_year };
  const locked = await calculations.lockedVersion(orgId, 'resource_revenue', 'org', period);
  const filters = { org_membership_id: q.org_membership_id, account_id: q.account_id, client_account_id: q.client_account_id, project_type: q.project_type };
  if (locked) {
    const snap = locked.snapshot;
    const keep = (l) => (!filters.org_membership_id || l.org_membership_id === filters.org_membership_id)
      && (!filters.account_id || l.project.id === filters.account_id)
      && (!filters.project_type || filters.project_type === 'all' || (filters.project_type === 'none' ? !l.project.service_category : l.project.service_category === filters.project_type));
    const resources = snap.resources
      .map((r) => ({ ...r, projects: r.projects.filter(keep) }))
      .filter((r) => r.projects.length)
      .map((r) => ({ ...r, revenue: round2(r.projects.reduce((s, p) => s + p.revenue, 0)), cost: round2(r.projects.reduce((s, p) => s + p.cost, 0)), margin: round2(r.projects.reduce((s, p) => s + p.margin, 0)) }));
    const lines = resources.flatMap((r) => r.projects);
    return {
      ...snap,
      resources,
      lines,
      totals: { revenue: round2(lines.reduce((s, l) => s + l.revenue, 0)), cost: round2(lines.reduce((s, l) => s + l.cost, 0)), margin: round2(lines.reduce((s, l) => s + l.margin, 0)), resources: resources.length },
      source: 'locked',
      locked_version: locked.version,
      lock_status: locked.status,
    };
  }
  const result = await resourceEngine.computeResourceRevenue(
    orgId,
    { ...period, asOf: liveAsOf(period.period_month, period.period_year, now), filters },
    (acct) => calculations.resolveMonth(orgId, 'billing', acct.id, period, acct)
  );
  return { ...result, source: 'live' };
}

// Vendors this month — each vendor lockable on its own (vendor_bill); a
// locked vendor shows its locked lines. An older whole-month lock still
// freezes every vendor.
async function vendorPaymentsLive(orgId, q) {
  const period = { period_month: q.period_month, period_year: q.period_year };
  const locked = await calculations.lockedVersion(orgId, 'vendor_payment', 'org', period);
  if (locked) {
    const snap = locked.snapshot;
    const lines = q.vendor_account_id ? snap.lines.filter((l) => l.vendor?.id === q.vendor_account_id) : snap.lines;
    const vendors = (q.vendor_account_id ? snap.vendors.filter((v) => v.vendor?.id === q.vendor_account_id) : snap.vendors).map((v) => ({ ...v, lock: { status: locked.status, version: locked.version, scope: 'month' } }));
    return { ...snap, lines, vendors, source: 'locked', locked_version: locked.version, lock_status: locked.status };
  }
  const [result, individual] = await Promise.all([
    vendorEngine.computeVendorPayments(orgId, { ...period, vendor_account_id: q.vendor_account_id }),
    calculations.lockedRecords(orgId, 'vendor_bill', period),
  ]);
  const lockedIds = new Set([...individual.keys()].filter((id) => !q.vendor_account_id || id === q.vendor_account_id));
  const lines = [
    ...result.lines.filter((l) => !lockedIds.has(l.vendor?.id)).map((l) => ({ ...l, source: 'live' })),
    ...[...lockedIds].flatMap((id) => (individual.get(id).snapshot.lines || []).map((l) => ({ ...l, source: 'locked' }))),
  ];
  const vendors = [
    ...result.vendors.filter((v) => !lockedIds.has(v.vendor?.id)).map((v) => ({ ...v, source: 'live', lock: recordLock(null) })),
    ...[...lockedIds].map((id) => {
      const rec = individual.get(id);
      const v = rec.snapshot.vendors?.find((x) => x.vendor?.id === id) || { vendor: { id, name: rec.calc.scope_label }, contractors: [], amount_inr: rec.amount, by_currency: {} };
      return { ...v, source: 'locked', lock: recordLock(rec) };
    }),
  ].sort((a, b) => b.amount_inr - a.amount_inr);
  return {
    ...result,
    lines,
    vendors,
    totals: { ...result.totals, amount_inr: round2(vendors.reduce((s, v) => s + (v.amount_inr || 0), 0)), vendors: vendors.length, contractors: new Set(lines.map((l) => l.org_membership_id)).size, locked: lockedIds.size },
    source: 'live',
  };
}

// Vendor payments generated from locked calculations (the Vendors section).
async function vendorPaymentRecords(orgId, q) {
  return prisma.vendorPayment.findMany({
    where: { org_id: orgId, calculation_version_id: { not: null }, ...(q.period_month ? { period_month: q.period_month } : {}), ...(q.period_year ? { period_year: q.period_year } : {}) },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }, { created_at: 'desc' }],
  });
}

async function financialMonthLive(orgId, q) {
  const period = { period_month: q.period_month, period_year: q.period_year };
  const month = await calculations.resolveMonth(orgId, 'financials', 'org', period);
  return { ...month.raw, source: month.locked ? 'locked' : 'live', locked_version: month.version };
}

const ymSchema = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM');
const earningsQuerySchema = z.object({ from: ymSchema.optional(), to: ymSchema.optional() });

/**
 * Earnings and profit up to today: for each month from `from` to `to` (the current month by default; at most 12), the revenue, the salary earned so far,
 * the expenses and what is left. A locked month shows its locked figures; an open month is computed live up to today (the salary is what the
 * employees have earned to date, not the whole month's pay). The categories behind the revenue and the expenses are added up over the range.
 */
async function earningsProfit(orgId, { from, to } = {}, now = new Date()) {
  const today = todayIst(now);
  const current = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
  const first = from || to || current;
  const last = to || from || current;
  const [fy, fm] = first.split('-').map(Number);
  const [ly, lm] = last.split('-').map(Number);
  const months = [];
  for (let y = fy, m = fm; (y < ly || (y === ly && m <= lm)) && months.length < 12; ) {
    months.push({ period_year: y, period_month: m });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  const rows = [];
  const revenueTree = [];
  const expenseTree = [];
  for (const p of months) {
    const [fin, sal] = await Promise.all([financialMonthLive(orgId, p), salaryLive(orgId, p, now)]);
    const open = liveAsOf(p.period_month, p.period_year, now) !== null; // the month has not ended yet
    const t = fin.totals || {};
    const salariesFull = Number(t.salaries || 0);
    const salariesToDate = fin.source === 'locked' || !open ? salariesFull : Number(sal.totals?.earned_to_date ?? salariesFull);
    const revenue = Number(t.revenue || 0);
    const expenses = Number(t.expenses || 0);
    const cats = fin.categories || [];
    const revNode = cats.find((c) => c.key === 'revenue');
    const expNode = cats.find((c) => c.key === 'expenses');
    mergeCategories(revenueTree, revNode?.children || []);
    mergeCategories(expenseTree, expNode?.children || []);
    rows.push({
      period_month: p.period_month,
      period_year: p.period_year,
      source: fin.source,
      open,
      revenue: round2(revenue),
      salaries_to_date: round2(salariesToDate),
      salaries_full_month: round2(salariesFull),
      expenses: round2(expenses),
      vendor_payments: round2((expNode?.children || []).find((c) => c.key === 'vendor_payments')?.amount || 0),
      profit_to_date: round2(revenue - salariesToDate - expenses),
      profit_full_month: round2(revenue - salariesFull - expenses),
      warnings: fin.warnings || [],
      blockers: fin.blockers || [],
    });
  }
  const sum = (key) => round2(rows.reduce((s, r) => s + r[key], 0));
  const flat = (tree) => tree.map((n) => ({ key: n.key, label: n.label, amount: n.amount, children: (n.children || []).map((c) => ({ key: c.key, label: c.label, amount: c.amount })) })).filter((n) => n.amount);
  return {
    as_of: ymd(today),
    from: first,
    to: last,
    months: rows,
    totals: { revenue: sum('revenue'), salaries_to_date: sum('salaries_to_date'), salaries_full_month: sum('salaries_full_month'), expenses: sum('expenses'), vendor_payments: sum('vendor_payments'), profit_to_date: sum('profit_to_date'), profit_full_month: sum('profit_full_month') },
    revenue_breakdown: flat(revenueTree),
    expense_breakdown: flat(expenseTree),
  };
}

/**
 * Earnings by team: the same months as the Earnings & profit table. The earnings of each project (managed services and fixed price, locked or live,
 * exactly the figures behind the Earnings table) are split across the people allocated to it, by their allocation share in the month, and each
 * person's part goes to the team the person was on at the end of the month (today, for the running month). The cost is the person's salary / vendor
 * cost from the resource figures. Earnings that belong to no project (trading, recurring contracts, self projects) and projects nobody is allocated
 * to are shown on their own row, so the rows always add up to the company's earnings.
 */
async function earningsByTeam(orgId, { from, to } = {}, now = new Date()) {
  const today = todayIst(now);
  const current = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
  const first = from || to || current;
  const last = to || from || current;
  const [fy, fm] = first.split('-').map(Number);
  const [ly, lm] = last.split('-').map(Number);
  const months = [];
  for (let y = fy, m = fm; (y < ly || (y === ly && m <= lm)) && months.length < 12; ) {
    months.push({ period_year: y, period_month: m });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  const [teams, periods, members, assignments] = await Promise.all([
    prisma.team.findMany({ where: { org_id: orgId }, select: { id: true, name: true, lead: { select: { person: { select: { name: true } } } } }, orderBy: { name: 'asc' } }),
    prisma.teamMembershipPeriod.findMany({ where: { org_id: orgId }, select: { org_membership_id: true, team_id: true, start_date: true, end_date: true } }),
    prisma.orgMembership.findMany({ where: { org_id: orgId }, select: { id: true, team_id: true, person: { select: { name: true } } } }),
    prisma.projectMemberAssignment.findMany({ where: { org_id: orgId }, select: { account_id: true, org_membership_id: true, allocation_percent: true, start_date: true, end_date: true } }),
  ]);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const currentTeam = new Map(members.map((m) => [m.id, m.team_id]));
  const personName = new Map(members.map((m) => [m.id, m.person?.name || 'Unknown']));
  // the team of a person on a day: the period that covers the day; else the current team
  const teamOn = (membershipId, day) => {
    const p = periods.find((x) => x.org_membership_id === membershipId && (!x.start_date || x.start_date <= day) && (!x.end_date || x.end_date >= day));
    return p ? p.team_id : (currentTeam.get(membershipId) || null);
  };
  const byTeam = new Map();
  const slot = (key, teamId, name) => {
    if (!byTeam.has(key)) byTeam.set(key, { team_id: teamId, name, revenue: 0, cost: 0, people: new Map(), months: {} });
    return byTeam.get(key);
  };
  const teamSlot = (teamId) => slot(teamId || 'none', teamId, teamId ? teamName.get(teamId) || 'Unknown team' : 'No team');
  const unassigned = slot('unassigned', null, 'Not tied to a team');
  const personIn = (t, id) => {
    if (!t.people.has(id)) t.people.set(id, { org_membership_id: id, name: personName.get(id) || 'Unknown', revenue: 0, cost: 0 });
    return t.people.get(id);
  };
  const monthRows = [];
  for (const p of months) {
    const monthKey = `${p.period_year}-${String(p.period_month).padStart(2, '0')}`;
    const { start, end } = monthBounds(p.period_month, p.period_year);
    const day = end > today ? today : end; // a running month counts the team and the allocation as of today
    const [fin, res] = await Promise.all([financialMonthLive(orgId, p), resourceRevenueLive(orgId, p, now)]);
    // each person's day-weighted allocation share per project in the month
    const inMonth = assignments.filter((a) => overlaps(a, start, day));
    const membersOf = new Map(); // project id -> [{ id, share }]
    for (const [membershipId, spans] of byMembership(inMonth)) {
      for (const [accountId, share] of periodShares(spans, start, day)) {
        if (!membersOf.has(accountId)) membersOf.set(accountId, []);
        membersOf.get(accountId).push({ id: membershipId, share });
      }
    }
    const revenueNode = (fin.categories || []).find((c) => c.key === 'revenue');
    for (const group of revenueNode?.children || []) {
      const leaves = group.children?.length ? group.children : [{ key: group.key, amount: group.amount }];
      for (const leaf of leaves) {
        const amount = Number(leaf.amount || 0);
        if (!amount) continue;
        const projectId = String(leaf.key || '').startsWith('project:') ? leaf.key.slice(8) : null;
        const who = projectId ? (membersOf.get(projectId) || []).filter((m) => m.share > 0) : [];
        const totalShare = who.reduce((a, m) => a + m.share, 0);
        if (!who.length || !totalShare) { unassigned.revenue += amount; unassigned.months[monthKey] = round2((unassigned.months[monthKey] || 0) + amount); continue; }
        for (const m of who) {
          const part = (amount * m.share) / totalShare;
          const t = teamSlot(teamOn(m.id, day));
          t.revenue += part;
          t.months[monthKey] = round2((t.months[monthKey] || 0) + part);
          personIn(t, m.id).revenue += part;
        }
      }
    }
    for (const r of res.resources || []) {
      const t = teamSlot(teamOn(r.org_membership_id, day));
      t.cost += Number(r.cost || 0);
      personIn(t, r.org_membership_id).cost += Number(r.cost || 0);
    }
    monthRows.push({ ...p, key: monthKey, source: fin.source, revenue: round2(Number(fin.totals?.revenue || 0)) });
  }
  const rows = [...byTeam.values()].filter((t) => t.revenue || t.cost || t.people.size).map((t) => ({
    team_id: t.team_id,
    name: t.name,
    lead: t.team_id ? teams.find((x) => x.id === t.team_id)?.lead?.person?.name || null : null,
    people_count: t.people.size,
    revenue: round2(t.revenue),
    cost: round2(t.cost),
    margin: round2(t.revenue - t.cost),
    months: t.months,
    people: [...t.people.values()].map((x) => ({ ...x, revenue: round2(x.revenue), cost: round2(x.cost), margin: round2(x.revenue - x.cost) })).sort((a, b) => b.revenue - a.revenue),
  })).sort((a, b) => b.revenue - a.revenue);
  const total = round2(rows.reduce((s, r) => s + r.revenue, 0));
  return {
    as_of: ymd(today), from: first, to: last,
    months: monthRows,
    teams: rows.map((r) => ({ ...r, share_percent: total ? round2((r.revenue / total) * 100) : 0 })),
    totals: { revenue: total, cost: round2(rows.reduce((s, r) => s + r.cost, 0)), margin: round2(rows.reduce((s, r) => s + r.margin, 0)) },
  };
}

const summaryQuerySchema = z.object({
  period_year: z.coerce.number().int().min(2000).max(2100),
  from_month: z.coerce.number().int().min(1).max(12).default(1),
  to_month: z.coerce.number().int().min(1).max(12).default(12),
});

// Adds tree `b` into tree `a` by category key (Financials across months).
function mergeCategories(into, add) {
  for (const node of add) {
    let target = into.find((n) => n.key === node.key);
    if (!target) {
      target = { key: node.key, label: node.label, amount: 0, children: [] };
      into.push(target);
    }
    target.amount = round2(target.amount + node.amount);
    mergeCategories(target.children, node.children || []);
  }
  return into;
}

// Financials — FINALIZED results only, organised by business category and
// summed over the chosen months of a year, with the per-month lock status and
// the "Latest Update" trail (recalculations and detected changes: what, who,
// when, old amount → new amount, why).
async function financialsSummary(orgId, { period_year, from_month, to_month }) {
  const calcs = await prisma.financialCalculation.findMany({
    where: { org_id: orgId, kind: 'financials', period_year, period_month: { gte: from_month, lte: to_month } },
    include: {
      versions: { orderBy: { version: 'desc' } },
      changes: { orderBy: { detected_at: 'desc' } },
    },
  });
  const byMonth = new Map(calcs.map((c) => [c.period_month, c]));
  const months = [];
  const categories = [];
  const totals = { revenue: 0, salaries: 0, expenses: 0, profit: 0 };
  const updates = [];
  const userIds = [];
  for (let m = from_month; m <= to_month; m += 1) {
    const calc = byMonth.get(m);
    const frozen = calc && calculations.FROZEN_STATUSES.includes(calc.status);
    const latest = calc?.versions.find((v) => v.version === calc.current_version);
    months.push({
      period_month: m,
      period_year,
      status: calc?.status || 'draft',
      finalized: Boolean(frozen && latest),
      version: calc?.current_version || 0,
      locked_at: calc?.locked_at || null,
      open_changes: calc ? calc.changes.filter((c) => c.status === 'open').length : 0,
      totals: frozen && latest ? latest.snapshot.totals : null,
    });
    if (!frozen || !latest) continue;
    mergeCategories(categories, latest.snapshot.categories || []);
    for (const k of Object.keys(totals)) totals[k] = round2(totals[k] + Number(latest.snapshot.totals?.[k] || 0));
    for (const v of calc.versions) {
      if (v.version === 1) continue;
      const prev = calc.versions.find((x) => x.version === v.version - 1);
      userIds.push(v.created_by);
      updates.push({
        type: 'recalculated',
        period_month: m,
        period_year,
        version: v.version,
        at: v.created_at,
        by: v.created_by,
        old_amount: prev ? Number(prev.amount) : null,
        new_amount: Number(v.amount),
        reason: v.reason,
        what: `Financials for ${m}/${period_year} re-finalized as version ${v.version}`,
      });
    }
  }
  // Changes detected on ANY locked component of these months (billing,
  // salary, vendor payments …), not only on the Financials rollup itself.
  const componentChanges = await prisma.financialCalculationChange.findMany({
    where: { calculation: { org_id: orgId, period_year, period_month: { gte: from_month, lte: to_month } } },
    orderBy: { detected_at: 'desc' },
    take: 200,
    include: { calculation: { select: { kind: true, scope_label: true, period_month: true, period_year: true } } },
  });
  for (const c of componentChanges) {
    userIds.push(c.changed_by, c.resolved_by);
    updates.push({
      type: 'change',
      id: c.id,
      kind: c.calculation.kind,
      scope_label: c.calculation.scope_label,
      period_month: c.calculation.period_month,
      period_year: c.calculation.period_year,
      at: c.detected_at,
      by: c.changed_by,
      status: c.status,
      old_amount: c.previous_amount !== null ? Number(c.previous_amount) : null,
      new_amount: c.potential_amount !== null ? Number(c.potential_amount) : null,
      reason: c.source_type,
      what: c.description,
      old_value: c.old_value,
      new_value: c.new_value,
      resolved_by: c.resolved_by,
      resolved_at: c.resolved_at,
      resolved_version: c.resolved_version,
    });
  }
  const { userNames } = require('../../lib/vertical');
  const names = await userNames(userIds);
  for (const u of updates) {
    u.by = u.by ? names.get(u.by) || { id: u.by } : null;
    if (u.resolved_by) u.resolved_by = names.get(u.resolved_by) || { id: u.resolved_by };
  }
  updates.sort((a, b) => new Date(b.at) - new Date(a.at));
  return { period_year, from_month, to_month, months, categories, totals, latest_updates: updates };
}

module.exports = {
  coverageQuerySchema,
  invoiceCoverage,
  summaryQuerySchema,
  financialsSummary,
  monthSchema,
  billingQuerySchema,
  salaryQuerySchema,
  resourceQuerySchema,
  vendorQuerySchema,
  billingOverview,
  billingProject,
  salaryLive,
  resourceRevenueLive,
  vendorPaymentsLive,
  vendorPaymentRecords,
  financialMonthLive,
  earningsQuerySchema,
  earningsProfit,
  earningsByTeam,
};
