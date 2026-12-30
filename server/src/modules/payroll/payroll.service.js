const prisma = require('../../config/db');
const { detectFinanceChange } = require('../../lib/financeChanges');
const { leaveHoursForDay } = require('../leave/leaveHours');

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function periodBounds(period_month, period_year) {
  const period_start = new Date(Date.UTC(period_year, period_month - 1, 1));
  const period_end = new Date(Date.UTC(period_year, period_month, 0)); // last day of the month
  return { period_start, period_end, days_in_month: period_end.getUTCDate() };
}

async function createSalaryStructure(orgId, createdByUserId, { org_membership_id, effective_from, ctc, components, pf_enrolled = false }) {
  const membership = await prisma.orgMembership.findFirst({ where: { id: org_membership_id, org_id: orgId } });
  if (!membership) return { error: 'membership_not_found' };

  const structure = await prisma.salaryStructure.create({
    data: { org_id: orgId, org_membership_id, effective_from, ctc, components, pf_enrolled: Boolean(pf_enrolled), created_by: createdByUserId },
  });
  // A new structure never rewrites a finalized month — it flags any locked
  // month from its effective date on for review.
  await detectFinanceChange(orgId, {
    source_type: 'salary_structure',
    source_id: structure.id,
    from_date: effective_from,
    org_membership_id,
    changed_by: createdByUserId,
    description: `New salary structure from ${effective_from.toISOString().slice(0, 10)} (CTC ${Number(ctc)})`,
    new_value: { ctc: Number(ctc), effective_from },
  });
  return { structure };
}

// Edit a structure in place (base salary, allowances, deductions — all
// components, with deductions as negative lines — plus CTC and effective date).
// The same invariant as on create must still hold for the RESULT: components
// sum to ctc. Payroll reads the structure at processing time, so a draft run
// picks the change up; already-processed payslips are frozen and stay as they
// were. The employee cannot be changed — that would be a different structure.
async function updateSalaryStructure(orgId, actorUserId, structureId, patch) {
  const existing = await prisma.salaryStructure.findFirst({ where: { id: structureId, org_id: orgId } });
  if (!existing) return { error: 'not_found' };

  const ctc = patch.ctc !== undefined ? patch.ctc : Number(existing.ctc);
  const components = patch.components !== undefined ? patch.components : existing.components;
  const total = Object.values(components).reduce((sum, n) => sum + Number(n), 0);
  if (Math.abs(total - ctc) >= 0.01) return { error: 'components_mismatch', total, ctc };

  const structure = await prisma.salaryStructure.update({
    where: { id: structureId },
    data: {
      ctc,
      components,
      ...(patch.effective_from !== undefined ? { effective_from: patch.effective_from } : {}),
      ...(patch.pf_enrolled !== undefined ? { pf_enrolled: patch.pf_enrolled } : {}),
      updated_at: new Date(),
      updated_by: actorUserId,
    },
    include: { org_membership: { select: { id: true, person: { select: { id: true, name: true } } } } },
  });
  const from = existing.effective_from < structure.effective_from ? existing.effective_from : structure.effective_from;
  await detectFinanceChange(orgId, {
    source_type: 'salary_structure',
    source_id: structureId,
    from_date: from,
    org_membership_id: existing.org_membership_id,
    changed_by: actorUserId,
    description: `Salary structure edited (CTC ${Number(existing.ctc)} → ${Number(structure.ctc)})`,
    old_value: { ctc: Number(existing.ctc), effective_from: existing.effective_from, pf_enrolled: existing.pf_enrolled },
    new_value: { ctc: Number(structure.ctc), effective_from: structure.effective_from, pf_enrolled: structure.pf_enrolled },
  });
  return { structure };
}

// Admin deletes a structure (e.g. created by mistake). Payroll reads
// structures at processing time, so draft runs simply fall back to the
// previous structure; processed payslips keep their frozen figures, and any
// locked month from its effective date on is flagged for review.
async function deleteSalaryStructure(orgId, actorUserId, structureId) {
  const existing = await prisma.salaryStructure.findFirst({ where: { id: structureId, org_id: orgId } });
  if (!existing) return { error: 'not_found' };
  await prisma.salaryStructure.delete({ where: { id: structureId } });
  const change = await detectFinanceChange(orgId, {
    source_type: 'salary_structure',
    source_id: structureId,
    from_date: existing.effective_from,
    org_membership_id: existing.org_membership_id,
    changed_by: actorUserId,
    description: `Salary structure from ${ymd(existing.effective_from)} deleted (CTC ${Number(existing.ctc)})`,
    old_value: { ctc: Number(existing.ctc), effective_from: existing.effective_from },
    new_value: null,
  });
  return { deleted: true, flagged: change?.flagged || 0 };
}

// Payroll filters — Employee, Department, Team — combinable. Department
// matches the membership's department or (legacy) the person's own.
function payrollMemberWhere({ org_membership_id, department_id, team_id, employment_status } = {}) {
  const { membershipFilterWhere } = require('../calculations/engines/salary.engine');
  const where = { ...membershipFilterWhere({ org_membership_id, department_id, team_id }), ...(employment_status ? { employment_status } : {}) };
  return Object.keys(where).length ? { org_membership: where } : {};
}

const PAYROLL_MEMBER_INCLUDE = { org_membership: { select: { id: true, employee_code: true, employment_status: true, department: { select: { id: true, name: true } }, team: { select: { id: true, name: true } }, person: { select: { id: true, name: true, department: { select: { id: true, name: true } } } } } } };

