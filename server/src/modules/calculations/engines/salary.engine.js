// Timesheet-based salary — the ONE salary calculation. Payroll runs, Live
// Analytics → Salary and Resource Revenue all read it, so a month's salary
// can't come out differently in two places.
//
// Per employee, for one calendar month:
//   expected hours = company working days (the employee's ONE company
//                    calendar — calendars.service.pickCalendarId with no
//                    project) × daily shift hours
//   hourly rate    = monthly ctc (SalaryStructure in force at month end) / expected hours
//   paid           = APPROVED timesheet hours up to the shift per day (+ paid leave)
//   overtime       = approved OT only (TimesheetDayOvertime), at the hourly rate
//   net            = ctc − hourly rate × deficit hours + OT amount
// Check-in / check-out never feeds pay. Pending hours / OT only show as
// projected_net. See payroll.service.computeBreakdown for the day rules.
// See payroll.service.computeBreakdown for the day-by-day rules. Contractors
// are never on payroll (paid through their vendor — see vendorPayment.engine).

const prisma = require('../../../config/db');
const salaryAdjustments = require('../../payroll/salaryAdjustments.service');
const { computeBreakdown, payBasisOf, pfContribution, esiContribution } = require('../../payroll/payroll.service');
const salaryTemplate = require('../../payroll/salaryTemplate.service');
const { pickCalendarId } = require('../../calendars/calendars.service');
const { round2, ymd, monthBounds } = require('../period');
const { shiftHours } = require('../../timesheets/workHours.service');
const { teamOn } = require('../../../lib/allocations');

// Employee / Department / Team filters, combinable. Department matches the
// org membership's department or (legacy) the person's own. With a `period`
// ({ start, end }) the team filter is historical — anyone ON that team at any
// point in the period (TeamMembershipPeriod) — so a past month's team view
// never follows people who moved teams later; without one it's the current team.
function membershipFilterWhere({ org_membership_id, department_id, team_id } = {}, period = null) {
  const and = [];
  if (org_membership_id) and.push({ id: org_membership_id });
  if (team_id && period) {
    and.push({
      OR: [
        {
          team_periods: {
            some: {
              team_id,
              AND: [{ OR: [{ start_date: null }, { start_date: { lte: period.end } }] }, { OR: [{ end_date: null }, { end_date: { gte: period.start } }] }],
            },
          },
        },
        // No team history recorded for this person yet: their current team.
        { team_id, team_periods: { none: {} } },
      ],
    });
  } else if (team_id) and.push({ team_id });
  if (department_id) and.push({ OR: [{ department_id }, { person: { department_id } }] });
  return and.length ? { AND: and } : {};
}

function isItDepartment(membership) {
  const name = membership.department?.name || membership.person?.department?.name || '';
  return name.toLowerCase() === 'it';
}

const MEMBER_SELECT = {
  id: true,
  employee_code: true,
  worker_type: true,
  pay_basis: true,
  location_id: true,
  department_id: true,
  team_id: true,
  shift: { select: { start_minutes: true, end_minutes: true } },
  joined_at: true,
  appointment_date: true,
  left_at: true,
  department: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  // The team as it was during the month (a later move doesn't relabel it).
  team_periods: { select: { team_id: true, start_date: true, end_date: true, team: { select: { name: true } } } },
  person: { select: { id: true, name: true, department: { select: { id: true, name: true } } } },
};

