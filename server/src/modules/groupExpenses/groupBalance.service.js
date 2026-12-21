const prisma = require('../../config/db');
const money = require('./groupMoney.service');

// Group Dashboard > Group Expenses > Balance match.
// The group balance from the books of Book Keeping and the tax screens must equal the balance of the Reports:
//
//   All wallets' balance + Client receivable - Vendor payable + Client GST receivable - Vendor GST payable
//     - Government GST payable - Vendor TDS payable + Client TDS receivable   =   Reports balance
//
// Reports balance = the opening balance + the group profit of the Reports from the opening month + TDS counted as profit - group expenses.
// Client and vendor receivable / payable are split into the amount without GST and the GST, so no rupee is counted twice.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const currentMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());

const LABELS = {
  wallets: "All wallets' balance",
  client_receivable: 'Client receivable (without GST)',
  vendor_payable: 'Vendor payable (without GST)',
  client_gst_receivable: 'Client GST receivable',
  vendor_gst_payable: 'Vendor GST payable',
  government_gst_payable: 'Government GST payable',
  vendor_tds_payable: 'Vendor TDS payable',
  salary_tds_payable: 'Salary TDS payable (withheld, not yet deposited)',
  client_tds_receivable: "Client's TDS receivable",
};

/** The balance side: every part of the formula, with its sign. Pure. */
function systemParts({ wallets, clientPending, clientGst, vendorToPay, vendorGst, governmentGst, vendorTds, salaryTds = 0, clientTds }) {
  const parts = [
    ['wallets', 1, wallets],
    ['client_receivable', 1, clientPending - clientGst],
    ['vendor_payable', -1, vendorToPay - vendorGst],
    ['client_gst_receivable', 1, clientGst],
    ['vendor_gst_payable', -1, vendorGst],
    ['government_gst_payable', -1, governmentGst],
    ['vendor_tds_payable', -1, vendorTds],
    ['salary_tds_payable', -1, salaryTds],
    ['client_tds_receivable', 1, clientTds],
  ].map(([key, sign, amount]) => ({ key, label: LABELS[key], sign, amount: round2(amount) }));
  return { parts, total: round2(parts.reduce((a, p) => a + p.sign * p.amount, 0)) };
}

const status = (difference) => (Math.abs(difference) < 1 ? 'matched' : difference > 0 ? 'system_higher' : 'reports_higher');

/** Reports balance at the end of every month from the opening month: opening + cumulative (profit - group expenses + TDS counted as profit). */
function reportsByMonth(opening, monthly) {
  let running = opening;
  return monthly.map((m) => { running = round2(running + m.profit_after); return { month: m.month, balance: running, change: m.profit_after }; });
}

async function snapshots(groupIds) {
  const rows = await prisma.groupBalanceSnapshot.findMany({ where: { org_group_id: { in: groupIds } }, orderBy: { month: 'asc' } });
  return rows.map((r, i) => {
    const prev = i ? rows[i - 1] : null;
    const prevParts = new Map((prev?.components || []).map((c) => [c.key, c.amount]));
    return {
      month: r.month, taken_at: r.taken_at, system_balance: Number(r.system_balance), reports_balance: r.reports_balance === null ? null : Number(r.reports_balance),
      change: prev ? round2(Number(r.system_balance) - Number(prev.system_balance)) : null,
      parts: (r.components || []).map((c) => ({ key: c.key, label: c.label, sign: c.sign, amount: c.amount, change: prev ? round2(c.amount - (prevParts.get(c.key) || 0)) : null })),
    };
  });
}

async function saveSnapshot(groupIds, month, parts, system, reports) {
  const data = { components: parts, system_balance: system, reports_balance: reports };
  await prisma.groupBalanceSnapshot.upsert({ where: { org_group_id_month: { org_group_id: groupIds[0], month } }, update: { ...data, taken_at: new Date() }, create: { ...data, org_group_id: groupIds[0], month } });
}

