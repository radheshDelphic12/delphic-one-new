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
  client_tds_receivable: "Client's TDS receivable",
};

/** The balance side: every part of the formula, with its sign. Pure. */
function systemParts({ wallets, clientPending, clientGst, vendorToPay, vendorGst, governmentGst, vendorTds, clientTds }) {
  const parts = [
    ['wallets', 1, wallets],
    ['client_receivable', 1, clientPending - clientGst],
    ['vendor_payable', -1, vendorToPay - vendorGst],
    ['client_gst_receivable', 1, clientGst],
    ['vendor_gst_payable', -1, vendorGst],
    ['government_gst_payable', -1, governmentGst],
    ['vendor_tds_payable', -1, vendorTds],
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
  const vendorTds = Math.max((await groupTax.tdsPayable(groupIds, {})).inr?.to_deposit || 0, 0);
  const { parts, total } = systemParts({
    wallets: f.in_hand, clientPending: f.to_collect_all_inr, clientGst: f.gst_in_pending,
    vendorToPay: f.balance.vendors.to_pay, vendorGst: f.balance.vendors.gst_to_pay || 0,
    governmentGst: f.gst_to_deposit, vendorTds, clientTds: f.tds_to_receive,
  });

  let reports = null;
  if (settings.opening_month) {
    const now = currentMonth();
    const overview = await groupFinance.overview(groupIds, { from: settings.opening_month, to: now });
    const t = overview.totals;
    if (t.mixed_currency || (t.currency && t.currency !== 'INR')) reports = { available: false, reason: 'The companies report in more than one currency (or not in INR), so the Reports balance is not available.' };
    else {
      const monthly = overview.group_money?.monthly || [];
      const series = reportsByMonth(settings.opening_balance, monthly);
      reports = { available: true, from: overview.filters.from, to: overview.filters.to, opening_balance: settings.opening_balance, balance: series.length ? series[series.length - 1].balance : round2(settings.opening_balance), by_month: series };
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
    history: await snapshots(groupIds), settings, since_month: recv.since_month,
  };
}

module.exports = { balanceMatch, systemParts, reportsByMonth, status, LABELS };
