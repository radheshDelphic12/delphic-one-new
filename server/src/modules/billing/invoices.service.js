// Invoices — ONE builder for every way an invoice is made (Live Analytics →
// Billing & Sales / Vendors, and the older POST /billing/invoices), so a
// project's invoice can't come out with another project's name or currency.
//
// Client invoice (one per project and month, ClientInvoice):
//   the project's Billing & Sales month — its LOCKED version when billing is
//   locked, else computed live — from the project's contract:
//     monthly: rate × contract working days / working days (the agreement
//              dates cut a partial month), never scaled by timesheet hours;
//     hourly:  approved billable hours × rate;
//     overtime only where the project bills it.
//   Fixed-bid project (service category "project"): the billing rate is the TOTAL
//   contract value. Any number of invoices may be raised, each for an amount the
//   user enters, as long as the project's invoices never add up to more than the
//   contract value. The month's invoices are its Billing & Sales amount, and
//   locking that month (the existing lock) is what makes them financially effective.
//   Currency is the project's billing-rate currency; the project and client
//   shown are the project's own (project_name, linked client), never the
//   account row's `name` (often the client it was created from).
// Vendor invoice (per vendor and month, one ProjectVendorInvoice row per
//   project and currency): the vendor's contractors on each project from the
//   vendor-payment engine (locked vendor record when locked), with the
//   calculation kept in `details`.
// Invoice numbers are the company's own: editable, unique per org; a
// suggestion (INV-2026-001 / VINV-2026-001) is offered, never forced.

const { Prisma } = require('@prisma/client');
const prisma = require('../../config/db');
const billingEngine = require('../calculations/engines/billing.engine');
const vendorEngine = require('../calculations/engines/vendorPayment.engine');
const exchangeRates = require('./exchangeRates.service');
const invoicePayments = require('./invoicePayments.service');
const followups = require('./invoiceFollowups.service');
const paymentsService = require('../payments/payments.service');
const chargesService = require('./charges.service');
const vendorCharges = require('./vendorCharges.service');
const { findVendorAccount } = require('../../lib/workerType');
const { round2, ymd, monthBounds } = require('../calculations/period');
const invoiceStatus = require('../calculations/invoiceStatus');
const financialLock = require('../calculations/financialLock');
const fixedBid = require('./fixedBid.service');

// Lazy: calculations.service loads the engines, which load billing.service.
const calculations = () => require('../calculations/calculations.service');

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

// Next free "<prefix>-<year>-NNN" among the given invoice numbers.
function nextNumber(prefix, year, numbers) {
  const re = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const max = numbers.reduce((m, n) => {
    const hit = re.exec(n || '');
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
  return `${prefix}-${year}-${String(max + 1).padStart(3, '0')}`;
}

async function suggestClientNumber(orgId, year) {
  const rows = await prisma.clientInvoice.findMany({ where: { org_id: orgId, invoice_number: { startsWith: `INV-${year}-` } }, select: { invoice_number: true } });
  return nextNumber('INV', year, rows.map((r) => r.invoice_number));
}

async function suggestVendorNumber(orgId, year) {
  const rows = await prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, invoice_number: { startsWith: `VINV-${year}-` } }, select: { invoice_number: true }, distinct: ['invoice_number'] });
  return nextNumber('VINV', year, rows.map((r) => r.invoice_number));
}

// --- Client invoices -------------------------------------------------------

// Re-expresses a month's calculation in another currency through the org's
// INR rates (finance exchange rates): factor = INR/source / INR/target.
// The project's own figures are kept in details.conversion. A currency with no
// rate set can't be converted - the caller is told which one.
async function convertToCurrency(orgId, details, lines, target) {
  if (!target || target === details.currency) return { details, lines };
  const fx = await exchangeRates.inrRates(orgId);
  const missing = [details.currency, target].find((c) => !fx.has(c));
  if (missing) return { error: 'exchange_rate_missing', currency: missing };
  const factor = fx.get(details.currency) / fx.get(target);
  const conv = (n) => (n === null || n === undefined ? n : round2(n * factor));
  const converted = {
    ...details,
    currency: target,
    rate: conv(details.rate),
    base_amount: conv(details.base_amount),
    overtime_amount: conv(details.overtime_amount),
    adjustment_amount: conv(details.adjustment_amount),
    adjustments: (details.adjustments || []).map((a) => ({ ...a, amount: conv(a.amount) })),
    amount: conv(details.amount),
    conversion: { from_currency: details.currency, from_rate: details.rate, from_amount: details.amount, exchange_rate: Math.round(factor * 1e6) / 1e6, inr_per_unit: { [details.currency]: fx.get(details.currency), [target]: fx.get(target) } },
  };
  const convertedLines = lines.map((l) => ({ ...l, base_amount: conv(l.base_amount), overtime_amount: conv(l.overtime_amount), revenue: conv(l.revenue) }));
  return { details: converted, lines: convertedLines };
}

// ---- part-month invoices: an invoice can bill from one day to another inside the month (null = the whole month) ----------------
/** { range } (null = the whole month) from the optional billable start / end; the days must lie inside the month and start <= end. */
function normalizeRange(period, from, to) {
  if (!from && !to) return { range: null };
  const { start, end } = monthBounds(period.period_month, period.period_year);
  const first = ymd(start);
  const last = ymd(end);
  const f = from || first;
  const t = to || last;
  if (f > t || f < first || t > last) return { error: 'bad_range', first, last };
  return { range: f === first && t === last ? null : { from: f, to: t } };
}
const rangeFor = (row, period) => invoiceStatus.rangeOf({ billable_from: row.billable_from, billable_to: row.billable_to, ...period });
const sameRange = (row, range, period) => {
  const a = rangeFor(row, period);
  const b = range || invoiceStatus.rangeOf({ billable_from: null, billable_to: null, ...period });
  return a.from === b.from && a.to === b.to;
};
const overlapsRange = (row, range, period) => {
  const a = rangeFor(row, period);
  const b = range || invoiceStatus.rangeOf({ billable_from: null, billable_to: null, ...period });
  return a.from <= b.to && b.from <= a.to;
};
const monthInvoices = (orgId, accountId, period) => prisma.clientInvoice.findMany({ where: { org_id: orgId, client_account_id: accountId, ...period }, orderBy: { created_at: 'asc' } });
/** The month cut down to the chosen days. The month's admin adjustments go on the invoice that reaches the last day of the month. */
function narrowRaw(raw, range, period) {
  if (!range || raw.fixed_bid) return raw;
  const last = ymd(monthBounds(period.period_month, period.period_year).end);
  return { ...raw, days: raw.days.filter((d) => d.date >= range.from && d.date <= range.to), adjustments: range.to === last ? raw.adjustments : { items: [], total: 0 } };
}

// ---- earlier months on a later invoice: days of past months nobody invoiced, billed as extra lines ------------------------------
const periodOf = (day) => ({ period_month: Number(day.slice(5, 7)), period_year: Number(day.slice(0, 4)) });
const monthIndex = (p) => p.period_year * 12 + p.period_month;

/** Every invoice that already holds days of this project month: its own invoices and later invoices that billed some of its days. */
async function monthHolders(orgId, accountId, period) {
  const [own, claims] = await Promise.all([monthInvoices(orgId, accountId, period), invoiceStatus.arrearsClaims(orgId, [accountId], [period])]);
  return { own, claims };
}

/**
 * The extra lines for [{ from, to }] of months before `period`, each worked out from its own month's contract.
 * `ignoreId` is the draft being refreshed (its own earlier lines do not block themselves).
 */