// Everything the month's salary needs, loaded in a handful of queries.
async function loadContext(orgId, { period_month, period_year }, filters = {}) {
  const { start, end } = monthBounds(period_month, period_year);
  const memberships = await prisma.orgMembership.findMany({
    where: {
      org_id: orgId,
      joined_at: { lte: end },
      // Someone who left earlier still appears in the month their full & final settlement is paid in.
      OR: [{ left_at: null }, { left_at: { gte: start } }, { salary_adjustments: { some: { kind: 'fnf', period_month, period_year } } }],
      ...membershipFilterWhere(filters, { start, end }),
    },
    select: MEMBER_SELECT,
    orderBy: { joined_at: 'asc' },
  });
  const ids = memberships.map((m) => m.id);
  const [structures, attendance, leaves, holidays, calendars, employeeCalendars, entries, overtime, otTickets, adjustments] = await Promise.all([
    prisma.salaryStructure.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, effective_from: { lte: end } },
      orderBy: [{ effective_from: 'desc' }, { created_at: 'desc' }],
      select: { id: true, org_membership_id: true, ctc: true, effective_from: true, components: true, pf_enrolled: true },
    }),
    prisma.attendanceRecord.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: start, lte: end } },
      select: { org_membership_id: true, date: true, status: true },
    }),
    prisma.leaveRequest.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, status: 'approved', from_date: { lte: end }, to_date: { gte: start } },
      select: { org_membership_id: true, from_date: true, to_date: true, is_half_day: true, leave_type: { select: { paid: true } } },
    }),
    prisma.calendarHoliday.findMany({ where: { calendar: { org_id: orgId }, date: { gte: start, lte: end } }, select: { calendar_id: true, date: true, is_working_day: true } }),
    prisma.calendar.findMany({ where: { org_id: orgId }, select: { id: true, name: true, location_id: true, department_id: true, is_default: true } }),
    prisma.employeeCalendar.findMany({ where: { org_membership_id: { in: ids } }, select: { org_membership_id: true, account_id: true, calendar_id: true } }),
    // Approved + pending only: rejected hours never count, not even as a projection.
    prisma.timesheetEntry.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: start, lte: end }, status: { in: ['approved', 'submitted'] } },
      select: { org_membership_id: true, date: true, hours: true, overtime_hours: true, status: true },
    }),
    prisma.timesheetDayOvertime.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: start, lte: end } },
      select: { org_membership_id: true, date: true, hours: true, status: true },
    }),
    // Overtime tickets (attendance-paid people): approved ones are paid, pending ones are the projection.
    prisma.overtimeTicket.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: start, lte: end }, status: { in: ['pending', 'manager_approved', 'approved', 'rejected'] } },
      select: { org_membership_id: true, date: true, hours: true, status: true },
    }),
    // TDS, OT adjustment, variable pay, reimbursements and other additions / deductions of the month.
    prisma.salaryAdjustment.findMany({
      where: { org_id: orgId, org_membership_id: { in: ids }, period_month, period_year },
      orderBy: { created_at: 'asc' },
      select: { id: true, org_membership_id: true, kind: true, amount: true, note: true },
    }),
  ]);

  const group = (rows, key) => {
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row[key])) map.set(row[key], []);
      map.get(row[key]).push(row);
    }
    return map;
  };
  const holidaysByCalendar = new Map();
  const workingByCalendar = new Map();
  for (const h of holidays) {
    const target = h.is_working_day ? workingByCalendar : holidaysByCalendar;
    if (!target.has(h.calendar_id)) target.set(h.calendar_id, new Set());
    target.get(h.calendar_id).add(ymd(h.date));
  }
  // Per member, per day: approved vs pending logged hours (hours + overtime_hours).
  const hoursByMember = new Map();
  for (const e of entries) {
    if (!hoursByMember.has(e.org_membership_id)) hoursByMember.set(e.org_membership_id, new Map());
    const days = hoursByMember.get(e.org_membership_id);
    const key = ymd(e.date);
    const day = days.get(key) || { approved: 0, pending: 0 };
    day[e.status === 'approved' ? 'approved' : 'pending'] += Number(e.hours) + Number(e.overtime_hours || 0);
    days.set(key, day);
  }
  const overtimeByMember = new Map();
  for (const o of overtime) {
    if (!overtimeByMember.has(o.org_membership_id)) overtimeByMember.set(o.org_membership_id, new Map());
    overtimeByMember.get(o.org_membership_id).set(ymd(o.date), { hours: Number(o.hours), status: o.status });
  }
  const ticketsByMember = new Map();
  for (const t of otTickets) {
    if (!ticketsByMember.has(t.org_membership_id)) ticketsByMember.set(t.org_membership_id, new Map());
    const days = ticketsByMember.get(t.org_membership_id);
    const key = ymd(t.date);
    const day = days.get(key) || { approved: 0, pending: 0, rejected: 0 };
    day[t.status === 'manager_approved' ? 'pending' : t.status] += Number(t.hours);
    days.set(key, day);
  }
  const latestStructure = new Map();
  for (const s of structures) if (!latestStructure.has(s.org_membership_id)) latestStructure.set(s.org_membership_id, s);
  // Every structure of the person up to the month's end, newest first (a change in the month splits the month's pay).
  const structuresByMember = group(structures, 'org_membership_id');

  return {
    period: { period_month, period_year, start, end },
    memberships,
    latestStructure,
    structuresByMember,
    attendanceByMember: group(attendance, 'org_membership_id'),
    leavesByMember: group(leaves, 'org_membership_id'),
    calendarsById: new Map(calendars.map((c) => [c.id, c])),
    calendars,
    assignmentsByMember: group(employeeCalendars, 'org_membership_id'),
    holidaysByCalendar,
    workingByCalendar,
    hoursByMember,
    overtimeByMember,
    ticketsByMember,
    adjustmentsByMember: group(adjustments, 'org_membership_id'),
    // the company's salary template: PF / ESIC on or off, their rates and ceilings
    template: await salaryTemplate.getTemplate(orgId),
  };
}

