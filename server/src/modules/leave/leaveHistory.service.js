/**
 * Leave balance history and weekend-holiday comp offs.
 *
 * - A public holiday that falls on a Saturday / Sunday shows up for admin / HR as a comp off waiting for approval, per employee
 *   on that calendar. Nothing is credited until it is approved (comp_off_grants); a rejected one gives nothing.
 * - The history of a balance: what was allotted and when (the year's allotment, every change admin / HR made, comp off credits)
 *   and every leave taken (dates, days, when it was approved), with the running balance per leave type.
 */
const prisma = require('../../config/db');
const { pickCalendarId } = require('../calendars/calendars.service');
const leave = require('./leave.service');

const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const r1 = (n) => Math.round(n * 10) / 10;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const isWeekend = (d) => [0, 6].includes(new Date(d).getUTCDay());

// Was the person employed (from joining to their last day) on this date?
const employedOn = (m, day) => ymd(m.joined_at) <= day && (!m.left_at || ymd(m.left_at) >= day);

/** Holidays on a weekend in the year, with every employee on that calendar and where their comp off stands (pending / approved / rejected). */
async function weekendHolidays(orgId, { year, org_membership_id: onlyMember = null } = {}) {
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year, 11, 31));
  const [holidays, memberships, assignments, calendars, grants] = await Promise.all([
    prisma.calendarHoliday.findMany({ where: { calendar: { org_id: orgId }, is_working_day: false, date: { gte: from, lte: to } }, select: { calendar_id: true, date: true, label: true }, orderBy: { date: 'asc' } }),
    prisma.orgMembership.findMany({
      where: { org_id: orgId, worker_type: { not: 'contractor' }, joined_at: { lte: to }, OR: [{ left_at: null }, { left_at: { gte: from } }], ...(onlyMember ? { id: onlyMember } : {}) },
      select: { id: true, joined_at: true, left_at: true, location_id: true, department_id: true, person: { select: { name: true } }, department: { select: { name: true } } },
      orderBy: { person: { name: 'asc' } },
    }),
    prisma.employeeCalendar.findMany({ where: { org_membership: { org_id: orgId } }, select: { org_membership_id: true, account_id: true, calendar_id: true } }),
    prisma.calendar.findMany({ where: { org_id: orgId }, select: { id: true, name: true, location_id: true, department_id: true, is_default: true } }),
    prisma.compOffGrant.findMany({ where: { org_id: orgId, date: { gte: from, lte: to }, ...(onlyMember ? { org_membership_id: onlyMember } : {}) } }),
  ]);
  const calendarOf = new Map(memberships.map((m) => [m.id, pickCalendarId({ assignments: assignments.filter((a) => a.org_membership_id === m.id), membershipLocationId: m.location_id, membershipDepartmentId: m.department_id, calendars })]));
  const grantOf = new Map(grants.map((g) => [`${g.org_membership_id}|${ymd(g.date)}`, g]));
  const calendarName = new Map(calendars.map((c) => [c.id, c.name]));

  const byDate = new Map();
  for (const h of holidays.filter((x) => isWeekend(x.date))) {
    const day = ymd(h.date);
    if (!byDate.has(day)) byDate.set(day, { date: day, weekday: WEEKDAY[new Date(h.date).getUTCDay()], holiday_name: h.label, calendars: new Set(), employees: [] });
    const entry = byDate.get(day);
    entry.calendars.add(calendarName.get(h.calendar_id) || 'Calendar');
    for (const m of memberships) {
      if (calendarOf.get(m.id) !== h.calendar_id || !employedOn(m, day)) continue;
      const g = grantOf.get(`${m.id}|${day}`);
      entry.employees.push({ org_membership_id: m.id, name: m.person?.name || 'Unknown', department: m.department?.name || null, status: g ? g.status : 'pending', decided_at: g ? g.decided_at : null, note: g?.note || null });
    }
  }
  const rows = [...byDate.values()]
    .map((e) => ({ ...e, calendars: [...e.calendars], counts: { pending: e.employees.filter((x) => x.status === 'pending').length, approved: e.employees.filter((x) => x.status === 'approved').length, rejected: e.employees.filter((x) => x.status === 'rejected').length } }))
    .filter((e) => e.employees.length);
  return { year, holidays: rows, totals: { holidays: rows.length, pending: rows.reduce((s, r) => s + r.counts.pending, 0), approved: rows.reduce((s, r) => s + r.counts.approved, 0) } };
}

