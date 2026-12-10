const prisma = require('../../config/db');
const { dayKeyIst } = require('../../lib/istDate');
const { loadScope, loadPeople } = require('./adoption.service');

const DAY_MS = 86400000;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);

// ---------------------------------------------------------------------------------------------------------------- tickets

const AGE_BUCKETS = [
  { key: 'd7', label: '0-7 days', from: 0, to: 7 },
  { key: 'd30', label: '8-30 days', from: 8, to: 30 },
  { key: 'd90', label: '31-90 days', from: 31, to: 90 },
  { key: 'd90p', label: 'Over 90 days', from: 91, to: Infinity },
];
const CATEGORY_LABEL = { todo: 'Open', in_progress: 'In progress', blocked: 'Blocked / on hold', done: 'Done' };

/**
 * Project Management tickets across the companies in scope: how many sit in each state, how old the unfinished ones are, and which have
 * not moved for `stuckDays` (the oldest first, with who holds them and since when).
 */
async function tickets(req, { orgId = null, stuckDays = 7 } = {}) {
  const scope = await loadScope(req);
  const orgs = scope.orgs.filter((o) => !orgId || o.id === orgId);
  const ids = orgs.map((o) => o.id);
  if (!ids.length) return { total: 0, categories: [], statuses: [], ages: [], stuck: [], by_org: [] };

  const [byStatus, ages, stuckRows, perOrg] = await Promise.all([
    prisma.$queryRawUnsafe(
      `SELECT COALESCE(s.category::text, 'todo') AS category, COALESCE(s.label, t.status_key) AS label, t.status_key AS key, COUNT(*)::int AS n
       FROM pm_tickets t LEFT JOIN pm_statuses s ON s.org_id = t.org_id AND s.key = t.status_key
       WHERE t.org_id = ANY($1::uuid[]) GROUP BY 1, 2, 3 ORDER BY n DESC`, ids),
    prisma.$queryRawUnsafe(
      `SELECT FLOOR(EXTRACT(EPOCH FROM (now() - t.created_at)) / 86400)::int AS age
       FROM pm_tickets t LEFT JOIN pm_statuses s ON s.org_id = t.org_id AND s.key = t.status_key
       WHERE t.org_id = ANY($1::uuid[]) AND COALESCE(s.category::text, 'todo') <> 'done'`, ids),
    prisma.$queryRawUnsafe(
      `SELECT t.id::text AS id, t.org_id::text AS org_id, t.project_id::text AS project_id, p.code AS project_code, p.name AS project_name, t.number, t.title,
              t.priority, COALESCE(s.label, t.status_key) AS status, COALESCE(s.category::text, 'todo') AS category,
              t.created_at, t.updated_at, u.name AS assignee
       FROM pm_tickets t
       JOIN pm_projects p ON p.id = t.project_id
       LEFT JOIN pm_statuses s ON s.org_id = t.org_id AND s.key = t.status_key
       LEFT JOIN org_memberships m ON m.id = t.assignee_membership_id
       LEFT JOIN users u ON u.id = m.person_id
       WHERE t.org_id = ANY($1::uuid[]) AND COALESCE(s.category::text, 'todo') <> 'done' AND t.updated_at < now() - ($2::int * interval '1 day')
       ORDER BY t.updated_at ASC LIMIT 25`, ids, stuckDays),
    prisma.$queryRawUnsafe(
      `SELECT t.org_id::text AS org_id, COALESCE(s.category::text, 'todo') AS category, COUNT(*)::int AS n
       FROM pm_tickets t LEFT JOIN pm_statuses s ON s.org_id = t.org_id AND s.key = t.status_key
       WHERE t.org_id = ANY($1::uuid[]) GROUP BY 1, 2`, ids),
  ]);

  const total = byStatus.reduce((a, r) => a + r.n, 0);
  const catTotals = {};
  for (const r of byStatus) catTotals[r.category] = (catTotals[r.category] || 0) + r.n;
  const categories = ['todo', 'in_progress', 'blocked', 'done'].map((k) => ({ key: k, label: CATEGORY_LABEL[k], count: catTotals[k] || 0, pct: pct(catTotals[k] || 0, total) }));
  const unfinished = ages.length;
  const ageList = AGE_BUCKETS.map((b) => {
    const count = ages.filter((a) => a.age >= b.from && a.age <= b.to).length;
    return { key: b.key, label: b.label, count, pct: pct(count, unfinished) };
  });
  const now = Date.now();
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const byOrg = orgs.map((o) => {
    const row = { org_id: o.id, org_name: o.name, total: 0, todo: 0, in_progress: 0, blocked: 0, done: 0 };
    for (const r of perOrg.filter((x) => x.org_id === o.id)) { row[r.category] = r.n; row.total += r.n; }
    return row;
  }).filter((r) => r.total > 0);
  return {
    total, unfinished,
    categories,
    statuses: byStatus.map((r) => ({ key: r.key, label: r.label, category: r.category, count: r.n, pct: pct(r.n, total) })),
    ages: ageList,
    stuck_days: stuckDays,
    stuck: stuckRows.map((r) => ({
      id: r.id, org_id: r.org_id, org_name: orgName.get(r.org_id), project_id: r.project_id, project: r.project_code || r.project_name,
      number: r.number, title: r.title, priority: r.priority, status: r.status, category: r.category, assignee: r.assignee,
      stuck_for_days: Math.floor((now - new Date(r.updated_at).getTime()) / DAY_MS), age_days: Math.floor((now - new Date(r.created_at).getTime()) / DAY_MS),
      open_path: `/pm/projects/${r.project_id}`,
    })),
    by_org: byOrg,
  };
}

