// Billing & Sales — what each project/contract bills its client for a month,
// date by date, from its CONTRACT (billing rate + agreement dates); hours
// only matter where the contract is priced by the hour.
//
// The project's type picks the engine:
//   managed_services (and legacy projects with no type) — active, below.
//   project (fixed bid / fixed price) — the rate is the TOTAL contract value;
//     a fixed amount is never run through hour/day billing. A month's amount is
//     the sum of the invoices raised for that month (computeFixedMonth), and
//     locking the month (the existing lock) makes it financially effective.
//
// Managed services, per day, on the project's OWN calendar:
//   monthly rate: every working day inside the agreement earns
//     rate / working_days (the calendar's actual working days: 19, 20, 21,
//     22 …), whatever hours were logged — billing follows the contract, not
//     timesheets (client decision 2026-10-01). A full month bills exactly the
//     rate; a month the agreement starts or ends in bills
//     rate × contract working days / working days. Weekends and calendar
//     holidays earn nothing as base billing.
//   public holidays: the project's calendar plus the ones marked on the project. Account.public_holidays_billable says what a
//     holiday on a Mon-Fri is worth. Not set = it is not a working day (above). true / false = it is one of the month's
//     contract days: billed in full without a timesheet (true), or deducted (false). On an hourly rate, true bills each
//     person assigned that day the billable day's hours when they logged nothing; false bills logged hours only.
//   hourly rate:  day = approved regular hours × rate.
//   overtime:     approved `overtime_hours` (plus, on a monthly contract,
//     hours worked on a weekend / holiday) × the hourly-equivalent rate
//     (hourly rate, or monthly rate / benchmark_hours) × the project's
//     overtime_multiplier — ONLY when the project has overtime_billable on.
//     The project's setting is the source of truth; the Billing & Sales
//     "include overtime" toggle only chooses whether to show it.
// Nothing bills before agreement_start_date or after agreement_end_date.
// A day's amount is split across the resources who worked it pro-rata by
// hours, so one resource on several projects gets a line per project.

const prisma = require('../../../config/db');
const calendarsService = require('../../calendars/calendars.service');
const { round2, ymd, monthBounds, monthDates, isWeekend, todayIst } = require('../period');
const { projectListWhere } = require('../../../lib/projectScope');
const holdPeriods = require('../../../lib/holdPeriods');
const resourceBilling = require('./resourceBilling');
const projectHolidays = require('../../calendars/projectHolidays.service');
const { activeOn } = require('../../../lib/allocations');

const DEFAULT_BENCHMARK_HOURS = 160;

const PROJECT_SELECT = {
  id: true,
  name: true,
  project_name: true,
  project_code: true,
  face_resource: true,
  client_name: true,
  client_account_id: true,
  client_account: { select: { id: true, name: true } },
  service_category: true,
  agreement_start_date: true,
  agreement_end_date: true,
  contract_hold_periods: true,
  benchmark_hours: true,
  client_billing_currency: true,
  overtime_billable: true,
  overtime_multiplier: true,
  estimated_monthly_hours: true,
  minimum_monthly_hours: true,
  client_billing_basis: true,
  billing_day_basis: true,
  vendor_payout_basis: true,
  billable_day_hours: true,
  billing_leave_rules: true,
  public_holidays_billable: true,
};

function engineFor(serviceCategory) {
  if (serviceCategory === 'project') return { engine: 'fixed_price', supported: true, note: null };
  if (serviceCategory === 'recruitment') return { engine: 'recruitment', supported: false, note: 'Recruitment billing is not part of Billing & Sales yet.' };
  return { engine: 'managed_services', supported: true, note: null };
}

function describeProject(account) {
  return {
    id: account.id,
    code: account.project_code || null,
    name: calendarsService.projectName(account),
    face_resource: account.face_resource || null,
    client_account_id: account.client_account_id || null,
    client_name: account.client_account?.name || account.client_name || null,
    service_category: account.service_category || null,
  };
}

// Rates sharing an effective_from resolve to the one added last.
function rateOn(rates, date) {
  return rates
    .filter((r) => r.effective_from <= date)
    .sort((a, b) => b.effective_from - a.effective_from || b.created_at - a.created_at)[0] || null;
}

// A rejected entry is resolved once the same person has logged a non-rejected
// entry for the same project and day (they re-submitted the corrected time).
function markResolved(entries) {
  const liveKeys = new Set(entries.filter((e) => e.status !== 'rejected').map((e) => `${e.org_membership_id}|${ymd(e.date)}`));
  return entries.map((e) => ({ ...e, resolved: e.status !== 'rejected' || liveKeys.has(`${e.org_membership_id}|${ymd(e.date)}`) }));
}

function dayStatus(entries, { inContract, isWorkingDay }) {
  if (entries.some((e) => e.status === 'submitted')) return 'pending';
  if (entries.some((e) => e.status === 'rejected' && !e.resolved)) return 'rejected';
  if (entries.some((e) => e.status === 'approved')) return 'approved';
  if (!inContract) return 'outside_contract';
  return isWorkingDay ? 'no_entry' : 'non_working';
}

