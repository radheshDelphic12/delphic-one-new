// Attendance Dashboard: attendance only (no project hours), per person per month, with the reporting office,
// work type and where the person worked that day (office / home), plus the month's leave balance.
//
// Office: the latest employee_office_assignments row on or before the day, else the membership's current location.
// Work type: remote or onsite (a "hybrid" membership counts as onsite). Place: a work_place_days row for the day,
// else the default for the work type (onsite -> office, remote -> home, an attendance row marked wfh -> home).

const prisma = require('../../config/db');
const dashboard = require('../timesheets/dashboard.service');
const leave = require('../leave/leave.service');
const { todayIst } = require('../../lib/istDate');
const { projectListWhere } = require('../../lib/projectScope');
const workLocation = require('./workLocation.service');
const workHours = require('../timesheets/workHours.service');

const ymd = (date) => date.toISOString().slice(0, 10);
const monthBounds = (year, month) => ({ from: new Date(Date.UTC(year, month - 1, 1)), to: new Date(Date.UTC(year, month, 0)) });
const dateOnly = (s) => new Date(`${s}T00:00:00.000Z`);

// How far ahead office / home can be applied for.
const MAX_MONTHS_AHEAD = 3;
const lastApplyDay = () => { const t = todayIst(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + MAX_MONTHS_AHEAD, t.getUTCDate())); };

const workTypeOf = (membership) => (membership.work_mode === 'remote' ? 'remote' : 'onsite');

// Where someone stands today: 'exited' (status terminated, or the last working day has passed), 'notice_period' (serving
// notice, last working day not yet passed) or 'active' (everyone else who still works here).
function employmentState(m, today) {
  if (m.employment_status === 'terminated') return 'exited';
  if (m.left_at && m.left_at < today) return 'exited';
  if (m.employment_status === 'notice_period') return m.notice_end_date && m.notice_end_date < today ? 'exited' : 'notice_period';
  return 'active';
}

// status: 'current' (default: everyone still working, incl. serving notice), 'active', 'notice_period', 'exited', 'all'.
const matchesStatus = (state, status) => (status === 'all' ? true : status === 'current' ? state !== 'exited' : state === status);

// Employees (IT and non-IT) the caller may open. Contractors and vendor resources have no attendance.
// Work type (no work mode set counts as on-site) and reporting office filters shared by the list and the register.
const matchesWorkplace = (m, { work_mode: mode, location_id: locationId }) => (!mode || (m.work_mode || 'onsite') === mode) && (!locationId || m.location_id === locationId);

async function people(orgId, user, { year, month, status = 'current', work_mode, location_id }) {
  const { from, to } = monthBounds(year, month);
  const today = todayIst();
  const visible = await dashboard.visibleMembers(orgId, user, { includeExited: true });
  const ids = visible.filter((m) => m.worker_type !== 'contractor' && !m.vendor_account_id).map((m) => m.id);
  const [allMembers, records] = await Promise.all([
    prisma.orgMembership.findMany({
      where: { id: { in: ids } },
      select: { id: true, work_mode: true, location_id: true, employment_status: true, left_at: true, notice_end_date: true, location: { select: { id: true, name: true } }, person: { select: { name: true, department: { select: { name: true } } } } },
      orderBy: { person: { name: 'asc' } },
    }),
    prisma.attendanceRecord.groupBy({ by: ['org_membership_id', 'status'], where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to } }, _count: { _all: true } }),
  ]);
  const counts = new Map();
  for (const r of records) {
    const c = counts.get(r.org_membership_id) || {};
    c[r.status] = r._count._all;
    counts.set(r.org_membership_id, c);
  }
  const members = allMembers.filter((m) => matchesStatus(employmentState(m, today), status) && matchesWorkplace(m, { work_mode, location_id }));
  return {
    year,
    month,
    status,
    people: members.map((m) => ({
      org_membership_id: m.id,
      name: m.person?.name || 'Unknown',
      status: employmentState(m, today),
      last_working_day: m.left_at || m.notice_end_date ? ymd(m.left_at || m.notice_end_date) : null,
      department: m.person?.department?.name || null,
      reporting_office: m.location?.name || null,
      work_type: workTypeOf(m),
      work_mode: m.work_mode || 'onsite',
      counts: counts.get(m.id) || {},
    })),
  };
}

// Month-start and month-end leave balance (remaining days per type) and what was taken / applied in the month.
async function leaveSummary(orgId, orgMembershipId, year, month) {
  const { from, to } = monthBounds(year, month);
  const dayBefore = new Date(from.getTime() - 86400000);
  // The balance is a calendar-year figure: month start and end are read from the same year as the month.
  // one after the other: the first call creates the org's default leave types
  const opening = await leave.listMyBalances(orgId, orgMembershipId, year, dayBefore.getUTCFullYear() === year ? dayBefore : from);
  const closing = await leave.listMyBalances(orgId, orgMembershipId, year, to);
  const openingByType = new Map(opening.map((r) => [r.leave_type_id, r]));
  const remainingAt = (row) => (row.unlimited ? null : Math.max(row.allocated - row.used, 0));
  return closing.map((row) => {
    const open = openingByType.get(row.leave_type_id) || row;
    const isFirstDay = dayBefore.getUTCFullYear() !== year;
    return {
      leave_type_id: row.leave_type_id,
      leave_type_name: row.leave_type_name,
      unlimited: row.unlimited,
      allocated: row.allocated,
      opening: isFirstDay ? (row.unlimited ? null : row.allocated) : remainingAt(open),
      closing: remainingAt(row),
      taken: Math.max(row.used - (isFirstDay ? 0 : open.used), 0),
      pending: row.pending,
    };
  });
}