async function arrearsSources(orgId, accountId, period, currency, asked, ignoreId) {
  const out = [];
  for (const a of [...asked].sort((x, y) => x.from.localeCompare(y.from))) {
    const month = periodOf(a.from);
    if (monthIndex(month) >= monthIndex(period) || a.to.slice(0, 7) !== a.from.slice(0, 7) || a.to < a.from) return { error: 'bad_arrears' };
    if (out.some((o) => o.from <= a.to && a.from <= o.to)) return { error: 'bad_arrears' };
    const norm = normalizeRange(month, a.from, a.to);
    if (norm.error) return { error: 'bad_arrears' };
    const covering = await consolidatedCovering(orgId, accountId, month);
    if (covering) return { error: 'in_consolidated', number: covering.invoice_number };
    const { own, claims } = await monthHolders(orgId, accountId, month);
    const hit = [...own, ...claims].find((o) => o.id !== ignoreId && overlapsRange(o, { from: a.from, to: a.to }, month));
    if (hit) return { error: 'range_overlap', number: hit.invoice_number, ...rangeFor(hit, month) };
    const src = await clientInvoiceSource(orgId, accountId, month, currency, { range: norm.range });
    if (src.error) return src;
    if (src.fixed_bid) return { error: 'range_fixed_bid' };
    if (!(src.details.amount > 0)) return { error: 'nothing_to_invoice' };
    // charges and totals belong to the whole invoice, not to one earlier month
    const details = { ...src.details };
    for (const k of ['charges', 'total_amount', 'subtotal', 'billable_from', 'billable_to']) delete details[k];
    out.push({ ...month, from: a.from, to: a.to, amount: src.details.amount, details, lines: src.lines });
  }
  return { arrears: out };
}

/** The invoice's own month plus the earlier lines: charges (GST, TDS) are worked out once on the whole amount. */
async function withArrears(orgId, accountId, src, arrears) {
  if (!arrears.length) return src;
  const subtotal = round2(src.details.amount + arrears.reduce((s, a) => s + a.amount, 0));
  const contractCharges = await prisma.contractCharge.findMany({ where: { org_id: orgId, account_id: accountId }, orderBy: { created_at: 'asc' } });
  const worked = chargesService.applyCharges(subtotal, contractCharges, src.details.conversion ? src.details.conversion.exchange_rate : 1);
  return { ...src, details: { ...src.details, amount: subtotal, subtotal, charges: worked.lines, total_amount: worked.total } };
}
const arrearsSummary = (list) => (list || []).map((a) => ({ period_month: a.period_month, period_year: a.period_year, from: a.from, to: a.to, amount: a.amount }));

// The project month an invoice is built from, with how its amount was worked out.
// `currency` (optional) invoices in a currency other than the project's rate currency.
async function clientInvoiceSource(orgId, accountId, period, currency, { amount, replacing = 0, range = null, benchmark } = {}) {
  const account = await prisma.account.findFirst({ where: { id: accountId, org_id: orgId, type: 'client' }, select: billingEngine.PROJECT_SELECT });
  if (!account) return { error: 'account_not_found' };
  // Nothing is invoiced outside the agreement dates.
  const monthStart = new Date(Date.UTC(period.period_year, period.period_month - 1, 1));
  const monthEnd = new Date(Date.UTC(period.period_year, period.period_month, 0));
  if (account.agreement_start_date && account.agreement_start_date > monthEnd) return { error: 'before_agreement_start', agreement_start: ymd(account.agreement_start_date) };
  if (account.agreement_end_date && account.agreement_end_date < monthStart) return { error: 'after_agreement_end', agreement_end: ymd(account.agreement_end_date) };
  if (fixedBid.isFixedBid(account)) return range ? { error: 'range_fixed_bid' } : fixedBidSource(orgId, account, period, { amount, replacing, currency });
  const calc = await calculations().findCalc(orgId, 'billing', accountId, period);
  const frozen = calc && calculations().FROZEN_STATUSES.includes(calc.status);
  if (frozen && calc.status === 'change_detected') return { error: 'change_detected' };
  const version = frozen ? await calculations().latestVersion(calc) : null;
  // a locked month keeps the benchmark it was locked with
  if (version && benchmark && benchmark !== version.snapshot.benchmark_hours) return { error: 'benchmark_locked' };
  const fullMonth = version ? version.snapshot : await billingEngine.computeProjectMonth(orgId, benchmark ? { ...account, benchmark_override: benchmark } : account, period);
  if (!fullMonth.supported) return { error: 'not_supported', note: fullMonth.note };
  if (!fullMonth.billing_type) return { error: 'no_billing_rate' };
  const raw = narrowRaw(fullMonth, range, period);
  const view = billingEngine.viewOf(raw, { include_overtime: raw.overtime.enabled });
  const baseLines = view.resources.map((r) => ({
    org_membership_id: r.org_membership_id,
    resource: r.name,
    hours: r.regular_hours,
    overtime_hours: r.overtime_hours,
    base_amount: r.base_amount,
    overtime_amount: r.overtime_amount,
    revenue: r.amount,
  }));
  const converted = await convertToCurrency(orgId, billingEngine.invoiceDetails(raw), baseLines, currency);
  if (converted.error) return converted;
  const { lines } = converted;
  // The contract's charges (GST, TDS, ...) go on top of the final approved amount (subtotal);
  // fixed ones are in the contract currency, so they follow the conversion factor.
  const contractCharges = await prisma.contractCharge.findMany({ where: { org_id: orgId, account_id: accountId }, orderBy: { created_at: 'asc' } });
  const worked = chargesService.applyCharges(converted.details.amount, contractCharges, converted.details.conversion ? converted.details.conversion.exchange_rate : 1);
  const details = { ...converted.details, subtotal: converted.details.amount, charges: worked.lines, total_amount: worked.total, ...(range ? { billable_from: range.from, billable_to: range.to } : {}) };
  return {
    account,
    range,
    month_dates: invoiceStatus.billableDates(fullMonth),
    // overtime on a monthly rate is rate / benchmark hours, so the form can change it where both apply
    benchmark: fullMonth.overtime.enabled && (fullMonth.billing_type === 'monthly' || (fullMonth.resource_rates || []).some((r) => r.rate_type === 'monthly'))
      ? {
        hours: fullMonth.benchmark_hours,
        project_hours: fullMonth.project_benchmark_hours ?? account.benchmark_hours ?? fullMonth.benchmark_hours,
        working_days: fullMonth.working_days,
        day_hours: fullMonth.day_hours || 8,
        suggested_hours: Math.round(fullMonth.working_days * (fullMonth.day_hours || 8)),
        locked: Boolean(version),
      }
      : null,
    // Identity as the project is NOW (its own name and linked client).
    project: billingEngine.describeProject(account),
    details,
    lines,
    version,
    source: version ? 'locked' : 'live',
  };
}

// Fixed bid: one invoice for `amount` (default: everything still uninvoiced) against the
// contract value. `replacing` is the amount of an invoice being edited (it frees its own share).
async function fixedBidSource(orgId, account, period, { amount, replacing = 0, currency }) {
  if (await fixedBid.monthLocked(orgId, account.id, period)) return { error: 'billing_locked' };
  const summary = await fixedBid.summaryFor(orgId, account.id);
  if (!summary || !(summary.total > 0)) return { error: 'no_billing_rate' };
  if (currency && currency !== summary.currency) return { error: 'fixed_bid_currency', currency: summary.currency };
  const available = round2(summary.remaining_to_invoice + replacing);
  const asked = amount !== undefined && amount !== null;
  const value = asked ? round2(Number(amount)) : Math.max(available, 0);
  if (asked && !(value > 0)) return { error: 'nothing_to_invoice' };
  if (value > available) return { error: 'fixed_bid_exceeds_balance', remaining: available, total: summary.total, currency: summary.currency };
  const contractCharges = await prisma.contractCharge.findMany({ where: { org_id: orgId, account_id: account.id }, orderBy: { created_at: 'asc' } });
  const worked = chargesService.applyCharges(value, contractCharges, 1);
  const details = {
    billing_type: 'one_time',
    rate: summary.total,
    currency: summary.currency,
    base_amount: value,
    overtime_amount: 0,
    adjustment_amount: 0,
    adjustments: [],
    amount: value,
    fixed_bid: { total: summary.total, invoiced_before: round2(summary.invoiced - replacing), remaining_after: round2(available - value) },
    subtotal: value,
    charges: worked.lines,
    total_amount: worked.total,
  };
  return {
    account,
    project: billingEngine.describeProject(account),
    details,
    lines: [{ resource: 'Fixed-bid project invoice', hours: 0, overtime_hours: 0, base_amount: value, overtime_amount: 0, revenue: value }],
    version: null,
    source: 'live',
    fixed_bid: true,
    summary,
  };
}