// Team on `date` from the membership's team periods; members with no period
// history yet fall back to their current team.
function teamDuring(membership, date) {
  if (!membership.team_periods?.length) return { team_id: membership.team_id || null, team: membership.team?.name || null };
  const teamId = teamOn(membership.team_periods, date);
  const period = membership.team_periods.find((p) => p.team_id === teamId);
  return { team_id: teamId, team: period?.team?.name || null };
}

// The salary structures that apply in the month, each with the days it covers: the one in force on the 1st, then every
// structure that takes effect later in the month (from its effective date). `list` is newest first, as loaded.
function structureSegments(list, start, end) {
  const first = ymd(start);
  const last = ymd(end);
  const byDate = new Map();
  for (const s of list) {
    const day = ymd(s.effective_from);
    if (day > last) continue;
    const key = day < first ? first : day;
    if (!byDate.has(key)) byDate.set(key, s); // newest first: the first seen for a date wins
  }
  const dates = [...byDate.keys()].sort();
  // Only from the structure in force on the 1st onwards (older ones were replaced before the month began).
  const fromIdx = dates.lastIndexOf(dates.filter((d) => d <= first).pop() || dates[0]);
  const used = dates.slice(Math.max(fromIdx, 0));
  return used.map((day, i) => {
    const next = used[i + 1];
    const to = next ? ymd(new Date(new Date(`${next}T00:00:00Z`).getTime() - 86400000)) : last;
    return { from: day, to, structure: byDate.get(day) };
  });
}

// Working hours of the month outside [from, to]: `all` of them, and `past` = those not after `asOf` (live mode).
function outsideHours({ start, end, from, to, holidaySet, workingSet, shift, asOf }) {
  let all = 0;
  let past = 0;
  let futureDays = 0;
  for (let d = 1; d <= end.getUTCDate(); d += 1) {
    const day = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), d));
    const key = ymd(day);
    if (key >= from && key <= to) continue;
    const dow = day.getUTCDay();
    const isWorking = workingSet.has(key) || (dow !== 0 && dow !== 6 && !holidaySet.has(key));
    if (!isWorking) continue;
    all += shift;
    if (asOf && day > asOf) futureDays += 1;
    else past += shift;
  }
  return { all, past, futureDays };
}

const SUM_FIELDS = ['half_days', 'absent_days', 'unmarked_days', 'present_days', 'approved_hours', 'pending_hours', 'paid_hours', 'paid_leave_days', 'unpaid_leave_days', 'paid_leave_hours', 'unpaid_leave_hours', 'ot_approved_hours', 'ot_pending_hours', 'ot_rejected_hours', 'ot_amount', 'comp_off_days', 'earned_to_date'];