async function projectCalendar(orgId, accountId, month, year, dayBasis = 'working') {
  const mapped = await prisma.projectCalendar.findFirst({ where: { org_id: orgId, account_id: accountId }, select: { calendar: { select: { id: true, name: true } } } });
  const calendar = mapped?.calendar || (await calendarsService.defaultCalendar(orgId));
  const { start, end } = monthBounds(month, year);
  const holidays = calendar
    ? await prisma.calendarHoliday.findMany({ where: { calendar_id: calendar.id, date: { gte: start, lte: end } }, select: { date: true, label: true, is_working_day: true } })
    : [];
  const holidayLabels = new Map(holidays.filter((h) => !h.is_working_day).map((h) => [ymd(h.date), h.label]));
  // Client working-day exceptions (e.g. a working Sunday) count as working days.
  const workingDates = new Set(holidays.filter((h) => h.is_working_day).map((h) => ymd(h.date)));
  const own = await projectHolidays.marked(orgId, accountId, start, end);
  for (const [date, label] of own) {
    holidayLabels.set(date, label);
    workingDates.delete(date);
  }
  if (dayBasis === 'calendar') {
    // Calendar days: only holidays marked on the project itself stay out.
    for (const date of [...holidayLabels.keys()]) if (!own.has(date)) holidayLabels.delete(date);
    calendarsService.applyCalendarDayBasis(year, month, new Set(), workingDates, new Set(own.keys()));
  }
  const working_days = calendarsService.countWorkingDays(year, month, new Set(holidayLabels.keys()), workingDates);
  return { calendar: calendar ? { id: calendar.id, name: calendar.name } : null, holidayLabels, workingDates, working_days };
}

// Monthly contract days carry an unrounded rate / working_days share. Round
// each to the cent and put the rounding remainder on the last such day, so
// the month totals exactly rate × contract working days / working days (a
// full month = exactly the rate). Resource lines follow their day.
function settleMonthlyDays(days) {
  const monthly = days.filter((d) => d.rate_type === 'monthly' && d.base_amount > 0);
  if (!monthly.length) return;
  const exact = monthly.reduce((s, d) => s + d.base_amount, 0);
  let rounded = 0;
  monthly.forEach((d, i) => {
    d.base_amount = i === monthly.length - 1 ? round2(round2(exact) - rounded) : round2(d.base_amount);
    rounded = round2(rounded + d.base_amount);
    const pool = d.resources.filter((r) => !r.own_rate);
    const regular = pool.reduce((s, r) => s + r.regular_hours, 0);
    for (const r of pool) r.base_amount = regular > 0 ? round2((d.base_amount * r.regular_hours) / regular) : 0;
  });
}

// A resource billed monthly on its own rate: round each day to the cent and put the remainder on its last
// billed day, so a full month bills exactly the resource's rate (x the fraction its statuses earned).
function settleOwnMonthly(days) {
  const byResource = new Map();
  for (const d of days) {
    for (const r of d.resources) {
      if (r.own_rate && r.rate_type === 'monthly' && r.base_amount_exact > 0) {
        if (!byResource.has(r.org_membership_id)) byResource.set(r.org_membership_id, []);
        byResource.get(r.org_membership_id).push(r);
      }
    }
  }
  for (const list of byResource.values()) {
    const exact = round2(list.reduce((s, r) => s + r.base_amount_exact, 0));
    let rounded = 0;
    list.forEach((r, i) => {
      r.base_amount = i === list.length - 1 ? round2(exact - rounded) : round2(r.base_amount_exact);
      rounded = round2(rounded + r.base_amount);
    });
  }
  for (const d of days) {
    for (const r of d.resources) delete r.base_amount_exact;
    d.resource_base_amount = round2(d.resources.filter((r) => r.own_rate).reduce((s, r) => s + r.base_amount, 0));
    d.resource_overtime_amount = round2(d.resources.filter((r) => r.own_rate).reduce((s, r) => s + r.overtime_amount, 0));
    d.base_amount = round2(d.base_amount + d.resource_base_amount);
    d.overtime_amount = round2(d.overtime_amount + d.resource_overtime_amount);
  }
}

// Fixed bid: no days, hours or working-day maths. The month is the invoices
// raised for it against the project's one-time contract value; locking the
// month snapshots exactly this (so Financials never re-reads invoices later).
async function computeFixedMonth(orgId, account, { period_month, period_year }, { end }) {
  const [rates, invoices] = await Promise.all([
    prisma.billingRate.findMany({
      where: { org_id: orgId, account_id: account.id, requirement_id: null },
      select: { id: true, rate_type: true, rate: true, currency: true, effective_from: true, created_at: true },
    }),
    prisma.clientInvoice.findMany({
      where: { org_id: orgId, client_account_id: account.id, period_month, period_year },
      orderBy: { created_at: 'asc' },
      select: { id: true, invoice_number: true, invoice_date: true, amount: true, status: true },
    }),
  ]);
  const rate = rateOn(rates, end) || [...rates].sort((a, b) => a.effective_from - b.effective_from)[0] || null;
  const amount = round2(invoices.reduce((s, i) => s + Number(i.amount), 0));
  const blockers = [];
  if (!rate) blockers.push({ code: 'no_billing_rate', message: 'No contract value is set for this fixed-bid project.' });
  if (!invoices.length) blockers.push({ code: 'no_invoices', message: 'No invoice has been raised for this month - a fixed-bid project bills only through its invoices.' });
  // An invoice is a discrete, final act - no wait for the month to end before it can be locked.
  return {
    project: describeProject(account),
    engine: 'fixed_price',
    supported: true,
    fixed_bid: true,
    note: null,
    period_month,
    period_year,
    billing_type: 'one_time',
    rate: rate ? Number(rate.rate) : null,
    currency: rate?.currency || account.client_billing_currency || 'INR',
    billing_basis: 'fixed',
    day_hours: null,
    resource_rates: [],
    status_rules: null,
    adjustments: { items: [], total: 0 },
    benchmark_hours: null,
    working_days: 0,
    calendar: null,
    agreement_start_date: account.agreement_start_date ? ymd(account.agreement_start_date) : null,
    agreement_end_date: account.agreement_end_date ? ymd(account.agreement_end_date) : null,
    overtime: { enabled: false, multiplier: 1 },
    days: [],
    source_entry_ids: [],
    invoices: invoices.map((i) => ({ id: i.id, invoice_number: i.invoice_number, invoice_date: i.invoice_date ? ymd(i.invoice_date) : null, amount: Number(i.amount), status: i.status })),
    amount,
    readiness: { can_lock: blockers.length === 0, blockers, warnings: [] },
  };
}