/** Keeps the benchmark chosen on the invoice for that project month (so Billing & Sales shows the same amount); the project's own value removes it. */
async function saveMonthBenchmark(orgId, user, accountId, period, benchmark) {
  if (!benchmark || benchmark.locked) return;
  const key = { account_id: accountId, ...period };
  const before = await prisma.projectMonthBenchmark.findFirst({ where: { org_id: orgId, ...key }, select: { hours: true } });
  const value = benchmark.hours === benchmark.project_hours ? null : benchmark.hours;
  if ((before?.hours ?? null) === value) return;
  if (value === null) await prisma.projectMonthBenchmark.deleteMany({ where: { org_id: orgId, ...key } });
  else await prisma.projectMonthBenchmark.upsert({ where: { account_id_period_month_period_year: key }, create: { org_id: orgId, ...key, hours: value, set_by: user.id }, update: { hours: value, set_by: user.id } });
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'project_month_benchmark', entity_type: 'account', entity_id: accountId, reason: `Benchmark hours for ${period.period_month}/${period.period_year}: ${value ?? `${benchmark.project_hours} (project default)`}`, snapshot: { before: before?.hours ?? null, after: value } } });
}

// The customer on a project invoice is the project's client account (else the account itself); a vendor invoice's is the vendor account.
async function customerAccount(orgId, projectAccountId) {
  const project = await prisma.account.findFirst({ where: { id: projectAccountId, org_id: orgId }, select: { id: true, client_account_id: true } });
  if (!project) return null;
  return prisma.account.findFirst({ where: { id: project.client_account_id || project.id, org_id: orgId }, select: { id: true, name: true, gst_or_tax_id: true, billing_address: true, location: true } });
}

function billToDefaults(account) {
  return { name: account?.name || '', gstin: account?.gst_or_tax_id || '', address: account?.billing_address || account?.location || '', account_id: account?.id || null };
}

// What the invoice prints for the other party. With `save` the account itself is updated (GST number + billing address), audited.
async function resolveBillTo(orgId, user, accountId, billTo, save) {
  if (!billTo) return undefined;
  const clean = { gstin: (billTo.gstin || '').trim().toUpperCase() || null, address: (billTo.address || '').trim() || null };
  if (save && accountId && (clean.gstin || clean.address)) {
    const before = await prisma.account.findFirst({ where: { id: accountId, org_id: orgId }, select: { gst_or_tax_id: true, billing_address: true } });
    if (before) {
      const data = {};
      if (clean.gstin && clean.gstin !== before.gst_or_tax_id) data.gst_or_tax_id = clean.gstin;
      if (clean.address && clean.address !== before.billing_address) data.billing_address = clean.address;
      if (Object.keys(data).length) {
        await prisma.account.update({ where: { id: accountId }, data });
        await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'account_billing_details_update', entity_type: 'account', entity_id: accountId, reason: 'Billing details updated from an invoice', snapshot: { before, after: data } } });
      }
    }
  }
  return clean;
}

// A single invoice that bills several contracts of one customer: it is stored on the first contract's row with every contract's
// calculation under line_items.items, so older readers still see one invoice with one total.
async function consolidatedCovering(orgId, accountId, period) {
  const rows = await prisma.clientInvoice.findMany({ where: { org_id: orgId, deleted_at: null, ...period }, select: { id: true, client_account_id: true, invoice_number: true, line_items: true } });
  return rows.find((r) => r.line_items && r.line_items.consolidated && (r.client_account_id === accountId || (r.line_items.items || []).some((i) => i.account_id === accountId))) || null;
}

async function generateConsolidatedInvoice(orgId, user, { account_ids, period_month, period_year, invoice_number, invoice_date, notes, currency, bill_to, save_to_account }) {
  const ids = [...new Set(account_ids || [])];
  if (ids.length < 2) return { error: 'consolidated_min' };
  const period = { period_month, period_year };
  const frozen = await financialLock.assertOpen(orgId, period_month, period_year);
  if (frozen) return frozen;
  const customers = await Promise.all(ids.map((id) => customerAccount(orgId, id)));
  if (customers.some((c) => !c)) return { error: 'account_not_found' };
  if (new Set(customers.map((c) => c.id)).size > 1) return { error: 'consolidated_customer' };
  const customer = customers[0];
  for (const id of ids) {
    const covering = await consolidatedCovering(orgId, id, period);
    const own = await prisma.clientInvoice.findFirst({ where: { org_id: orgId, deleted_at: null, client_account_id: id, ...period }, select: { invoice_number: true } });
    const claim = (await invoiceStatus.arrearsClaims(orgId, [id], [period]))[0];
    const hit = covering || own || claim;
    if (hit) return { error: 'consolidated_already_invoiced', number: hit.invoice_number };
  }
  const sources = [];
  for (const id of ids) {
    const src = await clientInvoiceSource(orgId, id, period, currency);
    if (src.error) return src;
    if (src.fixed_bid) return { error: 'consolidated_fixed_bid' };
    if (!(src.details.amount > 0)) return { error: 'nothing_to_invoice' };
    sources.push({ id, src });
  }
  const currencies = new Set(sources.map((x) => x.src.details.currency));
  if (currencies.size > 1) return { error: 'consolidated_currency' };
  const cur = [...currencies][0];
  const items = sources.map(({ id, src }) => ({ account_id: id, project: src.project, details: src.details, lines: src.lines, source: src.source, calculation_version: src.version?.version || null }));
  const total = round2(items.reduce((a, i) => a + Number(i.details.total_amount ?? i.details.amount), 0));
  const number = (invoice_number || '').trim() || (await suggestClientNumber(orgId, period_year));
  const clash = await prisma.clientInvoice.findFirst({ where: { org_id: orgId, invoice_number: number }, select: { id: true } });
  if (clash) return { error: 'invoice_number_taken' };
  const printedBillTo = await resolveBillTo(orgId, user, customer.id, bill_to, save_to_account);
  const details = { billing_type: 'consolidated', currency: cur, amount: total, subtotal: total, total_amount: total, charges: [], contracts: items.length };
  const invoice = await prisma.clientInvoice.create({
    data: {
      org_id: orgId,
      client_account_id: ids[0],
      ...period,
      amount: total,
      currency: cur,
      invoice_number: number,
      invoice_date: new Date(invoice_date || todayYmd()),
      notes: notes || null,
      line_items: {
        consolidated: true,
        project: { name: `${items.length} contracts - ${customer.name}`, code: null, client_name: customer.name },
        details,
        source: 'live',
        items,
        lines: [],
        ...(printedBillTo ? { bill_to: printedBillTo } : {}),
      },
      created_by: user.id,
    },
  });
  await prisma.auditLog.create({
    data: { org_id: orgId, actor_id: user.id, action: 'client_invoice_generate', entity_type: 'client_invoice', entity_id: invoice.id, reason: `Combined invoice ${number} for ${customer.name}: ${items.map((i) => i.project.name).join(', ')} ${period_month}/${period_year}`, snapshot: { amount: total, currency: cur, account_ids: ids } },
  });
  return { invoice: serializeClientInvoice({ ...invoice, client_account: sources[0].src.account }) };
}