// Reporting office of one person on every day of the month.
function officeResolver(assignments, fallback) {
  const sorted = [...assignments].sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1));
  return (day) => {
    let hit = null;
    for (const a of sorted) {
      if (ymd(a.effective_from) <= day) hit = a;
      else break;
    }
    return hit ? { id: hit.location.id, name: hit.location.name } : fallback;
  };
}

async function calendar(orgId, orgMembershipId, { year, month }) {
  const { from, to } = monthBounds(year, month);
  const member = await prisma.orgMembership.findFirst({
    where: { id: orgMembershipId, org_id: orgId },
    select: { id: true, work_mode: true, worker_type: true, vendor_account_id: true, location: { select: { id: true, name: true } }, person: { select: { name: true, department: { select: { name: true } } } } },
  });
  if (!member) return { error: 'member_not_found' };
  if (member.worker_type === 'contractor' || member.vendor_account_id) return { error: 'no_attendance' };

  const [timesheetCal, assignments, places, balances, awayBy] = await Promise.all([
    // reuses the existing day builder for attendance status, holidays, leave and pending leave; hours are dropped below
    dashboard.monthCalendar(orgId, orgMembershipId, { year, month }),
    prisma.employeeOfficeAssignment.findMany({ where: { org_id: orgId, org_membership_id: orgMembershipId, effective_from: { lte: to } }, select: { effective_from: true, location: { select: { id: true, name: true } } } }),
    prisma.workPlaceDay.findMany({ where: { org_id: orgId, org_membership_id: orgMembershipId, date: { gte: from, lte: to } } }),
    leaveSummary(orgId, orgMembershipId, year, month),
    workLocation.awayByPerson(orgId, [orgMembershipId], from, to),
  ]);
  const away = awayBy.get(orgMembershipId) || new Map();
  const officeOn = officeResolver(assignments, member.location ? { id: member.location.id, name: member.location.name } : null);
  const placeByDay = new Map(places.map((p) => [ymd(p.date), p]));
  const workType = workTypeOf(member);

  const days = timesheetCal.days.map((d) => {
    const row = placeByDay.get(d.date) || null;
    const defaultPlace = workType === 'remote' || d.attendance_status === 'wfh' ? 'home' : 'office';
    // only an approved request changes the place; a pending or rejected one keeps the default and is shown beside it
    const place = row && row.status === 'approved' ? row.work_place : defaultPlace;
    return {
      date: d.date,
      weekday: d.weekday,
      day_type: d.day_type,
      day_label: d.day_label || null,
      attendance_status: d.attendance_status,
      attendance_label: d.attendance_label,
      attendance_conflict: d.attendance_conflict,
      attendance_note: d.attendance_note,
      leaves: d.leaves,
      pending_leaves: d.pending_leaves,
      reporting_office: officeOn(d.date),
      // inside a work location assignment (a project site or travel): where they are working instead of the base office
      away: away.get(d.date) || null,
      work_type: workType,
      work_place: place,
      // a stored row is a request; the default needs no decision and counts as approved
      place_status: row ? row.status : 'approved',
      // only a request still waiting for a decision can be deleted by the person who made it
      place_request_id: row && row.status === 'pending' ? row.id : null,
      place_is_default: !row || row.status !== 'approved',
      requested_place: row && row.status !== 'approved' ? row.work_place : null,
      place_reason: row?.reason || null,
      place_decision_reason: row?.decision_reason || null,
    };
  });

  return {
    year,
    month,
    member: { org_membership_id: member.id, name: member.person?.name || 'Unknown', department: member.person?.department?.name || null, work_type: workType, reporting_office: member.location?.name || null },
    days,
    leave_balances: balances,
  };
}

// Admin: this person reports to `location_id` from `effective_from` onward (earlier days keep the earlier office).
async function setOffice(orgId, actorUserId, { org_membership_id, location_id, effective_from }) {
  const [member, location] = await Promise.all([
    prisma.orgMembership.findFirst({ where: { id: org_membership_id, org_id: orgId }, select: { id: true, location_id: true, joined_at: true } }),
    prisma.location.findFirst({ where: { id: location_id, org_id: orgId }, select: { id: true } }),
  ]);
  if (!member) return { error: 'member_not_found' };
  if (!location) return { error: 'location_not_found' };
  const when = dateOnly(effective_from);
  // The first change records where the person was until now, so days before `effective_from` keep that office even when the
  // change starts today or earlier (the membership's current office, the fallback for days with no assignment, moves below).
  if (member.location_id && member.location_id !== location_id && !(await prisma.employeeOfficeAssignment.count({ where: { org_membership_id } }))) {
    const since = member.joined_at ? dateOnly(ymd(member.joined_at)) : dateOnly('2000-01-01');
    if (since < when) await prisma.employeeOfficeAssignment.create({ data: { org_id: orgId, org_membership_id, location_id: member.location_id, effective_from: since, created_by: actorUserId } });
  }
  const row = await prisma.employeeOfficeAssignment.upsert({
    where: { org_membership_id_effective_from: { org_membership_id, effective_from: when } },
    create: { org_id: orgId, org_membership_id, location_id, effective_from: when, created_by: actorUserId },
    update: { location_id, created_by: actorUserId },
  });
  // The membership's "current" office follows the latest assignment that has started.
  const latest = await prisma.employeeOfficeAssignment.findFirst({ where: { org_membership_id, effective_from: { lte: new Date() } }, orderBy: { effective_from: 'desc' } });
  if (latest) await prisma.orgMembership.update({ where: { id: org_membership_id }, data: { location_id: latest.location_id } });
  return { row };
}

