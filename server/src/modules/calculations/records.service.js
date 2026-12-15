// Per-record finance locks, read side (Live Analytics → Locked, Expenses
// records, and Financials).
//
//   Live Analytics — unlocked / projected figures, each record lockable:
//     billing per project, salary per employee, vendor billing per vendor,
//     each expense record (approved claim or group charge).
//   Locked        — every locked record with what it was locked from.
//   Financials    — ONLY locked records by default (state=locked); the
//     Unlocked / All filters add what is still live, clearly marked.
// Older month-wide locks (salary / vendor payments for the whole org) still
// count as locked for the people / vendors without their own lock.

const prisma = require('../../config/db');
const exchangeRates = require('../billing/exchangeRates.service');
const billingEngine = require('./engines/billing.engine');
const salaryEngine = require('./engines/salary.engine');
const vendorEngine = require('./engines/vendorPayment.engine');
const calculations = require('./calculations.service');
const { userNames } = require('../../lib/vertical');
const { salaryCost } = require('../../lib/salaryCost');
const { round2, ymd, monthBounds, liveAsOf, todayIst } = require('./period');

const LEGACY_KINDS = ['salary', 'vendor_payment'];

// --- Expense records of a month (Live Analytics → Expenses) -------------------

async function monthExpenseRows(orgId, { period_month, period_year }) {
  const { start, end } = monthBounds(period_month, period_year);
  const endExclusive = new Date(end.getTime() + 86400000);
  const [claims, charges] = await Promise.all([
    prisma.expenseClaim.findMany({
      where: {
        org_id: orgId,
        status: { in: ['approved', 'reimbursed'] },
        OR: [{ expense_date: { gte: start, lte: end } }, { expense_date: null, created_at: { gte: start, lt: endExclusive } }],
      },
      include: { org_membership: { select: { employee_code: true, person: { select: { name: true } } } }, location: { select: { name: true } }, category_ref: { select: { name: true } } },
      orderBy: { created_at: 'asc' },
    }),
    prisma.groupBillingCharge.findMany({
      where: { org_id: orgId, OR: [{ payment_date: { gte: start, lte: end } }, { payment_date: null, period_month, period_year }] },
      include: { category: { select: { name: true } }, location: { select: { name: true } } },
      orderBy: { created_at: 'asc' },
    }),
  ]);
  return [
    ...claims.map((c) => ({
      scope_key: `claim:${c.id}`,
      type: 'claim',
      id: c.id,
      category: c.category_ref?.name || c.category,
      description: c.description || null,
      person: c.org_membership?.person?.name || null,
      employee_code: c.org_membership?.employee_code || null,
      location: c.location?.name || null,
      date: ymd(c.expense_date || c.created_at),
      status: c.status,
      amount: Number(c.amount),
      currency: c.currency,
    })),
    ...charges.map((g) => ({
      scope_key: `charge:${g.id}`,
      type: 'charge',
      id: g.id,
      category: g.category?.name || g.kind,
      description: g.notes || null,
      person: null,
      employee_code: null,
      location: g.location?.name || null,
      date: ymd(g.payment_date || new Date(Date.UTC(g.period_year, g.period_month - 1, 1))),
      status: 'recorded',
      amount: Number(g.amount),
      currency: g.currency,
    })),
  ];
}

function lockOf(rec) {
  return rec ? { status: rec.status, version: rec.version, locked_at: rec.calc.locked_at, locked_by: rec.calc.locked_by } : { status: 'draft', version: 0 };
}

// The month's expense records with their lock state; a locked record shows
// its locked figures.
async function expenseRecords(orgId, period) {
  const [rows, locked, fx] = await Promise.all([monthExpenseRows(orgId, period), calculations.lockedRecords(orgId, 'expense', period), exchangeRates.inrRates(orgId)]);
  const out = rows.map((r) => {
    const rec = locked.get(r.scope_key);
    const record = rec?.snapshot?.record ? { ...r, ...rec.snapshot.record, scope_key: r.scope_key } : r;
    const rate = rec ? rec.snapshot.record?.exchange_rate ?? null : fx.has(r.currency) ? fx.get(r.currency) : null;
    return { ...record, exchange_rate: rate, amount_inr: rec ? rec.amount : rate === null ? null : round2(r.amount * rate), lock: lockOf(rec) };
  });
  // A locked record whose source changed month / was removed still shows.
  for (const [key, rec] of locked) {
    if (out.some((r) => r.scope_key === key)) continue;
    const rr = rec.snapshot?.record;
    if (rr) out.push({ ...rr, scope_key: key, amount_inr: rec.amount, lock: lockOf(rec), source_changed: true });
  }
  const sum = (list) => round2(list.reduce((s, r) => s + (r.amount_inr || 0), 0));
  return {
    ...period,
    records: out,
    totals: {
      amount_inr: sum(out),
      locked_inr: sum(out.filter((r) => r.lock.status !== 'draft')),
      unlocked_inr: sum(out.filter((r) => r.lock.status === 'draft')),
      locked: out.filter((r) => r.lock.status !== 'draft').length,
      records: out.length,
    },
  };
}