async function previewClientInvoice(orgId, accountId, period, currency, amount, { billable_from, billable_to, arrears, benchmark_hours } = {}) {
  const norm = normalizeRange(period, billable_from, billable_to);
  if (norm.error) return norm;
  const src = await clientInvoiceSource(orgId, accountId, period, currency, { amount, range: norm.range, benchmark: benchmark_hours });
  if (src.error) return src;
  const [holders, suggested, customer] = await Promise.all([
    src.fixed_bid ? { own: [], claims: [] } : monthHolders(orgId, accountId, period),
    suggestClientNumber(orgId, period.period_year),
    customerAccount(orgId, accountId),
  ]);
  const others = [...holders.own, ...holders.claims];
  const existing = src.fixed_bid ? null : holders.own.find((o) => sameRange(o, norm.range, period)) || null;
  const overlap = others.find((o) => o !== existing && overlapsRange(o, norm.range, period)) || null;
  // earlier months on this invoice: as asked, else what the draft being refreshed already carries
  const askedArrears = src.fixed_bid ? [] : arrears ?? invoiceStatus.arrearsOf(existing);
  const extra = await arrearsSources(orgId, accountId, period, currency, askedArrears, existing?.id);
  if (extra.error) return extra;
  const full = await withArrears(orgId, accountId, src, extra.arrears);
  const invoicedRanges = others.map((o) => ({ ...rangeFor(o, period), number: o.invoice_number || null, status: o.status }));
  const saved = existing?.line_items && !Array.isArray(existing.line_items) ? existing.line_items.bill_to : null;
  return {
    preview: {
      bill_to: { ...billToDefaults(customer), ...(saved ? { gstin: saved.gstin || '', address: saved.address || '' } : {}) },
      project: src.project,
      ...period,
      details: full.details,
      lines: src.lines,
      amount: full.details.amount,
      total_amount: full.details.total_amount,
      charges: full.details.charges,
      currency: src.details.currency,
      // the earlier months billed on this invoice (the amounts above include them)
      arrears: arrearsSummary(extra.arrears),
      source: src.source,
      benchmark: src.benchmark || null,
      calculation_version: src.version?.version || null,
      fixed_bid: src.fixed_bid ? src.summary : null,
      // Part-month invoicing: the days this invoice bills, the days other invoices of the month already bill, and the billable days nobody invoiced yet.
      billable_range: src.range || null,
      month_range: invoiceStatus.rangeOf({ billable_from: null, billable_to: null, ...period }),
      coverage: src.fixed_bid ? null : { invoiced: invoicedRanges, uncovered: invoiceStatus.uncoveredRuns(src.month_dates || [], invoicedRanges) },
      conflict: overlap ? { number: overlap.invoice_number || null, ...rangeFor(overlap, period) } : null,
      // A fixed-bid project always gets a NEW invoice; a monthly one refreshes its draft for the same days.
      existing: existing && !src.fixed_bid ? { id: existing.id, invoice_number: existing.invoice_number, status: existing.status, invoice_date: existing.invoice_date ? ymd(existing.invoice_date) : null } : null,
      suggested_number: (!src.fixed_bid && existing?.invoice_number) || suggested,
    },
  };
}

// Creates the project's invoice for the month, or refreshes it while it is
// still a draft. Sent / paid invoices are never rewritten.
async function generateClientInvoice(orgId, user, { account_id, period_month, period_year, invoice_number, invoice_date, notes, currency, amount, bill_to, save_to_account, billable_from, billable_to, arrears, benchmark_hours }) {
  const period = { period_month, period_year };
  const frozen = await financialLock.assertOpen(orgId, period_month, period_year);
  if (frozen) return frozen;
  const norm = normalizeRange(period, billable_from, billable_to);
  if (norm.error) return norm;
  const range = norm.range;
  let src = await clientInvoiceSource(orgId, account_id, period, currency, { amount, range, benchmark: benchmark_hours });
  if (src.error) return src;
  if (!(src.details.amount > 0) && !arrears?.length) return { error: src.fixed_bid ? 'fixed_bid_exhausted' : 'nothing_to_invoice' };
  // Fixed bid: every call is a new invoice (the cap above keeps the total within the contract).
  const covering = await consolidatedCovering(orgId, account_id, period);
  if (covering) return { error: 'in_consolidated', number: covering.invoice_number };
  // The same days again refresh that invoice while it is a draft; other days of the month are a separate invoice - but never the same day twice.
  const holders = src.fixed_bid ? { own: [], claims: [] } : await monthHolders(orgId, account_id, period);
  const existing = holders.own.find((o) => sameRange(o, range, period)) || null;
  const overlap = [...holders.own, ...holders.claims].find((o) => o !== existing && overlapsRange(o, range, period));
  if (overlap) return { error: 'range_overlap', number: overlap.invoice_number, ...rangeFor(overlap, period) };
  if (existing && existing.status !== 'draft') return { error: 'invoice_sent' };
  // not saying anything about earlier months keeps the ones the draft already carries
  const extra = await arrearsSources(orgId, account_id, period, currency, src.fixed_bid ? [] : arrears ?? invoiceStatus.arrearsOf(existing), existing?.id);
  if (extra.error) return extra;
  src = await withArrears(orgId, account_id, src, extra.arrears);
  if (!(src.details.amount > 0)) return { error: 'nothing_to_invoice' };
  const number = (invoice_number || '').trim() || existing?.invoice_number || (await suggestClientNumber(orgId, period_year));
  const clash = await prisma.clientInvoice.findFirst({ where: { org_id: orgId, invoice_number: number, ...(existing ? { NOT: { id: existing.id } } : {}) }, select: { id: true } });
  if (clash) return { error: 'invoice_number_taken' };
  const customer = await customerAccount(orgId, account_id);
  const printedBillTo = (await resolveBillTo(orgId, user, customer?.id, bill_to, save_to_account))
    || (existing?.line_items && !Array.isArray(existing.line_items) ? existing.line_items.bill_to : undefined);
  const data = {
    amount: src.details.amount,
    currency: src.details.currency,
    invoice_number: number,
    invoice_date: new Date(invoice_date || existing?.invoice_date || todayYmd()),
    billable_from: range ? new Date(range.from) : null,
    billable_to: range ? new Date(range.to) : null,
    notes: notes === undefined ? existing?.notes ?? null : notes || null,
    line_items: {
      project: src.project,
      details: src.details,
      source: src.source,
      ...(printedBillTo ? { bill_to: printedBillTo } : {}),
      // the descriptions an admin added under the entries survive a refresh of the draft
      ...(existing?.line_items?.line_notes ? { line_notes: existing.line_items.line_notes } : {}),
      // Kept for invoices read by older screens.
      billing_type: src.details.billing_type,
      rate: src.details.rate,
      working_days: src.details.working_days,
      overtime_enabled: src.details.overtime_billed,
      calculation_version: src.version?.version || null,
      lines: src.lines,
      ...(extra.arrears.length ? { has_arrears: true, arrears: extra.arrears } : {}),
    },
    calculation_version_id: src.version?.id || null,
  };
  const invoice = existing
    ? await prisma.clientInvoice.update({ where: { id: existing.id }, data })
    : await prisma.clientInvoice.create({ data: { ...data, org_id: orgId, client_account_id: account_id, ...period, created_by: user.id } });
  if (benchmark_hours) await saveMonthBenchmark(orgId, user, account_id, period, src.benchmark);
  await prisma.auditLog.create({
    data: { org_id: orgId, actor_id: user.id, action: existing ? 'client_invoice_refresh' : 'client_invoice_generate', entity_type: 'client_invoice', entity_id: invoice.id, reason: `Invoice ${number} for ${src.project.name} ${period_month}/${period_year}${range ? ` (${range.from} to ${range.to})` : ''}`, snapshot: { amount: src.details.amount, currency: src.details.currency, source: src.source, ...(range ? { billable_from: range.from, billable_to: range.to } : {}), ...(extra.arrears.length ? { arrears: arrearsSummary(extra.arrears) } : {}) } },
  });
  // From a locked month: the calculation's own history records it too.
  if (src.version) {
    await prisma.auditLog.create({
      data: { org_id: orgId, actor_id: user.id, action: 'calculation_invoice', entity_type: 'financial_calculation', entity_id: src.version.calculation_id, reason: `Invoice ${number} ${existing ? 'refreshed' : 'generated'} from version ${src.version.version}`, snapshot: { kind: 'billing', scope_key: account_id, ...period, invoice_id: invoice.id, amount: src.details.amount } },
    });
  }
  return { invoice: serializeClientInvoice({ ...invoice, client_account: src.account }) };
}

