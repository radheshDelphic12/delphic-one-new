const prisma = require('../../config/db');

// Public holidays marked on ONE project (project timesheet / project settings). They add to the holidays of the calendar the
// project follows, without touching that calendar - so other projects and the office calendar are not affected. Whether a public
// holiday is billed to the client is the project's own setting (Account.public_holidays_billable, see billing.engine).

const ymd = (d) => d.toISOString().slice(0, 10);

/** date (YYYY-MM-DD) -> label of the holidays marked on the project between two dates. */
async function marked(orgId, accountId, from, to) {
  if (!accountId) return new Map();
  const rows = await prisma.projectHoliday.findMany({ where: { org_id: orgId, account_id: accountId, date: { gte: from, lte: to } }, select: { date: true, label: true } });
  return new Map(rows.map((r) => [ymd(r.date), r.label]));
}

async function projectOf(orgId, accountId) {
  return prisma.account.findFirst({ where: { id: accountId, org_id: orgId, type: 'client' }, select: { id: true, public_holidays_billable: true } });
}

/** The month's public holidays of a project: the calendar's (read only here) and the ones marked on the project. */
async function list(orgId, accountId, { year, month }) {
  const project = await projectOf(orgId, accountId);
  if (!project) return { error: 'project_not_found' };
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 0));
  const calendarsService = require('./calendars.service');
  const mapping = await prisma.projectCalendar.findFirst({ where: { org_id: orgId, account_id: accountId }, select: { calendar: { select: { id: true, name: true } } } });
  const calendar = mapping?.calendar || (await calendarsService.defaultCalendar(orgId));
  const [fromCalendar, own] = await Promise.all([
    calendar ? prisma.calendarHoliday.findMany({ where: { calendar_id: calendar.id, is_working_day: false, date: { gte: from, lte: to } }, select: { date: true, label: true } }) : [],
    prisma.projectHoliday.findMany({ where: { org_id: orgId, account_id: accountId, date: { gte: from, lte: to } }, select: { id: true, date: true, label: true } }),
  ]);
  const byDate = new Map(fromCalendar.map((h) => [ymd(h.date), { date: ymd(h.date), label: h.label, source: 'calendar' }]));
  for (const h of own) byDate.set(ymd(h.date), { id: h.id, date: ymd(h.date), label: h.label, source: 'project' });
  return {
    billable: project.public_holidays_billable,
    calendar: calendar ? calendar.name : null,
    holidays: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

function audit(orgId, user, action, accountId, reason, snapshot) {
  return prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action, entity_type: 'account', entity_id: accountId, reason, snapshot } });
}

async function add(orgId, user, accountId, { date, label }) {
  if (!(await projectOf(orgId, accountId))) return { error: 'project_not_found' };
  const day = new Date(`${date}T00:00:00Z`);
  const row = await prisma.projectHoliday.upsert({
    where: { account_id_date: { account_id: accountId, date: day } },
    create: { org_id: orgId, account_id: accountId, date: day, label, created_by: user.id },
    update: { label },
  });
  await audit(orgId, user, 'project_holiday_add', accountId, `Public holiday on ${date}: ${label}`, { date, label });
  return { holiday: { id: row.id, date, label: row.label, source: 'project' } };
}

async function remove(orgId, user, accountId, holidayId) {
  const row = await prisma.projectHoliday.findFirst({ where: { id: holidayId, org_id: orgId, account_id: accountId } });
  if (!row) return { error: 'holiday_not_found' };
  await prisma.projectHoliday.delete({ where: { id: row.id } });
  await audit(orgId, user, 'project_holiday_remove', accountId, `Public holiday on ${ymd(row.date)} removed: ${row.label}`, { date: ymd(row.date), label: row.label });
  return { deleted: true };
}

module.exports = { marked, list, add, remove };