async function officeHistory(orgId, orgMembershipId) {
  return prisma.employeeOfficeAssignment.findMany({
    where: { org_id: orgId, org_membership_id: orgMembershipId },
    orderBy: { effective_from: 'desc' },
    select: { id: true, effective_from: true, location: { select: { id: true, name: true } } },
  });
}

// Apply for office / home on a day. The person themselves, or an admin on their behalf (an admin's own
// choice is approved straight away; someone else's needs their manager or an admin).
async function requestPlace(orgId, user, { org_membership_id, date, to_date, work_place, reason }) {
  const target = org_membership_id || user.org_membership_id;
  const member = await prisma.orgMembership.findFirst({ where: { id: target, org_id: orgId }, select: { id: true, work_mode: true, manager_id: true, worker_type: true, vendor_account_id: true } });
  if (!member) return { error: 'member_not_found' };
  if (member.worker_type === 'contractor' || member.vendor_account_id) return { error: 'no_attendance' };
  const isAdmin = user.role === 'admin';
  if (target !== user.org_membership_id && !isAdmin) return { error: 'forbidden' };
  const defaultPlace = workTypeOf(member) === 'remote' ? 'home' : 'office';
  const when = dateOnly(date);
  const last = to_date ? dateOnly(to_date) : when;
  if (last < when) return { error: 'end_before_start' };
  if (last > lastApplyDay()) return { error: 'too_far' };
  // One day, or every working day in the range (weekends and holidays are skipped).
  let days = [when];
  if (to_date && to_date !== date) {
    days = [];
    for (let y = when.getUTCFullYear(), m = when.getUTCMonth() + 1; y < last.getUTCFullYear() || (y === last.getUTCFullYear() && m <= last.getUTCMonth() + 1); m === 12 ? (y += 1, m = 1) : (m += 1)) {
      const cal = await dashboard.monthCalendar(orgId, target, { year: y, month: m });
      for (const d of cal.days) if (d.day_type === 'working' && dateOnly(d.date) >= when && dateOnly(d.date) <= last) days.push(dateOnly(d.date));
    }
    if (!days.length) return { error: 'no_working_days' };
  }
  if (work_place === defaultPlace) {
    // back to the default: nothing to decide, drop any earlier request
    await prisma.workPlaceDay.deleteMany({ where: { org_membership_id: target, date: { in: days } } });
    return { row: null, count: days.length, reverted_to_default: true };
  }
  if (workTypeOf(member) === 'remote') return { error: 'remote_is_home' };
  const approved = isAdmin;
  const data = {
    work_place,
    reason: reason || null,
    status: approved ? 'approved' : 'pending',
    requested_by: user.id,
    decided_by: approved ? user.id : null,
    decided_at: approved ? new Date() : null,
    decision_reason: null,
  };
  const rows = [];
  for (const day of days) {
    rows.push(await prisma.workPlaceDay.upsert({
      where: { org_membership_id_date: { org_membership_id: target, date: day } },
      create: { org_id: orgId, org_membership_id: target, date: day, ...data },
      update: data,
    }));
  }
  return { row: rows[0], count: rows.length };
}

async function pendingPlaces(orgId, user) {
  const where = { org_id: orgId, status: 'pending' };
  if (user.role !== 'admin') where.org_membership = { manager_id: user.org_membership_id };
  const rows = await prisma.workPlaceDay.findMany({
    where,
    orderBy: { date: 'asc' },
    select: { id: true, date: true, work_place: true, reason: true, org_membership: { select: { id: true, person: { select: { name: true } } } } },
  });
  return rows.map((r) => ({ id: r.id, date: ymd(r.date), work_place: r.work_place, reason: r.reason, org_membership_id: r.org_membership.id, name: r.org_membership.person?.name || 'Unknown' }));
}

async function decidePlace(orgId, user, id, { approve, reason }) {
  const row = await prisma.workPlaceDay.findFirst({ where: { id, org_id: orgId }, select: { id: true, status: true, org_membership: { select: { manager_id: true } } } });
  if (!row) return { error: 'not_found' };
  if (user.role !== 'admin' && row.org_membership.manager_id !== user.org_membership_id) return { error: 'forbidden' };
  if (row.status !== 'pending') return { error: 'already_decided' };
  const updated = await prisma.workPlaceDay.update({
    where: { id },
    data: { status: approve ? 'approved' : 'rejected', decided_by: user.id, decided_at: new Date(), decision_reason: reason || null },
  });
  return { row: updated };
}