/** Admin / HR approves (or rejects) the comp off of a weekend holiday for some or all of the employees it covers. */
async function decideCompOff(orgId, actorUserId, { date, org_membership_ids: ids = null, status, note = null }) {
  const day = ymd(date);
  const year = Number(day.slice(0, 4));
  const { holidays } = await weekendHolidays(orgId, { year });
  const holiday = holidays.find((h) => h.date === day);
  if (!holiday) return { error: 'not_weekend_holiday' };
  const covered = new Set(holiday.employees.map((e) => e.org_membership_id));
  const targets = ids && ids.length ? ids : [...covered];
  if (targets.some((id) => !covered.has(id))) return { error: 'not_covered' };
  const at = new Date();
  await prisma.$transaction(targets.map((id) => prisma.compOffGrant.upsert({
    where: { org_membership_id_date: { org_membership_id: id, date: new Date(`${day}T00:00:00Z`) } },
    create: { org_id: orgId, org_membership_id: id, date: new Date(`${day}T00:00:00Z`), holiday_name: holiday.holiday_name, status, note, decided_by: actorUserId, decided_at: at },
    update: { status, note, decided_by: actorUserId, decided_at: at },
  })));
  return { decided: targets.length, status };
}

/**
 * One employee's leave history for a year: what was allotted (and when, and by whom), comp off credits, and every leave taken,
 * with a running balance per leave type, plus the current balances.
 */