// The full, unfiltered month for one project — exactly what a lock stores.
async function computeProjectMonth(orgId, accountOrId, { period_month, period_year }, now = new Date()) {
  const account = typeof accountOrId === 'string'
    ? await prisma.account.findFirst({ where: { id: accountOrId, org_id: orgId }, select: PROJECT_SELECT })
    : accountOrId;
  if (!account) return null;
  const { start, end } = monthBounds(period_month, period_year);
  const { engine, supported, note } = engineFor(account.service_category);
  const project = describeProject(account);
  if (engine === 'fixed_price') return computeFixedMonth(orgId, account, { period_month, period_year }, { end });

  const [rates, rawEntries, cal, adjustmentRows, otTicketRows, rbData, monthBenchmark] = await Promise.all([
    prisma.billingRate.findMany({
      where: { org_id: orgId, account_id: account.id, requirement_id: null },
      select: { id: true, rate_type: true, rate: true, currency: true, effective_from: true, created_at: true },
    }),
    prisma.timesheetEntry.findMany({
      where: { org_id: orgId, account_id: account.id, billable: true, date: { gte: start, lte: end } },
      orderBy: [{ date: 'asc' }, { created_at: 'asc' }],
      select: {
        id: true,
        date: true,
        hours: true,
        overtime_hours: true,
        status: true,
        approved_at: true,
        decision_reason: true,
        org_membership_id: true,
        org_membership: { select: { worker_type: true, person: { select: { name: true } } } },
        approver: { select: { id: true, name: true } },
      },
    }),
    projectCalendar(orgId, account.id, period_month, period_year, account.billing_day_basis === 'calendar' ? 'calendar' : 'working'),
    prisma.billingAdjustment.findMany({
      where: { org_id: orgId, account_id: account.id, period_month, period_year },
      orderBy: { created_at: 'asc' },
      select: { id: true, amount: true, reason: true, created_at: true, creator: { select: { id: true, name: true } } },
    }),
    // Overtime tickets on this project: approved ones are billed as overtime (where the project bills it), pending ones hold the month.
    prisma.overtimeTicket.findMany({
      where: { org_id: orgId, account_id: account.id, status: { in: ['approved', 'pending', 'manager_approved'] }, date: { gte: start, lte: end } },
      select: { org_membership_id: true, date: true, hours: true, status: true, org_membership: { select: { worker_type: true, person: { select: { name: true } } } } },
    }),
    // Resources billed on their own rate (monthly for one, hourly for another, in the same month).
    resourceBilling.load(orgId, account.id, start, end),
    prisma.projectMonthBenchmark.findFirst({ where: { org_id: orgId, account_id: account.id, period_month, period_year }, select: { hours: true } }),
  ]);
  const rbRules = resourceBilling.rulesFor(account);
  const ownMembers = [...new Set(rbData.rates.map((r) => r.org_membership_id))];
  const ticketsByDay = new Map();
  for (const t of otTicketRows) {
    const key = ymd(t.date);
    if (!ticketsByDay.has(key)) ticketsByDay.set(key, []);
    ticketsByDay.get(key).push(t);
  }
  const pendingTickets = otTicketRows.filter((t) => t.status === 'pending' || t.status === 'manager_approved').length;
  const entries = markResolved(rawEntries);
  const monthRate = rateOn(rates, end);
  const projectBenchmark = account.benchmark_hours || DEFAULT_BENCHMARK_HOURS;
  const benchmark = account.benchmark_override || monthBenchmark?.hours || projectBenchmark;
  const overtimeEnabled = Boolean(account.overtime_billable);
  const multiplier = Number(account.overtime_multiplier ?? 1) || 1;
  // Monthly rate billed by the contract (retainer) or by approved hours per day.
  const billingBasis = account.client_billing_basis === 'approved_hours' ? 'approved_hours' : 'contract';
  const dayHours = Number(account.billable_day_hours ?? 8) || 8;
  const adjustmentItems = adjustmentRows.map((a) => ({ id: a.id, amount: round2(Number(a.amount)), reason: a.reason, created_at: a.created_at, by: a.creator ? { id: a.creator.id, name: a.creator.name } : null }));
  const adjustmentTotal = round2(adjustmentItems.reduce((sum, a) => sum + a.amount, 0));
  const agreementStart = account.agreement_start_date;
  const agreementEnd = account.agreement_end_date;
  const heldPeriods = holdPeriods.parse(account.contract_hold_periods);

  const byDate = new Map();
  for (const e of entries) {
    const key = ymd(e.date);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(e);
  }

  // Public holidays on a Mon-Fri, where the project says whether they are billed (see the note at the top).
  const holidayRule = account.public_holidays_billable ?? null;
  const publicHolidays = holidayRule === null ? new Set() : new Set(monthDates(period_month, period_year).filter((d) => !isWeekend(d) && cal.holidayLabels.has(ymd(d))).map(ymd));
  // what a monthly rate is divided by: the working days, plus those holidays
  const contractDays = cal.working_days + publicHolidays.size;
  // hourly billable holidays: who is on the project, to bill them the day
  const holidayTeam = holidayRule && publicHolidays.size
    ? await prisma.projectMemberAssignment.findMany({
      where: { org_id: orgId, account_id: account.id, AND: [{ OR: [{ start_date: null }, { start_date: { lte: end } }] }, { OR: [{ end_date: null }, { end_date: { gte: start } }] }] },
      select: { org_membership_id: true, start_date: true, end_date: true, billable_hours_per_day: true, org_membership: { select: { worker_type: true, person: { select: { name: true } } } } },
    })
    : [];

  const days = [];
  for (const date of monthDates(period_month, period_year)) {
    const key = ymd(date);
    const holiday = cal.holidayLabels.get(key) || null;
    const isPublicHoliday = publicHolidays.has(key);
    const billedHoliday = isPublicHoliday && holidayRule === true;
    const isWorkingDay = cal.workingDates.has(key) || (!isWeekend(date) && !holiday);
    const dayEntries = byDate.get(key) || [];
    const rate = rateOn(rates, date);
    // A monthly-rate project is not billed for days inside a hold period (hourly bills approved hours, which a hold leaves at 0).
    const inContract = (!agreementStart || date >= agreementStart) && (!agreementEnd || date <= agreementEnd)
      && !(rate?.rate_type === 'monthly' && holdPeriods.isHeld(heldPeriods, date));

    // Per resource, approved hours only.
    const perResource = new Map();
    for (const e of dayEntries) {
      if (!perResource.has(e.org_membership_id)) {
        perResource.set(e.org_membership_id, {
          org_membership_id: e.org_membership_id,
          name: e.org_membership.person.name,
          worker_type: e.org_membership.worker_type,
          regular_hours: 0,
          overtime_hours: 0,
          pending_hours: 0,
          rejected_hours: 0,
          base_amount: 0,
          overtime_amount: 0,
        });
      }
      const r = perResource.get(e.org_membership_id);
      const hours = Number(e.hours);
      const ot = Number(e.overtime_hours || 0);
      if (e.status === 'approved') {
        // On a monthly contract, time on a weekend/holiday is outside the
        // retainer: it's overtime (billed only if the project allows it).
        if (rate?.rate_type === 'monthly' && !isWorkingDay) r.overtime_hours += hours + ot;
        else { r.regular_hours += hours; r.overtime_hours += ot; }
      } else if (e.status === 'submitted') r.pending_hours += hours + ot;
      else if (!e.resolved) r.rejected_hours += hours + ot;
    }
    // Approved overtime tickets of the day count as overtime hours of that person on this project.
    for (const t of ticketsByDay.get(key) || []) {
      if (t.status !== 'approved') continue;
      if (!perResource.has(t.org_membership_id)) {
        perResource.set(t.org_membership_id, { org_membership_id: t.org_membership_id, name: t.org_membership.person.name, worker_type: t.org_membership.worker_type, regular_hours: 0, overtime_hours: 0, pending_hours: 0, rejected_hours: 0, base_amount: 0, overtime_amount: 0 });
      }
      perResource.get(t.org_membership_id).overtime_hours += Number(t.hours);
    }
    // A resource with its own monthly rate is billed for the day by its client billing status even with no timesheet entry.
    for (const id of ownMembers) {
      const own = resourceBilling.resourceRateOn(rbData.rates, id, date);
      if (own?.rate_type === 'monthly' && inContract && (isWorkingDay || billedHoliday) && !perResource.has(id)) {
        const who = rbData.names.get(id) || { name: 'Unknown', worker_type: null };
        perResource.set(id, { org_membership_id: id, name: who.name, worker_type: who.worker_type, regular_hours: 0, overtime_hours: 0, pending_hours: 0, rejected_hours: 0, base_amount: 0, overtime_amount: 0 });
      }
    }
    // A billable public holiday on an hourly rate: the day's hours for everyone assigned who logged nothing on it.
    if (billedHoliday && inContract && !holdPeriods.isHeld(heldPeriods, date)) {
      for (const a of holidayTeam.filter((x) => activeOn(x, date))) {
        const id = a.org_membership_id;
        const own = resourceBilling.resourceRateOn(rbData.rates, id, date);
        if ((own?.rate_type || rate?.rate_type) !== 'hourly') continue;
        let r = perResource.get(id);
        if (!r) {
          r = { org_membership_id: id, name: a.org_membership?.person?.name || 'Unknown', worker_type: a.org_membership?.worker_type || null, regular_hours: 0, overtime_hours: 0, pending_hours: 0, rejected_hours: 0, base_amount: 0, overtime_amount: 0 };
          perResource.set(id, r);
        }
        if (r.regular_hours > 0 || r.holiday_hours) continue;
        r.holiday_hours = Number(a.billable_hours_per_day) > 0 ? Number(a.billable_hours_per_day) : dayHours;
        r.regular_hours += r.holiday_hours;
      }
    }
    const resources = [...perResource.values()];
    const ownRates = new Map();
    for (const r of resources) {
      const own = resourceBilling.resourceRateOn(rbData.rates, r.org_membership_id, date);
      if (own) { ownRates.set(r.org_membership_id, own); r.own_rate = true; r.rate_type = own.rate_type; r.rate = Number(own.rate); }
    }
    const pool = resources.filter((r) => !r.own_rate);
    const allRegular = resources.reduce((s, r) => s + r.regular_hours, 0);
    const allOvertime = resources.reduce((s, r) => s + r.overtime_hours, 0);
    const regular = pool.reduce((s, r) => s + r.regular_hours, 0);
    const overtime = pool.reduce((s, r) => s + r.overtime_hours, 0);

    let base = 0;
    let otRate = 0;
    let payable = 0;
    if (supported && inContract && rate) {
      if (rate.rate_type === 'hourly') {
        base = round2(regular * Number(rate.rate));
        otRate = Number(rate.rate) * multiplier;
      } else {
        // Contract share of the day; settled to the cent after the loop. On the
        // approved_hours basis the day counts for the approved hours logged on it.
        payable = billingBasis === 'approved_hours' && !billedHoliday ? Math.min(1, regular / dayHours) : 1;
        if (isPublicHoliday && !billedHoliday) payable = 0;
        base = (isWorkingDay || billedHoliday) && contractDays > 0 ? (Number(rate.rate) / contractDays) * payable : 0;
        otRate = (Number(rate.rate) / benchmark) * multiplier;
      }
    }
    const overtimeAmount = supported && inContract && overtimeEnabled ? round2(overtime * otRate) : 0;
    if (rate?.rate_type !== 'monthly') base = round2(base);
    for (const r of pool) {
      r.base_amount = regular > 0 ? round2((base * r.regular_hours) / regular) : 0;
      r.overtime_amount = overtime > 0 ? round2((overtimeAmount * r.overtime_hours) / overtime) : 0;
    }
    for (const r of resources.filter((x) => x.own_rate)) {
      const rateNum = r.rate;
      if (supported && inContract) {
        if (r.rate_type === 'hourly') {
          // Hourly: approved project hours x the resource's rate - no attendance, no hour cap.
          r.base_amount = round2(r.regular_hours * rateNum);
          r.overtime_amount = overtimeEnabled ? round2(r.overtime_hours * rateNum * multiplier) : 0;
        } else {
          // Monthly: the resource's rate / working days x the fraction its client billing status earns.
          const status = isWorkingDay ? resourceBilling.statusFor({ membershipId: r.org_membership_id, date, data: rbData, approvedHours: r.regular_hours, overtimeHours: r.overtime_hours, dayHours }) : null;
          const fraction = billedHoliday ? 1 : status ? resourceBilling.fractionOf(rbRules, status, r.regular_hours) : 0;
          r.billing_status = status;
          r.fraction = fraction;
          r.base_amount_exact = (isWorkingDay || billedHoliday) && contractDays > 0 ? (rateNum / contractDays) * fraction : 0;
          r.base_amount = round2(r.base_amount_exact);
          r.overtime_amount = overtimeEnabled ? round2(r.overtime_hours * (rateNum / benchmark) * multiplier) : 0;
        }
      }
    }
    for (const r of resources) {
      r.regular_hours = round2(r.regular_hours);
      r.overtime_hours = round2(r.overtime_hours);
    }

    days.push({
      date: key,
      is_working_day: isWorkingDay,
      holiday,
      holiday_billable: isPublicHoliday ? billedHoliday : null,
      holiday_hours: round2(resources.reduce((s, r) => s + (r.holiday_hours || 0), 0)),
      in_contract: inContract,
      rate_type: rate?.rate_type || null,
      payable_fraction: supported && inContract && rate?.rate_type === 'monthly' && isWorkingDay ? round2(payable) : null,
      status: dayStatus(dayEntries, { inContract, isWorkingDay }),
      hours: {
        approved: round2(allRegular),
        overtime_approved: round2(allOvertime),
        pending: round2(resources.reduce((s, r) => s + r.pending_hours, 0)),
        rejected: round2(resources.reduce((s, r) => s + r.rejected_hours, 0)),
      },
      base_amount: base,
      overtime_amount: overtimeAmount,
      resources,
      entries: dayEntries.map((e) => ({
        id: e.id,
        org_membership_id: e.org_membership_id,
        name: e.org_membership.person.name,
        hours: Number(e.hours),
        overtime_hours: Number(e.overtime_hours || 0),
        status: e.status,
        resolved: e.resolved,
        approved_by: e.approver ? { id: e.approver.id, name: e.approver.name } : null,
        approved_at: e.approved_at,
        decision_reason: e.decision_reason,
      })),
    });
  }

  settleMonthlyDays(days);
  settleOwnMonthly(days);

  // Hours only move the amount on hourly days or where overtime is billed;
  // a monthly contract without billable overtime doesn't wait on approvals.
  const hoursMatter = days.some((d) => d.in_contract && d.rate_type === 'hourly') || overtimeEnabled || billingBasis === 'approved_hours' || rbData.rates.some((r) => r.rate_type === 'hourly');
  const pending = entries.filter((e) => e.status === 'submitted').length;
  const rejected = entries.filter((e) => e.status === 'rejected' && !e.resolved).length;
  const missing = days.filter((d) => d.status === 'no_entry').length;
  const today = todayIst(now);
  const lastBillableDay = agreementEnd && agreementEnd < end ? agreementEnd : end;
  const blockers = [];
  if (!supported) blockers.push({ code: 'engine_not_supported', message: note });
  else if (!monthRate && !rbData.rates.length) blockers.push({ code: 'no_billing_rate', message: 'No billing rate is set for this project.' });
  if (hoursMatter && pending) blockers.push({ code: 'pending_entries', count: pending, message: `${pending} timesheet ${pending === 1 ? 'entry is' : 'entries are'} still pending approval.` });
  if (hoursMatter && rejected) blockers.push({ code: 'rejected_entries', count: rejected, message: `${rejected} rejected ${rejected === 1 ? 'entry has' : 'entries have'} not been corrected and re-submitted.` });
  if (today <= lastBillableDay && today >= start) blockers.push({ code: 'period_open', message: 'The billing period has not ended yet.' });
  if (overtimeEnabled && pendingTickets) blockers.push({ code: 'pending_overtime_tickets', count: pendingTickets, message: `${pendingTickets} overtime ticket${pendingTickets === 1 ? ' is' : 's are'} still waiting for the manager's approval.` });
  const warnings = hoursMatter && missing ? [{ code: 'missing_days', count: missing, message: `${missing} working ${missing === 1 ? 'day has' : 'days have'} no timesheet entry.` }] : [];

  return {
    project,
    engine,
    supported,
    note,
    period_month,
    period_year,
    billing_type: monthRate?.rate_type || null,
    rate: monthRate ? Number(monthRate.rate) : null,
    currency: monthRate?.currency || account.client_billing_currency || 'INR',
    billing_basis: billingBasis,
    day_hours: dayHours,
    resource_rates: ownMembers.map((id) => {
      const latest = resourceBilling.resourceRateOn(rbData.rates, id, end) || rbData.rates.filter((r) => r.org_membership_id === id)[0];
      const statusDays = {};
      let amount = 0;
      for (const d of days) {
        const r = d.resources.find((x) => x.org_membership_id === id && x.own_rate);
        if (!r) continue;
        amount += r.base_amount + r.overtime_amount;
        if (r.billing_status) statusDays[r.billing_status] = round2((statusDays[r.billing_status] || 0) + 1);
      }
      return { org_membership_id: id, name: rbData.names.get(id)?.name || null, rate_type: latest.rate_type, rate: Number(latest.rate), currency: latest.currency, status_days: statusDays, amount: round2(amount) };
    }),
    status_rules: rbRules,
    adjustments: { items: adjustmentItems, total: adjustmentTotal },
    benchmark_hours: benchmark,
    project_benchmark_hours: projectBenchmark,
    working_days: cal.working_days,
    day_basis: account.billing_day_basis === 'calendar' ? 'calendar' : 'working',
    public_holidays: { billable: holidayRule, days: publicHolidays.size, billed_hours: round2(days.reduce((s, d) => s + (d.holiday_hours || 0), 0)) },
    calendar: cal.calendar,
    agreement_start_date: agreementStart ? ymd(agreementStart) : null,
    agreement_end_date: agreementEnd ? ymd(agreementEnd) : null,
    overtime: { enabled: overtimeEnabled, multiplier },
    days,
    source_entry_ids: entries.map((e) => e.id),
    readiness: { can_lock: blockers.length === 0, blockers, warnings },
  };
}

