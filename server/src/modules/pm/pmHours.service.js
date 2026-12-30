const prisma = require('../../config/db');

// Project Management > Hours report: timesheet hours against each PM project, through the Finance projects linked to it.
// Rejected entries are left out; "pending" is logged but not yet approved. Overtime hours are included.

const round = (n) => Math.round(n * 100) / 100;

async function hoursReport(orgId, actor, { from, to } = {}) {
  // Admins see every project; an owner or lead sees theirs.
  const own = actor.isManager ? {} : { OR: [{ owner_membership_id: actor.membershipId }, { members: { some: { membership_id: actor.membershipId, role: 'lead' } } }] };
  const projects = await prisma.pmProject.findMany({ where: { org_id: orgId, ...own }, include: { contracts: { select: { contract_id: true } } }, orderBy: { name: 'asc' } });
  const accountIds = projects.flatMap((p) => p.contracts.map((c) => c.contract_id));
  const projectIds = projects.map((p) => p.id);
  const date = from || to ? { gte: from || undefined, lte: to || undefined } : undefined;
  const [entries, tickets, accounts, statuses] = await Promise.all([
    prisma.timesheetEntry.findMany({
      where: { org_id: orgId, account_id: { in: accountIds }, status: { not: 'rejected' }, ...(date ? { date } : {}) },
      select: { account_id: true, hours: true, overtime_hours: true, status: true, pm_ticket_id: true, org_membership_id: true, org_membership: { select: { person: { select: { name: true } } } } },
    }),
    prisma.pmTicket.findMany({ where: { project_id: { in: projectIds } }, select: { id: true, project_id: true, number: true, title: true, status_key: true, estimated_hours: true, actual_hours: true } }),
    prisma.account.findMany({ where: { id: { in: accountIds }, org_id: orgId }, select: { id: true, name: true, project_name: true, project_code: true } }),
    require('./pm.service').listStatuses(orgId, { includeInactive: true }),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.project_name || a.name]));
  const statusLabel = new Map(statuses.map((s) => [s.key, s.label]));
  const numberOrNull = (v) => (v === null || v === undefined ? null : Number(v));

  const rows = projects.map((p) => {
    const linked = new Set(p.contracts.map((c) => c.contract_id));
    const mine = tickets.filter((t) => t.project_id === p.id);
    const ticketIds = new Set(mine.map((t) => t.id));
    const sum = { total: 0, approved: 0, pending: 0, tagged: 0 };
    const byTicket = new Map();
    const byPerson = new Map();
    for (const e of entries) {
      if (!linked.has(e.account_id)) continue;
      const hours = Number(e.hours) + Number(e.overtime_hours || 0);
      sum.total += hours;
      sum[e.status === 'approved' ? 'approved' : 'pending'] += hours;
      if (e.pm_ticket_id && ticketIds.has(e.pm_ticket_id)) {
        sum.tagged += hours;
        byTicket.set(e.pm_ticket_id, (byTicket.get(e.pm_ticket_id) || 0) + hours);
      }
      const person = byPerson.get(e.org_membership_id) || { name: e.org_membership.person?.name || 'Unknown', hours: 0 };
      person.hours += hours;
      byPerson.set(e.org_membership_id, person);
    }
    return {
      id: p.id, code: p.code, name: p.name,
      finance_projects: p.contracts.map((c) => accountName.get(c.contract_id)).filter(Boolean),
      total_hours: round(sum.total), approved_hours: round(sum.approved), pending_hours: round(sum.pending),
      tagged_hours: round(sum.tagged), untagged_hours: round(sum.total - sum.tagged),
      ideal_hours: round(mine.reduce((s, t) => s + Number(t.estimated_hours || 0), 0)),
      tasks: mine.filter((t) => byTicket.has(t.id)).map((t) => ({
        id: t.id, number: t.number, title: t.title, status: statusLabel.get(t.status_key) || t.status_key,
        ideal_hours: numberOrNull(t.estimated_hours), actual_hours: numberOrNull(t.actual_hours), logged_hours: round(byTicket.get(t.id)),
      })).sort((a, b) => b.logged_hours - a.logged_hours),
      people: [...byPerson.values()].map((x) => ({ name: x.name, hours: round(x.hours) })).sort((a, b) => b.hours - a.hours),
    };
  });
  rows.sort((a, b) => b.total_hours - a.total_hours || a.name.localeCompare(b.name));
  return { projects: rows, total_hours: round(rows.reduce((s, r) => s + r.total_hours, 0)) };
}

module.exports = { hoursReport };