// Delete a request that was made by mistake, while it is still waiting for a decision. Only the person it is for, or an admin.
// `all_pending` also drops that person's other pending requests (a date range applied by mistake is one row per day).
// An approved or rejected request is a decision on record and stays.
async function withdrawPlace(orgId, user, id, { all_pending: allPending } = {}) {
  const row = await prisma.workPlaceDay.findFirst({ where: { id, org_id: orgId }, select: { id: true, status: true, org_membership_id: true } });
  if (!row) return { error: 'not_found' };
  if (user.role !== 'admin' && row.org_membership_id !== user.org_membership_id) return { error: 'forbidden' };
  if (row.status !== 'pending') return { error: 'already_decided' };
  // the status is part of the delete, so a request approved in the meantime is never removed
  const { count } = await prisma.workPlaceDay.deleteMany({
    where: { org_id: orgId, org_membership_id: row.org_membership_id, status: 'pending', ...(allPending ? {} : { id }) },
  });
  if (!count) return { error: 'already_decided' };
  return { count };
}

// ---- Monthly register: every employee x every day, in one response -------------------------------------------------------

// Short leave code from the leave type's name: Casual -> CL, Sick -> SL, Earned / Paid -> EL, Comp off -> CO, else initials.
function leaveCode(name) {
  const n = String(name || '').toLowerCase();
  // Unpaid first: "Unpaid Leave" also contains "paid" and must not be shown as Earned / paid leave. UL is the code the Leave module uses.
  if (/unpaid|loss of pay|lop/.test(n)) return 'UL';
  if (/comp/.test(n)) return 'CO';
  if (/casual/.test(n)) return 'CL';
  if (/sick|medical/.test(n)) return 'SL';
  if (/earned|privilege|paid|annual/.test(n)) return 'EL';
  if (/maternity/.test(n)) return 'ML';
  if (/paternity/.test(n)) return 'PL';
  const initials = String(name || '').split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('').slice(0, 3);
  return initials || 'L';
}

// One day's register code. Future days stay blank except what is already known (holiday, weekly off, approved leave).
// P = present (in the office), WFH = worked from home, HD = half day, A = absent (a working day with nothing recorded, past days only).
function registerCode(d, { today, inEmployment, workType, homeByDay }) {
  if (!inEmployment) return { code: '', kind: 'none' };
  const future = d.date > today;
  const leaves = d.leaves || [];
  const fullLeave = leaves.find((l) => !l.is_half_day);
  if (d.day_type === 'company_holiday') return { code: 'H', kind: 'holiday', label: d.day_label };
  if (d.day_type === 'weekend') return { code: 'WO', kind: 'weekly_off', label: d.day_label };
  if (fullLeave) return { code: leaveCode(fullLeave.name), kind: 'leave', label: fullLeave.name, days: 1 };
  const half = leaves.find((l) => l.is_half_day);
  const status = d.attendance_status;
  if (half) {
    const worked = status === 'present' || status === 'wfh' || status === 'half_day';
    return { code: `${leaveCode(half.name)}½`, kind: 'leave', label: `${half.name} (half day)`, days: 0.5, worked: worked ? 0.5 : 0 };
  }
  if (status === 'present') return { code: homeByDay.has(d.date) || workType === 'remote' ? 'WFH' : 'P', kind: 'present', days: 1 };
  if (status === 'wfh') return { code: 'WFH', kind: 'present', days: 1 };
  if (status === 'half_day') return { code: 'HD', kind: 'half_day', days: 0.5 };
  if (status === 'leave') return { code: 'L', kind: 'leave', label: d.attendance_label || 'Leave (type not set)', days: 1 };
  if (status === 'holiday') return { code: 'H', kind: 'holiday' };
  if (status === 'absent') return { code: 'A', kind: 'absent' };
  // an approved work-from-home day that is still to come (or today, before check-in) shows as WFH, but is not counted until it is worked
  if (future || d.date === today) return homeByDay.has(d.date) ? { code: 'WFH', kind: 'planned', label: 'Work from home (approved)' } : { code: '', kind: 'none' };
  return { code: 'A', kind: 'absent', label: 'Nothing recorded' };
}

const REGISTER_CONCURRENCY = 6;