async function balanceMatch(groupIds) {
  const groupTax = require('../groupTax/groupTax.service');
  const groupFinance = require('../superDashboard/groupFinance.service');
  const settings = await money.getSettings(groupIds);
  const recv = await groupTax.receivables(groupIds, {});
  if (!recv.enabled) return { available: false, reason: 'Switch Receivables on first (Group Dashboard > Book Keeping > Receivables): the client and vendor figures come from there.', settings };
  const f = recv.funds;
  const tdsNow = await groupTax.tdsPayable(groupIds, {});
  const vendorTds = Math.max(tdsNow.inr?.to_deposit || 0, 0);
  // the salary the Reports count as cost is net pay + TDS, so the TDS withheld and not yet deposited is a payable of the books too
  const salaryTds = Math.max(tdsNow.employees?.to_deposit || 0, 0);
  const { parts, total } = systemParts({
    wallets: f.in_hand_all_inr, clientPending: f.to_collect_all_inr, clientGst: f.gst_in_pending,
    vendorToPay: f.balance.vendors.to_pay, vendorGst: f.balance.vendors.gst_to_pay || 0,
    governmentGst: f.gst_to_deposit, vendorTds, salaryTds, clientTds: f.balance.tds.to_claim,
  });
  // currencies other than INR in the figures, and the ones with no rate (listed, but not added to the balance)
  const currencies = {
    wallets: f.in_hand_by_currency,
    clients: f.to_collect_by_currency,
    missing_rate: [...new Set([...f.in_hand_by_currency.filter((w) => w.rate === null).map((w) => w.currency), ...f.to_collect_by_currency.filter((c) => c.rate === null && c.unconverted > 0).map((c) => c.currency)])],
  };

  let reports = null;
  if (settings.opening_date) {
    const now = currentMonth();
    const overview = await groupFinance.overview(groupIds, { from: settings.opening_month, to: now });
    const t = overview.totals;
    if (t.mixed_currency || (t.currency && t.currency !== 'INR')) reports = { available: false, reason: 'The companies report in more than one currency (or not in INR), so the Reports balance is not available.' };
    else {
      // from the opening date: the opening month counts only the days from it on
      const monthly = money.fromOpeningDate(overview.group_money?.monthly || [], settings.opening_date);
      const series = reportsByMonth(settings.opening_balance, monthly);
      reports = { available: true, since: settings.opening_date, from: overview.filters.from, to: overview.filters.to, opening_balance: settings.opening_balance, balance: series.length ? series[series.length - 1].balance : round2(settings.opening_balance), by_month: series };
    }
  }
  const month = currentMonth();
  const reportsBalance = reports?.available ? reports.balance : null;
  const difference = reportsBalance === null ? null : round2(total - reportsBalance);
  await saveSnapshot(groupIds, month, parts, total, reportsBalance);
  return {
    available: true, month, parts, system_balance: total,
    reports: reports || { available: false, needs_opening: true },
    difference, status: difference === null ? 'needs_opening' : status(difference),
    history: await snapshots(groupIds), settings, since_month: recv.since_month, currencies,
  };
}

/**
 * The records behind one line of the Balance match (what Group Expenses > Balance match shows when a line is opened): the wallets, invoices,
 * vendor bills, GST months or TDS entries that add up to it, each in its own currency and in INR at the rates the balance used.
 * rows: { party, company, ref, period, currency, amount, amount_inr, note? }; `missing_rate` marks an amount that is not in the INR total.
 */