// One month's pay from the parts of a mid-month salary change. Each part was computed as if the person were employed only
// for its days, so the other days came off as loss of pay: that share is taken out again here, leaving each part's pay for
// its own days and only the real loss of pay.
function combineSegments(parts) {
  const last = parts[parts.length - 1].part.breakdown;
  const breakdown = { ...last };
  let base = 0;
  let lop = 0;
  let ot = 0;
  let deficit = 0;
  let projected = 0;
  let upcoming = 0;
  for (const { part, outside } of parts) {
    const rate = Number(part.breakdown.hourly_rate) || 0;
    const exactRate = part.breakdown.expected_hours > 0 ? (part.gross - part.breakdown.ot_amount) / part.breakdown.expected_hours : rate;
    base += (part.gross - part.breakdown.ot_amount) - exactRate * outside.all;
    lop += part.deductions - exactRate * outside.past;
    ot += part.breakdown.ot_amount;
    deficit += part.breakdown.deficit_hours - outside.past;
    projected += part.breakdown.projected_net - exactRate * (outside.all - outside.past);
    upcoming += part.breakdown.upcoming_days - outside.futureDays;
  }
  for (const key of SUM_FIELDS) breakdown[key] = round2(parts.reduce((sum, p) => sum + Number(p.part.breakdown[key] || 0), 0));
  const gross = round2(base + ot);
  const deductions = round2(Math.max(lop, 0));
  const net = round2(gross - deductions);
  breakdown.deficit_hours = round2(deficit);
  breakdown.upcoming_days = upcoming;
  breakdown.lop_days = breakdown.shift_hours > 0 ? round2(deficit / breakdown.shift_hours) : 0;
  breakdown.paid_days = round2(breakdown.working_days - upcoming - breakdown.lop_days);
  breakdown.projected_net = round2(projected);
  breakdown.pending_amount = round2(projected - net);
  // Which salary paid which days, for the payslip and the salary screens.
  breakdown.structure_segments = parts.map(({ seg, part, outside }) => {
    const exactRate = part.breakdown.expected_hours > 0 ? (part.gross - part.breakdown.ot_amount) / part.breakdown.expected_hours : 0;
    return { salary_structure_id: seg.structure.id, from: seg.from, to: seg.to, monthly_ctc: Number(seg.structure.ctc), pay_for_days: round2((part.gross - part.breakdown.ot_amount) - exactRate * outside.all) };
  });
  return { breakdown, gross, deductions, net };
}