// Monthly register of everyone the caller may see (same visibility and status filter as the employee list; no contractors).
// `days` per person carries both the attendance code and the project hours of the day, so one load serves both register views.
async function register(orgId, user, { year, month, status = 'current', work_mode, location_id }) {
  const { from, to } = monthBounds(year, month);
  const todayDate = todayIst();
  const today = ymd(todayDate);
  const visible = await dashboard.visibleMembers(orgId, user, { includeExited: true });
  const ids = visible.filter((m) => m.worker_type !== 'contractor' && !m.vendor_account_id).map((m) => m.id);
  const [members, homeRows, recordRows, awayBy] = await Promise.all([
    prisma.orgMembership.findMany({
      where: { id: { in: ids } },
      select: { id: true, work_mode: true, location_id: true, joined_at: true, employment_status: true, left_at: true, notice_end_date: true, employee_code: true, person: { select: { name: true, department: { select: { name: true } } } } },
      orderBy: { person: { name: 'asc' } },
    }),
    prisma.workPlaceDay.findMany({ where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to }, status: 'approved', work_place: 'home' }, select: { org_membership_id: true, date: true } }),
    // the recorded attendance rows themselves: the register's edit drawer changes or removes one
    prisma.attendanceRecord.findMany({ where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to } }, select: { id: true, org_membership_id: true, date: true, status: true } }),
    workLocation.awayByPerson(orgId, ids, from, to),
  ]);
  const recordBy = new Map(recordRows.map((r) => [`${r.org_membership_id}|${ymd(r.date)}`, r]));
  const homeBy = new Map();
  for (const r of homeRows) {
    if (!homeBy.has(r.org_membership_id)) homeBy.set(r.org_membership_id, new Set());
    homeBy.get(r.org_membership_id).add(ymd(r.date));
  }
  const shown = members.filter((m) => matchesStatus(employmentState(m, todayDate), status) && matchesWorkplace(m, { work_mode, location_id }));

  const build = async (m) => {
    const cal = await dashboard.monthCalendar(orgId, m.id, { year, month });
    const start = m.joined_at ? ymd(m.joined_at) : null;
    const lastDay = m.left_at || (['terminated', 'notice_period'].includes(m.employment_status) ? m.notice_end_date : null);
    const end = lastDay ? ymd(lastDay) : null;
    const workType = workTypeOf(m);
    const homeByDay = homeBy.get(m.id) || new Set();
    const awayDays = awayBy.get(m.id) || new Map();
    // present = every day worked (office + WFH + half days + the worked half of a half-day leave) and keeps that meaning for the
    // monthly review; office / wfh split it, and leave_by_code splits leave by type code (CL, SL, CO, UL, L = unspecified).
    const totals = { present: 0, office: 0, wfh: 0, worked: 0, half_day: 0, leave: 0, leave_by_code: {}, holidays: 0, weekly_offs: 0, absent: 0, hours: 0 };
    const days = cal.days.map((d) => {
      const inEmployment = (!start || d.date >= start) && (!end || d.date <= end);
      const c = registerCode(d, { today, inEmployment, workType, homeByDay });
      const hours = Math.round((d.project_hours || []).reduce((s, p) => s + p.hours, 0) * 100) / 100;
      if (c.kind === 'present') { totals.present += 1; if (c.code === 'WFH') totals.wfh += 1; else totals.office += 1; }
      else if (c.kind === 'half_day') { totals.present += 0.5; totals.half_day += 1; }
      else if (c.kind === 'leave') {
        totals.leave += c.days;
        totals.present += c.worked || 0;
        const code = c.code.replace('½', '');
        totals.leave_by_code[code] = (totals.leave_by_code[code] || 0) + c.days;
      }
      else if (c.kind === 'holiday') totals.holidays += 1;
      else if (c.kind === 'weekly_off') totals.weekly_offs += 1;
      else if (c.kind === 'absent') totals.absent += 1;
      totals.hours += hours;
      const rec = recordBy.get(`${m.id}|${d.date}`);
      // What the day editor starts from: the leave type (full day / the half), and office or home as the register shows it.
      const leaveRows = d.leaves || [];
      const place = homeByDay.has(d.date) || workType === 'remote' || d.attendance_status === 'wfh' ? 'home' : 'office';
      return { date: d.date, weekday: d.weekday, code: c.code, kind: c.kind, label: c.label || null, day_type: d.day_type, in_employment: inEmployment, hours, projects: d.project_hours || [], record_id: rec?.id || null, recorded_status: rec?.status || null, place, leave_name: leaveRows.find((l) => !l.is_half_day)?.name || null, half_leave_name: leaveRows.find((l) => l.is_half_day)?.name || null, leave_request_id: (leaveRows.find((l) => !l.is_half_day) || leaveRows[0])?.request_id || null, leave_type_id: (leaveRows.find((l) => !l.is_half_day) || leaveRows[0])?.leave_type_id || null, half_day_session: leaveRows.find((l) => l.is_half_day)?.half_day_session || null, unspecified_leave: c.kind === 'leave' && c.code === 'L', away: awayDays.get(d.date) || null };
    });
    totals.hours = Math.round(totals.hours * 100) / 100;
    totals.worked = totals.present;
    return {
      org_membership_id: m.id,
      name: m.person?.name || 'Unknown',
      employee_code: m.employee_code || null,
      department: m.person?.department?.name || null,
      status: employmentState(m, todayDate),
      days,
      totals,
    };
  };
  const people = [];
  for (let i = 0; i < shown.length; i += REGISTER_CONCURRENCY) people.push(...(await Promise.all(shown.slice(i, i + REGISTER_CONCURRENCY).map(build))));
  const dayList = [...Array(to.getUTCDate())].map((_, i) => { const dt = new Date(Date.UTC(year, month - 1, i + 1)); return { date: ymd(dt), weekday: dt.getUTCDay() }; });
  // every active project whose agreement overlaps the month, so the project view lists them even where nobody logged hours
  const accounts = await prisma.account.findMany({
    where: { AND: [projectListWhere(orgId), { OR: [{ agreement_start_date: null }, { agreement_start_date: { lte: to } }] }, { OR: [{ agreement_end_date: null }, { agreement_end_date: { gte: from } }] }] },
    select: { name: true, project_name: true },
    orderBy: { name: 'asc' },
  });
  const projects = accounts.map((a) => a.project_name || a.name);

  // Hours logged on projects by people the attendance register leaves out (contractors, vendor staff, exited people, anyone the status /
  // work-mode filter hides): the project view adds them, so a project's hours match its Project Calendar. Rejected entries stay out.
  const shownIds = new Set(shown.map((m) => m.id));
  const otherIds = visible.map((m) => m.id).filter((id) => !shownIds.has(id));
  const otherEntries = otherIds.length ? await prisma.timesheetEntry.findMany({
    where: { org_id: orgId, org_membership_id: { in: otherIds }, date: { gte: from, lte: to }, status: { not: 'rejected' } },
    select: { org_membership_id: true, date: true, hours: true, account: { select: { name: true, project_name: true } } },
  }) : [];
  const otherMembers = otherEntries.length ? await prisma.orgMembership.findMany({
    where: { id: { in: [...new Set(otherEntries.map((e) => e.org_membership_id))] } },
    select: { id: true, worker_type: true, employment_status: true, left_at: true, notice_end_date: true, employee_code: true, person: { select: { name: true } } },
  }) : [];
  const project_people = otherMembers.map((m) => {
    const mine = otherEntries.filter((e) => e.org_membership_id === m.id);
    const days = dayList.map((d) => {
      const by = new Map();
      for (const e of mine) {
        if (ymd(e.date) !== d.date) continue;
        const name = e.account ? e.account.project_name || e.account.name : null;
        by.set(name, Math.round(((by.get(name) || 0) + Number(e.hours)) * 100) / 100);
      }
      return { date: d.date, projects: [...by.entries()].map(([project, hours]) => ({ project, hours })) };
    });
    return { org_membership_id: m.id, name: m.person?.name || 'Unknown', employee_code: m.employee_code || null, worker_type: m.worker_type, status: employmentState(m, todayDate), days };
  }).sort((a, b) => a.name.localeCompare(b.name));
  // Each leave code with its type's name, for the register legend (the codes shown in the totals columns).
  const leaveTypes = await prisma.leaveType.findMany({ where: { org_id: orgId, is_applicable: true }, select: { name: true }, orderBy: { name: 'asc' } });
  const leave_codes = leaveTypes.map((t) => ({ code: leaveCode(t.name), name: t.name }));
  return { year, month, status, today, days: dayList, people, projects, project_people, leave_codes };
}