// Pure projection of a (live or locked) month onto the Billing & Sales
// filters. Never changes amounts, only which part of the month is shown.
function viewOf(raw, { org_membership_id, include_overtime = true, status = 'all', date_from, date_to } = {}) {
  const from = date_from ? ymd(new Date(date_from)) : null;
  const to = date_to ? ymd(new Date(date_to)) : null;
  const days = [];
  const resources = new Map();
  for (const day of raw.days) {
    if ((from && day.date < from) || (to && day.date > to)) continue;
    const dayResources = org_membership_id ? day.resources.filter((r) => r.org_membership_id === org_membership_id) : day.resources;
    const dayEntries = org_membership_id ? day.entries.filter((e) => e.org_membership_id === org_membership_id) : day.entries;
    const sum = (key) => round2(dayResources.reduce((s, r) => s + r[key], 0));
    const base = org_membership_id ? sum('base_amount') : day.base_amount;
    const overtime = org_membership_id ? sum('overtime_amount') : day.overtime_amount;
    const allHours = {
      approved: org_membership_id ? sum('regular_hours') : day.hours.approved,
      overtime_approved: org_membership_id ? sum('overtime_hours') : day.hours.overtime_approved,
      pending: org_membership_id ? sum('pending_hours') : day.hours.pending,
      rejected: org_membership_id ? sum('rejected_hours') : day.hours.rejected,
    };
    // Approval filter: only the chosen state's hours and entries (a pending
    // entry is 'submitted'). Every date still shows, zero when nothing matches.
    const hours = status === 'all' ? allHours : {
      approved: status === 'approved' ? allHours.approved : 0,
      overtime_approved: status === 'approved' ? allHours.overtime_approved : 0,
      pending: status === 'pending' ? allHours.pending : 0,
      rejected: status === 'rejected' ? allHours.rejected : 0,
    };
    const entryStatus = status === 'pending' ? 'submitted' : status;
    const shownEntries = status === 'all' ? dayEntries : dayEntries.filter((e) => e.status === entryStatus);
    const rowStatus = org_membership_id
      ? dayStatus(dayEntries, { inContract: day.in_contract, isWorkingDay: day.is_working_day })
      : day.status;
    // The status filter never drops a date (a day with nothing in that state
    // shows as zero); it narrows the amounts to the chosen state. Only
    // approved hours are ever billed.
    const matches = status === 'all' || rowStatus === status;
    const approvers = [];
    for (const e of shownEntries) {
      if (e.status === 'approved' && e.approved_by && !approvers.some((a) => a.id === e.approved_by.id)) approvers.push({ ...e.approved_by, at: e.approved_at });
    }
    const billed = status === 'all' || status === 'approved';
    const row = {
      date: day.date,
      is_working_day: day.is_working_day,
      holiday: day.holiday,
      holiday_billable: day.holiday_billable ?? null,
      holiday_hours: day.holiday_hours || 0,
      in_contract: day.in_contract,
      status: rowStatus,
      matches_status: matches,
      hours,
      base_amount: billed ? base : 0,
      overtime_amount: billed && include_overtime ? overtime : 0,
      amount: billed ? round2(base + (include_overtime ? overtime : 0)) : 0,
      approvers,
      entries: shownEntries,
    };
    days.push(row);
    for (const r of dayResources) {
      if (!resources.has(r.org_membership_id)) {
        resources.set(r.org_membership_id, { org_membership_id: r.org_membership_id, name: r.name, worker_type: r.worker_type, regular_hours: 0, overtime_hours: 0, pending_hours: 0, rejected_hours: 0, base_amount: 0, overtime_amount: 0, ...(r.own_rate ? { own_rate: true, rate_type: r.rate_type, rate: r.rate, status_days: {} } : {}) });
      }
      const acc = resources.get(r.org_membership_id);
      if (r.own_rate && r.billing_status) acc.status_days[r.billing_status] = round2((acc.status_days[r.billing_status] || 0) + 1);
      for (const k of ['regular_hours', 'overtime_hours', 'pending_hours', 'rejected_hours', 'base_amount', 'overtime_amount']) acc[k] = round2(acc[k] + r[k]);
    }
  }
  const resourceList = [...resources.values()].map((r) => ({ ...r, amount: round2(r.base_amount + (include_overtime ? r.overtime_amount : 0)) }));
  const total = (key) => round2(days.reduce((s, d) => s + d[key], 0));
  const statusCount = (s) => days.filter((d) => d.status === s).length;
  // Admin adjustments belong to the whole month: shown only when the view isn't narrowed to a person, dates or one approval state.
  if (raw.fixed_bid) {
    const zero = { base_amount: raw.amount, overtime_amount: 0, amount: raw.amount, adjustment_amount: 0, final_amount: raw.amount, approved_hours: 0, overtime_hours: 0, pending_hours: 0, rejected_hours: 0, approved_days: 0, pending_days: 0, rejected_days: 0, missing_days: 0 };
    return { days: [], resources: [], adjustments: { items: [], total: 0 }, totals: zero };
  }
  const wholeMonth = !org_membership_id && !from && !to && (status === 'all' || !status);
  const adjustments = wholeMonth ? raw.adjustments || { items: [], total: 0 } : { items: [], total: 0 };
  return {
    days,
    resources: resourceList,
    adjustments,
    totals: {
      base_amount: total('base_amount'),
      overtime_amount: total('overtime_amount'),
      amount: total('amount'),
      adjustment_amount: adjustments.total,
      final_amount: round2(total('amount') + adjustments.total),
      approved_hours: round2(days.reduce((s, d) => s + d.hours.approved, 0)),
      overtime_hours: round2(days.reduce((s, d) => s + d.hours.overtime_approved, 0)),
      pending_hours: round2(days.reduce((s, d) => s + d.hours.pending, 0)),
      rejected_hours: round2(days.reduce((s, d) => s + d.hours.rejected, 0)),
      approved_days: statusCount('approved'),
      pending_days: statusCount('pending'),
      rejected_days: statusCount('rejected'),
      missing_days: statusCount('no_entry'),
    },
  };
}