const dayOf = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * Salary structures with, on every version, whether PF and ESIC apply and since when:
 *  - PF applies when the company has PF on and the employee enrolled (or PF is for everyone);
 *  - ESIC applies when the company has ESIC on and the monthly CTC is within its ceiling (it is not a per-employee choice).
 * `pf_from` / `esi_from` = the start of the unbroken run of versions up to this one where it applied (the "applicable from" date).
 * Every row carries `is_current`: it is the version in force today (or on `as_on`), judged before the other filters narrow the list.
 * Filters (all live, combinable with person / department / team / employment status): pf and esi (enrolled | not_enrolled), as_on (only the version in force that
 * day, one per employee) and from / to (the version's own effective-from date). The company's CURRENT PF / ESIC rules judge every version.
 */
async function listSalaryStructures(orgId, filters = {}) {
  const { getTemplate } = require('./salaryTemplate.service');
  const { pf, esi, as_on, from, to } = filters;
  const rules = await getTemplate(orgId);
  const rows = await prisma.salaryStructure.findMany({
    where: { org_id: orgId, ...payrollMemberWhere(filters) },
    orderBy: [{ org_membership_id: 'asc' }, { effective_from: 'asc' }],
    include: PAYROLL_MEMBER_INCLUDE,
  });
  const ceiling = Number(rules.esi_gross_ceiling) || 0;
  let lastMember = null;
  let pfSince = null;
  let esiSince = null;
  for (const row of rows) {
    if (row.org_membership_id !== lastMember) { lastMember = row.org_membership_id; pfSince = null; esiSince = null; }
    const ctc = Number(row.ctc) || 0;
    row.pf_applies = Boolean(rules.pf_enabled && (row.pf_enrolled || rules.pf_for_all));
    row.esi_applies = Boolean(rules.esi_enabled && ctc > 0 && (ceiling <= 0 || ctc <= ceiling));
    pfSince = row.pf_applies ? (pfSince || dayOf(row.effective_from)) : null;
    esiSince = row.esi_applies ? (esiSince || dayOf(row.effective_from)) : null;
    row.pf_from = pfSince;
    row.esi_from = esiSince;
  }
  const day = dayOf(as_on || new Date());
  const held = new Map();
  for (const row of rows) if (dayOf(row.effective_from) <= day) held.set(row.org_membership_id, row); // ascending: the last one wins
  for (const row of rows) row.is_current = held.get(row.org_membership_id) === row;
  let out = as_on ? [...held.values()] : rows;
  out = out.filter((row) => {
    if (pf && row.pf_applies !== (pf === 'enrolled')) return false;
    if (esi && row.esi_applies !== (esi === 'enrolled')) return false;
    if (from && dayOf(row.effective_from) < dayOf(from)) return false;
    if (to && dayOf(row.effective_from) > dayOf(to)) return false;
    return true;
  });
  return out.sort((a, b) => String(a.org_membership_id).localeCompare(String(b.org_membership_id)) || new Date(b.effective_from) - new Date(a.effective_from));
}

/**
 * Current employees (not contractors, not exited) with no salary structure in force today - payroll skips them. Someone whose only structure
 * starts later is listed too, with that date. Follows the same person / department / team filters as the structures list.
 */
async function missingSalaryStructures(orgId, filters = {}, now = new Date()) {
  const { membershipFilterWhere } = require('../calculations/engines/salary.engine');
  if (filters.employment_status === 'terminated') return []; // the list is about current employees only
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const people = await prisma.orgMembership.findMany({
    where: {
      org_id: orgId,
      NOT: { worker_type: 'contractor' },
      employment_status: filters.employment_status || { not: 'terminated' },
      OR: [{ left_at: null }, { left_at: { gte: today } }],
      ...membershipFilterWhere(filters),
    },
    select: {
      ...PAYROLL_MEMBER_INCLUDE.org_membership.select,
      joined_at: true,
      salary_structures: { select: { effective_from: true }, orderBy: { effective_from: 'asc' } },
    },
  });
  return people
    .filter((m) => !m.salary_structures.some((s) => s.effective_from <= today))
    .map(({ salary_structures: structures, ...m }) => ({ ...m, upcoming_from: structures.length ? structures[0].effective_from.toISOString().slice(0, 10) : null }))
    .sort((a, b) => String(a.person?.name || '').localeCompare(String(b.person?.name || '')));
}

async function listMySalaryStructures(orgId, orgMembershipId) {
  return prisma.salaryStructure.findMany({
    where: { org_id: orgId, org_membership_id: orgMembershipId },
    orderBy: { effective_from: 'desc' },
  });
}

async function createRun(orgId, { period_month, period_year }) {
  const existing = await prisma.payrollRun.findUnique({
    where: { org_id_period_month_period_year: { org_id: orgId, period_month, period_year } },
  });
  if (existing) return { error: 'run_exists', run: existing };

  const run = await prisma.payrollRun.create({ data: { org_id: orgId, period_month, period_year } });
  return { run };
}

async function listRuns(orgId, { status }) {
  return prisma.payrollRun.findMany({
    where: { org_id: orgId, ...(status ? { status } : {}) },
    orderBy: [{ period_year: 'desc' }, { period_month: 'desc' }],
  });
}

// One employee's salary for the period. The SOURCE depends on the person's pay basis
// (OrgMembership.pay_basis, set by an admin):
//   timesheet (default) - APPROVED TIMESHEET HOURS, never attendance (rules below);
//   attendance          - the attendance MARKING: every company working day counts the
//                         shift when marked present / wfh, half the shift when half_day,
//                         nothing when absent. Approved leave pays / doesn't pay per its type
//                         (leave and attendance never double count), and a past working day
//                         with no marking and no leave is "unmarked" - unpaid, listed in
//                         `unmarked_days` and blocking the salary lock until an admin marks it.
//                         Days before joined_at and after left_at are outside employment:
//                         unpaid (the month's rate still covers them), but not unmarked.
//                         Project timesheets only feed client billing; overtime is
//                         ticket based (phase 3), so the timesheet never creates OT here.
// The rules below are described for the timesheet basis; both share the deficit logic.
//
// - Expected hours: each company working day (the employee's company calendar:
//   Mon–Fri less its holidays, plus any weekend it marks as a working day) ×
//   the daily shift hours. Weekends / company holidays are paid non-working
//   days — already inside the monthly ctc.
// - hourly_rate = ctc / expected hours of the month.
// - A working day is paid for its approved hours up to the shift (a paid
//   leave day counts as the full shift). Anything short is a deficit, deducted
//   at the hourly rate. Pending and rejected hours are never paid.
// - Hours beyond the day's expected hours (incl. any hours on a weekend /
//   company holiday) are overtime, paid ONLY when the day's overtime is
//   approved (TimesheetDayOvertime), at the hourly rate × OT_MULTIPLIER.
//   comp_off overtime earns time off, not pay.
// - Projection: the same with pending hours / pending OT counted as if
//   approved — `projected_net`; `pending_amount` = projected_net − net.
// - `asOf` (optional) = the live "salary incurred so far" mode used by Live
//   Analytics: working days after it are `upcoming_days`, never a deficit, and
//   `earned_to_date` is what the days up to it have earned.
const OT_MULTIPLIER = 1;

// A day's share of the shift for an attendance marking (anything else pays nothing).
const ATTENDANCE_DAY_SHARE = { present: 1, wfh: 1, half_day: 0.5 };

// The calendar day of a timestamp, at UTC midnight, so a join time later that
// day still counts as employed on the joining date.
function calendarDay(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function isEmployedOn(day, joinedAt, leftAt) {
  const joined = calendarDay(joinedAt);
  const left = calendarDay(leftAt);
  if (joined && day < joined) return false;
  if (left && day > left) return false;
  return true;
}

// 'attendance' only when an admin chose it; everyone else keeps the timesheet basis.
// Salary is paid from attendance for everyone (timesheets no longer feed pay).
// Provident Fund (EPF), for an employee who chose to enrol: 12% of the PF wage from the employee (taken from net pay) and 12% from
// the employer (shown, not taken from the employee). PF wage = the Basic of the salary structure (the whole CTC when it has no
// Basic line), reduced in the same proportion as the month's loss of pay, capped at the statutory 15,000 a month.
const PF_RATE = 0.12;
const PF_WAGE_CEILING = 15000;
// `rules` = the company's salary template (payroll > Salary template): PF can be switched off, and its rates and ceiling are the company's own.
function pfContribution({ enrolled, components, ctc, lossOfPay = 0, rules = null }) {
  if (rules && !rules.pf_enabled) return null;
  if (!enrolled && !(rules && rules.pf_for_all)) return null;
  const r2 = (n) => Math.round(n * 100) / 100;
  const employeeRate = rules ? Number(rules.pf_employee_rate) / 100 : PF_RATE;
  const employerRate = rules ? Number(rules.pf_employer_rate) / 100 : PF_RATE;
  const ceiling = rules ? Number(rules.pf_wage_ceiling) : PF_WAGE_CEILING;
  const monthly = Number(ctc) || 0;
  const basicKey = Object.keys(components || {}).find((k) => /^basic(\s*(pay|salary))?$/i.test(String(k).trim()));
  const basic = basicKey ? Math.max(Number(components[basicKey]) || 0, 0) : monthly;
  const earnedShare = monthly > 0 ? Math.min(Math.max((monthly - Number(lossOfPay || 0)) / monthly, 0), 1) : 0;
  const earnedBasic = r2(basic * earnedShare);
  const wage = r2(ceiling > 0 ? Math.min(earnedBasic, ceiling) : earnedBasic);
  const employee = Math.round(wage * employeeRate);
  const employer = Math.round(wage * employerRate);
  return { enrolled: true, basis: basicKey ? 'basic' : 'ctc', basic, earned_basic: earnedBasic, wage, ceiling, rate: employeeRate, employer_rate: employerRate, employee, employer };
}

// ESIC (Employee State Insurance), when the company switched it on: an employee whose monthly gross is at or below the ceiling pays the employee
// rate of the earned Basic (taken from net pay); the employer rate is the company's cost (shown, not taken from the employee).
function esiContribution({ components, ctc, lossOfPay = 0, rules = null }) {
  if (!rules || !rules.esi_enabled) return null;
  const monthly = Number(ctc) || 0;
  const ceiling = Number(rules.esi_gross_ceiling) || 0;
  if (monthly <= 0 || (ceiling > 0 && monthly > ceiling)) return null;
  const r2 = (n) => Math.round(n * 100) / 100;
  const basicKey = Object.keys(components || {}).find((k) => /^basic(\s*(pay|salary))?$/i.test(String(k).trim()));
  const basic = basicKey ? Math.max(Number(components[basicKey]) || 0, 0) : monthly;
  const earnedShare = Math.min(Math.max((monthly - Number(lossOfPay || 0)) / monthly, 0), 1);
  const wage = r2(basic * earnedShare);
  const employeeRate = Number(rules.esi_employee_rate) / 100;
  const employerRate = Number(rules.esi_employer_rate) / 100;
  // ESIC rounds each share up to the next rupee
  const employee = Math.ceil(r2(wage * employeeRate));
  const employer = Math.ceil(r2(wage * employerRate));
  return { enrolled: true, basis: basicKey ? 'basic' : 'ctc', basic, wage, ceiling, rate: employeeRate, employer_rate: employerRate, employee, employer };
}

function payBasisOf() {
  return 'attendance';
}

function computeBreakdown({ period_start, period_end, days_in_month, ctc, hoursByDate = new Map(), overtimeByDate = new Map(), leaveRanges = [], holidaySet = new Set(), workingSet = new Set(), shiftHours = 9, attendanceByDate = new Map(), asOf = null, payBasis = 'timesheet', ticketsByDate = new Map(), joinedAt = null, leftAt = null }) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const attendanceMode = payBasis === 'attendance';
  let half_days = 0;
  let absent_days = 0;
  let unmarked_days = 0;
  let weekend_days = 0;
  let holiday_days = 0;
  let working_days = 0;
  let upcoming_days = 0;
  let paid_leave_days = 0;
  let unpaid_leave_days = 0;
  let paid_leave_hours = 0;
  let unpaid_leave_hours = 0;
  let present_days = 0;
  let expected_hours = 0;
  let paid_hours = 0; // approved normal hours + paid leave, on past working days
  let paid_hours_to_date = 0;
  let deficit_hours = 0;
  let projected_deficit_hours = 0;
  let approved_hours = 0;
  let pending_hours = 0;
  let ot_approved_hours = 0;
  let ot_pending_hours = 0;
  let ot_rejected_hours = 0;
  let comp_off_days = 0;

  for (let d = 1; d <= days_in_month; d += 1) {
    const day = new Date(Date.UTC(period_start.getUTCFullYear(), period_start.getUTCMonth(), d));
    const key = ymd(day);
    const dow = day.getUTCDay();
    const isWorking = workingSet.has(key) || (dow !== 0 && dow !== 6 && !holidaySet.has(key));
    if (!isWorking) {
      if (dow === 0 || dow === 6) weekend_days += 1;
      else holiday_days += 1;
    } else working_days += 1;
    const expected = isWorking ? shiftHours : 0;
    expected_hours += expected;

    // Before joining and after leaving the person was not employed. Those days
    // stay in the month's expected hours, so pay is prorated, but attendance
    // is not required and the salary lock does not call them unmarked.
    if (isWorking && !isEmployedOn(day, joinedAt, leftAt)) {
      if (asOf && day > asOf) upcoming_days += 1;
      else {
        deficit_hours += expected;
        projected_deficit_hours += expected;
      }
      continue;
    }

    const att = attendanceByDate.get(key);
    if (att && (att.status === 'present' || att.status === 'wfh' || att.status === 'half_day')) present_days += 1;

    let logged = hoursByDate.get(key) || { approved: 0, pending: 0 };
    // Attendance basis: the day's hours are what the marking says, not what was logged on projects.
    if (attendanceMode) logged = { approved: isWorking ? expected * (att ? ATTENDANCE_DAY_SHARE[att.status] || 0 : 0) : 0, pending: 0 };
    approved_hours += logged.approved;
    pending_hours += logged.pending;
    const ot = overtimeByDate.get(key) || null;
    const otApprovedExcess = Math.max(0, logged.approved - expected);
    const otProjectedExcess = Math.max(0, logged.approved + logged.pending - expected);
    const otStatus = ot?.status || (otProjectedExcess > 0 ? 'pending' : null);
    if (otStatus === 'approved') ot_approved_hours += Math.min(Number(ot.hours), otApprovedExcess);
    if (otStatus === 'approved' || otStatus === 'pending') ot_pending_hours += Math.max(0, otProjectedExcess - (otStatus === 'approved' ? Math.min(Number(ot.hours), otApprovedExcess) : 0));
    if (otStatus === 'rejected') ot_rejected_hours += otProjectedExcess;
    if (otStatus === 'comp_off') comp_off_days += 1;
    // Attendance basis: overtime is what the manager approved on tickets (never timesheet hours).
    if (attendanceMode) {
      const t = ticketsByDate.get(key);
      if (t) {
        ot_approved_hours += t.approved;
        ot_pending_hours += t.pending;
        ot_rejected_hours += t.rejected;
      }
    }

    if (!isWorking) continue;
    if (asOf && day > asOf) {
      upcoming_days += 1;
      continue;
    }
    // Approved leave only (callers pass nothing else). A full day = the shift, a
    // half day = half of it; paid leave hours are paid, unpaid never are, and
    // worked hours fill only what the leave leaves free (working + leave <=
    // the day), so leave and timesheet hours are never counted twice.
    const dayLeave = leaveHoursForDay(leaveRanges.filter((r) => day >= r.from_date && day <= r.to_date), expected);
    const workCap = expected - dayLeave.total;
    if (attendanceMode) {
      if (!att && dayLeave.total < expected - 1e-9) unmarked_days += 1;
      else if (att && att.status === 'absent') absent_days += 1;
      else if (att && att.status === 'half_day') half_days += 1;
    }
    const paid = dayLeave.paid + Math.min(logged.approved, workCap);
    const projected = dayLeave.paid + Math.min(logged.approved + logged.pending, workCap);
    if (expected > 0) {
      paid_leave_days += dayLeave.paid / expected;
      unpaid_leave_days += dayLeave.unpaid / expected;
    }
    paid_leave_hours += dayLeave.paid;
    unpaid_leave_hours += dayLeave.unpaid;
    paid_hours += paid;
    paid_hours_to_date += paid;
    deficit_hours += expected - paid;
    projected_deficit_hours += expected - projected;
  }

  const hourly_rate = expected_hours > 0 ? Number(ctc) / expected_hours : 0;
  const per_day_pay = working_days > 0 ? Number(ctc) / working_days : 0;
  const ot_amount = r2(ot_approved_hours * hourly_rate * OT_MULTIPLIER);
  const projected_ot_amount = r2((ot_approved_hours + ot_pending_hours) * hourly_rate * OT_MULTIPLIER);
  const deductions = r2(hourly_rate * deficit_hours);
  const gross = r2(Number(ctc) + ot_amount);
  const net = r2(gross - deductions);
  const projected_net = r2(Number(ctc) + projected_ot_amount - hourly_rate * projected_deficit_hours);
  const earned_to_date = r2(hourly_rate * paid_hours_to_date + ot_amount);
  // Day-based view of the same deficit, for the existing screens.
  const lop_days = shiftHours > 0 ? r2(deficit_hours / shiftHours) : 0;

  return {
    breakdown: {
      source: attendanceMode ? 'attendance' : 'approved_timesheets',
      pay_basis: attendanceMode ? 'attendance' : 'timesheet',
      half_days,
      absent_days,
      unmarked_days,
      period_start: ymd(period_start),
      period_end: ymd(period_end),
      days_in_month,
      working_days,
      weekend_days,
      holiday_days,
      upcoming_days,
      shift_hours: shiftHours,
      expected_hours: r2(expected_hours),
      approved_hours: r2(approved_hours),
      pending_hours: r2(pending_hours),
      paid_hours: r2(paid_hours),
      deficit_hours: r2(deficit_hours),
      paid_leave_days: r2(paid_leave_days),
      unpaid_leave_days: r2(unpaid_leave_days),
      paid_leave_hours: r2(paid_leave_hours),
      unpaid_leave_hours: r2(unpaid_leave_hours),
      // Presence only (check-in / check-out) — shown, never paid from.
      present_days,
      lop_days,
      paid_days: r2(working_days - upcoming_days - lop_days),
      hourly_rate: r2(hourly_rate),
      per_day_pay: r2(per_day_pay),
      ot_approved_hours: r2(ot_approved_hours),
      ot_pending_hours: r2(ot_pending_hours),
      ot_rejected_hours: r2(ot_rejected_hours),
      ot_multiplier: OT_MULTIPLIER,
      ot_amount,
      comp_off_days,
      earned_to_date,
      projected_net,
      pending_amount: r2(projected_net - net),
      as_of: asOf ? ymd(asOf) : null,
    },
    gross,
    deductions,
    net,
  };
}

// Processing freezes the run into payslips. The figures come from the ONE
// timesheet-based salary calculation (calculations/engines/salary.engine):
// if the month's salary calculation has been LOCKED (Live Analytics → Salary
// → Lock), its locked version is used as-is, so the payslips match exactly
// what was reviewed and finalized; otherwise the month is computed now.
// The month's salary lines as a run pays them: the locked version when the month's salary is locked
// (an employee locked on their own keeps their locked figures), otherwise computed now.
async function runLines(orgId, run) {
  // Lazy: salary.engine itself builds on computeBreakdown from this module.
  const salaryEngine = require('../calculations/engines/salary.engine');
  const calculations = require('../calculations/calculations.service');
  const period = { period_month: run.period_month, period_year: run.period_year };

  const locked = await calculations.lockedVersion(orgId, 'salary', 'org', period);
  const result = locked ? locked.snapshot : await salaryEngine.computeSalary(orgId, period);
  // Employees locked one by one (Live Analytics → Salary → Lock) are paid
  // exactly their locked figures; the rest of the month is computed now.
  const individual = locked ? new Map() : await calculations.lockedRecords(orgId, 'salary_employee', period);
  const lines = result.lines.map((line) => {
    const own = individual.get(line.org_membership_id);
    const lockedLine = own?.snapshot?.lines?.find((l) => l.org_membership_id === line.org_membership_id);
    return lockedLine ? { ...lockedLine, calculation_version: own.version } : line;
  });

  // Contractors are paid through their vendor (Finance → vendor invoices),
  // never through payroll — the engine lists them as skipped.
  const skipped = (result.skipped || []).map(({ org_membership_id, reason }) => ({ org_membership_id, reason }));
  const rows = lines.map((line) => ({
    org_membership_id: line.org_membership_id,
    gross: line.gross,
    deductions: line.deductions,
    net: line.net,
    breakdown: { ...line.breakdown, ...(locked ? { calculation_version: locked.version } : line.calculation_version ? { calculation_version: line.calculation_version } : {}) },
  }));
  return { rows, skipped, locked };
}

async function processRun(orgId, runId, adminUserId) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, org_id: orgId } });
  if (!run) return { error: 'not_found' };
  if (run.status !== 'draft') return { error: 'already_processed' };

  const { rows, skipped, locked } = await runLines(orgId, run);
  const payslipRows = rows.map((row) => ({ org_id: orgId, payroll_run_id: run.id, ...row }));

  const updated = await prisma.$transaction(async (tx) => {
    if (payslipRows.length) await tx.payslip.createMany({ data: payslipRows });
    return tx.payrollRun.update({
      where: { id: run.id },
      data: { status: 'processed', run_at: new Date(), processed_by: adminUserId, skipped },
    });
  });

  return { run: updated, payslips_generated: payslipRows.length, skipped, from_locked_version: locked ? locked.version : null };
}