// One person's month for the Monthly performance review: working days (not a holiday or weekly off, inside the employment span),
// present / leave / absent days and the day-by-day codes. `noData` is true for a past month with no attendance row and no leave at all
// (the person was already employed but the system holds nothing for them), so the review can say "data not available" instead of 0.
async function memberMonth(orgId, m, { year, month }) {
  const { from, to } = monthBounds(year, month);
  const todayDate = todayIst();
  const today = ymd(todayDate);
  const [cal, homeRows, recorded] = await Promise.all([
    dashboard.monthCalendar(orgId, m.id, { year, month }),
    prisma.workPlaceDay.findMany({ where: { org_id: orgId, org_membership_id: m.id, date: { gte: from, lte: to }, status: 'approved', work_place: 'home' }, select: { date: true } }),
    prisma.attendanceRecord.count({ where: { org_id: orgId, org_membership_id: m.id, date: { gte: from, lte: to } } }),
  ]);
  const homeByDay = new Set(homeRows.map((r) => ymd(r.date)));
  const start = m.joined_at ? ymd(m.joined_at) : null;
  const lastDay = m.left_at || (['terminated', 'notice_period'].includes(m.employment_status) ? m.notice_end_date : null);
  const end = lastDay ? ymd(lastDay) : null;
  const workType = workTypeOf(m);
  const t = { working_days: 0, present: 0, wfh: 0, half_day: 0, leave: 0, absent: 0, holidays: 0, weekly_offs: 0 };
  let anyLeave = false;
  const days = [];
  for (const d of cal.days) {
    const inEmployment = (!start || d.date >= start) && (!end || d.date <= end);
    const c = registerCode(d, { today, inEmployment, workType, homeByDay });
    if (inEmployment && d.day_type !== 'company_holiday' && d.day_type !== 'weekend') t.working_days += 1;
    if (c.kind === 'present') { t.present += 1; if (c.code === 'WFH') t.wfh += 1; }
    else if (c.kind === 'half_day') { t.present += 0.5; t.half_day += 1; }
    else if (c.kind === 'leave') { t.leave += c.days; t.present += c.worked || 0; anyLeave = true; }
    else if (c.kind === 'holiday') t.holidays += 1;
    else if (c.kind === 'weekly_off') t.weekly_offs += 1;
    else if (c.kind === 'absent') t.absent += 1;
    if (c.kind !== 'none') days.push({ date: d.date, code: c.code, kind: c.kind, label: c.label || null });
  }
  const monthEnd = ymd(to);
  const noData = t.working_days > 0 && monthEnd < today && recorded === 0 && !anyLeave;
  return { ...t, no_data: noData, days };
}