const CLIENT_INVOICE_ACCOUNT = { select: { id: true, name: true, project_name: true, project_code: true, face_resource: true, hsn_sac: true, client_name: true, client_account_id: true, service_category: true, client_account: { select: { id: true, name: true } } } };

// The project shown on an invoice: the one stored when it was generated, else
// (older invoices) the project as it is now — never the account's bare name.
function serializeClientInvoice(row) {
  const items = row.line_items && !Array.isArray(row.line_items) ? row.line_items : null;
  const project = items?.project?.name ? items.project : row.client_account ? billingEngine.describeProject(row.client_account) : null;
  return {
    ...row,
    amount: Number(row.amount),
    invoice_date: row.invoice_date ? ymd(row.invoice_date) : null,
    billable_from: row.billable_from ? ymd(row.billable_from) : null,
    billable_to: row.billable_to ? ymd(row.billable_to) : null,
    project,
    details: items?.details || null,
    // What the client pays: the final approved amount plus / minus the contract's charges.
    total_amount: items?.details?.total_amount !== undefined ? items.details.total_amount : Number(row.amount),
    // the entries printed on the invoice, so a description can be added under each
    print_rows: items && project ? require('./invoices.pdf').invoiceRows({ ...row, project, details: items.details || {}, line_items: items }) : [],
    line_notes: items?.line_notes || {},
    arrears: arrearsSummary(items?.arrears),
  };
}

// Admin edit of a client invoice. Number, date and notes update in place; a
// different currency re-expresses the amount from the project's month (drafts
// only); `amount` overrides the calculated figure and is recorded in
// line_items.manual_override. A sent / paid invoice can still be corrected, but
// only with a `reason`, and every edit is audited with before / after.
async function updateClientInvoice(orgId, user, invoiceId, { invoice_number, invoice_date, notes, currency, amount, reason, bill_to, save_to_account, line_notes, benchmark_hours }) {
  const invoice = await prisma.clientInvoice.findFirst({ where: { id: invoiceId, org_id: orgId } });
  if (!invoice) return { error: 'not_found' };
  const frozen = await financialLock.assertOpen(orgId, invoice.period_month, invoice.period_year);
  if (frozen) return frozen;
  const draft = invoice.status === 'draft';
  const why = (reason || '').trim();
  if (!draft && !why) return { error: 'reason_required' };
  // Fixed bid: a locked month's invoices are final, and an edit may not push the project past its contract value.
  const account = await prisma.account.findFirst({ where: { id: invoice.client_account_id }, select: { service_category: true } });
  if (fixedBid.isFixedBid(account)) {
    if (await fixedBid.monthLocked(orgId, invoice.client_account_id, { period_month: invoice.period_month, period_year: invoice.period_year })) return { error: 'billing_locked' };
    if (currency && currency !== invoice.currency) return { error: 'fixed_bid_currency', currency: invoice.currency };
    if (amount !== undefined) {
      const over = await fixedBid.checkWithinBalance(orgId, invoice.client_account_id, amount, Number(invoice.amount));
      if (over) return over;
    }
  }
  if (invoice.line_items?.consolidated && currency && currency !== invoice.currency) return { error: 'consolidated_currency_edit' };
  if (currency && currency !== invoice.currency) {
    if (!draft) return { error: 'invoice_sent' };
    const regenerated = await generateClientInvoice(orgId, user, {
      account_id: invoice.client_account_id,
      period_month: invoice.period_month,
      period_year: invoice.period_year,
      invoice_number: invoice_number || invoice.invoice_number,
      invoice_date: invoice_date || (invoice.invoice_date ? ymd(invoice.invoice_date) : undefined),
      billable_from: invoice.billable_from ? ymd(invoice.billable_from) : undefined,
      billable_to: invoice.billable_to ? ymd(invoice.billable_to) : undefined,
      notes,
      currency,
      bill_to,
      save_to_account,
      benchmark_hours,
    });
    if (regenerated.error || amount === undefined) return regenerated;
    return updateClientInvoice(orgId, user, invoiceId, { amount, reason: why });
  }
  const number = (invoice_number || '').trim();
  if (number && number !== invoice.invoice_number) {
    const clash = await prisma.clientInvoice.findFirst({ where: { org_id: orgId, invoice_number: number, NOT: { id: invoice.id } }, select: { id: true } });
    if (clash) return { error: 'invoice_number_taken' };
  }
  const data = {
    ...(number ? { invoice_number: number } : {}),
    ...(invoice_date ? { invoice_date: new Date(invoice_date) } : {}),
    ...(notes !== undefined ? { notes: notes || null } : {}),
  };
  let items = invoice.line_items && !Array.isArray(invoice.line_items) ? invoice.line_items : {};
  // other benchmark hours: the invoice is worked out again for the same days (a typed amount below still wins)
  let recalculated = null;
  if (benchmark_hours && benchmark_hours !== items.details?.benchmark_hours) {
    if (items.consolidated || fixedBid.isFixedBid(account)) return { error: 'benchmark_not_applicable' };
    const period = { period_month: invoice.period_month, period_year: invoice.period_year };
    const range = invoice.billable_from || invoice.billable_to ? rangeFor(invoice, period) : null;
    const src = await clientInvoiceSource(orgId, invoice.client_account_id, period, invoice.currency, { range, benchmark: benchmark_hours });
    if (src.error) return src;
    if (!src.benchmark) return { error: 'benchmark_not_applicable' };
    const extra = await arrearsSources(orgId, invoice.client_account_id, period, invoice.currency, invoiceStatus.arrearsOf(invoice), invoice.id);
    if (extra.error) return extra;
    const full = await withArrears(orgId, invoice.client_account_id, src, extra.arrears);
    items = { ...items, details: full.details, lines: src.lines, ...(extra.arrears.length ? { arrears: extra.arrears } : {}) };
    delete items.manual_override;
    recalculated = { amount: full.details.amount, benchmark: src.benchmark, period };
    data.amount = full.details.amount;
    data.line_items = items;
  }
  const before = recalculated ? recalculated.amount : Number(invoice.amount);
  if (amount !== undefined && Number(amount) !== before) {
    const original = items.manual_override?.original_amount ?? before;
    data.amount = amount;
    data.line_items = {
      ...items,
      details: chargesService.recomputeDetails(items.details || {}, amount),
      manual_override: { original_amount: original, amount, reason: why || null, by: user.id, at: new Date().toISOString() },
    };
  }
  if (bill_to) {
    const customer = await customerAccount(orgId, invoice.client_account_id);
    const printed = await resolveBillTo(orgId, user, customer?.id, bill_to, save_to_account);
    data.line_items = { ...(data.line_items || items), bill_to: printed };
  }
  if (line_notes !== undefined) {
    // the descriptions printed under each entry; an empty one removes it
    const cleaned = Object.fromEntries(Object.entries(line_notes).map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v));
    data.line_items = { ...(data.line_items || items), line_notes: cleaned };
  }
  const updated = await prisma.clientInvoice.update({ where: { id: invoice.id }, data, include: { client_account: CLIENT_INVOICE_ACCOUNT } });
  if (recalculated) await saveMonthBenchmark(orgId, user, invoice.client_account_id, recalculated.period, recalculated.benchmark);
  await prisma.auditLog.create({
    data: {
      org_id: orgId,
      actor_id: user.id,
      action: 'client_invoice_edit',
      entity_type: 'client_invoice',
      entity_id: invoice.id,
      reason: why || `Invoice ${updated.invoice_number} edited`,
      snapshot: {
        status: invoice.status,
        before: { invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date, notes: invoice.notes, amount: Number(invoice.amount) },
        after: { invoice_number: updated.invoice_number, invoice_date: updated.invoice_date, notes: updated.notes, amount: Number(updated.amount) },
      },
    },
  });
  return { invoice: serializeClientInvoice(updated) };
}

