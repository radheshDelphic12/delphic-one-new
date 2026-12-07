const prisma = require('../../config/db');
const salaryEngine = require('../calculations/engines/salary.engine');
const { shiftHours } = require('../timesheets/workHours.service');
const { round2, ymd, monthBounds, liveAsOf } = require('../calculations/period');

// Payroll > OT & hours: for every employee and month, the normal hours paid and the extra (overtime) hours paid, and the same split by project.
//
// Hours and money per person are the payroll's own: the payslip once the month's run is processed, otherwise the live salary calculation
// (marked "not processed yet"). The project split takes
//   - overtime: approved OT tickets (attendance-paid) or the approved day overtime, shared over that day's entries (timesheet-paid), scaled so
//     the projects add up to the OT hours actually paid;
//   - normal hours: the approved timesheet hours logged on each project. An attendance-paid salary does not come from those hours, so the
//     project total of normal hours is what was logged, not what was paid.

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MAX_MONTHS = 12;
const NO_PROJECT = 'none';

function monthsBetween(from, to) {
  const at = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
  const out = [];
  for (let i = at(from); i <= at(to) && out.length < MAX_MONTHS; i += 1) {
    const month = (i % 12) + 1;
    const year = Math.floor(i / 12);
    out.push({ key: `${year}-${String(month).padStart(2, '0')}`, label: `${MONTH_NAMES[month - 1]} ${year}`, period_month: month, period_year: year });
  }
  return out;
}

// one person's month as payroll pays it
function payFigures(breakdown, otAdjustment) {
  const b = breakdown || {};
  return {
    normal_hours: Number(b.paid_hours || 0),
    leave_hours: Number(b.paid_leave_hours || 0),
    ot_hours: Number(b.ot_approved_hours || 0),
    ot_amount: Number(b.ot_amount || 0),
    ot_adjustment: Number(otAdjustment || 0),
    pending_ot_hours: Number(b.ot_pending_hours || 0),
  };
}

async function monthLines(orgId, month, filters) {
  const run = await prisma.payrollRun.findFirst({ where: { org_id: orgId, period_month: month.period_month, period_year: month.period_year, status: { not: 'draft' } }, select: { id: true } });
  if (run) {
    const slips = await prisma.payslip.findMany({
      where: { org_id: orgId, payroll_run_id: run.id, org_membership: salaryEngine.membershipFilterWhere(filters, monthBounds(month.period_month, month.period_year)) },
      include: { org_membership: { select: { employee_code: true, department: { select: { name: true } }, person: { select: { name: true } } } } },
    });
    // the payslip's breakdown has no adjustments: the OT adjustment of the month is read from the adjustments themselves
    const adjusted = await prisma.salaryAdjustment.groupBy({ by: ['org_membership_id'], where: { org_id: orgId, kind: 'ot_adjustment', period_month: month.period_month, period_year: month.period_year }, _sum: { amount: true } });
    const otAdjustment = new Map(adjusted.map((a) => [a.org_membership_id, Number(a._sum.amount)]));
    return {
      processed: true,
      lines: slips.map((s) => ({
        org_membership_id: s.org_membership_id, name: s.org_membership.person?.name || '', employee_code: s.org_membership.employee_code, department: s.org_membership.department?.name || null,
        ...payFigures(s.breakdown, otAdjustment.get(s.org_membership_id)),
      })),
    };
  }
  const result = await salaryEngine.computeSalary(orgId, { period_month: month.period_month, period_year: month.period_year, asOf: liveAsOf(month.period_month, month.period_year), filters });
  return {
    processed: false,
    lines: result.lines.map((l) => ({ org_membership_id: l.org_membership_id, name: l.name, employee_code: l.employee_code, department: l.department, ...payFigures(l.breakdown, l.adjustments?.ot_adjustment) })),
  };
}

// logged project hours of one month: Map(membership -> Map(project -> { normal, ot }))
async function projectHours(orgId, month, ids) {
  const { start, end } = monthBounds(month.period_month, month.period_year);
  const where = { org_id: orgId, org_membership_id: { in: ids }, date: { gte: start, lte: end } };
  const [entries, dayOt, tickets, members] = await Promise.all([
    prisma.timesheetEntry.findMany({ where: { ...where, status: 'approved' }, select: { org_membership_id: true, date: true, account_id: true, hours: true, overtime_hours: true } }),
    prisma.timesheetDayOvertime.findMany({ where: { ...where, status: 'approved' }, select: { org_membership_id: true, date: true, hours: true } }),
    prisma.overtimeTicket.findMany({ where: { ...where, status: 'approved' }, select: { org_membership_id: true, account_id: true, hours: true } }),
    prisma.orgMembership.findMany({ where: { id: { in: ids } }, select: { id: true, pay_basis: true, shift: { select: { start_minutes: true, end_minutes: true } } } }),
  ]);
  const member = new Map(members.map((m) => [m.id, m]));
  const out = new Map();
  const slot = (mid, account) => {
    if (!out.has(mid)) out.set(mid, new Map());
    const key = account || NO_PROJECT;
    if (!out.get(mid).has(key)) out.get(mid).set(key, { normal: 0, ot: 0 });
    return out.get(mid).get(key);
  };

  const days = new Map();
  for (const e of entries) {
    const key = `${e.org_membership_id}|${ymd(e.date)}`;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(e);
  }
  const otOfDay = new Map(dayOt.map((o) => [`${o.org_membership_id}|${ymd(o.date)}`, Number(o.hours)]));

  for (const [key, list] of days) {
    const mid = list[0].org_membership_id;
    if (member.get(mid)?.pay_basis === 'attendance') {
      for (const e of list) slot(mid, e.account_id).normal += Number(e.hours);
      continue;
    }
    const total = list.reduce((s, e) => s + Number(e.hours) + Number(e.overtime_hours || 0), 0);
    if (!(total > 0)) continue;
    const ot = Math.min(otOfDay.get(key) || 0, total);
    const normal = Math.min(total - ot, shiftHours(member.get(mid)?.shift));
    const marked = list.reduce((s, e) => s + Number(e.overtime_hours || 0), 0);
    for (const e of list) {
      const share = (Number(e.hours) + Number(e.overtime_hours || 0)) / total;
      const s = slot(mid, e.account_id);
      s.normal += normal * share;
      s.ot += ot * (marked > 0 ? Number(e.overtime_hours || 0) / marked : share);
    }
  }
  for (const t of tickets) {
    if (member.get(t.org_membership_id)?.pay_basis === 'attendance') slot(t.org_membership_id, t.account_id).ot += Number(t.hours);
  }
  return out;
}