async function balanceHistory(orgId, orgMembershipId, year) {
  const member = await prisma.orgMembership.findFirst({
    where: { id: orgMembershipId, org_id: orgId },
    select: { id: true, joined_at: true, appointment_date: true, probation_end_date: true, person: { select: { name: true } }, department: { select: { name: true } } },
  });
  if (!member) return { error: 'membership_not_found' };
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year, 11, 31));
  const [balances, types, changes, requests, otCompOffs, grants] = await Promise.all([
    leave.listMyBalances(orgId, orgMembershipId, year),
    prisma.leaveType.findMany({ where: { org_id: orgId, is_applicable: true } }),
    prisma.leaveBalanceChange.findMany({ where: { org_id: orgId, org_membership_id: orgMembershipId, year }, orderBy: { created_at: 'asc' } }),
    prisma.leaveRequest.findMany({
      where: { org_id: orgId, org_membership_id: orgMembershipId, from_date: { lte: to }, to_date: { gte: from } },
      include: { leave_type: { select: { name: true } }, approver: { select: { person: { select: { name: true } } } } },
      orderBy: { from_date: 'asc' },
    }),
    prisma.timesheetDayOvertime.findMany({ where: { org_id: orgId, org_membership_id: orgMembershipId, status: 'comp_off', date: { gte: from, lte: to } }, select: { date: true }, orderBy: { date: 'asc' } }),
    prisma.compOffGrant.findMany({ where: { org_id: orgId, org_membership_id: orgMembershipId, status: 'approved', date: { gte: from, lte: to } }, orderBy: { date: 'asc' } }),
  ]);
  const changers = await prisma.user.findMany({ where: { id: { in: [...new Set(changes.map((c) => c.changed_by).filter(Boolean))] } }, select: { id: true, name: true } });
  const changerName = new Map(changers.map((u) => [u.id, u.name]));
  const countDays = await leave.leaveDayCounter(orgId, orgMembershipId, from, to);
  const typeById = new Map(types.map((t) => [t.id, t]));
  const compOffType = types.find((t) => leave.isCompOff(t));

  const startOfYear = ymd(member.joined_at) > ymd(from) ? ymd(member.joined_at) : ymd(from);
  const entries = [];
  for (const b of balances) {
    if (b.unlimited) continue;
    const t = typeById.get(b.leave_type_id);
    const typeChanges = changes.filter((c) => c.leave_type_id === b.leave_type_id);
    // The allotment as it stood before any change by hand: the first change's "previous" (or the rule when that was blank).
    const rule = leave.entitlementFor(t, null, 0, { joinedAt: member.joined_at, year, joinerShare: leave.newJoinerShareCount(types) }) || 0;
    const current = b.allocated - (b.comp_off_credit || 0) - (b.carried_forward || 0);
    const opening = typeChanges.length ? (typeChanges[0].previous === null ? rule : Number(typeChanges[0].previous)) : current;
    entries.push({ date: startOfYear, kind: 'allotted', leave_type_id: t.id, leave_type: t.name, days: opening, text: ymd(member.joined_at) > ymd(from) ? `Allotted on joining for ${year}` : `Allotted for ${year}` });
    for (const c of typeChanges) {
      const before = c.previous === null ? rule : Number(c.previous);
      const after = c.allocated === null ? rule : Number(c.allocated);
      entries.push({ date: ymd(c.created_at), at: c.created_at, kind: 'adjusted', leave_type_id: t.id, leave_type: t.name, days: r1(after - before), text: `Allotment changed from ${before} to ${after}${c.allocated === null ? ' (back to the standard figure)' : ''}`, by: changerName.get(c.changed_by) || null, note: c.note || null });
    }
  }
  // days carried in from the year before (admin's year-end decision)
  for (const b of balances) {
    if (!b.carried_forward) continue;
    const t = typeById.get(b.leave_type_id);
    entries.push({ date: startOfYear, kind: 'credited', leave_type_id: t.id, leave_type: t.name, days: b.carried_forward, text: `Carried forward from ${year - 1}` });
  }
  if (compOffType) {
    for (const o of otCompOffs) entries.push({ date: ymd(o.date), kind: 'credited', leave_type_id: compOffType.id, leave_type: compOffType.name, days: 1, text: 'Comp off for overtime worked' });
    for (const g of grants) entries.push({ date: ymd(g.date), at: g.decided_at, kind: 'credited', leave_type_id: compOffType.id, leave_type: compOffType.name, days: 1, text: `Comp off for ${g.holiday_name} (holiday on a weekend), approved ${ymd(g.decided_at)}` });
  }
  for (const r of requests) {
    const days = r.is_half_day ? 0.5 : countDays(r.from_date < from ? from : r.from_date, r.to_date > to ? to : r.to_date);
    const status = r.status;
    entries.push({
      date: ymd(r.from_date), to_date: ymd(r.to_date), kind: 'taken', status, leave_type_id: r.leave_type_id, leave_type: r.leave_type?.name || '', days: -days, paid: typeById.get(r.leave_type_id)?.paid !== false,
      text: `${r.is_half_day ? 'Half day' : `${days} day${days === 1 ? '' : 's'}`} ${status === 'approved' ? 'taken' : status === 'pending' ? 'applied (waiting for approval)' : status}`,
      applied_on: ymd(r.created_at), decided_on: r.decided_at ? ymd(r.decided_at) : null, by: r.approver?.person?.name || null, reason: r.reason || null, decision_reason: r.decision_reason || null,
    });
  }
  entries.sort((a, b) => (a.date === b.date ? (a.kind === 'allotted' ? -1 : b.kind === 'allotted' ? 1 : 0) : a.date < b.date ? -1 : 1));
  // Running balance per type: only approved leave and allotments move it; pending / rejected / cancelled ones are listed, not counted.
  const running = new Map();
  for (const e of entries) {
    const counts = e.kind !== 'taken' || e.status === 'approved';
    const limited = balances.find((b) => b.leave_type_id === e.leave_type_id && !b.unlimited);
    if (counts && limited) running.set(e.leave_type_id, r1((running.get(e.leave_type_id) || 0) + e.days));
    e.balance_after = limited ? running.get(e.leave_type_id) ?? 0 : null;
    e.counts = counts;
  }
  return {
    employee: { org_membership_id: member.id, name: member.person?.name || null, department: member.department?.name || null, joined_at: ymd(member.joined_at), appointment_date: member.appointment_date ? ymd(member.appointment_date) : ymd(member.joined_at), probation_end_date: member.probation_end_date ? ymd(member.probation_end_date) : null },
    year,
    balances,
    entries: entries.reverse(),
  };
}

module.exports = { weekendHolidays, decideCompOff, balanceHistory };