// Admin delete of a client invoice, any status. A sent / paid invoice needs a
// `reason` (like editing one); the deletion is audited with what was removed.
async function deleteClientInvoice(orgId, user, invoiceId, { reason } = {}) {
  const invoice = await prisma.clientInvoice.findFirst({ where: { id: invoiceId, org_id: orgId } });
  if (!invoice) return { error: 'not_found' };
  const frozen = await financialLock.assertOpen(orgId, invoice.period_month, invoice.period_year);
  if (frozen) return frozen;
  const why = (reason || '').trim();
  if (invoice.status !== 'draft' && !why) return { error: 'reason_required' };
  const account = await prisma.account.findFirst({ where: { id: invoice.client_account_id }, select: { service_category: true } });
  if (fixedBid.isFixedBid(account) && (await fixedBid.monthLocked(orgId, invoice.client_account_id, { period_month: invoice.period_month, period_year: invoice.period_year }))) return { error: 'billing_locked' };
  await prisma.$transaction(async (tx) => {
    await require('../cashPosition/cash.hooks').unlink(tx, user.id, 'invoice', invoice.id);
    // its payments (and their wallet entries) go with it
    await require('../payments/payments.service').undoWithin(tx, { orgId, user, kind: 'client_invoice', referenceId: invoice.id, reason: why || 'Invoice deleted' });
    // Soft delete: restorable from Group Dashboard > Logs. The number is released so a replacement can use it.
    await tx.clientInvoice.update({
      where: { id: invoice.id },
      data: { deleted_at: new Date(), deleted_by: user.id, delete_reason: why || 'Draft invoice deleted', ...(invoice.invoice_number ? { invoice_number: `${invoice.invoice_number}~deleted~${String(invoice.id).slice(0, 8)}` } : {}) },
    });
  });
  await prisma.auditLog.create({
    data: {
      org_id: orgId,
      actor_id: user.id,
      action: 'client_invoice_delete',
      entity_type: 'client_invoice',
      entity_id: invoice.id,
      reason: why || `Draft invoice ${invoice.invoice_number || ''} deleted`,
      snapshot: { status: invoice.status, invoice_number: invoice.invoice_number, amount: Number(invoice.amount), currency: invoice.currency, client_account_id: invoice.client_account_id, period_month: invoice.period_month, period_year: invoice.period_year, line_items: invoice.line_items },
    },
  });
  return { deleted: true };
}

// Cancel an invoice (admin): it drops out of the invoice list and every total, the same month and contracts can be invoiced again, and it is
// kept in the Cancelled list (which invoice, which month and contracts, who cancelled it and why). A reason is always required. An invoice
// with payments is not cancelled until its payments are undone. Restorable from Group Dashboard > Logs like any deleted invoice.
async function cancelClientInvoice(orgId, user, invoiceId, { reason } = {}) {
  const why = (reason || '').trim();
  if (why.length < 3) return { error: 'cancel_reason_required' };
  const invoice = await prisma.clientInvoice.findFirst({ where: { id: invoiceId, org_id: orgId } });
  if (!invoice) return { error: 'not_found' };
  const frozen = await financialLock.assertOpen(orgId, invoice.period_month, invoice.period_year);
  if (frozen) return frozen;
  const account = await prisma.account.findFirst({ where: { id: invoice.client_account_id }, select: { service_category: true } });
  if (fixedBid.isFixedBid(account) && (await fixedBid.monthLocked(orgId, invoice.client_account_id, { period_month: invoice.period_month, period_year: invoice.period_year }))) return { error: 'billing_locked' };
  const paid = await prisma.paymentRecord.count({ where: { org_id: orgId, kind: 'client_invoice', reference_id: invoice.id, deleted_at: null } });
  if (paid > 0) return { error: 'cancel_has_payments' };
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await require('../cashPosition/cash.hooks').unlink(tx, user.id, 'invoice', invoice.id);
    await tx.clientInvoice.update({
      where: { id: invoice.id },
      data: {
        deleted_at: now, deleted_by: user.id, delete_reason: `Cancelled: ${why}`,
        cancelled_at: now, cancelled_by: user.id, cancel_reason: why, cancelled_number: invoice.invoice_number,
        // the number is released so the replacement invoice can be numbered (the original stays in cancelled_number)
        ...(invoice.invoice_number ? { invoice_number: `${invoice.invoice_number}~deleted~${String(invoice.id).slice(0, 8)}` } : {}),
      },
    });
  });
  await prisma.auditLog.create({
    data: {
      org_id: orgId, actor_id: user.id, action: 'client_invoice_cancel', entity_type: 'client_invoice', entity_id: invoice.id, reason: why,
      snapshot: { status: invoice.status, invoice_number: invoice.invoice_number, amount: Number(invoice.amount), currency: invoice.currency, client_account_id: invoice.client_account_id, period_month: invoice.period_month, period_year: invoice.period_year, line_items: invoice.line_items },
    },
  });
  return { cancelled: true };
}

// The cancelled invoices (optionally of one billing month): which invoice, the month, the contract(s) it covered, and who cancelled it and why.
async function listCancelledInvoices(orgId, { period_month, period_year } = {}) {
  const rows = await prisma.clientInvoice.findMany({
    where: { org_id: orgId, deleted_at: { not: null }, cancelled_at: { not: null }, ...(period_month ? { period_month } : {}), ...(period_year ? { period_year } : {}) },
    orderBy: [{ cancelled_at: 'desc' }],
    include: { client_account: CLIENT_INVOICE_ACCOUNT },
  });
  const userIds = [...new Set(rows.map((r) => r.cancelled_by).filter(Boolean))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => {
    const s = serializeClientInvoice(r);
    const items = r.line_items && !Array.isArray(r.line_items) ? r.line_items : {};
    const contracts = items.consolidated ? (items.items || []).map((i) => i.project?.name).filter(Boolean) : [s.project?.name].filter(Boolean);
    return {
      id: r.id, invoice_number: r.cancelled_number || null, period_month: r.period_month, period_year: r.period_year,
      client_name: s.project?.client_name || null, contracts, amount: s.total_amount, currency: r.currency, status_when_cancelled: r.status,
      invoice_date: s.invoice_date, cancelled_at: r.cancelled_at, cancelled_by_name: byId.get(r.cancelled_by) || null, cancel_reason: r.cancel_reason,
    };
  });
}

async function listClientInvoices(orgId, { client_account_id, status, period_month, period_year } = {}) {
  // A combined invoice is stored on one contract but covers several: filtering by a contract also finds the combined invoices that include it.
  const own = client_account_id ? { OR: [{ client_account_id }, { line_items: { path: ['consolidated'], equals: true } }] } : {};
  let rows = await prisma.clientInvoice.findMany({
    where: { org_id: orgId, ...own, ...(status ? { status } : {}), ...(period_month ? { period_month } : {}), ...(period_year ? { period_year } : {}) },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }, { created_at: 'desc' }],
    include: { client_account: CLIENT_INVOICE_ACCOUNT },
  });
  if (client_account_id) rows = rows.filter((r) => r.client_account_id === client_account_id || (r.line_items?.consolidated && (r.line_items.items || []).some((i) => i.account_id === client_account_id)));
  const totals = await paymentsService.totals(prisma, orgId, 'client_invoice', rows.map((r) => r.id));
  const chases = await followups.summaries('client_invoice', rows.map((r) => r.id));
  const credits = await require('./creditNotes.service').creditedByInvoice(orgId, 'client_invoice', rows.map((r) => r.id));
  return rows.map((r) => withCollection(invoicePayments.withPayments(serializeClientInvoice(r), totals.get(r.id), credits.get(r.id) || 0), chases.get(r.id)));
}

// Payment collection on top of the payment state: due date, overdue days, next follow-up and the last chase note.
function withCollection(invoice, chase) {
  const open = invoice.status === 'sent' && invoice.payment_status !== 'paid';
  return { ...invoice, ...followups.collectionState({ due_date: invoice.due_date, next_followup_date: invoice.next_followup_date, open }), followup_count: chase?.followup_count || 0, last_followup_note: chase?.last_followup_note || null, last_followup_on: chase?.last_followup_on || null };
}