// Hourly projects only: what the month should bill if the client uses the
// hours they told us to expect (Account.estimated_monthly_hours × the month's
// hourly rate), next to the actual approved hours and base billing. A
// forecast: read from the project's CURRENT setting (not the lock snapshot)
// and never part of a lock, invoice or total. Null when there's nothing to estimate.
function estimateFor(account, raw, totals) {
  const hours = account?.estimated_monthly_hours;
  if (hours === null || hours === undefined || raw.billing_type !== 'hourly' || !raw.rate) return null;
  const estimatedHours = Number(hours);
  const amount = round2(estimatedHours * raw.rate);
  return {
    hours: estimatedHours,
    amount,
    actual_hours: totals.approved_hours,
    actual_amount: totals.base_amount,
    hours_variance: round2(totals.approved_hours - estimatedHours),
    amount_variance: round2(totals.base_amount - amount),
  };
}

// The amount a lock finalizes: approved base + (only if the project allows
// it) approved overtime. Used for the lock's version amount and the invoice.
function lockedAmount(raw) {
  if (raw.fixed_bid) return raw.amount;
  return round2(raw.days.reduce((s, d) => s + d.base_amount + (raw.overtime.enabled ? d.overtime_amount : 0), 0) + (raw.adjustments?.total || 0));
}