const FIELDS = ['normal_hours', 'leave_hours', 'ot_hours', 'ot_amount', 'ot_adjustment', 'pending_ot_hours'];
const blank = (fields = FIELDS) => Object.fromEntries(fields.map((f) => [f, 0]));
const add = (into, row, fields = FIELDS) => { for (const f of fields) into[f] += row[f] || 0; return into; };
const rounded = (obj, fields = FIELDS) => { for (const f of fields) obj[f] = round2(obj[f]); return obj; };
const PROJECT_FIELDS = ['normal_hours', 'ot_hours', 'ot_amount'];

async function otDashboard(orgId, { from, to, account_id: accountId, ...filters }) {
  const months = monthsBetween(from, to);
  const people = new Map();
  const projects = new Map();
  const monthRows = [];

  for (const month of months) {
    const { processed, lines } = await monthLines(orgId, month, filters);
    const logged = await projectHours(orgId, month, lines.map((l) => l.org_membership_id));
    const monthTotal = { key: month.key, label: month.label, processed, ...blank() };

    for (const line of lines) {
      const mine = logged.get(line.org_membership_id) || new Map();
      // overtime by project, scaled to the OT hours actually paid
      const sourceOt = [...mine.values()].reduce((s, p) => s + p.ot, 0);
      const split = new Map([...mine].map(([key, p]) => [key, { normal_hours: p.normal, ot_hours: sourceOt > 0 ? (p.ot * line.ot_hours) / sourceOt : 0 }]));
      if (line.ot_hours > 0 && !(sourceOt > 0)) {
        const none = split.get(NO_PROJECT) || { normal_hours: 0, ot_hours: 0 };
        none.ot_hours = line.ot_hours;
        split.set(NO_PROJECT, none);
      }
      for (const p of split.values()) p.ot_amount = line.ot_hours > 0 ? (line.ot_amount * p.ot_hours) / line.ot_hours : 0;

      // with a project chosen, only that project's share of the person is shown
      const figures = accountId
        ? { ...blank(), ...(split.get(accountId) || {}) }
        : line;
      if (accountId && !split.has(accountId)) continue;

      if (!people.has(line.org_membership_id)) {
        people.set(line.org_membership_id, { org_membership_id: line.org_membership_id, name: line.name, employee_code: line.employee_code, department: line.department, totals: blank(), months: [], projects: new Map() });
      }
      const person = people.get(line.org_membership_id);
      add(person.totals, figures);
      add(monthTotal, figures);
      person.months.push(rounded({ key: month.key, label: month.label, processed, ...add(blank(), figures) }));

      for (const [key, p] of split) {
        if (accountId && key !== accountId) continue;
        if (!(p.normal_hours > 0 || p.ot_hours > 0)) continue;
        if (!person.projects.has(key)) person.projects.set(key, { key, ...blank(PROJECT_FIELDS) });
        add(person.projects.get(key), p, PROJECT_FIELDS);
        if (!projects.has(key)) projects.set(key, { key, ...blank(PROJECT_FIELDS), employees: new Map() });
        const project = projects.get(key);
        add(project, p, PROJECT_FIELDS);
        if (!project.employees.has(line.org_membership_id)) project.employees.set(line.org_membership_id, { org_membership_id: line.org_membership_id, name: line.name, ...blank(PROJECT_FIELDS) });
        add(project.employees.get(line.org_membership_id), p, PROJECT_FIELDS);
      }
    }
    monthRows.push(rounded(monthTotal));
  }

  const accountIds = [...projects.keys()].filter((k) => k !== NO_PROJECT);
  const accounts = accountIds.length ? await prisma.account.findMany({ where: { id: { in: accountIds }, org_id: orgId }, select: { id: true, name: true, project_name: true } }) : [];
  const nameOf = new Map(accounts.map((a) => [a.id, a.project_name || a.name]));
  const label = (key) => (key === NO_PROJECT ? 'No project' : nameOf.get(key) || 'Removed project');
  const byName = (a, b) => b.ot_hours - a.ot_hours || a.name.localeCompare(b.name);
  const project = (p) => ({ ...rounded({ ...p }, PROJECT_FIELDS), name: label(p.key) });

  const employees = [...people.values()]
    .map((p) => ({ ...p, totals: rounded(p.totals), projects: [...p.projects.values()].map(project).sort(byName) }))
    .sort((a, b) => b.totals.ot_hours - a.totals.ot_hours || a.name.localeCompare(b.name));
  return {
    from: months[0]?.key || from,
    to: months[months.length - 1]?.key || to,
    totals: rounded(monthRows.reduce((t, m) => add(t, m), blank())),
    months: monthRows,
    employees,
    projects: [...projects.values()].map((p) => ({ ...project(p), employees: [...p.employees.values()].map((e) => rounded(e, PROJECT_FIELDS)).sort(byName) })).sort(byName),
  };
}

module.exports = { otDashboard, MAX_MONTHS };