// --- Locked section ------------------------------------------------------------

function salaryLineSummary(l) {
  if (!l) return null;
  const b = l.breakdown || {};
  return {
    employee: { id: l.org_membership_id, name: l.name, employee_code: l.employee_code || null, department: l.department || null, team: l.team || null, is_it: Boolean(l.is_it) },
    ctc: l.ctc,
    gross: l.gross,
    deductions: l.deductions,
    net: l.net,
    ot_amount: l.ot_amount || 0,
    breakdown: {
      working_days: b.working_days ?? null,
      shift_hours: b.shift_hours ?? null,
      expected_hours: b.expected_hours ?? null,
      paid_hours: b.paid_hours ?? null,
      deficit_hours: b.deficit_hours ?? null,
      ot_approved_hours: b.ot_approved_hours ?? null,
      hourly_rate: b.hourly_rate ?? null,
    },
  };
}

function vendorLineSummary(l) {
  return {
    contractor: l.contractor,
    project: l.project,
    currency: l.currency,
    monthly_vendor_rate: l.monthly_vendor_rate,
    allocation_percent: l.allocation_percent,
    working_days: l.working_days,
    contract_working_days: l.contract_working_days ?? null,
    approved_hours: l.approved_hours,
    overtime_hours: l.overtime_hours,
    base_amount: l.base_amount,
    overtime_amount: l.overtime_amount,
    amount: l.amount,
    amount_inr: l.amount_inr,
  };
}

// What a locked record is, from its snapshot (never recomputed).
function summarize(kind, snapshot, amount, fx) {
  if (kind === 'billing') {
    const details = billingEngine.invoiceDetails(snapshot);
    const rate = snapshot.exchange_rate ?? (fx.has(snapshot.currency) ? fx.get(snapshot.currency) : null);
    return {
      project: snapshot.project,
      details,
      amount: details.amount,
      currency: snapshot.currency,
      exchange_rate: rate,
      amount_inr: snapshot.amount_inr ?? (rate === null ? null : round2(details.amount * rate)),
      inr_at_lock: snapshot.amount_inr !== undefined && snapshot.amount_inr !== null,
    };
  }
  if (kind === 'salary_employee') {
    const s = salaryLineSummary(snapshot.lines?.[0]);
    return { ...s, amount: amount, currency: 'INR', amount_inr: amount };
  }
  if (kind === 'vendor_bill') {
    const v = snapshot.vendors?.[0];
    return { vendor: v?.vendor || null, contractors: v?.contractors || [], by_currency: v?.by_currency || {}, lines: (snapshot.lines || []).map(vendorLineSummary), amount, currency: 'INR', amount_inr: amount, missing_rates: snapshot.missing_rates || [] };
  }
  if (kind === 'expense') {
    const r = snapshot.record || {};
    return { record: r, amount: r.amount, currency: r.currency, exchange_rate: r.exchange_rate ?? null, amount_inr: amount };
  }
  if (kind === 'salary') return { employees: snapshot.totals?.employees ?? (snapshot.lines || []).length, lines: (snapshot.lines || []).map(salaryLineSummary), amount, currency: 'INR', amount_inr: amount };
  if (kind === 'vendor_payment') return { vendors: (snapshot.vendors || []).map((v) => ({ vendor: v.vendor, amount_inr: v.amount_inr, by_currency: v.by_currency })), lines: (snapshot.lines || []).map(vendorLineSummary), amount, currency: 'INR', amount_inr: amount };
  return { amount, currency: 'INR', amount_inr: amount };
}

const LOCKED_KIND_LABEL = { billing: 'Billing', salary_employee: 'Salary', vendor_bill: 'Vendor', expense: 'Expense', salary: 'Salary (whole month)', vendor_payment: 'Vendors (whole month)' };