async function balanceRecords(groupIds, part) {
  if (!LABELS[part]) return { error: 'unknown_part' };
  const groupTax = require('../groupTax/groupTax.service');
  const cash = require('../cashPosition/cash.service');
  const recv = await groupTax.receivables(groupIds, {});
  if (!recv.enabled) return { error: 'receivables_off' };
  const f = recv.funds;
  const rateOf = (cur) => (cur === 'INR' ? 1 : f.rates?.[cur] ?? null);
  const row = (o) => {
    const rate = rateOf(o.currency || 'INR');
    return { currency: 'INR', ...o, rate, amount_inr: rate === null ? 0 : round2(o.amount * rate), missing_rate: rate === null };
  };
  let rows = [];
  let note = null;
  if (part === 'wallets') {
    const position = await cash.position(groupIds, {});
    rows = position.funds.flatMap((o) => o.wallets.filter((w) => String(w.name).toLowerCase() !== 'receivable').map((w) => row({ party: w.name, company: o.name, ref: w.bank_account_name, currency: w.currency, amount: Number(w.balance) || 0 }))).filter((r) => r.amount !== 0);
    note = 'The balance of every active wallet. Money in a wallet of another currency is counted at the rate shown.';
  } else if (part === 'client_receivable' || part === 'client_gst_receivable') {
    const gstPart = part === 'client_gst_receivable';
    rows = recv.rows.filter((r) => r.pending > 0).map((r) => {
      const gst = r.total > 0 && r.currency === 'INR' ? r.gst * (r.pending / r.total) : 0;
      return row({ party: r.client || '', company: r.company, ref: r.number, period: r.billing_label, currency: r.currency, amount: round2(gstPart ? gst : r.pending - gst), note: `Invoice ${r.currency} ${r.total}, paid ${r.paid}` });
    }).filter((r) => r.amount > 0);
    note = gstPart ? 'The GST part of the invoices that are not fully paid yet.' : 'What clients still have to pay (invoices not fully paid), without the GST part.';
  } else if (part === 'vendor_payable' || part === 'vendor_gst_payable') {
    const gstPart = part === 'vendor_gst_payable';
    rows = (f.balance.vendors.items || []).map((i) => row({ party: i.vendor, company: i.company, ref: i.ref, period: i.period, currency: i.currency, amount: round2(gstPart ? i.gst : i.pending - i.gst), note: i.kind === 'purchase' ? 'Purchase' : 'Project bills of the month' })).filter((r) => r.amount > 0);
    note = gstPart ? 'The GST part of what is still to pay to vendors.' : 'What vendors are still to be paid (after TDS), without the GST part.';
  } else if (part === 'government_gst_payable') {
    const g = await groupTax.gst(groupIds, { basis: 'billing' });
    rows = g.periods.filter((p) => Math.abs(p.payable) > 0.004).map((p) => row({ party: p.label, ref: null, period: p.label, amount: p.payable, note: `GST charged ${p.collected}, GST on vendor invoices ${p.vendor_gst}, paid ${p.paid}, other credits ${p.credits}` }));
    note = 'GST charged on sales invoices minus the GST on vendor invoices, minus what was paid by challan, month by month. Skipped invoices are left out.';
  } else if (part === 'vendor_tds_payable' || part === 'salary_tds_payable') {
    const t = await groupTax.tdsPayable(groupIds, {});
    const salary = part === 'salary_tds_payable';
    rows = salary
      ? t.employee_rows.filter((r) => !r.skipped).map((r) => row({ party: r.employee, company: r.company, ref: r.employee_code, period: r.period, amount: r.tds, note: r.challan ? `In challan ${r.challan.number || r.challan.paid_on}` : 'Not in a challan' }))
      : t.rows.filter((r) => r.currency === 'INR' && !r.skipped).map((r) => row({ party: r.vendor, company: r.company, ref: r.number, period: r.period, amount: r.tds, note: r.challan ? `In challan ${r.challan.number || r.challan.paid_on}` : 'Not in a challan' }));
    const s = salary ? t.employees : t.inr;
    note = `Withheld ${s.withheld}, deposited by challan ${s.deposited}: ${s.to_deposit} is still to deposit. Skipped records are left out.`;
  } else if (part === 'client_tds_receivable') {
    const tds = await groupTax.tdsReceivable(groupIds, { from: recv.since_month, basis: 'billing' });
    rows = tds.items.filter((i) => i.outstanding > 0).map((i) => row({ party: i.client || '', company: i.company, ref: i.number, currency: i.currency, amount: i.outstanding, note: `Deducted ${i.tds_deducted}, received back ${i.received}` }));
    note = 'TDS the clients deducted that has not come back as a refund yet.';
  }
  rows.sort((a, b) => b.amount_inr - a.amount_inr);
  const total = round2(rows.reduce((s, r) => s + r.amount_inr, 0));
  return { part, label: LABELS[part], note, rows, total, missing_rate: [...new Set(rows.filter((r) => r.missing_rate).map((r) => r.currency))] };
}

module.exports = { balanceMatch, balanceRecords, systemParts, reportsByMonth, status, LABELS };