// ---- Team availability: who is in, working remotely, on leave or unavailable (everyone sees their own team) ---------------------------------

const TEAM_STATUS_MAX_PEOPLE = 300;
const RELATION_ORDER = { you: 0, manager: 1, report: 2, peer: 3, team: 4, colleague: 5 };

// One day's status in plain words, from the register code. Only a status is shown to colleagues: never the leave type, hours or where
// someone checked in. Past days with nothing recorded read as Unavailable; today with nothing yet as "Not in yet".
function availabilityOf(c, { isToday, workedAtSite }) {
  if (c.kind === 'present') return c.code === 'WFH' ? { key: 'remote', label: 'Working remotely' } : { key: workedAtSite ? 'site' : 'present', label: workedAtSite ? 'At a work site' : 'Present' };
  if (c.kind === 'planned') return { key: 'remote', label: 'Working remotely' };
  if (c.kind === 'half_day') return { key: 'half_day', label: 'Half day' };
  if (c.kind === 'leave') return { key: 'leave', label: c.days === 0.5 ? 'Half-day leave' : 'On leave' };
  if (c.kind === 'holiday') return { key: 'off', label: c.label ? `Holiday - ${c.label}` : 'Holiday' };
  if (c.kind === 'weekly_off') return { key: 'off', label: 'Weekly off' };
  if (c.kind === 'absent') return { key: 'unavailable', label: 'Unavailable' };
  return isToday ? { key: 'pending', label: 'Not in yet' } : { key: 'none', label: '-' };
}

/**
 * Daily availability of the caller's team: themselves, their manager, their direct reports and, only when they have no reports of their own, their teammates (people with the same manager) - no other team. The leave TYPE (Sick, Casual ...) is added only for the person's own manager,
 * the person themselves and an admin; everyone else sees just "On leave". `date` picks the day (default today); the week around it comes along so a week strip can be drawn.
 * A pending work-from-home request shows as "Applied for WFH" (approved: "Working remotely"). An admin may ask for `scope: 'all'` (everyone in the company). Contractors, vendor resources and exited people are left out.
 */