// Every locked record of a year (optionally one month / kind), newest first,
// with what it was locked from and its invoice where one exists.
async function lockedList(orgId, { period_year, period_month, kind } = {}) {
  const kinds = kind ? [kind] : [...calculations.RECORD_KINDS, ...LEGACY_KINDS];
  const calcs = await prisma.financialCalculation.findMany({
    where: { org_id: orgId, kind: { in: kinds }, status: { in: calculations.FROZEN_STATUSES }, ...(period_year ? { period_year } : {}), ...(period_month ? { period_month } : {}) },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }, { locked_at: 'desc' }],
  });
  if (!calcs.length) return [];
  const [versions, fx] = await Promise.all([
    prisma.financialCalculationVersion.findMany({ where: { OR: calcs.map((c) => ({ calculation_id: c.id, version: c.current_version })) } }),
    exchangeRates.inrRates(orgId),
  ]);
  const byCalc = new Map(versions.map((v) => [v.calculation_id, v]));
  const billingCalcs = calcs.filter((c) => c.kind === 'billing');
  const vendorCalcs = calcs.filter((c) => c.kind === 'vendor_bill');
  const [clientInvoices, vendorInvoices, names, combinedInvoices] = await Promise.all([
    billingCalcs.length
      ? prisma.clientInvoice.findMany({ where: { org_id: orgId, OR: billingCalcs.map((c) => ({ client_account_id: c.scope_key, period_month: c.period_month, period_year: c.period_year })) }, select: { id: true, client_account_id: true, period_month: true, period_year: true, invoice_number: true, status: true, amount: true, currency: true } })
      : [],
    vendorCalcs.length
      ? prisma.projectVendorInvoice.findMany({ where: { org_id: orgId, OR: vendorCalcs.map((c) => ({ vendor_account_id: c.scope_key, period_month: c.period_month, period_year: c.period_year })) }, select: { id: true, vendor_account_id: true, period_month: true, period_year: true, invoice_number: true, amount: true, currency: true, details: true } })
      : [],
    userNames(calcs.map((c) => c.locked_by)),
    billingCalcs.length ? require('./invoiceStatus').consolidatedInvoices(orgId, billingCalcs.map((c) => ({ period_month: c.period_month, period_year: c.period_year }))) : [],
  ]);
  return calcs.filter((c) => byCalc.has(c.id)).map((c) => {
    const v = byCalc.get(c.id);
    const summary = summarize(c.kind, v.snapshot, Number(v.amount), fx);
    const sameMonth = (r) => r.period_month === c.period_month && r.period_year === c.period_year;
    // a combined invoice covers several contracts: each of them points at it
    const combined = c.kind === 'billing' ? combinedInvoices.find((i) => sameMonth(i) && (i.line_items.items || []).some((it) => it.account_id === c.scope_key)) : null;
    const invoice = c.kind === 'billing' ? clientInvoices.find((i) => i.client_account_id === c.scope_key && sameMonth(i)) || combined || null : null;
    return {
      id: c.id,
      kind: c.kind,
      kind_label: LOCKED_KIND_LABEL[c.kind] || c.kind,
      scope_key: c.scope_key,
      scope_label: c.scope_label,
      period_month: c.period_month,
      period_year: c.period_year,
      status: c.status,
      version: c.current_version,
      locked_at: c.locked_at,
      locked_by: c.locked_by ? names.get(c.locked_by) || { id: c.locked_by } : null,
      amount: summary.amount,
      currency: summary.currency,
      amount_inr: summary.amount_inr,
      summary,
      invoice: invoice ? { ...invoice, line_items: undefined, amount: Number(invoice.amount) } : null,
      vendor_invoices: c.kind === 'vendor_bill' ? vendorInvoices.filter((i) => i.vendor_account_id === c.scope_key && sameMonth(i)).map((i) => ({ ...i, amount: Number(i.amount) })) : [],
    };
  });
}

// --- Financials: locked records (default), unlocked, or both -----------------

function leaf(key, label, amount, locked) {
  return { key, label, amount: round2(amount), locked_amount: locked ? round2(amount) : 0, unlocked_amount: locked ? 0 : round2(amount), children: [] };
}