// ---------------------------------------------------------------------------------------------------------------- waiting for a decision

const WAITING = [
  { key: 'leave', name: 'Leave requests', table: 'leave_requests', where: "status = 'pending'", path: '/attendance?section=leave' },
  { key: 'ot', name: 'Overtime tickets', table: 'overtime_tickets', where: "status IN ('pending', 'manager_approved')", path: '/attendance?section=overtime' },
  { key: 'tsreg', name: 'Timesheet corrections', table: 'timesheet_regularization_tickets', where: "status = 'pending'", path: '/attendance?section=attendance' },
  { key: 'attreg', name: 'Attendance corrections', table: 'attendance_regularization_requests', where: "status = 'pending'", path: '/attendance?section=attendance' },
  { key: 'timesheet', name: 'Timesheet entries to approve', table: 'timesheet_entries', where: "status = 'submitted'", path: '/attendance?section=log' },
  { key: 'expense', name: 'Expense claims to approve', table: 'expense_claims', where: "status = 'pending' AND deleted_at IS NULL", path: '/finance?section=expenses' },
  { key: 'reimburse', name: 'Approved claims not yet paid', table: 'expense_claims', where: "status = 'approved' AND deleted_at IS NULL", path: '/finance?section=expenses' },
  { key: 'asset', name: 'Asset requests', table: 'asset_tickets', where: "status IN ('open', 'in_progress')", path: '/people?section=asset-requests' },
  { key: 'resign', name: 'Resignations', table: 'resignation_requests', where: "status IN ('submitted', 'manager_approved')", path: '/settings?tab=resignations' },
];

