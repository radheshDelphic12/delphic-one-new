// Invoice state of a project month for Live Analytics and the Finance views:
//   Generated / Not generated, Sent / Unsent, Paid / Unpaid.
// A client invoice is draft -> sent -> paid (ClientInvoice.status); `sent_at` also marks it sent.

const prisma = require('../../config/db');
const { ymd: dayText, todayIst } = require('./period');

const FILTERS = ['all', 'generated', 'not_generated', 'paid', 'unpaid', 'sent', 'unsent'];

function describe(invoice) {
  if (!invoice) return { id: null, generated: false, status: 'not_generated', sent: false, paid: false, number: null, date: null, amount: null, currency: null };
  const paid = invoice.status === 'paid';
  const sent = paid || invoice.status === 'sent' || Boolean(invoice.sent_at);
  return {
    id: invoice.id,
    generated: true,
    status: invoice.status,
    sent,
    paid,
    number: invoice.invoice_number || null,
    date: invoice.invoice_date ? invoice.invoice_date.toISOString().slice(0, 10) : null,
    amount: invoice.amount === undefined || invoice.amount === null ? null : Number(invoice.amount),
    currency: invoice.currency || null,
  };
}

// Does the invoice state satisfy the chosen filter? "Unpaid" / "Unsent" only apply to a generated invoice.
function matches(info, filter) {
  switch (filter) {
    case 'generated': return info.generated;
    case 'not_generated': return !info.generated;
    case 'paid': return info.paid;
    case 'unpaid': return info.generated && !info.paid;
    case 'sent': return info.sent;
    case 'unsent': return info.generated && !info.sent;
    default: return true;
  }
}

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const monthEdges = (month, year) => ({ from: iso(Date.UTC(year, month - 1, 1)), to: iso(Date.UTC(year, month, 0)) });
/** The days an invoice bills: its billable range, else the whole month. */
function rangeOf(row) {
  const whole = monthEdges(row.period_month, row.period_year);
  return { from: row.billable_from ? iso(row.billable_from) : whole.from, to: row.billable_to ? iso(row.billable_to) : whole.to };
}
const rangeEntry = (row) => ({ ...rangeOf(row), number: row.invoice_number || null, status: row.status });

/** One project month can hold several invoices (each for its own days): shown as one state - paid / sent only when all are. */
function describeMany(rows) {
  const sorted = [...rows].sort((a, b) => rangeOf(a).from.localeCompare(rangeOf(b).from));
  if (sorted.length === 1) return { ...describe(sorted[0]), ranges: [rangeEntry(sorted[0])] };
  const infos = sorted.map(describe);
  const paid = infos.every((i) => i.paid);
  const sent = infos.every((i) => i.sent);
  const amounts = infos.map((i) => i.amount);
  return {
    ...infos[0],
    status: paid ? 'paid' : sent ? 'sent' : 'draft',
    sent,
    paid,
    number: infos.map((i) => i.number).filter(Boolean).join(', ') || null,
    date: infos.map((i) => i.date).filter(Boolean).sort().pop() || null,
    amount: amounts.every((a) => a !== null) ? Math.round(amounts.reduce((s, a) => s + a, 0) * 100) / 100 : null,
    count: sorted.length,
    ranges: sorted.map(rangeEntry),
  };
}

/** The days of a project month that are worth invoicing: working days, and any other day that has approved hours / an amount. */
function billableDates(raw) {
  return (raw?.days || []).filter((d) => d.in_contract && d.rate_type && (d.is_working_day || d.hours?.approved > 0 || d.base_amount > 0 || d.overtime_amount > 0)).map((d) => d.date);
}

/** Runs of billable days no invoice covers (a covered billable day, or a gap of non-billable days only, does not split a run the way a covered day does). */
function uncoveredRuns(dates, ranges, { before } = {}) {
  const covered = (d) => ranges.some((r) => d >= r.from && d <= r.to);
  const runs = [];
  let run = null;
  for (const d of dates) {
    if (before && d >= before) break;
    if (covered(d)) { run = null; continue; }
    if (!run) { run = { from: d, to: d, days: 0 }; runs.push(run); }
    run.to = d;
    run.days += 1;
  }
  return runs;
}

/** An invoiced project month with what is still not invoiced: the past billable days no invoice covers (today and later are not due yet). */
function annotate(info, raw, now = new Date()) {
  if (!info?.generated || !raw || raw.fixed_bid) return info;
  const runs = uncoveredRuns(billableDates(raw), info.ranges || [], { before: dayText(todayIst(now)) });
  const days = runs.reduce((s, r) => s + r.days, 0);
  return { ...info, partial: days > 0, uncovered_days: days, uncovered_ranges: runs };
}

/** What an invoice bills for earlier months (added to a later month's invoice), as stored on it. */
const arrearsOf = (row) => (row?.line_items && !Array.isArray(row.line_items) && row.line_items.has_arrears ? row.line_items.arrears || [] : []);
const arrearsTotal = (row) => arrearsOf(row).reduce((s, a) => s + Number(a.amount || 0), 0);