async function getClientInvoice(orgId, invoiceId) {
  const row = await prisma.clientInvoice.findFirst({ where: { id: invoiceId, org_id: orgId }, include: { client_account: CLIENT_INVOICE_ACCOUNT } });
  if (!row) return { error: 'not_found' };
  const totals = await paymentsService.totals(prisma, orgId, 'client_invoice', [row.id]);
  const chases = await followups.summaries('client_invoice', [row.id]);
  const credited = await require('./creditNotes.service').creditedOf(orgId, 'client_invoice', row.id);
  return { invoice: withCollection(invoicePayments.withPayments(serializeClientInvoice(row), totals.get(row.id), credited), chases.get(row.id)) };
}

// --- Vendor invoices -------------------------------------------------------

// A vendor's month: its contractors' lines (locked vendor record when locked,
// else live), grouped per project and currency.
async function vendorInvoiceSource(orgId, vendorAccountId, period) {
  const vendor = await findVendorAccount(orgId, vendorAccountId);
  if (!vendor) return { error: 'vendor_not_found' };
  const locked = await calculations().lockedVersion(orgId, 'vendor_bill', vendorAccountId, period);
  if (locked?.status === 'change_detected') return { error: 'change_detected' };
  const raw = locked ? locked.snapshot : await vendorEngine.computeVendorPayments(orgId, { ...period, vendor_account_id: vendorAccountId });
  const fx = await exchangeRates.inrRates(orgId);
  const groups = new Map();
  for (const l of raw.lines || []) {
    if (l.vendor?.id !== vendorAccountId) continue;
    const key = `${l.project.id}|${l.currency}`;
    if (!groups.has(key)) groups.set(key, { project: l.project, currency: l.currency, amount: 0, contractors: [] });
    const g = groups.get(key);
    g.amount = round2(g.amount + l.amount);
    g.contractors.push({
      org_membership_id: l.org_membership_id,
      contractor: l.contractor,
      billing_type: 'monthly',
      monthly_vendor_rate: l.monthly_vendor_rate,
      allocation_percent: l.allocation_percent,
      working_days: l.working_days,
      day_basis: l.day_basis || 'working',
      contract_working_days: l.contract_working_days ?? null,
      payout_basis: l.payout_basis ?? null,
      payable_days: l.payable_days ?? null,
      approved_hours: l.approved_hours,
      overtime_hours: l.overtime_hours,
      overtime_billable: l.overtime_billable ?? null,
      base_amount: l.base_amount,
      overtime_amount: l.overtime_amount,
      amount: l.amount,
    });
  }
  // The vendor's + / - adjustments (Live Analytics > Vendors) join the project row they are tied to.
  for (const a of (raw.adjustments || []).filter((x) => x.vendor_account_id === vendorAccountId)) {
    const key = `${a.project.id}|${a.currency}`;
    if (!groups.has(key)) continue;
    const g = groups.get(key);
    g.amount = round2(g.amount + a.amount);
    (g.adjustments ||= []).push({ amount: a.amount, reason: a.reason });
  }
  const projects = [...groups.values()].map((g) => ({
    ...g,
    exchange_rate: fx.has(g.currency) ? fx.get(g.currency) : null,
    amount_inr: fx.has(g.currency) ? round2(g.amount * fx.get(g.currency)) : null,
  }));
  return { vendor, projects, source: locked ? 'locked' : 'live', locked_version: locked?.version || null };
}

async function previewVendorInvoice(orgId, vendorAccountId, period) {
  const src = await vendorInvoiceSource(orgId, vendorAccountId, period);
  if (src.error) return src;
  const existing = await prisma.projectVendorInvoice.findFirst({ where: { org_id: orgId, vendor_account_id: vendorAccountId, ...period, details: { not: Prisma.DbNull } }, select: { invoice_number: true, invoice_date: true, details: true } });
  const vendorAccount = await prisma.account.findFirst({ where: { id: vendorAccountId, org_id: orgId }, select: { id: true, name: true, gst_or_tax_id: true, billing_address: true, location: true } });
  const savedBillTo = existing?.details?.bill_to;
  // Amounts typed over the calculation earlier stay as the starting figure when the invoice is updated.
  const earlier = await prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, vendor_account_id: vendorAccountId, ...period, details: { not: Prisma.DbNull } }, select: { account_id: true, currency: true, amount: true, details: true } });
  const overridden = new Map(earlier.filter((r) => r.details?.manual_override).map((r) => [`${r.account_id}|${r.currency}`, Number(r.amount)]));
  const vendorChargeList = await vendorCharges.listCharges(orgId, vendorAccountId);
  const projects = src.projects.map((p) => (overridden.has(`${p.project.id}|${p.currency}`) ? { ...p, calculated_amount: p.amount, amount: overridden.get(`${p.project.id}|${p.currency}`) } : p));
  return {
    preview: {
      bill_to: { ...billToDefaults(vendorAccount), ...(savedBillTo ? { gstin: savedBillTo.gstin || '', address: savedBillTo.address || '' } : {}) },
      vendor: src.vendor,
      ...period,
      projects: projects.map((p) => ({ ...p, charges: vendorCharges.chargeAmounts(p.amount, vendorChargeList) })),
      vendor_charges: vendorChargeList,
      source: src.source,
      locked_version: src.locked_version,
      existing: existing ? { invoice_number: existing.invoice_number, invoice_date: existing.invoice_date ? ymd(existing.invoice_date) : null } : null,
      suggested_number: existing?.invoice_number || (await suggestVendorNumber(orgId, period.period_year)),
    },
  };
}

// (Re)generates the vendor's invoice for the month: one row per project and
// currency. Rows generated earlier for the same vendor and month are
// replaced; invoices added by hand are left alone.
async function generateVendorInvoice(orgId, user, { vendor_account_id, period_month, period_year, invoice_number, invoice_date, notes, bill_to, save_to_account, amounts, due_date }) {
  const period = { period_month, period_year };
  const frozen = await financialLock.assertOpen(orgId, period_month, period_year);
  if (frozen) return frozen;
  const src = await vendorInvoiceSource(orgId, vendor_account_id, period);
  if (src.error) return src;
  // An amount typed in the invoice drawer replaces the calculated figure of that project row.
  const typed = new Map((amounts || []).map((a) => [`${a.project_id}|${a.currency}`, round2(a.amount)]));
  const fx = await exchangeRates.inrRates(orgId);
  for (const p of src.projects) {
    const amount = typed.get(`${p.project.id}|${p.currency}`);
    if (amount === undefined || amount === p.amount) continue;
    p.calculated_amount = p.amount;
    p.amount = amount;
    p.amount_inr = fx.has(p.currency) ? round2(amount * fx.get(p.currency)) : null;
    p.manual_override = { original_amount: p.calculated_amount, original_currency: p.currency, by: user.id, at: new Date().toISOString() };
  }
  const billable = src.projects.filter((p) => p.amount > 0);
  if (!billable.length) return { error: 'nothing_to_invoice' };
  const previous = await prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, vendor_account_id, ...period, details: { not: Prisma.DbNull } }, select: { id: true, invoice_number: true, account_id: true, due_date: true, next_followup_date: true } });
  const number = (invoice_number || '').trim() || previous[0]?.invoice_number || (await suggestVendorNumber(orgId, period_year));
  const date = new Date(invoice_date || todayYmd());
  const printedBillTo = await resolveBillTo(orgId, user, vendor_account_id, bill_to, save_to_account);
  // The vendor's GST / TDS / other charges are worked out on each project row, like a contract's charges on a client invoice.
  const vendorChargeList = await vendorCharges.listCharges(orgId, vendor_account_id);
  const rows = await prisma.$transaction(async (tx) => {
    if (previous.length) await tx.projectVendorInvoice.deleteMany({ where: { id: { in: previous.map((p) => p.id) } } });
    const created = [];
    const before = new Map(previous.map((p) => [p.account_id, p])); // what each replaced invoice had: due date, next follow-up, follow-up log
    for (const p of billable) {
      const figures = vendorCharges.chargeAmounts(p.amount, vendorChargeList);
      created.push(await tx.projectVendorInvoice.create({
        data: {
          org_id: orgId,
          account_id: p.project.id,
          vendor_account_id,
          ...period,
          invoice_number: number,
          invoice_date: date,
          amount: p.amount,
          gst_amount: figures.gst_amount,
          tds_amount: figures.tds_amount,
          other_amount: figures.other_amount,
          due_date: due_date ? new Date(`${due_date}T00:00:00.000Z`) : before.get(p.project.id)?.due_date || null,
          next_followup_date: before.get(p.project.id)?.next_followup_date || null,
          currency: p.currency,
          notes: notes || null,
          details: { ...(figures.lines.length ? { charges: figures.lines } : {}), ...(printedBillTo ? { bill_to: printedBillTo } : {}), project: p.project, contractors: p.contractors, ...(p.adjustments?.length ? { adjustments: p.adjustments } : {}), exchange_rate: p.exchange_rate, amount_inr: p.amount_inr, source: src.source, locked_version: src.locked_version, ...(p.manual_override ? { manual_override: p.manual_override } : {}) },
          created_by: user.id,
        },
        include: VENDOR_INVOICE_INCLUDE,
      }));
    }
    await tx.auditLog.create({
      data: { org_id: orgId, actor_id: user.id, action: previous.length ? 'vendor_invoice_refresh' : 'vendor_invoice_generate', entity_type: 'vendor_invoice', entity_id: vendor_account_id, reason: `Vendor invoice ${number} for ${src.vendor.name} ${period_month}/${period_year}`, snapshot: { rows: created.map((r) => r.id), source: src.source } },
    });
    // the follow-up notes written on a replaced invoice stay with the new one
    for (let i = 0; i < created.length; i += 1) {
      const old = before.get(created[i].account_id);
      if (old) await tx.invoiceFollowup.updateMany({ where: { invoice_kind: 'vendor_invoice', invoice_id: old.id }, data: { invoice_id: created[i].id } });
    }
    return created;
  });
  return { invoices: rows.map(serializeVendorInvoice) };
}