// Order-independent text of a JSON value (Postgres jsonb does not keep key order).
const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
};
const withoutRevisions = (breakdown) => {
  const rest = { ...(breakdown || {}) };
  delete rest.revisions;
  return canonical(rest);
};
const sameMoney = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

// A processed run can be brought up to date after salary changed (structure, adjustments, attendance,
// leave, a re-locked salary calculation). The payslips are recomputed exactly the way processing does and
// the ones whose figures moved are updated IN PLACE (same payslip, same id), each change kept on the
// payslip as a revision (when, who, why, the previous figures). Employees who became eligible get a
// payslip. Payslips with no line any more are left untouched (never deleted). Optionally limited to
// some employees. If the month's salary is locked, the locked version is what is paid: re-lock (or
// recalculate) the salary first if the change should show up.
async function refreshRun(orgId, runId, admin, { reason, org_membership_ids } = {}) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, org_id: orgId } });
  if (!run) return { error: 'not_found' };
  if (run.status !== 'processed') return { error: 'not_processed' };

  const only = org_membership_ids?.length ? new Set(org_membership_ids) : null;
  const { rows, skipped, locked } = await runLines(orgId, run);
  const wanted = only ? rows.filter((r) => only.has(r.org_membership_id)) : rows;
  const existing = await prisma.payslip.findMany({ where: { payroll_run_id: run.id, org_id: orgId } });
  const byMember = new Map(existing.map((p) => [p.org_membership_id, p]));
  const now = new Date().toISOString();

  const updated = [];
  const added = [];
  const toUpdate = [];
  const toCreate = [];
  let unchanged = 0;
  for (const row of wanted) {
    const slip = byMember.get(row.org_membership_id);
    if (!slip) {
      toCreate.push({ org_id: orgId, payroll_run_id: run.id, ...row });
      added.push({ org_membership_id: row.org_membership_id, net: Number(row.net) });
      continue;
    }
    const amountsMoved = !sameMoney(slip.gross, row.gross) || !sameMoney(slip.deductions, row.deductions) || !sameMoney(slip.net, row.net);
    const detailsMoved = withoutRevisions(slip.breakdown) !== withoutRevisions(row.breakdown);
    if (!amountsMoved && !detailsMoved) {
      unchanged += 1;
      continue;
    }
    const previous = { gross: Number(slip.gross), deductions: Number(slip.deductions), net: Number(slip.net) };
    const revisions = [...(Array.isArray(slip.breakdown?.revisions) ? slip.breakdown.revisions : [])];
    if (amountsMoved) revisions.push({ at: now, by: admin.id, reason, previous });
    toUpdate.push({ id: slip.id, data: { gross: row.gross, deductions: row.deductions, net: row.net, breakdown: { ...row.breakdown, ...(revisions.length ? { revisions } : {}) } } });
    if (amountsMoved) updated.push({ org_membership_id: row.org_membership_id, previous_net: previous.net, net: Number(row.net) });
  }
  const calcIds = new Set(rows.map((r) => r.org_membership_id));
  const not_recalculated = existing.filter((p) => (!only || only.has(p.org_membership_id)) && !calcIds.has(p.org_membership_id)).length;

  await prisma.$transaction(async (tx) => {
    for (const u of toUpdate) await tx.payslip.update({ where: { id: u.id }, data: u.data });
    if (toCreate.length) await tx.payslip.createMany({ data: toCreate });
    if (!only) await tx.payrollRun.update({ where: { id: run.id }, data: { skipped } });
  });

  // Salary already marked paid for an amount that no longer matches the payslip.
  const movedIds = updated.map((u) => u.org_membership_id);
  const payments = movedIds.length
    ? await prisma.salaryPayment.findMany({ where: { org_id: orgId, period_month: run.period_month, period_year: run.period_year, org_membership_id: { in: movedIds } } })
    : [];
  const names = new Map((await prisma.orgMembership.findMany({ where: { id: { in: [...updated, ...added].map((x) => x.org_membership_id) } }, select: { id: true, person: { select: { name: true } } } })).map((m) => [m.id, m.person?.name || null]));
  const named = (list) => list.map((x) => ({ ...x, employee: names.get(x.org_membership_id) || null }));
  const paid_mismatch = payments
    .map((p) => ({ org_membership_id: p.org_membership_id, amount_paid: Number(p.amount_paid), net: updated.find((u) => u.org_membership_id === p.org_membership_id)?.net }))
    .filter((p) => !sameMoney(p.amount_paid, p.net));

  const summary = {
    period: `${run.period_year}-${String(run.period_month).padStart(2, '0')}`,
    source: locked ? 'locked' : 'live',
    locked_version: locked ? locked.version : null,
    limited_to: only ? [...only] : null,
    updated: named(updated),
    added: named(added),
    unchanged,
    not_recalculated,
  };
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: admin.id, action: 'payroll_run_refresh', entity_type: 'payroll_run', entity_id: run.id, reason, snapshot: summary } });
  return { ...summary, run_id: run.id, details_refreshed: toUpdate.length - updated.length, paid_mismatch: named(paid_mismatch) };
}

