const prisma = require('../../config/db');
const { adminPower } = require('../../lib/access/guard');
const { todayIst } = require('../../lib/istDate');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');
const A = require('../../lib/allocations');
const { contractState, isClosed } = require('../../lib/contractState');

// Employee projects (People): a VIEW-ONLY register of which employee is on which project, since when, until when, whether it is running now, and
// the employee's team and department; plus a by-team view (which projects each team is on). It reads the live allocations
// (project_member_assignments) on every request. It never returns money: no salary, no cost rate, no allocation share, no billing, no profit, and
// no project id a screen could open a project with. Who may read it: admins and the group superadmin, plus the people an admin names.

const STATUSES = ['running', 'upcoming', 'ended'];

async function viewer(user) {
  const person = await prisma.user.findUnique({ where: { id: user.id }, select: { is_group_superadmin: true } });
  const canManage = Boolean(person?.is_group_superadmin) || adminPower(user, 'employee_projects.manage');
  let canView = canManage || adminPower(user, 'employee_projects.view');
  if (!canView && user.org_membership_id) {
    canView = Boolean(await prisma.employeeProjectViewer.findFirst({ where: { org_id: user.org_id, org_membership_id: user.org_membership_id }, select: { id: true } }));
  }
  return { canManage, canView };
}

const ymd = (d) => (d ? A.ymd(A.toDate(d)) : null);
const projectName = (a) => a.project_name || a.name || '';

// A finished project ends everyone's allocation on it, whatever the allocation's own dates say: completed / handover completed (by
// hand) or the project's end date passed. The end shown is then the earlier of the two end dates.
function closeWithProject(span, today) {
  if (!isClosed(contractState(span.account, today).state)) return span;
  const projectEnd = span.account.agreement_end_date;
  const end = projectEnd && (!span.end_date || A.toDate(projectEnd) < A.toDate(span.end_date)) ? projectEnd : span.end_date;
  return { ...span, end_date: end, project_closed: true };
}

function statusOf(span, today) {
  if (span.project_closed) return 'ended';
  if (span.start_date && A.toDate(span.start_date) > today) return 'upcoming';
  if (span.end_date && A.toDate(span.end_date) < today) return 'ended';
  return 'running';
}

/** Everyone who is still with the company: not left, not terminated. */
const isCurrent = (m) => !m.left_at && WORKING_STATUSES.includes(m.employment_status);