const VENDOR_INVOICE_INCLUDE = {
  vendor_account: { select: { id: true, name: true } },
  account: CLIENT_INVOICE_ACCOUNT,
};

function serializeVendorInvoice(row) {
  return {
    ...row,
    amount: Number(row.amount),
    gst_amount: Number(row.gst_amount || 0),
    other_amount: Number(row.other_amount || 0),
    tds_amount: Number(row.tds_amount || 0),
    adjustment_amount: Number(row.adjustment_amount || 0),
    net_payable: round2(Number(row.amount) + Number(row.gst_amount || 0) + Number(row.other_amount || 0) - Number(row.tds_amount || 0) + Number(row.adjustment_amount || 0)),
    sent: Boolean(row.sent_at),
    invoice_date: row.invoice_date ? ymd(row.invoice_date) : null,
    due_date: row.due_date ? ymd(row.due_date) : null,
    next_followup_date: row.next_followup_date ? ymd(row.next_followup_date) : null,
    project: row.details?.project?.name ? row.details.project : row.account ? billingEngine.describeProject(row.account) : null,
    generated: Boolean(row.details),
  };
}

// Every vendor invoice of the org (optionally one month / vendor), newest first.
async function listVendorInvoices(orgId, { period_month, period_year, vendor_account_id, invoice_from, invoice_to } = {}) {
  // an invoice-date range replaces the billing month: the invoices dated from..to, whatever month they bill
  const byDate = Boolean(invoice_from || invoice_to);
  const rows = await prisma.projectVendorInvoice.findMany({
    where: {
      org_id: orgId,
      ...(!byDate && period_month ? { period_month } : {}),
      ...(!byDate && period_year ? { period_year } : {}),
      ...(byDate ? { invoice_date: { ...(invoice_from ? { gte: new Date(invoice_from) } : {}), ...(invoice_to ? { lte: new Date(invoice_to) } : {}) } } : {}),
      ...(vendor_account_id ? { vendor_account_id } : {}),
    },
    orderBy: byDate ? [{ invoice_date: 'desc' }, { created_at: 'desc' }] : [{ period_year: 'desc' }, { period_month: 'desc' }, { created_at: 'desc' }],
    include: VENDOR_INVOICE_INCLUDE,
  });
  // Paid / unpaid comes from the vendor payment of the same vendor and month.
  const payments = rows.length
    ? await prisma.vendorPayment.findMany({ where: { org_id: orgId, status: 'paid', vendor_account_id: { in: [...new Set(rows.map((r) => r.vendor_account_id))] } }, select: { vendor_account_id: true, period_month: true, period_year: true } })
    : [];
  const paid = new Set(payments.map((p) => `${p.vendor_account_id}|${p.period_year}-${p.period_month}`));
  // Part payments: an approved vendor payment of the month with some payments made but not all (the rest still pending).
  const approved = rows.length
    ? await prisma.vendorPayment.findMany({ where: { org_id: orgId, status: 'approved', vendor_account_id: { in: [...new Set(rows.map((r) => r.vendor_account_id))] } }, select: { id: true, amount: true, currency: true, vendor_account_id: true, period_month: true, period_year: true }, orderBy: { created_at: 'desc' } })
    : [];
  const partTotals = await require('../payments/payments.service').totals(prisma, orgId, 'vendor_payment', approved.map((p) => p.id));
  const partPaid = new Map();
  for (const p of approved) {
    const key = `${p.vendor_account_id}|${p.period_year}-${p.period_month}`;
    const t = partTotals.get(p.id);
    if (partPaid.has(key) || !t?.count) continue;
    const paidSoFar = round2(Number(t.paid));
    partPaid.set(key, { month_paid_amount: paidSoFar, month_pending_amount: round2(Math.max(Number(p.amount) - paidSoFar, 0)), month_payment_currency: p.currency });
  }
  // How many files (the vendor's own invoice PDF, proofs) are attached to each invoice.
  const fileCounts = rows.length
    ? await prisma.document.groupBy({ by: ['entity_id'], where: { entity_type: 'project_vendor_invoice', entity_id: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
    : [];
  const filesBy = new Map(fileCounts.map((g) => [g.entity_id, g._count._all]));
  const chases = await followups.summaries('vendor_invoice', rows.map((r) => r.id));
  // credit notes from the vendor on an invoice lower what we owe on it
  const credits = await require('./creditNotes.service').creditedByInvoice(orgId, 'vendor_invoice', rows.map((r) => r.id));
  // the invoice files the vendor uploaded in the vendor portal for these invoices (Live Analytics > Vendors shows them beside each invoice)
  const uploads = await require('../vendorPortal/vendorPortal.service').uploadsForInvoices(orgId, rows);
  return rows.map((row) => {
    const isPaid = paid.has(`${row.vendor_account_id}|${row.period_year}-${row.period_month}`);
    const part = isPaid ? null : partPaid.get(`${row.vendor_account_id}|${row.period_year}-${row.period_month}`);
    const chase = chases.get(row.id);
    const base = serializeVendorInvoice(row);
    const credited = credits.get(row.id) || 0;
    // overdue = still unpaid after the due date; follow-up due = the next follow-up date has come (the same rules as a client invoice)
    return {
      ...base, credited_amount: credited, net_payable: credited ? round2(base.net_payable - credited) : base.net_payable, paid: isPaid,
      payment_status: isPaid ? 'paid' : part ? 'partly_paid' : 'unpaid', ...(part || {}), file_count: filesBy.get(row.id) || 0, vendor_uploads: uploads.get(row.id) || [],
      ...followups.collectionState({ due_date: row.due_date, next_followup_date: row.next_followup_date, open: !isPaid }),
      followup_count: chase?.followup_count || 0, last_followup_note: chase?.last_followup_note || null, last_followup_on: chase?.last_followup_on || null,
    };
  });
}

module.exports = {
  previewClientInvoice,
  generateClientInvoice,
  generateConsolidatedInvoice,
  updateClientInvoice,
  deleteClientInvoice,
  cancelClientInvoice,
  listCancelledInvoices,
  listClientInvoices,
  getClientInvoice,
  serializeClientInvoice,
  previewVendorInvoice,
  generateVendorInvoice,
  listVendorInvoices,
};