async function listRunPayslips(orgId, runId, filters = {}) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, org_id: orgId } });
  if (!run) return { error: 'not_found' };

  const data = await prisma.payslip.findMany({
    where: { payroll_run_id: runId, org_id: orgId, ...payrollMemberWhere(filters) },
    orderBy: { generated_at: 'asc' },
    include: PAYROLL_MEMBER_INCLUDE,
  });
  return { data };
}

// Payroll → Attendance salary: the month's attendance-based salary per
// employee (the same calculation a run processes), honouring the filters.
// A locked month shows its locked figures.
async function attendanceSalary(orgId, query) {
  const live = require('../calculations/live.service');
  return live.salaryLive(orgId, query);
}

// What each employee would be paid under each basis for a month, side by side, so an admin
// can check the attendance basis (unmarked days, absences) BEFORE switching anyone.
async function payBasisComparison(orgId, query) {
  const salaryEngine = require('../calculations/engines/salary.engine');
  return salaryEngine.comparePayBases(orgId, query);
}

// Admin: set the pay basis of some people (ids) and / or everyone in the IT department.
// Audited with the reason; locked months keep their locked figures, only live / future
// calculations follow the new basis.
async function setPayBasis(orgId, adminUserId, { pay_basis, org_membership_ids = [], it_department = false, reason }) {
  const where = { org_id: orgId, worker_type: { not: 'contractor' }, OR: [] };
  if (org_membership_ids.length) where.OR.push({ id: { in: org_membership_ids } });
  if (it_department) where.OR.push({ person: { department: { name: { equals: 'IT', mode: 'insensitive' } } } }, { department: { name: { equals: 'IT', mode: 'insensitive' } } });
  if (!where.OR.length) return { error: 'nobody_selected' };
  const people = await prisma.orgMembership.findMany({ where, select: { id: true, pay_basis: true, person: { select: { name: true } } } });
  const changing = people.filter((p) => (p.pay_basis === 'attendance' ? 'attendance' : 'timesheet') !== pay_basis);
  if (changing.length) await prisma.orgMembership.updateMany({ where: { id: { in: changing.map((p) => p.id) } }, data: { pay_basis } });
  await prisma.auditLog.create({
    data: {
      org_id: orgId,
      actor_id: adminUserId,
      action: 'pay_basis_set',
      entity_type: 'org_membership',
      entity_id: changing[0]?.id || people[0]?.id || orgId,
      reason,
      snapshot: { pay_basis, changed: changing.map((p) => ({ id: p.id, name: p.person?.name, from: p.pay_basis || 'timesheet' })), considered: people.length },
    },
  });
  return { pay_basis, changed: changing.length, considered: people.length };
}