// Sums leaves with the same key (the same project / employee / category
// across months) and builds a parent node.
function group(key, label, leaves) {
  const map = new Map();
  for (const l of leaves) {
    const t = map.get(l.key) || { ...l, amount: 0, locked_amount: 0, unlocked_amount: 0, children: [] };
    t.amount = round2(t.amount + l.amount);
    t.locked_amount = round2(t.locked_amount + l.locked_amount);
    t.unlocked_amount = round2(t.unlocked_amount + l.unlocked_amount);
    map.set(l.key, t);
  }
  const children = [...map.values()].sort((a, b) => b.amount - a.amount);
  const sum = (k) => round2(children.reduce((s, c) => s + c[k], 0));
  return { key, label, amount: sum('amount'), locked_amount: sum('locked_amount'), unlocked_amount: sum('unlocked_amount'), children };
}

function parent(key, label, nodes) {
  const sum = (k) => round2(nodes.reduce((s, c) => s + c[k], 0));
  return { key, label, amount: sum('amount'), locked_amount: sum('locked_amount'), unlocked_amount: sum('unlocked_amount'), children: nodes };
}

const monthIdx = (y, m) => y * 12 + (m - 1);

const MONTH_CONCURRENCY = 4;

// The payments (payment popup / wallet link) of a range, in INR, whether or not a wallet was used. A payment is "locked" - and counts in
// the Financials numbers by default - once the financial lock of its month is on (Live Analytics > Financials); until then it is live.
async function paymentTotals(orgId, { period_year, from_month, to_month, state }) {
  const [rows, locks] = await Promise.all([
    prisma.paymentRecord.findMany({
      where: { org_id: orgId, deleted_at: null, paid_on: { gte: new Date(Date.UTC(period_year, from_month - 1, 1)), lt: new Date(Date.UTC(period_year, to_month, 1)) } },
      select: { direction: true, paid_on: true, inr_amount: true, bank_charges: true, other_deductions: true, exchange_rate: true },
    }),
    prisma.financialCalculation.findMany({
      where: { org_id: orgId, kind: 'financials', period_year, period_month: { gte: from_month, lte: to_month }, status: { in: ['locked', 'change_detected'] } },
      select: { period_month: true },
    }),
  ]);
  const lockedMonths = new Set(locks.map((l) => l.period_month));
  const blank = () => ({ count: 0, received: 0, paid: 0, bank_charges: 0, deductions: 0 });
  const bucket = { locked: blank(), unlocked: blank() };
  for (const r of rows) {
    const b = lockedMonths.has(r.paid_on.getUTCMonth() + 1) ? bucket.locked : bucket.unlocked;
    const rate = r.exchange_rate === null ? 1 : Number(r.exchange_rate);
    b.count += 1;
    if (r.direction === 'in') b.received += Number(r.inr_amount); else b.paid += Number(r.inr_amount);
    b.bank_charges += Number(r.bank_charges) * rate;
    b.deductions += Number(r.other_deductions) * rate;
  }
  const fin = (b) => ({ count: b.count, received: round2(b.received), paid: round2(b.paid), bank_charges: round2(b.bank_charges), deductions: round2(b.deductions), net: round2(b.received - b.paid) });
  const locked = fin(bucket.locked);
  const unlocked = fin(bucket.unlocked);
  const all = fin({ count: bucket.locked.count + bucket.unlocked.count, received: bucket.locked.received + bucket.unlocked.received, paid: bucket.locked.paid + bucket.unlocked.paid, bank_charges: bucket.locked.bank_charges + bucket.unlocked.bank_charges, deductions: bucket.locked.deductions + bucket.unlocked.deductions });
  return { ...(state === 'locked' ? locked : state === 'unlocked' ? unlocked : all), locked, unlocked };
}

/** Issued Book Keeping invoices of a month for this company (tagged to it, or issued by its legal entity), counted in Financials. */
async function bookKeepingInvoices(orgId, { period_month, period_year }) {
  const { start, end } = monthBounds(period_month, period_year);
  return prisma.groupInvoice.findMany({
    where: { status: 'issued', contract_id: null, track_in_financials: true, invoice_date: { gte: start, lte: end }, OR: [{ workspace_id: orgId }, { workspace_id: null, legal_entity: { workspace_id: orgId } }] },
    select: { id: true, number: true, buyer_name: true, subtotal: true, currency: true },
    orderBy: { invoice_date: 'asc' },
  });
}