/**
 * Days of the given months that a LATER month's invoice bills, one entry each, shaped like an invoice row of that month
 * (so it counts as invoiced there). `projectIds` null = every project of the company.
 */
async function arrearsClaims(orgId, projectIds, months) {
  if (!months.length || (projectIds && !projectIds.length)) return [];
  const rows = await prisma.clientInvoice.findMany({
    where: { org_id: orgId, deleted_at: null, line_items: { path: ['has_arrears'], equals: true }, ...(projectIds ? { client_account_id: { in: projectIds } } : {}) },
    select: { id: true, client_account_id: true, period_month: true, period_year: true, status: true, sent_at: true, paid_at: true, invoice_number: true, invoice_date: true, currency: true, line_items: true },
  });
  const wanted = new Set(months.map((m) => `${m.period_year}-${m.period_month}`));
  return rows.flatMap((r) => arrearsOf(r)
    .filter((a) => wanted.has(`${a.period_year}-${a.period_month}`))
    .map((a) => ({ ...r, line_items: undefined, period_month: a.period_month, period_year: a.period_year, billable_from: a.from, billable_to: a.to, amount: a.amount, billed_in: { period_month: r.period_month, period_year: r.period_year } })));
}

// Map "projectId|year-month" -> invoice state, for the given projects and months.
async function load(orgId, projectIds, months) {
  const out = new Map();
  if (!projectIds.length || !months.length) return out;
  const rows = await prisma.clientInvoice.findMany({
    where: {
      org_id: orgId,
      client_account_id: { in: projectIds },
      OR: months.map((m) => ({ period_month: m.period_month, period_year: m.period_year })),
    },
    select: { id: true, client_account_id: true, period_month: true, period_year: true, status: true, sent_at: true, paid_at: true, invoice_number: true, invoice_date: true, amount: true, currency: true, billable_from: true, billable_to: true, line_items: true },
  });
  const grouped = new Map();
  // a month's own figure leaves out what its invoice bills for earlier months; those count in the earlier month
  const own = rows.map((r) => (arrearsOf(r).length ? { ...r, amount: Math.round((Number(r.amount) - arrearsTotal(r)) * 100) / 100 } : r));
  for (const r of [...own, ...(await arrearsClaims(orgId, projectIds, months))]) {
    const key = `${r.client_account_id}|${r.period_year}-${r.period_month}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(r);
  }
  for (const [key, list] of grouped) out.set(key, describeMany(list));
  // A combined invoice is stored on one contract's row but bills several: every contract it covers shows that invoice
  const wanted = new Set(projectIds);
  for (const r of await consolidatedInvoices(orgId, months)) {
    for (const it of r.line_items.items || []) {
      if (!wanted.has(it.account_id)) continue;
      out.set(`${it.account_id}|${r.period_year}-${r.period_month}`, { ...describe(r), ...itemAmount(it), consolidated: true, ranges: [rangeEntry({ ...r, billable_from: null, billable_to: null })] });
    }
  }
  return out;
}

/** The combined (several contracts, one invoice) client invoices of the given months, with their per-contract items. */
async function consolidatedInvoices(orgId, months) {
  if (!months.length) return [];
  return prisma.clientInvoice.findMany({
    where: { org_id: orgId, deleted_at: null, line_items: { path: ['consolidated'], equals: true }, OR: months.map((m) => ({ period_month: m.period_month, period_year: m.period_year })) },
    select: { id: true, client_account_id: true, period_month: true, period_year: true, status: true, sent_at: true, paid_at: true, invoice_number: true, invoice_date: true, amount: true, currency: true, line_items: true },
  });
}

// The part of a combined invoice that belongs to one contract (so the contract's row shows its own amount, not the whole invoice's).
const itemAmount = (it) => {
  const v = Number(it.details?.total_amount ?? it.details?.amount);
  return Number.isFinite(v) ? { amount: v } : {};
};

const keyOf = (projectId, month, year) => `${projectId}|${year}-${month}`;

// monthly / hourly / mixed (resources billed on different types in the same month) for a project row.
function billingTypeOf(row) {
  const types = new Set([row.billing_type, ...(row.resource_rates || []).map((r) => r.rate_type)].filter(Boolean));
  if (types.size > 1) return 'mixed';
  return [...types][0] || null;
}

// What Finance still has to do, across a set of rows that carry `invoice`.
function summarize(infos) {
  const generated = infos.filter((i) => i.generated);
  return {
    projects: infos.length,
    not_generated: infos.filter((i) => !i.generated).length,
    generated: generated.length,
    // invoiced for some days of the month, not all of the days that are due
    partial: generated.filter((i) => i.partial).length,
    unsent: generated.filter((i) => !i.sent).length,
    sent: generated.filter((i) => i.sent).length,
    unpaid: generated.filter((i) => !i.paid).length,
    paid: generated.filter((i) => i.paid).length,
  };
}

module.exports = { FILTERS, describe, describeMany, rangeOf, billableDates, uncoveredRuns, annotate, matches, load, keyOf, summarize, billingTypeOf, consolidatedInvoices, itemAmount, arrearsOf, arrearsClaims };