// How a month's amount was worked out, for an invoice or a locked record:
// monthly — rate, the month's working days, the contract working days and
// the billed period; hourly — rate × approved billable hours. Overtime only
// where the project bills it. `amount` is exactly lockedAmount(raw).
function invoiceDetails(raw) {
  const contractDays = raw.days.filter((d) => d.in_contract);
  const billedDays = contractDays.filter((d) => d.rate_type);
  const sum = (list, pick) => round2(list.reduce((s, d) => s + pick(d), 0));
  const overtimeBilled = Boolean(raw.overtime?.enabled);
  return {
    billing_type: raw.billing_type,
    rate: raw.rate,
    currency: raw.currency,
    period_from: billedDays[0]?.date || null,
    period_to: billedDays[billedDays.length - 1]?.date || null,
    days_in_month: raw.days.length,
    working_days: raw.working_days,
    day_basis: raw.day_basis || 'working',
    contract_working_days: billedDays.filter((d) => d.is_working_day).length,
    billable_hours: sum(billedDays.filter((d) => d.rate_type === 'hourly'), (d) => d.hours.approved),
    overtime_billed: overtimeBilled,
    overtime_multiplier: raw.overtime?.multiplier ?? 1,
    overtime_hours: overtimeBilled ? sum(billedDays, (d) => d.hours.overtime_approved) : 0,
    billing_basis: raw.billing_basis || 'contract',
    day_hours: raw.day_hours ?? null,
    benchmark_hours: raw.benchmark_hours ?? null,
    payable_days: round2(billedDays.reduce((s, d) => s + (d.payable_fraction ?? (d.is_working_day ? 1 : 0)), 0)),
    base_amount: sum(raw.days, (d) => d.base_amount),
    overtime_amount: overtimeBilled ? sum(raw.days, (d) => d.overtime_amount) : 0,
    adjustment_amount: raw.adjustments?.total || 0,
    adjustments: (raw.adjustments?.items || []).map((a) => ({ amount: a.amount, reason: a.reason })),
    amount: lockedAmount(raw),
    calendar: raw.calendar?.name || null,
  };
}