/** Requests that are waiting for someone to decide, how many, and how long the oldest has waited. */
async function waiting(req, { orgId = null } = {}) {
  const scope = await loadScope(req);
  const orgs = scope.orgs.filter((o) => !orgId || o.id === orgId);
  const ids = orgs.map((o) => o.id);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  if (!ids.length) return { items: [] };
  const items = await Promise.all(WAITING.map(async (w) => {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT org_id::text AS org_id, COUNT(*)::int AS n, MIN(created_at) AS oldest,
              COUNT(*) FILTER (WHERE created_at < now() - interval '3 days')::int AS over3,
              COUNT(*) FILTER (WHERE created_at < now() - interval '7 days')::int AS over7,
              COUNT(*) FILTER (WHERE created_at < now() - interval '30 days')::int AS over30
       FROM ${w.table} WHERE org_id = ANY($1::uuid[]) AND ${w.where} GROUP BY 1`, ids).catch(() => []);
    const total = rows.reduce((a, r) => a + r.n, 0);
    const oldest = rows.reduce((a, r) => (r.oldest && (!a || r.oldest < a) ? r.oldest : a), null);
    return {
      key: w.key, name: w.name, count: total, open_path: w.path,
      oldest_days: oldest ? Math.floor((Date.now() - new Date(oldest).getTime()) / DAY_MS) : null,
      over_3_days: rows.reduce((a, r) => a + r.over3, 0), over_7_days: rows.reduce((a, r) => a + r.over7, 0), over_30_days: rows.reduce((a, r) => a + r.over30, 0),
      by_org: rows.map((r) => ({ org_id: r.org_id, org_name: orgName.get(r.org_id), count: r.n, oldest_days: r.oldest ? Math.floor((Date.now() - new Date(r.oldest).getTime()) / DAY_MS) : null })).sort((a, b) => b.count - a.count),
    };
  }));
  return { items };
}

// ---------------------------------------------------------------------------------------------------------------- check in / check out

/** Who checked in today, who did not (leave and weekends are not counted against anyone), and the last 14 days. */
async function checkin(req, { orgId = null } = {}) {
  const scope = await loadScope(req);
  const orgs = scope.orgs.filter((o) => !orgId || o.id === orgId);
  const ids = orgs.map((o) => o.id);
  const today = dayKeyIst(new Date());
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  if (!ids.length) return { date: today, weekend, orgs: [] };
  const from = dayKeyIst(new Date(Date.now() - 13 * DAY_MS));
  const people = (await loadPeople(ids)).filter((p) => !p.is_group_admin && p.worker_type === 'full_time_employee');
  const [todayRows, sessions, leave, trend, lastSeen] = await Promise.all([
    prisma.$queryRawUnsafe(`SELECT org_membership_id::text AS id, check_out_at FROM attendance_records WHERE org_id = ANY($1::uuid[]) AND date = $2::date AND check_in_at IS NOT NULL`, ids, today),
    prisma.$queryRawUnsafe(`SELECT org_membership_id::text AS id, out_at AS check_out_at FROM location_checkin_sessions WHERE org_id = ANY($1::uuid[]) AND date = $2::date`, ids, today).catch(() => []),
    prisma.$queryRawUnsafe(`SELECT org_membership_id::text AS id FROM leave_requests WHERE org_id = ANY($1::uuid[]) AND status = 'approved' AND from_date <= $2::date AND to_date >= $2::date`, ids, today),
    prisma.$queryRawUnsafe(`SELECT org_id::text AS org_id, date::text AS d, COUNT(DISTINCT org_membership_id)::int AS c FROM attendance_records WHERE org_id = ANY($1::uuid[]) AND date >= $2::date AND check_in_at IS NOT NULL GROUP BY 1, 2`, ids, from),
    prisma.$queryRawUnsafe(`SELECT org_membership_id::text AS id, MAX(date)::text AS last FROM attendance_records WHERE org_id = ANY($1::uuid[]) AND check_in_at IS NOT NULL GROUP BY 1`, ids),
  ]);
  const inToday = new Map();
  for (const r of [...todayRows, ...sessions]) inToday.set(r.id, { out: Boolean(r.check_out_at) || inToday.get(r.id)?.out });
  const onLeave = new Set(leave.map((r) => r.id));
  const last = new Map(lastSeen.map((r) => [r.id, r.last]));
  const days = [];
  for (let i = 13; i >= 0; i -= 1) days.push(dayKeyIst(new Date(Date.now() - i * DAY_MS)));

  const out = orgs.map((o) => {
    const team = people.filter((p) => p.org_id === o.id);
    const checkedIn = team.filter((p) => inToday.has(p.membership_id));
    const away = team.filter((p) => !inToday.has(p.membership_id) && onLeave.has(p.membership_id));
    const expected = team.length - away.length;
    const missing = team.filter((p) => !inToday.has(p.membership_id) && !onLeave.has(p.membership_id));
    const trendMap = new Map(trend.filter((t) => t.org_id === o.id).map((t) => [t.d, t.c]));
    const cutoff = new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10);
    return {
      org_id: o.id, org_name: o.name, people: team.length, checked_in: checkedIn.length, checked_out: checkedIn.filter((p) => inToday.get(p.membership_id).out).length,
      on_leave: away.length, expected, pct: weekend ? null : pct(checkedIn.length, expected),
      trend: days.map((d) => ({ date: d, checked_in: trendMap.get(d) || 0, pct: pct(trendMap.get(d) || 0, team.length) })),
      never_30d: team.filter((p) => !last.get(p.membership_id) || last.get(p.membership_id) < cutoff).length,
      missing: missing.slice(0, 200).map((p) => ({ person_id: p.person_id, name: p.name, email: p.email, department: p.department, manager: p.manager, last_check_in: last.get(p.membership_id) || null })),
    };
  }).filter((o) => o.people > 0);
  return { date: today, weekend, orgs: out };
}

module.exports = { tickets, waiting, checkin };