async function teamStatus(orgId, user, { date, scope = 'team' } = {}) {
  const todayDate = todayIst();
  const today = ymd(todayDate);
  const selected = date || today;
  const dt = dateOnly(selected);
  const monday = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400000);
  const week = [...Array(7)].map((_, i) => ymd(new Date(monday.getTime() + i * 86400000)));

  const me = await prisma.orgMembership.findFirst({ where: { id: user.org_membership_id, org_id: orgId }, select: { id: true, manager_id: true, team_id: true } });
  if (!me) return { error: 'member_not_found' };
  const isAdmin = user.role === 'admin' && (!user.access || user.access.level !== 'employee');
  const everyone = scope === 'all' && isAdmin;
  // My team = the reporting line. A MANAGER (someone with direct reports) sees themselves, their reports and the person they report to - not their own
  // manager's other reports. Someone with no reports sees themselves, their manager and their teammates (same manager). Never an HR-Settings team that
  // spans managers, another team, the manager's manager or the reports' reports.
  const hasReports = (await prisma.orgMembership.count({ where: { org_id: orgId, manager_id: me.id, employment_status: { not: 'terminated' }, left_at: null } })) > 0;
  const circle = [{ id: me.id }, { manager_id: me.id }];
  if (me.manager_id) circle.push({ id: me.manager_id });
  if (me.manager_id && !hasReports) circle.push({ manager_id: me.manager_id });

  const rows = await prisma.orgMembership.findMany({
    where: { org_id: orgId, employment_status: { not: 'terminated' }, worker_type: { not: 'contractor' }, vendor_account_id: null, ...(everyone ? {} : { OR: circle }) },
    select: {
      id: true, manager_id: true, team_id: true, work_mode: true, joined_at: true, left_at: true, employment_status: true, notice_end_date: true,
      designation: { select: { name: true } }, department: { select: { name: true } }, team: { select: { name: true } },
      person: { select: { name: true } },
    },
    take: TEAM_STATUS_MAX_PEOPLE,
  });
  const members = rows.filter((m) => employmentState(m, todayDate) !== 'exited');
  const ids = members.map((m) => m.id);
  const from = dateOnly(week[0]);
  const to = dateOnly(week[6]);

  // Only what a status needs, in one query each for the whole circle (the full month calendar also loads hours, overtime and project data).
  const [homeRows, pendingHomeRows, awayBy, attRows, leaveRows] = await Promise.all([
    prisma.workPlaceDay.findMany({ where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to }, status: 'approved', work_place: 'home' }, select: { org_membership_id: true, date: true } }),
    // work-from-home requests still waiting for a decision (shown as "Applied for WFH"; the reason is never shown)
    prisma.workPlaceDay.findMany({ where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to }, status: 'pending', work_place: 'home' }, select: { org_membership_id: true, date: true } }),
    workLocation.awayByPerson(orgId, ids, from, to),
    prisma.attendanceRecord.findMany({ where: { org_id: orgId, org_membership_id: { in: ids }, date: { gte: from, lte: to } }, select: { org_membership_id: true, date: true, status: true } }),
    prisma.leaveRequest.findMany({
      where: { org_membership_id: { in: ids }, status: 'approved', from_date: { lte: to }, to_date: { gte: from } },
      select: { org_membership_id: true, from_date: true, to_date: true, is_half_day: true, leave_type: { select: { name: true } } },
    }),
  ]);
  const pendingHomeBy = new Map();
  for (const r of pendingHomeRows) {
    if (!pendingHomeBy.has(r.org_membership_id)) pendingHomeBy.set(r.org_membership_id, new Set());
    pendingHomeBy.get(r.org_membership_id).add(ymd(r.date));
  }
  const homeBy = new Map();
  for (const r of homeRows) {
    if (!homeBy.has(r.org_membership_id)) homeBy.set(r.org_membership_id, new Set());
    homeBy.get(r.org_membership_id).add(ymd(r.date));
  }
  const attBy = new Map(attRows.map((r) => [`${r.org_membership_id}|${ymd(r.date)}`, r.status]));
  const leavesBy = new Map();
  for (const l of leaveRows) {
    if (!leavesBy.has(l.org_membership_id)) leavesBy.set(l.org_membership_id, []);
    leavesBy.get(l.org_membership_id).push(l);
  }

  const relationOf = (m) => {
    if (m.id === me.id) return 'you';
    if (m.id === me.manager_id) return 'manager';
    if (m.manager_id === me.id) return 'report';
    if (me.manager_id && m.manager_id === me.manager_id) return 'peer';
    return 'colleague';
  };

  const build = async (m) => {
    const cal = await workHours.companyCalendarDays(orgId, m.id, from, to); // this person's holiday calendar for the week
    const myLeaves = leavesBy.get(m.id) || [];
    const start = m.joined_at ? ymd(m.joined_at) : null;
    const lastDay = m.left_at || (['terminated', 'notice_period'].includes(m.employment_status) ? m.notice_end_date : null);
    const end = lastDay ? ymd(lastDay) : null;
    const workType = workTypeOf(m);
    const homeByDay = homeBy.get(m.id) || new Set();
    const pendingHomeDays = pendingHomeBy.get(m.id) || new Set();
    const away = awayBy.get(m.id) || new Map();
    const seesLeaveType = isAdmin || m.id === me.id || m.manager_id === me.id; // the person, their own manager, an admin
    const days = week.map((day) => {
      const at = dateOnly(day);
      const info = workHours.dayInfo(at, cal, 8);
      // approved leave only means something on a working day (as in the month calendar)
      const onDay = info.day_type === 'working' ? myLeaves.filter((l) => at >= l.from_date && at <= l.to_date) : [];
      const d = { date: day, day_type: info.day_type, day_label: info.label, leaves: onDay.map((l) => ({ name: l.leave_type.name, is_half_day: l.is_half_day })), attendance_status: attBy.get(`${m.id}|${day}`) || null };
      const inEmployment = (!start || day >= start) && (!end || day <= end);
      const c = registerCode(d, { today, inEmployment, workType, homeByDay });
      let a = availabilityOf(c, { isToday: day === today, workedAtSite: away.has(day) && c.kind === 'present' });
      // A work-from-home request that is still pending shows as "Applied for WFH" on today and the days ahead (until it is decided: approved turns into "Working remotely",
      // which the register already does; a rejected one disappears). Leave, holidays, weekly offs and a day already worked keep their own status.
      if (pendingHomeDays.has(day) && day >= today && c.kind === 'none' && inEmployment) a = { key: 'wfh_pending', label: 'Applied for WFH' };
      if (a.key === 'leave' && seesLeaveType && c.label && !/not set/i.test(c.label)) a.detail = c.label; // e.g. Sick Leave, Casual Leave (half day)
      return { date: day, ...a };
    });
    return {
      org_membership_id: m.id,
      name: m.person?.name || 'Unknown',
      designation: m.designation?.name || null,
      department: m.department?.name || null,
      team: m.team?.name || null,
      relation: relationOf(m),
      is_me: m.id === me.id,
      on_notice: m.employment_status === 'notice_period',
      days,
    };
  };
  const people = [];
  for (let i = 0; i < members.length; i += REGISTER_CONCURRENCY) people.push(...(await Promise.all(members.slice(i, i + REGISTER_CONCURRENCY).map(build))));
  people.sort((a, b) => (RELATION_ORDER[a.relation] - RELATION_ORDER[b.relation]) || a.name.localeCompare(b.name));

  const summary = {};
  for (const p of people) {
    const k = (p.days.find((d) => d.date === selected) || { key: 'none' }).key;
    summary[k] = (summary[k] || 0) + 1;
  }
  return { date: selected, today, week, scope: everyone ? 'all' : 'team', can_see_all: isAdmin, team_name: members.find((m) => m.id === me.id)?.team?.name || null, summary, people };
}

module.exports = { memberMonth, employmentState, people, calendar, register, teamStatus, setOffice, officeHistory, requestPlace, pendingPlaces, decidePlace, withdrawPlace };