// Active client projects matching the Billing & Sales / P&L filters.
// project_type: managed_services | project | none | all.
async function listProjects(orgId, { project_type = 'all', client_account_id, account_id } = {}) {
  const where = projectListWhere(orgId);
  if (account_id) where.id = account_id;
  if (client_account_id) where.client_account_id = client_account_id;
  if (project_type === 'none') where.service_category = null;
  else if (project_type && project_type !== 'all') where.service_category = project_type;
  return prisma.account.findMany({ where, select: PROJECT_SELECT, orderBy: [{ project_name: 'asc' }, { name: 'asc' }] });
}

// Hourly projects with a committed minimum (Account.minimum_monthly_hours):
// approved hours against it and the shortfall. Informational — the billed
// amount is still approved hours × rate. Null when no minimum applies.
function minimumFor(account, raw, totals) {
  const hours = account?.minimum_monthly_hours;
  if (hours === null || hours === undefined || raw.billing_type !== 'hourly') return null;
  const minimumHours = Number(hours);
  const shortfall = round2(Math.max(0, minimumHours - totals.approved_hours));
  return { hours: minimumHours, actual_hours: totals.approved_hours, shortfall_hours: shortfall, met: shortfall === 0 };
}

/**
 * Is the project running at any point of the month? A project is billable for a month only when its duration
 * (agreement start .. end) overlaps it: start <= last day of the month AND (no end OR end >= first day).
 * A missing start means "from the beginning", a missing end "still running". Dates are plain calendar dates
 * (UTC midnight), the same as the billing engine uses day by day.
 */
function overlapsMonth(account, start, end) {
  const from = account?.agreement_start_date;
  const to = account?.agreement_end_date;
  return (!from || from <= end) && (!to || to >= start);
}

module.exports = { overlapsMonth, invoiceDetails, PROJECT_SELECT, estimateFor, minimumFor, engineFor, describeProject, computeProjectMonth, viewOf, lockedAmount, listProjects, rateOn, markResolved, dayStatus };
