const { z } = require('zod');
const prisma = require('../../config/db');
const { decide } = require('../../lib/permissions');
const workHours = require('./workHours.service');
const { visibleMembers } = require('./dashboard.service');

// Time & Attendance > Timesheet gaps: one table for a whole month. A row per person and project they are allocated to, a column per day:
// the hours logged on that project that day, or a gap where it was a working day for them (not a holiday, not a full day of approved
// leave), inside the allocation, up to today, and nothing was logged on that project. Sorted by the most gaps first.
// Work on a project is often logged by someone else than the person it is allocated to (a manager is allocated, the team logs). So a day on
// which ANYONE logged hours on that project, and the person logged nothing there themselves, is "covered" (shown with those hours and who
// logged them), not a gap.

const querySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  project_id: z.string().uuid().optional(),
  project_type: z.enum(['managed_services', 'project', 'none']).optional(), // the project's type; none = not set
  only_gaps: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional(),
});

const ymd = (d) => d.toISOString().slice(0, 10);
const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** Everyone for admins and holders of Timesheets > View; otherwise the person and their direct reports. */
async function membersFor(orgId, user) {
  const wide = user.role === 'admin' || decide(user, 'timesheets.view') === true;
  if (wide) return visibleMembers(orgId, { ...user, role: 'admin' });
  return visibleMembers(orgId, user);
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

async function missingMatrix(orgId, user, { year, month, project_id, project_type, only_gaps }) {
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 0));
  const today = ymd(new Date());
  const dates = [];
  for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86400000)) dates.push({ date: ymd(d), weekday: d.getUTCDay() });

  const members = await membersFor(orgId, user);
  const byId = new Map(members.map((m) => [m.id, m]));
  const assignments = await prisma.projectMemberAssignment.findMany({
    where: {
      org_id: orgId, org_membership_id: { in: members.map((m) => m.id) }, account: { deleted_at: null, ...(project_type ? { service_category: project_type === 'none' ? null : project_type } : {}) }, ...(project_id ? { account_id: project_id } : {}),
      OR: [{ start_date: null }, { start_date: { lte: to } }],
      AND: [{ OR: [{ end_date: null }, { end_date: { gte: from } }] }],
    },
    select: { org_membership_id: true, account_id: true, start_date: true, end_date: true, account: { select: { id: true, name: true, project_name: true, agreement_start_date: true } } },
  });
  if (!assignments.length) return { year, month, dates, rows: [], projects: [], summary: { rows: 0, with_gaps: 0, gap_days: 0 } };

  const memberIds = [...new Set(assignments.map((a) => a.org_membership_id))];
  const [entries, daysByMember] = await Promise.all([
    prisma.timesheetEntry.findMany({
      where: { org_id: orgId, org_membership_id: { in: memberIds }, date: { gte: from, lte: to }, status: { not: 'rejected' } },
      select: { org_membership_id: true, account_id: true, date: true, hours: true, overtime_hours: true },
    }),
    // each person's own days: their calendar's holidays and their approved leave decide which days were working days
    inBatches(memberIds, 6, async (id) => [id, await workHours.daySummaries(orgId, id, from, to)]),
  ]);
  // everything logged on these projects by anyone: it covers the days of the people allocated to them
  const projectIds = [...new Set(assignments.map((a) => a.account_id))];
  const everyone = await prisma.timesheetEntry.findMany({
    where: { org_id: orgId, account_id: { in: projectIds }, date: { gte: from, lte: to }, status: { not: 'rejected' } },
    select: { org_membership_id: true, account_id: true, date: true, hours: true, overtime_hours: true },
  });
  // a project with no start date set started when the first hours were logged on it (by anyone, in any month): the days before that are blank, not red
  const firstLogged = new Map((await prisma.timesheetEntry.groupBy({ by: ['account_id'], where: { org_id: orgId, account_id: { in: projectIds }, status: { not: 'rejected' } }, _min: { date: true } })).map((g) => [g.account_id, g._min.date ? ymd(g._min.date) : null]));
  const loggerIds = [...new Set(everyone.map((e) => e.org_membership_id))];
  const loggers = loggerIds.length ? await prisma.orgMembership.findMany({ where: { id: { in: loggerIds } }, select: { id: true, person: { select: { name: true } } } }) : [];
  const loggerName = new Map(loggers.map((l) => [l.id, l.person?.name || 'Someone']));
  const byProjectDay = new Map(); // project|date -> { hours, by: Map(membership -> hours) }
  for (const e of everyone) {
    const k = `${e.account_id}|${ymd(e.date)}`;
    const slot = byProjectDay.get(k) || { hours: 0, by: new Map() };
    const h = Number(e.hours) + Number(e.overtime_hours || 0);
    slot.hours += h;
    slot.by.set(e.org_membership_id, (slot.by.get(e.org_membership_id) || 0) + h);
    byProjectDay.set(k, slot);
  }
  const workDay = new Map(daysByMember.map(([id, days]) => [id, new Map((Array.isArray(days) ? days : days?.days || []).map((d) => [d.date, d]))]));
  const logged = new Map(); // member|project|date -> hours
  for (const e of entries) {
    const k = `${e.org_membership_id}|${e.account_id}|${ymd(e.date)}`;
    logged.set(k, (logged.get(k) || 0) + Number(e.hours) + Number(e.overtime_hours || 0));
  }

  const rows = assignments.map((a) => {
    const member = byId.get(a.org_membership_id);
    // an allocation with no start date runs from the project's start (its start date, else the day hours were first logged on it); an allocation can never begin before the project does (days before it are blank, not red)
    const projectStart = a.account.agreement_start_date ? ymd(a.account.agreement_start_date) : (firstLogged.get(a.account_id) || '0000-00-00');
    const ownStart = a.start_date ? ymd(a.start_date) : '0000-00-00';
    const start = ownStart > projectStart ? ownStart : projectStart;
    const end = a.end_date ? ymd(a.end_date) : '9999-12-31';
    const mine = workDay.get(a.org_membership_id) || new Map();
    const days = {};
    const gaps = [];
    let total = 0;
    for (const { date } of dates) {
      const hours = logged.get(`${a.org_membership_id}|${a.account_id}|${date}`) || 0;
      total += hours;
      const info = mine.get(date);
      const inAllocation = date >= start && date <= end;
      const working = Boolean(info) && info.day_type === 'working' && Number(info.expected) > 0;
      let state = 'off';
      if (!inAllocation) state = 'not_allocated';
      else if (hours > 0) state = 'logged';
      else if (date > today) state = working ? 'future' : 'off';
      else if (info?.leave && Number(info.expected) === 0) state = 'leave';
      else if (working) {
        const slot = byProjectDay.get(`${a.account_id}|${date}`);
        const others = slot ? [...slot.by.entries()].filter(([id]) => id !== a.org_membership_id && slot.by.get(id) > 0) : [];
        if (others.length) {
          state = 'covered';
          days[date] = { hours: 0, state, others_hours: round2(others.reduce((n, [, h]) => n + h, 0)), others: others.map(([id, h]) => ({ name: loggerName.get(id) || 'Someone', hours: round2(h) })) };
          continue;
        }
        state = 'gap'; gaps.push(date);
      }
      days[date] = { hours: round2(hours), state };
    }
    return {
      key: `${a.org_membership_id}|${a.account_id}`,
      org_membership_id: a.org_membership_id,
      name: member?.person?.name || 'Unknown',
      department: member?.person?.department?.name || null,
      project: { id: a.account_id, name: a.account.project_name || a.account.name },
      days, gap_days: gaps, gap_count: gaps.length, logged_hours: round2(total), _start: start, _end: end,
    };
  });
  // Two people allocated to the same project on the same day (one has left, one took over) must not both carry the same gap: a project day on which
  // nobody logged is ONE gap, counted on the person who is on the project now: whose allocation is still open (no end date) or ends last, then the
  // latest start, then the name. The others see it as shared.
  const claims = new Map(); // project|date -> rows that have a gap that day
  for (const r of rows) for (const date of r.gap_days) { const k = `${r.project.id}|${date}`; claims.set(k, [...(claims.get(k) || []), r]); }
  for (const [k, list] of claims) {
    if (list.length < 2) continue;
    const date = k.split('|')[1];
    const [winner] = list.slice().sort((x, y) => String(y._end).localeCompare(String(x._end)) || String(y._start).localeCompare(String(x._start)) || x.name.localeCompare(y.name));
    for (const r of list) {
      if (r === winner) continue;
      r.days[date] = { hours: 0, state: 'shared', with: winner.name };
      r.gap_days = r.gap_days.filter((d) => d !== date);
      r.gap_count = r.gap_days.length;
    }
  }
  for (const r of rows) { delete r._start; delete r._end; }
  const shown = (only_gaps ? rows.filter((r) => r.gap_count > 0) : rows)
    .sort((x, y) => y.gap_count - x.gap_count || x.name.localeCompare(y.name) || x.project.name.localeCompare(y.project.name));
  const projects = [...new Map(assignments.map((a) => [a.account_id, { id: a.account_id, name: a.account.project_name || a.account.name }])).values()].sort((x, y) => x.name.localeCompare(y.name));
  return { year, month, dates, rows: shown, projects, summary: { rows: rows.length, with_gaps: rows.filter((r) => r.gap_count > 0).length, gap_days: rows.reduce((s, r) => s + r.gap_count, 0) } };
}

module.exports = { querySchema, missingMatrix };