// One employee's line. `asOf` = live mode (see computeBreakdown).
function salaryLine(ctx, membership, asOf = null, { payBasis = payBasisOf(membership) } = {}) {
  const base = {
    org_membership_id: membership.id,
    name: membership.person.name,
    employee_code: membership.employee_code,
    worker_type: membership.worker_type,
    department_id: membership.department_id || membership.person?.department?.id || null,
    department: membership.department?.name || membership.person?.department?.name || null,
    ...teamDuring(membership, asOf || ctx.period.end),
    is_it: isItDepartment(membership),
  };
  if (membership.worker_type === 'contractor') return { ...base, skipped: 'contractor_paid_by_vendor' };
  // A month after they left: no attendance pay at all, only what was added to it (their full & final settlement).
  if (membership.left_at && ymd(membership.left_at) < ymd(ctx.period.start)) {
    const adjustments = salaryAdjustments.summarize(ctx.adjustmentsByMember.get(membership.id) || []);
    return {
      ...base, pay_basis: payBasisOf(membership), salary_structure_id: null, calendar: null, ctc: 0, gross: 0, deductions: 0, base_net: 0, adjustments,
      net: adjustments.net_effect, earned_to_date: 0, per_day: 0, projected_net: adjustments.net_effect, pending_amount: 0, ot_amount: 0,
      breakdown: { exited: true, note: 'Paid after leaving: full & final settlement only' },
    };
  }
  const structure = ctx.latestStructure.get(membership.id);
  if (!structure) return { ...base, skipped: 'no_salary_structure' };

  const calendarId = pickCalendarId({
    assignments: ctx.assignmentsByMember.get(membership.id) || [],
    membershipLocationId: membership.location_id,
    membershipDepartmentId: membership.department_id,
    calendars: ctx.calendars,
  }, null);
  const attendanceByDate = new Map((ctx.attendanceByMember.get(membership.id) || []).map((a) => [ymd(a.date), a]));
  const leaveRanges = (ctx.leavesByMember.get(membership.id) || []).map((l) => ({ from_date: l.from_date, to_date: l.to_date, is_half_day: l.is_half_day, paid: l.leave_type.paid }));
  const { start, end } = ctx.period;
  const holidaySet = ctx.holidaysByCalendar.get(calendarId) || new Set();
  const workingSet = ctx.workingByCalendar.get(calendarId) || new Set();
  const shift = shiftHours(membership.shift);
  const common = {
    period_start: start,
    period_end: end,
    days_in_month: end.getUTCDate(),
    leaveRanges,
    holidaySet,
    workingSet,
    shiftHours: shift,
    asOf,
    payBasis,
  };
  const empFrom = membership.appointment_date || membership.joined_at;
  const hoursByDate = ctx.hoursByMember.get(membership.id) || new Map();
  const overtimeByDate = ctx.overtimeByMember.get(membership.id) || new Map();
  const ticketsByDate = ctx.ticketsByMember.get(membership.id) || new Map();
  const segments = structureSegments(ctx.structuresByMember.get(membership.id) || [structure], start, end);
  let breakdown;
  let gross;
  let deductions;
  let net;
  if (segments.length === 1) {
    ({ breakdown, gross, deductions, net } = computeBreakdown({
      ...common,
      ctc: structure.ctc,
      attendanceByDate,
      hoursByDate,
      overtimeByDate,
      // Pay starts on the appointment date (the joining date when none is set).
      joinedAt: empFrom,
      leftAt: membership.left_at,
      ticketsByDate,
    }));
  } else {
    // The salary changed during the month: each structure pays its own part of the month, from its effective date
    // (never the whole month at the new figure). Each part is the month's pay worked out at that structure's CTC for the
    // days it covers, with the attendance, leave and overtime of those days only.
    ({ breakdown, gross, deductions, net } = combineSegments(segments.map((seg) => {
      const inWindow = (map) => new Map([...map].filter(([day]) => day >= seg.from && day <= seg.to));
      const from = !empFrom || ymd(empFrom) < seg.from ? new Date(`${seg.from}T00:00:00Z`) : empFrom;
      const to = membership.left_at && ymd(membership.left_at) < seg.to ? membership.left_at : new Date(`${seg.to}T00:00:00Z`);
      const part = computeBreakdown({
        ...common,
        ctc: seg.structure.ctc,
        attendanceByDate: inWindow(attendanceByDate),
        hoursByDate: inWindow(hoursByDate),
        overtimeByDate: inWindow(overtimeByDate),
        ticketsByDate: inWindow(ticketsByDate),
        joinedAt: from,
        leftAt: to,
      });
      return { seg, part, outside: outsideHours({ start, end, from: seg.from, to: seg.to, holidaySet, workingSet, shift, asOf }) };
    })));
  }
  // Month-level adjustments (TDS, OT adjustment, variable pay, reimbursements, other additions / deductions)
  // change what is payable; the structure's own figures stay as they were.
  const adjustments = salaryAdjustments.summarize(ctx.adjustmentsByMember.get(membership.id) || []);
  // Provident Fund (only for an employee who enrolled): the employee's share comes off the net pay.
  const rules = ctx.template;
  const pf = pfContribution({ enrolled: structure.pf_enrolled, components: structure.components, ctc: structure.ctc, lossOfPay: deductions, rules });
  const pfEmployee = pf ? pf.employee : 0;
  if (pf) {
    breakdown.pf = pf;
    breakdown.projected_net = round2(breakdown.projected_net - pfEmployee);
  }
  // ESIC, when the company switched it on and the employee's monthly gross is within the ceiling: the employee's share also comes off the net pay.
  const esi = esiContribution({ components: structure.components, ctc: structure.ctc, lossOfPay: deductions, rules });
  const esiEmployee = esi ? esi.employee : 0;
  if (esi) {
    breakdown.esi = esi;
    breakdown.projected_net = round2(breakdown.projected_net - esiEmployee);
  }
  return {
    ...base,
    pay_basis: payBasis,
    salary_structure_id: structure.id,
    calendar: calendarId ? ctx.calendarsById.get(calendarId)?.name || null : null,
    ctc: Number(structure.ctc),
    gross,
    deductions,
    pf_employee: pfEmployee,
    pf_employer: pf ? pf.employer : 0,
    esi_employee: esiEmployee,
    esi_employer: esi ? esi.employer : 0,
    base_net: round2(net - pfEmployee - esiEmployee),
    adjustments,
    net: round2(net - pfEmployee - esiEmployee + adjustments.net_effect),
    earned_to_date: breakdown.earned_to_date,
    per_day: breakdown.per_day_pay,
    // Actual (approved) vs projected (approved + pending) — never mixed.
    projected_net: round2(breakdown.projected_net + adjustments.net_effect),
    pending_amount: breakdown.pending_amount,
    ot_amount: breakdown.ot_amount,
    breakdown,
  };
}