async function financialRecords(orgId, { period_year, from_month = 1, to_month = 12, state = 'locked' }, now = new Date()) {
  const wantLocked = state !== 'unlocked';
  const wantLive = state !== 'locked';
  const fx = await exchangeRates.inrRates(orgId);
  const missing = new Set();
  const toInr = (amount, currency) => {
    const cur = currency || 'INR';
    if (!fx.has(cur)) { missing.add(cur); return 0; }
    return round2(Number(amount || 0) * fx.get(cur));
  };
  const today = todayIst(now);
  const nowIdx = monthIdx(today.getUTCFullYear(), today.getUTCMonth() + 1);

  const L0 = () => ({ revenue: [], fixedRevenue: [], bookInvoices: [], salaries: { it: [], nonIt: [] }, claims: [], charges: [], vendors: [], counts: { locked: { billing: 0, salary: 0, expense: 0, vendor: 0 }, unlocked: { billing: 0, salary: 0, expense: 0, vendor: 0 } } });
  // Live projects are listed once, before the months fan out.
  const projects = wantLive ? await billingEngine.listProjects(orgId, {}) : null;
  // Each month is independent, so months run a few at a time (not one after another) and are merged in month order.
  const doMonth = async (m) => {
    const L = L0();
    const period = { period_month: m, period_year };
    const [billing, salary, expense, vendor, orgSalary, orgVendor] = await Promise.all([
      calculations.lockedRecords(orgId, 'billing', period),
      calculations.lockedRecords(orgId, 'salary_employee', period),
      calculations.lockedRecords(orgId, 'expense', period),
      calculations.lockedRecords(orgId, 'vendor_bill', period),
      calculations.lockedVersion(orgId, 'salary', 'org', period),
      calculations.lockedVersion(orgId, 'vendor_payment', 'org', period),
    ]);
    const monthCounts = { locked: 0, unlocked: 0 };
    const addSalary = (line, locked) => {
      const node = leaf(`employee:${line.org_membership_id}`, line.name, salaryCost(line), locked);
      (line.is_it ? L.salaries.it : L.salaries.nonIt).push(node);
    };
    const addExpense = (r, amountInr, locked) => {
      const node = leaf(`${r.type}:${r.category || 'Uncategorised'}`, r.category || 'Uncategorised', amountInr, locked);
      (r.type === 'charge' ? L.charges : L.claims).push(node);
    };

    if (wantLocked) {
      for (const [, rec] of billing) {
        const amountInr = rec.snapshot.amount_inr ?? toInr(rec.amount, rec.currency);
        (rec.snapshot.fixed_bid ? L.fixedRevenue : L.revenue).push(leaf(`project:${rec.calc.scope_key}`, rec.calc.scope_label || rec.snapshot.project?.name || 'Project', amountInr, true));
        L.counts.locked.billing += 1;
        monthCounts.locked += 1;
      }
      for (const [, rec] of salary) {
        const line = rec.snapshot.lines?.[0];
        if (!line) continue;
        addSalary(line, true);
        L.counts.locked.salary += 1;
        monthCounts.locked += 1;
      }
      // A whole-month salary lock covers everyone without their own lock.
      if (orgSalary) {
        for (const line of orgSalary.snapshot.lines || []) {
          if (salary.has(line.org_membership_id)) continue;
          addSalary(line, true);
          L.counts.locked.salary += 1;
          monthCounts.locked += 1;
        }
      }
      for (const [, rec] of vendor) {
        const v = rec.snapshot.vendors?.[0];
        L.vendors.push(leaf(`vendor:${rec.calc.scope_key}`, v?.vendor?.name || rec.calc.scope_label || 'Vendor', rec.amount, true));
        L.counts.locked.vendor += 1;
        monthCounts.locked += 1;
      }
      if (orgVendor) {
        for (const v of orgVendor.snapshot.vendors || []) {
          if (!v.vendor || vendor.has(v.vendor.id)) continue;
          L.vendors.push(leaf(`vendor:${v.vendor.id}`, v.vendor.name, v.amount_inr, true));
          L.counts.locked.vendor += 1;
          monthCounts.locked += 1;
        }
      }
      for (const [, rec] of expense) {
        const r = rec.snapshot.record;
        if (!r) continue;
        addExpense(r, rec.amount, true);
        L.counts.locked.expense += 1;
        monthCounts.locked += 1;
      }
      // Invoices issued from Group Dashboard > Book Keeping for this company, unless switched out of Financials. An issued invoice is final,
      // so it counts with the locked records. Invoices linked to a project / contract are left out: that project's billing already counts.
      for (const inv of await bookKeepingInvoices(orgId, period)) {
        L.bookInvoices.push(leaf(`book_invoice:${inv.id}`, `${inv.number} · ${inv.buyer_name}`, toInr(inv.subtotal, inv.currency), true));
      }
    }

    // Live (unlocked) records only for months that have started.
    if (wantLive && monthIdx(period_year, m) <= nowIdx) {
      for (const account of projects) {
        if (billing.has(account.id)) continue;
        const raw = await billingEngine.computeProjectMonth(orgId, account, period, now);
        if (!raw?.supported) continue;
        const amount = billingEngine.lockedAmount(raw);
        if (!amount) continue;
        (raw.fixed_bid ? L.fixedRevenue : L.revenue).push(leaf(`project:${account.id}`, `${raw.project.code ? `${raw.project.code} · ` : ''}${raw.project.name}`, toInr(amount, raw.currency), false));
        L.counts.unlocked.billing += 1;
        monthCounts.unlocked += 1;
      }
      if (!orgSalary) {
        const result = await salaryEngine.computeSalary(orgId, { ...period, asOf: liveAsOf(m, period_year, now) });
        for (const line of result.lines) {
          if (salary.has(line.org_membership_id)) continue;
          addSalary(line, false);
          L.counts.unlocked.salary += 1;
          monthCounts.unlocked += 1;
        }
      }
      if (!orgVendor) {
        const result = await vendorEngine.computeVendorPayments(orgId, period);
        for (const v of result.vendors) {
          if (!v.vendor || vendor.has(v.vendor.id) || !v.amount_inr) continue;
          L.vendors.push(leaf(`vendor:${v.vendor.id}`, v.vendor.name, v.amount_inr, false));
          L.counts.unlocked.vendor += 1;
          monthCounts.unlocked += 1;
        }
      }
      for (const r of await monthExpenseRows(orgId, period)) {
        if (expense.has(r.scope_key)) continue;
        addExpense(r, toInr(r.amount, r.currency), false);
        L.counts.unlocked.expense += 1;
        monthCounts.unlocked += 1;
      }
    }
    return { L, month: { ...period, locked_records: monthCounts.locked, unlocked_records: monthCounts.unlocked } };
  };
  const monthNumbers = [];
  for (let m = from_month; m <= to_month; m += 1) monthNumbers.push(m);
  const results = [];
  for (let i = 0; i < monthNumbers.length; i += MONTH_CONCURRENCY) {
    results.push(...(await Promise.all(monthNumbers.slice(i, i + MONTH_CONCURRENCY).map(doMonth))));
  }
  const revenue = [];
  const fixedRevenue = [];
  const bookInvoices = [];
  const salaries = { it: [], nonIt: [] };
  const claims = [];
  const charges = [];
  const vendors = [];
  const counts = L0().counts;
  const months = [];
  for (const { L, month } of results) {
    revenue.push(...L.revenue);
    fixedRevenue.push(...L.fixedRevenue);
    bookInvoices.push(...L.bookInvoices);
    salaries.it.push(...L.salaries.it);
    salaries.nonIt.push(...L.salaries.nonIt);
    claims.push(...L.claims);
    charges.push(...L.charges);
    vendors.push(...L.vendors);
    for (const side of ['locked', 'unlocked']) for (const k of Object.keys(counts[side])) counts[side][k] += L.counts[side][k];
    months.push(month);
  }

  const revenueNode = parent('revenue', 'Revenue / Sales', [group('managed_services', 'Managed Services Revenue', revenue), group('fixed_price', 'Project Revenue (fixed price)', fixedRevenue), group('book_keeping_invoices', 'Book Keeping invoices', bookInvoices)]);
  const salariesNode = parent('salaries', 'Salaries', [group('it_salaries', 'IT Salaries', salaries.it), group('non_it_salaries', 'Non-IT Salaries', salaries.nonIt)]);
  const expensesNode = parent('expenses', 'Expenses', [
    group('group_charges', 'Group Charges', charges),
    group('reimbursements', 'Employee Reimbursements', claims),
    group('vendor_payments', 'Vendor Payments', vendors),
  ]);
  const totals = {
    revenue: revenueNode.amount,
    salaries: salariesNode.amount,
    expenses: expensesNode.amount,
    profit: round2(revenueNode.amount - salariesNode.amount - expensesNode.amount),
  };
  const payments = await paymentTotals(orgId, { period_year, from_month, to_month, state });
  return { state, period_year, from_month, to_month, months, categories: [revenueNode, salariesNode, expensesNode], totals, payments, counts, missing_rates: [...missing] };
}

module.exports = { expenseRecords, lockedList, financialRecords, summarize, monthExpenseRows };