async function listMyPayslips(orgId, orgMembershipId, { page, limit }) {
  const where = { org_id: orgId, org_membership_id: orgMembershipId };
  const [data, total] = await Promise.all([
    prisma.payslip.findMany({
      where,
      orderBy: { generated_at: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { payroll_run: { select: { id: true, period_month: true, period_year: true } } },
    }),
    prisma.payslip.count({ where }),
  ]);
  return { data, pagination: { page, limit, total } };
}

// The payslip's printable detail: who the employee is and where the money goes, the month's
// leaves taken and balances as of now, the salary structure breakup, and the adjustments itemized.
// Built on read from the employee's own records, so a payslip never needs re-processing for it.
// Basic first, then HRA, then everything else in the order stored.
const componentRank = (name) => { const i = ['basic', 'hra'].indexOf(String(name).toLowerCase()); return i === -1 ? 9 : i; };
const SLIP_LEAVES = [['CL', 'Casual'], ['SL', 'Sick'], ['EL', 'Earned'], ['CO', 'Compensatory Off']];

async function payslipDetail(orgId, payslip) {
  const leaveService = require('../leave/leave.service');
  const salaryAdjustments = require('./salaryAdjustments.service');
  const { period_start, period_end } = periodBounds(payslip.payroll_run.period_month, payslip.payroll_run.period_year);
  const member = await prisma.orgMembership.findFirst({
    where: { id: payslip.org_membership_id, org_id: orgId },
    select: {
      employee_code: true,
      aadhaar_number: true,
      pan_number: true,
      bank_account_number: true,
      bank_ifsc: true,
      person: { select: { name: true } },
      department: { select: { name: true } },
      team: { select: { name: true } },
      designation: { select: { name: true } },
    },
  });
  const [structure, adjustments, balances, taken] = await Promise.all([
    prisma.salaryStructure.findFirst({ where: { org_id: orgId, org_membership_id: payslip.org_membership_id, effective_from: { lte: period_end } }, orderBy: { effective_from: 'desc' } }),
    salaryAdjustments.list(orgId, { period_month: payslip.payroll_run.period_month, period_year: payslip.payroll_run.period_year, org_membership_id: payslip.org_membership_id }),
    leaveService.listMyBalances(orgId, payslip.org_membership_id, new Date().getUTCFullYear()),
    leaveService.leaveTakenInRange(orgId, payslip.org_membership_id, period_start, period_end),
  ]);
  const leaves = SLIP_LEAVES.map(([code, label]) => {
    const row = balances.find((b) => b.code === code);
    return { code, label, taken: row ? taken.get(row.leave_type_id) || 0 : 0, balance: row ? (row.remaining === null ? null : row.remaining) : null };
  });
  const items = adjustments.map((a) => ({ id: a.id, label: a.label, note: a.note, amount: a.amount, sign: a.sign }));
  const round = (n) => Math.round(n * 100) / 100;
  // Gross = monthly pay + approved overtime. Show them apart, so the overtime is never hidden inside the gross figure.
  const b = payslip.breakdown || {};
  const overtimeAmount = round(Number(b.ot_amount || 0));
  const earnings = {
    base_pay: round(Number(payslip.gross) - overtimeAmount),
    overtime: {
      approved_hours: Number(b.ot_approved_hours || 0),
      pending_hours: Number(b.ot_pending_hours || 0),
      hourly_rate: b.hourly_rate == null ? null : Number(b.hourly_rate),
      multiplier: b.ot_multiplier == null ? null : Number(b.ot_multiplier),
      amount: overtimeAmount,
    },
  };
  const additionsTotal = round(items.filter((i) => i.sign > 0).reduce((s, i) => s + i.amount, 0));
  const deductionsTotal = round(items.filter((i) => i.sign < 0).reduce((s, i) => s + i.amount, 0));
  // The net was frozen when the run was processed. When adjustments changed afterwards the slip no longer adds up: say so.
  // Provident Fund of the month (frozen in the payslip when the employee is enrolled): the employee's share is taken from net pay.
  const pf = b.pf && b.pf.enrolled ? { wage: Number(b.pf.wage || 0), rate: Number(b.pf.rate || 0), employee: round(Number(b.pf.employee || 0)), employer: round(Number(b.pf.employer || 0)), ceiling: Number(b.pf.ceiling || 0), basis: b.pf.basis || 'basic' } : null;
  // ESIC of the month (frozen in the payslip when the company has it switched on and the employee is within the ceiling): the employee's share is taken from net pay.
  const esi = b.esi && b.esi.enrolled ? { wage: Number(b.esi.wage || 0), rate: Number(b.esi.rate || 0), employee: round(Number(b.esi.employee || 0)), employer: round(Number(b.esi.employer || 0)), basis: b.esi.basis || 'basic' } : null;
  const expectedNet = round(Number(payslip.gross) - Number(payslip.deductions) - (pf ? pf.employee : 0) - (esi ? esi.employee : 0) + additionsTotal - deductionsTotal);
  return {
    employee: member && {
      employee_code: member.employee_code || null,
      name: member.person?.name || null,
      department: member.department?.name || null,
      team: member.team?.name || null,
      designation: member.designation?.name || null,
      aadhaar_number: member.aadhaar_number || null,
      pan_number: member.pan_number || null,
      bank_account_number: member.bank_account_number || null,
      bank_ifsc: member.bank_ifsc || null,
    },
    leaves,
    pf,
    esi,
    salary: structure && { pf_enrolled: Boolean(structure.pf_enrolled), monthly_ctc: Number(structure.ctc), components: Object.entries(structure.components || {}).map(([name, amount]) => ({ name, amount: Number(amount) })).sort((x, y) => componentRank(x.name) - componentRank(y.name)) },
    earnings,
    additions: items.filter((i) => i.sign > 0),
    other_deductions: items.filter((i) => i.sign < 0),
    totals: {
      gross: Number(payslip.gross),
      loss_of_pay: Number(payslip.deductions),
      pf_employee: pf ? pf.employee : 0,
      esi_employee: esi ? esi.employee : 0,
      additions: additionsTotal,
      adjustment_deductions: deductionsTotal,
      net_paid: Number(payslip.net),
      expected_net: expectedNet,
    },
    // true when the adjustments were changed after the payslip was processed: update the payroll run to bring the net in line
    needs_refresh: Math.abs(expectedNet - Number(payslip.net)) > 0.01,
  };
}

// An employee reads only their own payslip (another's reads as not found); an admin reads any in the org.
async function getPayslip(orgId, payslipId, { orgMembershipId, isAdmin }) {
  const payslip = await prisma.payslip.findFirst({
    where: { id: payslipId, org_id: orgId },
    include: { payroll_run: { select: { id: true, period_month: true, period_year: true } } },
  });
  if (!payslip) return { error: 'not_found' };
  if (!isAdmin && payslip.org_membership_id !== orgMembershipId) return { error: 'not_found' };
  return { payslip: { ...payslip, detail: await payslipDetail(orgId, payslip) } };
}

module.exports = {
  pfContribution,
  esiContribution,
  runLines,
  deleteSalaryStructure,
  createSalaryStructure,
  updateSalaryStructure,
  listSalaryStructures,
  missingSalaryStructures,
  listMySalaryStructures,
  createRun,
  listRuns,
  processRun,
  refreshRun,
  listRunPayslips,
  attendanceSalary,
  payBasisOf,
  setPayBasis,
  payBasisComparison,
  listMyPayslips,
  getPayslip,
  // exported for tests only
  computeBreakdown,
  periodBounds,
};
