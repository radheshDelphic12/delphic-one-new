const prisma = require('../../config/db');
const { projectListWhere } = require('../../lib/projectScope');
const { todayIst } = require('../../lib/istDate');

const hhmm = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
// The person's base office and work type, for the report's filters (no work type set counts as on-site, as on the Attendance Dashboard).
const workplace = (m) => ({ office_id: m.location_id || null, work_mode: m.work_mode || 'onsite' });

// The 24-hour day: every running project with its work start / end time and the people allocated to it today, and every shift with the people on it. Reporting only.
async function daySchedule(orgId) {
  const [projects, shifts, members, noShift, offices] = await Promise.all([
    prisma.account.findMany({
      where: projectListWhere(orgId),
      select: { id: true, name: true, project_name: true, project_code: true, client_name: true, client_account: { select: { name: true } }, work_start_time: true, work_end_time: true, contract_status: true },
      orderBy: { name: 'asc' },
    }),
    prisma.shift.findMany({ where: { org_id: orgId }, orderBy: { start_minutes: 'asc' } }),
    prisma.orgMembership.findMany({
      where: { org_id: orgId, shift_id: { not: null }, employment_status: { in: ['active', 'on_leave', 'notice_period'] } },
      select: { shift_id: true, employee_code: true, location_id: true, work_mode: true, person: { select: { id: true, name: true } }, team: { select: { name: true } } },
    }),
    // working employees with no shift set: their working hours are not in the portal yet (contractors follow their project's hours, so they are not listed)
    prisma.orgMembership.findMany({
      where: { org_id: orgId, shift_id: null, worker_type: { not: 'contractor' }, employment_status: { in: ['active', 'on_leave', 'notice_period'] } },
      select: { id: true, employee_code: true, person: { select: { id: true, name: true } }, team: { select: { name: true } }, department: { select: { name: true } } },
      orderBy: { person: { name: 'asc' } },
      take: 1000,
    }),
    prisma.location.findMany({ where: { org_id: orgId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  // who is allocated to each project today (an allocation is a span of days; an open end means still on it), as person ids like the shift lists use
  const today = todayIst();
  const allocations = projects.length ? await prisma.projectMemberAssignment.findMany({
    where: {
      org_id: orgId,
      account_id: { in: projects.map((p) => p.id) },
      AND: [{ OR: [{ start_date: null }, { start_date: { lte: today } }] }, { OR: [{ end_date: null }, { end_date: { gte: today } }] }],
      org_membership: { employment_status: { in: ['active', 'on_leave', 'notice_period'] } },
    },
    select: { account_id: true, org_membership: { select: { location_id: true, work_mode: true, person: { select: { id: true, name: true } } } } },
  }) : [];
  const allocated = new Map();
  for (const a of allocations) {
    const person = a.org_membership.person;
    const list = allocated.get(a.account_id) || [];
    if (!list.some((x) => x.id === person.id)) list.push({ id: person.id, name: person.name, ...workplace(a.org_membership) });
    allocated.set(a.account_id, list);
  }
  const people = new Map();
  for (const m of members) people.set(m.shift_id, [...(people.get(m.shift_id) || []), { id: m.person.id, name: m.person.name, employee_code: m.employee_code, team: m.team?.name || null, ...workplace(m) }]);
  const projectRows = projects.map((p) => ({
      id: p.id,
      name: p.project_name || p.name,
      code: p.project_code,
      client: p.client_account?.name || p.client_name || null,
      start: p.work_start_time,
      end: p.work_end_time,
      on_hold: p.contract_status === 'on_hold',
      allocated: (allocated.get(p.id) || []).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  return {
    projects: projectRows,
    offices,
    // what is still missing, for the notice at the top of the report: projects with no working hours and employees with no shift
    missing: {
      projects: projectRows.filter((p) => !(p.start && p.end)).map((p) => ({ id: p.id, name: p.name, code: p.code, client: p.client, on_hold: p.on_hold })),
      employees: noShift.map((m) => ({ id: m.person.id, membership_id: m.id, name: m.person.name, employee_code: m.employee_code, team: m.team?.name || null, department: m.department?.name || null })),
    },
    shifts: shifts.map((s) => ({
      id: s.id,
      name: s.name,
      start: hhmm(s.start_minutes),
      end: hhmm(s.end_minutes),
      start_minutes: s.start_minutes,
      end_minutes: s.end_minutes,
      people: (people.get(s.id) || []).sort((a, b) => a.name.localeCompare(b.name)),
    })),
  };
}

module.exports = { daySchedule };
