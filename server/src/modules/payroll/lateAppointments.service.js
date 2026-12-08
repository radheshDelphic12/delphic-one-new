const prisma = require('../../config/db');
const calendarsService = require('../calendars/calendars.service');

// People whose appointment date (the joining date when none is set - the day their pay starts) falls in the last 7 working days of
// a payroll month, so payroll can highlight them. Working days follow each person's own company calendar. Read only.

const LAST_WORKING_DAYS = 7;
const ymd = (d) => d.toISOString().slice(0, 10);

/** The date of the 7th working day counted back from the month end, on one calendar. */
async function cutoffOn(calendarId, start, end) {
  const rows = calendarId ? await prisma.calendarHoliday.findMany({ where: { calendar_id: calendarId, date: { gte: start, lte: end } }, select: { date: true, is_working_day: true } }) : [];
  const exception = new Map(rows.map((r) => [ymd(r.date), r.is_working_day]));
  let counted = 0;
  for (let day = new Date(end); day >= start; day.setUTCDate(day.getUTCDate() - 1)) {
    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
    if (exception.get(ymd(day)) ?? !weekend) counted += 1;
    if (counted === LAST_WORKING_DAYS) return ymd(day);
  }
  return ymd(start);
}

async function lateAppointments(orgId, { period_month: month, period_year: year }) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  const inMonth = { gte: start, lte: end };
  const members = await prisma.orgMembership.findMany({
    where: { org_id: orgId, worker_type: { not: 'contractor' }, OR: [{ appointment_date: inMonth }, { appointment_date: null, joined_at: inMonth }] },
    select: { id: true, employee_code: true, joined_at: true, appointment_date: true, person: { select: { name: true } } },
  });
  const cutoffs = new Map();
  const people = [];
  for (const m of members) {
    const from = m.appointment_date || m.joined_at;
    const calendar = await calendarsService.resolveCalendar(orgId, m.id, null);
    const key = calendar?.id || 'none';
    if (!cutoffs.has(key)) cutoffs.set(key, await cutoffOn(calendar?.id, start, end));
    if (ymd(from) >= cutoffs.get(key)) people.push({ org_membership_id: m.id, name: m.person?.name || 'Unknown', employee_code: m.employee_code, appointment_date: ymd(from) });
  }
  people.sort((a, b) => a.appointment_date.localeCompare(b.appointment_date) || a.name.localeCompare(b.name));
  return { period_month: month, period_year: year, working_days: LAST_WORKING_DAYS, people };
}

module.exports = { lateAppointments };
