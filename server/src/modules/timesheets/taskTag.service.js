const prisma = require('../../config/db');
const projectDayService = require('./projectDay.service');

// Tagging timesheet hours with a Project Management task. A PM project is linked to Finance projects ("contracts" on the
// PM screen, pm_project_contracts.contract_id); hours logged on such a project can name one of that PM project's tickets.

// Is this ticket one of the tasks of the PM project linked to the timesheet project?
async function ticketOnProject(orgId, accountId, ticketId) {
  if (!accountId) return false;
  return (await prisma.pmTicket.count({ where: { id: ticketId, org_id: orgId, project: { contracts: { some: { contract_id: accountId } } } } })) > 0;
}

// The tasks someone may pick while logging hours on a project. Open to anyone who can log on the project, its PM team and admins.
async function tasksForProject(orgId, user, { account_id: accountId, date }) {
  const link = await prisma.pmProjectContract.findFirst({ where: { org_id: orgId, contract_id: accountId }, include: { project: true } });
  const none = { linked: false, project: null, tasks: [] };
  if (!link) return none;
  const membershipId = user.org_membership_id;
  const allowed = user.role === 'admin' || user.is_superadmin
    || link.project.owner_membership_id === membershipId
    || (await prisma.pmProjectMember.count({ where: { project_id: link.project_id, membership_id: membershipId } })) > 0
    || (await projectDayService.canLogOnProject(orgId, membershipId, accountId, date || new Date()));
  if (!allowed) return none;

  const pm = require('../pm/pm.service');
  const [statuses, tickets] = await Promise.all([
    pm.listStatuses(orgId, { includeInactive: true }),
    prisma.pmTicket.findMany({ where: { project_id: link.project_id }, select: { id: true, number: true, title: true, status_key: true, assignee_membership_id: true }, orderBy: { number: 'desc' }, take: 1000 }),
  ]);
  const byKey = new Map(statuses.map((s) => [s.key, s]));
  const tasks = tickets.map((t) => ({
    id: t.id, number: t.number, title: t.title,
    status: byKey.get(t.status_key)?.label || t.status_key,
    done: byKey.get(t.status_key)?.category === 'done',
    mine: t.assignee_membership_id === membershipId,
  }));
  // Open work first (mine at the top), finished tasks last - hours for them can still be logged.
  const rank = (t) => (t.done ? 2 : t.mine ? 0 : 1);
  tasks.sort((a, b) => rank(a) - rank(b) || b.number - a.number);
  return { linked: true, project: { code: link.project.code, name: link.project.name }, tasks };
}

module.exports = { ticketOnProject, tasksForProject };