async function loadWorld(orgId) {
  const [memberships, spans, teams, departments] = await Promise.all([
    prisma.orgMembership.findMany({
      where: { org_id: orgId },
      select: { id: true, employee_code: true, worker_type: true, team_id: true, department_id: true, employment_status: true, left_at: true, person: { select: { name: true } } },
    }),
    prisma.projectMemberAssignment.findMany({
      where: { org_id: orgId, account: { deleted_at: null } },
      // only what the register shows: never the cost rate, the allocation share or the billable hours
      select: {
        id: true, org_membership_id: true, start_date: true, end_date: true,
        account: {
          select: {
            id: true, name: true, project_name: true, project_code: true, client_name: true, client_account_id: true, client_account: { select: { id: true, name: true } },
            contract_status: true, contract_hold_periods: true, agreement_start_date: true, agreement_end_date: true,
          },
        },
      },
    }),
    prisma.team.findMany({ where: { org_id: orgId }, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }], select: { id: true, name: true, department_id: true, lead: { select: { person: { select: { name: true } } } } } }),
    prisma.department.findMany({ where: { org_id: orgId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  const today = todayIst();
  return { memberships, spans: spans.map((s) => closeWithProject(s, today)), teams, departments, teamsById: new Map(teams.map((t) => [t.id, t])), departmentsById: new Map(departments.map((d) => [d.id, d])) };
}

const spanProject = (a) => ({ id: a.id, name: projectName(a), code: a.project_code || null, client_name: a.client_account?.name || a.client_name || null });

/** Does this span fall in the chosen window (an allocation overlaps from..to), and the chosen status / project / client? */
function spanMatches(span, today, f) {
  const status = statusOf(span, today);
  if (f.status && f.status !== 'all' && status !== f.status) return null;
  if (f.account_id && span.account.id !== f.account_id) return null;
  if (f.client_account_id && span.account.client_account_id !== f.client_account_id) return null;
  if ((f.from || f.to) && !A.overlaps(span, f.from ? A.toDate(f.from) : null, f.to ? A.toDate(f.to) : null)) return null;
  return status;
}

async function meta(user) {
  const v = await viewer(user);
  if (!v.canView) return { can_view: false, can_manage: v.canManage };
  const world = await loadWorld(user.org_id);
  const projects = new Map();
  for (const s of world.spans) if (!projects.has(s.account.id)) projects.set(s.account.id, { ...spanProject(s.account), id: s.account.id, client_account_id: s.account.client_account_id || null });
  const clients = new Map();
  for (const p of projects.values()) if (p.client_account_id && p.client_name) clients.set(p.client_account_id, p.client_name);
  return {
    can_view: true,
    can_manage: v.canManage,
    statuses: [{ id: 'running', label: 'Running now' }, { id: 'upcoming', label: 'Starts later' }, { id: 'ended', label: 'Ended' }],
    teams: world.teams.map((t) => ({ id: t.id, name: t.name })),
    departments: world.departments.map((d) => ({ id: d.id, name: d.name })),
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ id: p.id, name: p.name, code: p.code, client_name: p.client_name })),
    clients: [...clients].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * One row per employee with their projects. Filters (all live, all optional): q (name or code), team_ids ('none' = no team), department_ids,
 * account_id (project), client_account_id, status (running | upcoming | ended | all), from / to (an allocation that overlaps those dates),
 * include_left (people who have left), show (with = has a matching project, without = has none, all).
 */
async function employees(user, f = {}) {
  const v = await viewer(user);
  if (!v.canView) return { error: 'forbidden' };
  const today = todayIst();
  const world = await loadWorld(user.org_id);
  const q = (f.q || '').trim().toLowerCase();
  const teamSet = f.team_ids?.length ? new Set(f.team_ids.map((t) => (t === 'none' ? null : t))) : null;
  const deptSet = f.department_ids?.length ? new Set(f.department_ids.map((d) => (d === 'none' ? null : d))) : null;

  const byMember = new Map();
  for (const s of world.spans) {
    const status = spanMatches(s, today, f);
    if (!status) continue;
    if (!byMember.has(s.org_membership_id)) byMember.set(s.org_membership_id, []);
    byMember.get(s.org_membership_id).push({ assignment_id: s.id, project: spanProject(s.account), start_date: ymd(s.start_date), end_date: ymd(s.end_date), status });
  }

  const order = { running: 0, upcoming: 1, ended: 2 };
  const rows = [];
  for (const m of world.memberships) {
    const current = isCurrent(m);
    if (!current && !f.include_left) continue;
    const name = m.person?.name || '';
    if (q && !name.toLowerCase().includes(q) && !String(m.employee_code || '').toLowerCase().includes(q)) continue;
    if (teamSet && !teamSet.has(m.team_id || null)) continue;
    if (deptSet && !deptSet.has(m.department_id || null)) continue;
    const projects = (byMember.get(m.id) || []).sort((a, b) => order[a.status] - order[b.status] || (b.start_date || '').localeCompare(a.start_date || '') || a.project.name.localeCompare(b.project.name));
    const show = f.show || 'with';
    if (show === 'with' && !projects.length) continue;
    if (show === 'without' && projects.length) continue;
    const count = (s) => projects.filter((p) => p.status === s).length;
    rows.push({
      id: m.id,
      name,
      employee_code: m.employee_code || null,
      worker_type: m.worker_type,
      current,
      department: m.department_id ? { id: m.department_id, name: world.departmentsById.get(m.department_id)?.name || '' } : null,
      team: m.team_id ? { id: m.team_id, name: world.teamsById.get(m.team_id)?.name || '' } : null,
      running_count: count('running'),
      upcoming_count: count('upcoming'),
      ended_count: count('ended'),
      total_count: projects.length,
      projects,
    });
  }
  rows.sort((a, b) => b.running_count - a.running_count || a.name.localeCompare(b.name));
  return {
    today: A.ymd(today),
    summary: {
      employees: rows.length,
      with_running: rows.filter((r) => r.running_count > 0).length,
      without_running: rows.filter((r) => r.running_count === 0).length,
      assignments: rows.reduce((n, r) => n + r.total_count, 0),
    },
    rows,
  };
}

/** One block per team: its department, lead, members and the projects the team's people are on (with how many of them). Filters: department_ids, status, account_id, client_account_id, from / to, q (team or project name). */
async function teams(user, f = {}) {
  const v = await viewer(user);
  if (!v.canView) return { error: 'forbidden' };
  const today = todayIst();
  const world = await loadWorld(user.org_id);
  const q = (f.q || '').trim().toLowerCase();
  const deptSet = f.department_ids?.length ? new Set(f.department_ids) : null;
  const status = f.status || 'running';
  const filters = { ...f, status };

  const spansBy = new Map();
  for (const s of world.spans) {
    if (!spanMatches(s, today, filters)) continue;
    if (!spansBy.has(s.org_membership_id)) spansBy.set(s.org_membership_id, []);
    spansBy.get(s.org_membership_id).push(s);
  }
  const people = world.memberships.filter((m) => isCurrent(m) || f.include_left);

  const blocks = [];
  const make = (team, members) => {
    const projects = new Map();
    const memberRows = members.map((m) => {
      const mine = spansBy.get(m.id) || [];
      for (const s of mine) {
        const p = projects.get(s.account.id) || { ...spanProject(s.account), id: s.account.id, people: new Set() };
        p.people.add(m.id);
        projects.set(s.account.id, p);
      }
      return { id: m.id, name: m.person?.name || '', employee_code: m.employee_code || null, project_count: new Set(mine.map((s) => s.account.id)).size };
    }).sort((a, b) => b.project_count - a.project_count || a.name.localeCompare(b.name));
    const projectRows = [...projects.values()].map((p) => ({ id: p.id, name: p.name, code: p.code, client_name: p.client_name, people_count: p.people.size })).sort((a, b) => b.people_count - a.people_count || a.name.localeCompare(b.name));
    return {
      id: team?.id || null,
      name: team?.name || 'No team',
      department: team?.department_id ? { id: team.department_id, name: world.departmentsById.get(team.department_id)?.name || '' } : null,
      lead: team?.lead?.person?.name || null,
      member_count: memberRows.length,
      members: memberRows,
      project_count: projectRows.length,
      projects: projectRows,
    };
  };
  for (const t of world.teams) {
    if (deptSet && !deptSet.has(t.department_id)) continue;
    blocks.push(make(t, people.filter((m) => m.team_id === t.id)));
  }
  const noTeam = people.filter((m) => !m.team_id && (!deptSet || deptSet.has(m.department_id)));
  if (!deptSet && noTeam.length) blocks.push(make(null, noTeam));

  const filtered = blocks.filter((b) => {
    if (!q) return true;
    return b.name.toLowerCase().includes(q) || b.projects.some((p) => p.name.toLowerCase().includes(q) || (p.code || '').toLowerCase().includes(q));
  }).filter((b) => b.member_count > 0 || b.id);
  return { today: A.ymd(today), status, teams: filtered };
}

// ---------- who can read it (admin-editable) ----------

async function workingPeople(orgId) {
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, employment_status: { in: WORKING_STATUSES } }, select: { id: true, person: { select: { name: true } } } });
  return rows.map((p) => ({ id: p.id, name: p.person?.name || '' })).filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name));
}

async function getViewers(user) {
  const v = await viewer(user);
  if (!v.canManage) return { error: 'forbidden' };
  const rows = await prisma.employeeProjectViewer.findMany({ where: { org_id: user.org_id }, orderBy: { created_at: 'asc' } });
  const people = await workingPeople(user.org_id);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return { members: rows.map((m) => ({ org_membership_id: m.org_membership_id, name: names.get(m.org_membership_id) || 'Former employee' })), people };
}

async function setViewers(user, membershipIds) {
  const v = await viewer(user);
  if (!v.canManage) return { error: 'forbidden' };
  const ids = [...new Set(membershipIds)];
  if (ids.length && (await prisma.orgMembership.count({ where: { org_id: user.org_id, id: { in: ids } } })) !== ids.length) return { error: 'bad_people' };
  await prisma.$transaction(async (tx) => {
    await tx.employeeProjectViewer.deleteMany({ where: { org_id: user.org_id } });
    if (ids.length) await tx.employeeProjectViewer.createMany({ data: ids.map((id) => ({ org_id: user.org_id, org_membership_id: id, added_by: user.id })) });
  });
  return { count: ids.length };
}

module.exports = { STATUSES, meta, employees, teams, getViewers, setViewers };