// The month's attendance-based salary for every (filtered) employee.
async function computeSalary(orgId, { period_month, period_year, asOf = null, filters = {} }) {
  const ctx = await loadContext(orgId, { period_month, period_year }, filters);
  const lines = [];
  const skipped = [];
  for (const m of ctx.memberships) {
    const line = salaryLine(ctx, m, asOf);
    if (line.skipped) skipped.push({ org_membership_id: m.id, name: line.name, reason: line.skipped });
    else lines.push(line);
  }
  lines.sort((a, b) => a.name.localeCompare(b.name));
  const sum = (list, key) => round2(list.reduce((s, l) => s + Number(l[key] || 0), 0));
  const it = lines.filter((l) => l.is_it);
  const nonIt = lines.filter((l) => !l.is_it);
  return {
    period_month,
    period_year,
    as_of: asOf ? ymd(asOf) : null,
    currency: 'INR',
    lines,
    skipped,
    totals: {
      employees: lines.length,
      ctc: sum(lines, 'ctc'),
      deductions: sum(lines, 'deductions'),
      pf_employee: sum(lines, 'pf_employee'),
      pf_employer: sum(lines, 'pf_employer'),
      esi_employee: sum(lines, 'esi_employee'),
      esi_employer: sum(lines, 'esi_employer'),
      net: sum(lines, 'net'),
      earned_to_date: sum(lines, 'earned_to_date'),
      projected_net: sum(lines, 'projected_net'),
      pending_amount: sum(lines, 'pending_amount'),
      ot_amount: sum(lines, 'ot_amount'),
      it_net: sum(it, 'net'),
      non_it_net: sum(nonIt, 'net'),
      it_earned_to_date: sum(it, 'earned_to_date'),
      non_it_earned_to_date: sum(nonIt, 'earned_to_date'),
    },
  };
}

// Both bases for every employee in the month: the figures an admin compares before switching.
async function comparePayBases(orgId, { period_month, period_year, filters = {}, ...rest }) {
  const ctx = await loadContext(orgId, { period_month, period_year }, { ...rest, ...filters });
  const rows = [];
  for (const m of ctx.memberships) {
    const timesheet = salaryLine(ctx, m, null, { payBasis: 'timesheet' });
    if (timesheet.skipped) continue;
    const attendance = salaryLine(ctx, m, null, { payBasis: 'attendance' });
    const a = attendance.breakdown;
    const t = timesheet.breakdown;
    rows.push({
      org_membership_id: m.id,
      name: timesheet.name,
      employee_code: timesheet.employee_code,
      department: timesheet.department,
      is_it: timesheet.is_it,
      current_basis: payBasisOf(m),
      ctc: timesheet.ctc,
      timesheet_net: timesheet.net,
      attendance_net: attendance.net,
      difference: round2(attendance.net - timesheet.net),
      timesheet: { approved_hours: t.approved_hours, pending_hours: t.pending_hours, deficit_hours: t.deficit_hours },
      attendance: { present_days: a.present_days, half_days: a.half_days, absent_days: a.absent_days, unmarked_days: a.unmarked_days, paid_leave_days: a.paid_leave_days, unpaid_leave_days: a.unpaid_leave_days, deficit_hours: a.deficit_hours },
    });
  }
  rows.sort((x, y) => x.name.localeCompare(y.name));
  const sum = (list, key) => round2(list.reduce((s, r) => s + Number(r[key] || 0), 0));
  return {
    period_month,
    period_year,
    currency: 'INR',
    rows,
    totals: {
      employees: rows.length,
      timesheet_net: sum(rows, 'timesheet_net'),
      attendance_net: sum(rows, 'attendance_net'),
      difference: sum(rows, 'difference'),
      unmarked_days: rows.reduce((s, r) => s + r.attendance.unmarked_days, 0),
      on_attendance: rows.filter((r) => r.current_basis === 'attendance').length,
    },
  };
}

module.exports = { loadContext, salaryLine, computeSalary, comparePayBases, membershipFilterWhere, isItDepartment };
