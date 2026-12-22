const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const prisma = require('../../config/db');
const { istDay } = require('./delphicone.service');

// Delphic One > Performance (docs/features/DELPHIC-ONE-LEAD-PERFORMANCE.md): for each BDA / Sales person and each day, what they did with leads:
// leads brought, meetings scheduled and held, follow-ups and calls, demos scheduled and done, trials started, and how many became Active or
// Not active. The same idea as Reports > Monthly performance review in Delphic Global. Every count opens the records behind it (`details`).
// Days are Indian calendar days. The admin sees everyone; a BDA or Sales person sees only their own row.

const METRICS = [
  { key: 'leads_added', label: 'Leads brought', hint: 'New leads the person brought (a BDA is the one who brought it; Sales who adds a lead brings it too).' },
  { key: 'meetings_scheduled', label: 'Meetings scheduled', hint: 'Meetings planned, counted on the day they were planned.' },
  { key: 'meetings_held', label: 'Meetings held', hint: 'Meetings that took place, counted on the day of the meeting.' },
  { key: 'meetings_attended', label: 'Meetings attended', hint: 'Held meetings where the person is tagged as an attendee.' },
  { key: 'followups', label: 'Follow-ups & calls', hint: 'Follow-ups, calls and emails logged as done.' },
  { key: 'demos_scheduled', label: 'Demos scheduled', hint: 'Demos planned, counted on the day they were planned.' },
  { key: 'demos_held', label: 'Demos done', hint: 'Demos that took place, counted on the day of the demo.' },
  { key: 'trials_started', label: 'Trials started', hint: 'Leads moved to the Trial stage.' },
  { key: 'became_active', label: 'Became Active', hint: 'Leads that became customers.' },
  { key: 'not_active', label: 'Not active', hint: 'Leads marked Not active (lost).' },
];
const SNAPSHOTS = [
  { key: 'open_leads', label: 'Open leads now', hint: 'Leads not yet Active or Not active that the person brought or works.' },
  { key: 'customers', label: 'Customers managed', hint: 'Customers (on trial or Active) the person manages.' },
];
const KEYS = new Set([...METRICS, ...SNAPSHOTS].map((m) => m.key));
const STAGE_METRIC = { trial: 'trials_started', won: 'became_active', lost: 'not_active' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const addDays = (s, n) => new Date(new Date(`${s}T00:00:00.000Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const addMonth = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const istStart = (s) => new Date(`${s}T00:00:00+05:30`);

function rangeOf({ from, to } = {}) {
  const today = istDay(new Date());
  const f = from && DAY.test(from) ? from : `${today.slice(0, 7)}-01`;
  const t = to && DAY.test(to) ? to : today;
  if (f > t) return { error: 'bad_range' };
  if ((new Date(t) - new Date(f)) / 86400000 + 1 > MAX_DAYS) return { error: 'range_too_long' };
  return { from: f, to: t };
}

async function namesOf(ids) {
  const list = [...new Set(ids.filter(Boolean))];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Every countable thing that happened in the range: one event per lead brought and per logged activity or stage move. */
async function collect(orgId, from, to) {
  const start = istStart(from);
  const end = new Date(istStart(to).getTime() + 86400000);
  const inRange = (d) => d >= from && d <= to;
  const added = await prisma.doxLead.findMany({ where: { org_id: orgId, deleted_at: null, created_at: { gte: start, lt: end } }, select: { id: true, created_at: true, bda_user_id: true, created_by: true, origin_user_id: true } });
  const notes = await prisma.doxLeadNote.findMany({
    where: { org_id: orgId, kind: { not: 'assign' }, OR: [{ created_at: { gte: start, lt: end } }, { on_date: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } }] },
    orderBy: { created_at: 'asc' },
  });
  // notes on a deleted lead do not count
  const alive = new Set((notes.length ? await prisma.doxLead.findMany({ where: { id: { in: [...new Set(notes.map((n) => n.lead_id))] }, org_id: orgId, deleted_at: null }, select: { id: true } }) : []).map((l) => l.id));
  const events = added.map((l) => ({ metric: 'leads_added', actor: l.origin_user_id || l.bda_user_id || l.created_by, day: istDay(l.created_at), lead_id: l.id, kind: 'lead', status: null, note: null, at: l.created_at }));
  for (const n of notes) {
    if (!alive.has(n.lead_id)) continue;
    const logged = istDay(n.created_at);
    const onDay = n.on_date ? ymd(n.on_date) : logged;
    const base = { actor: n.created_by, lead_id: n.lead_id, kind: n.kind, status: n.status, note: n.note, at: n.created_at, note_id: n.id, meeting_at: n.meeting_at, mode: n.meeting_mode, location: n.location, attendee_ids: n.attendee_ids || [] };
    if (n.kind === 'meeting' || n.kind === 'demo') {
      const [planned, held] = n.kind === 'meeting' ? ['meetings_scheduled', 'meetings_held'] : ['demos_scheduled', 'demos_held'];
      // planned counts on the day it was planned (even once it is done or cancelled); held on the day it took place; attended once per tagged person
      if (n.was_planned && inRange(logged)) events.push({ ...base, metric: planned, day: logged });
      if (n.status === 'done' && inRange(onDay)) {
        events.push({ ...base, metric: held, day: onDay });
        if (n.kind === 'meeting') for (const a of new Set(n.attendee_ids || [])) events.push({ ...base, metric: 'meetings_attended', actor: a, day: onDay });
      }
    } else if (['follow_up', 'call', 'email'].includes(n.kind) && n.status === 'done' && inRange(onDay)) {
      events.push({ ...base, metric: 'followups', day: onDay });
    }
    if (n.stage_to && STAGE_METRIC[n.stage_to] && inRange(logged)) events.push({ ...base, metric: STAGE_METRIC[n.stage_to], day: logged, kind: 'stage', status: null });
  }
  return events;
}

// Who is asking decides whose numbers they get: the admin everyone's (or one person's), everyone else only their own.
const actorFilter = (user, userId) => (user.role === 'admin' ? userId || null : user.id);
const zero = () => Object.fromEntries(METRICS.map((m) => [m.key, 0]));

async function report(orgId, user, q = {}) {
  const r = rangeOf(q);
  if (r.error) return r;
  const only = actorFilter(user, q.user_id);
  const events = (await collect(orgId, r.from, r.to)).filter((e) => e.actor && (!only || e.actor === only));

  const members = await prisma.orgMembership.findMany({ where: { org_id: orgId, role: { in: ['admin', 'bda', 'sales'] }, person: { active: true } }, select: { role: true, person: { select: { id: true, name: true } } } });
  const roleOf = new Map(members.map((m) => [m.person.id, m.role]));
  const nameOf = new Map(members.map((m) => [m.person.id, m.person.name]));
  for (const [id, name] of await namesOf(events.map((e) => e.actor))) if (!nameOf.has(id)) nameOf.set(id, name);

  const people = new Map();
  for (const m of members) if (m.role !== 'admin' && (!only || m.person.id === only)) people.set(m.person.id, zero());
  const days = new Map();
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.set(d, zero());
  const totals = zero();
  // month by month: for every month the range touches, each person's counts (a month at the edge of the range counts only the days inside it)
  const monthly = new Map();
  for (const d of days.keys()) { const m = d.slice(0, 7); if (!monthly.has(m)) monthly.set(m, { totals: zero(), people: new Map([...people.keys()].map((id) => [id, zero()])) }); }
  for (const e of events) {
    if (!people.has(e.actor)) { people.set(e.actor, zero()); for (const m of monthly.values()) m.people.set(e.actor, zero()); }
    people.get(e.actor)[e.metric] += 1;
    days.get(e.day)[e.metric] += 1;
    totals[e.metric] += 1;
    const m = monthly.get(e.day.slice(0, 7));
    m.people.get(e.actor)[e.metric] += 1;
    m.totals[e.metric] += 1;
  }

  // where things stand now (not tied to the dates)
  const [openLeads, customers] = await Promise.all([
    prisma.doxLead.findMany({ where: { org_id: orgId, deleted_at: null, stage: { notIn: ['won', 'lost'] } }, select: { bda_user_id: true, sales_user_id: true, created_by: true } }),
    prisma.doxCustomer.findMany({ where: { org_id: orgId, deleted_at: null, status: { in: ['trial', 'active'] }, owner_user_id: { not: null } }, select: { owner_user_id: true } }),
  ]);
  const open = new Map();
  for (const l of openLeads) for (const id of new Set([l.bda_user_id || l.created_by, l.sales_user_id].filter(Boolean))) open.set(id, (open.get(id) || 0) + 1);
  const managed = new Map();
  for (const c of customers) managed.set(c.owner_user_id, (managed.get(c.owner_user_id) || 0) + 1);

  const rows = [...people.entries()].map(([id, counts]) => ({ id, name: nameOf.get(id) || 'Former team member', role: roleOf.get(id) || null, ...counts, open_leads: open.get(id) || 0, customers: managed.get(id) || 0 }))
    .sort((a, b) => b.leads_added - a.leads_added || b.meetings_held - a.meetings_held || a.name.localeCompare(b.name));
  const dayRows = [...days.entries()].map(([date, counts]) => ({ date, ...counts })).reverse();
  const byMonth = [...monthly.entries()].map(([month, m]) => {
    const from = month === r.from.slice(0, 7) ? r.from : `${month}-01`;
    const to = month === r.to.slice(0, 7) ? r.to : addDays(`${addMonth(month)}-01`, -1);
    return { from, to, partial: from !== `${month}-01` || to !== addDays(`${addMonth(month)}-01`, -1), month, totals: m.totals, people: [...m.people.entries()].map(([id, counts]) => ({ id, name: nameOf.get(id) || 'Former team member', role: roleOf.get(id) || null, ...counts }))
      .sort((a, b) => b.leads_added - a.leads_added || b.meetings_held - a.meetings_held || a.name.localeCompare(b.name)) };
  }).reverse();
  return { from: r.from, to: r.to, scope: user.role === 'admin' ? 'all' : 'own', metrics: METRICS, snapshots: SNAPSHOTS, people: rows, totals, days: dayRows, months: byMonth };
}

const workOf = async (orgId, leadIds) => {
  const notes = leadIds.length ? await prisma.doxLeadNote.findMany({ where: { org_id: orgId, lead_id: { in: leadIds }, kind: { notIn: ['assign', 'stage', 'edit'] } }, select: { lead_id: true, kind: true, status: true, created_at: true } }) : [];
  const by = new Map();
  for (const n of notes) {
    const w = by.get(n.lead_id) || { activities: 0, meetings: 0, followups: 0, demos: 0, last_activity: null };
    w.activities += 1;
    if (n.kind === 'meeting' && n.status === 'done') w.meetings += 1;
    if (['follow_up', 'call', 'email'].includes(n.kind) && n.status === 'done') w.followups += 1;
    if (n.kind === 'demo' && n.status === 'done') w.demos += 1;
    if (!w.last_activity || n.created_at > w.last_activity) w.last_activity = n.created_at;
    by.set(n.lead_id, w);
  }
  return by;
};

/** The records behind one count: leads (with how much work was done on each) or the logged activities. */
async function details(orgId, user, q = {}) {
  if (!KEYS.has(q.metric)) return { error: 'bad_metric' };
  const r = rangeOf(q);
  if (r.error) return r;
  const only = actorFilter(user, q.user_id);

  if (q.metric === 'customers') {
    const rows = await prisma.doxCustomer.findMany({ where: { org_id: orgId, deleted_at: null, status: { in: ['trial', 'active'] }, owner_user_id: only || { not: null } }, orderBy: { name: 'asc' }, take: 1000 });
    const names = await namesOf(rows.map((c) => c.owner_user_id));
    return { type: 'customers', rows: rows.map((c) => ({ id: c.id, company: c.name, status: c.status, monthly_value: Number(c.monthly_value || 0), owner: names.get(c.owner_user_id) || null, started_on: ymd(c.started_on) })) };
  }

  let events;
  if (q.metric === 'open_leads') {
    const leads = await prisma.doxLead.findMany({ where: { org_id: orgId, deleted_at: null, stage: { notIn: ['won', 'lost'] }, ...(only ? { OR: [{ bda_user_id: only }, { sales_user_id: only }, { created_by: only, bda_user_id: null }] } : {}) }, select: { id: true, created_at: true, bda_user_id: true, created_by: true }, take: 1000 });
    events = leads.map((l) => ({ metric: 'open_leads', actor: l.bda_user_id || l.created_by, day: istDay(l.created_at), lead_id: l.id, kind: 'lead', status: null, note: null, at: l.created_at }));
  } else {
    events = (await collect(orgId, r.from, r.to)).filter((e) => e.metric === q.metric && e.actor && (!only || e.actor === only) && (!q.day || e.day === q.day));
  }
  events = events.slice(0, 1000);
  const leads = events.length ? await prisma.doxLead.findMany({ where: { id: { in: [...new Set(events.map((e) => e.lead_id))] }, org_id: orgId } }) : [];
  const leadBy = new Map(leads.map((l) => [l.id, l]));
  const names = await namesOf([...events.map((e) => e.actor), ...events.flatMap((e) => e.attendee_ids || []), ...leads.flatMap((l) => [l.bda_user_id, l.sales_user_id])]);
  const work = await workOf(orgId, [...leadBy.keys()]);
  const rows = events.map((e) => {
    const l = leadBy.get(e.lead_id) || {};
    return {
      lead_id: e.lead_id, company: l.company_name || '', stage: l.stage || null, bda: names.get(l.bda_user_id) || null, sales: names.get(l.sales_user_id) || null, by: names.get(e.actor) || null,
      day: e.day, kind: e.kind, status: e.status, note: e.note, source: l.source || null, meeting_at: e.meeting_at || null, mode: e.mode || null, location: e.location || null, attendees: (e.attendee_ids || []).map((a) => names.get(a)).filter(Boolean), work: work.get(e.lead_id) || { activities: 0, meetings: 0, followups: 0, demos: 0, last_activity: null },
    };
  }).sort((a, b) => b.day.localeCompare(a.day) || a.company.localeCompare(b.company));
  return { type: ['leads_added', 'open_leads'].includes(q.metric) ? 'leads' : 'activities', rows };
}

/** The report as an Excel workbook: a sheet per person and a sheet per day. */
async function exportWorkbook(orgId, user, q = {}) {
  const rep = await report(orgId, user, q);
  if (rep.error) return rep;
  const wb = new ExcelJS.Workbook();
  const cols = (first) => [first, ...METRICS.map((m) => ({ header: m.label, key: m.key, width: 16 }))];
  const people = wb.addWorksheet('By person');
  people.columns = [...cols({ header: 'Person', key: 'name', width: 28 }), { header: 'Role', key: 'role', width: 10 }, ...SNAPSHOTS.map((m) => ({ header: m.label, key: m.key, width: 16 }))];
  for (const p of rep.people) people.addRow(p);
  people.addRow({ name: 'Total', ...rep.totals });
  const daily = wb.addWorksheet('By day');
  daily.columns = cols({ header: 'Date', key: 'date', width: 14 });
  for (const d of rep.days) daily.addRow(d);
  const monthly = wb.addWorksheet('By month');
  monthly.columns = [{ header: 'Month', key: 'month', width: 12 }, ...cols({ header: 'Person', key: 'name', width: 28 }).slice(0)];
  for (const m of rep.months) {
    for (const p of m.people) monthly.addRow({ month: m.month, ...p });
    monthly.addRow({ month: m.month, name: 'Total', ...m.totals });
  }
  for (const sheet of [people, daily, monthly]) sheet.getRow(1).font = { bold: true };
  return { workbook: wb, from: rep.from, to: rep.to };
}

/** The report as a PDF: the people table and the day table (first 200 days). */
async function exportPdf(orgId, user, q = {}) {
  const rep = await report(orgId, user, q);
  if (rep.error) return rep;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28 });
  const cols = rep.metrics;
  const table = (title, first, rows, totalRow) => {
    doc.fontSize(14).fillColor('#102a43').text(title).moveDown(0.4);
    const w = (doc.page.width - 56 - 120) / cols.length;
    const line = (cells, bold) => {
      if (doc.y > doc.page.height - 50) doc.addPage();
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor('#1f2933');
      doc.text(String(cells[0]), 28, y, { width: 116 });
      cells.slice(1).forEach((c, i) => doc.text(String(c), 148 + i * w, y, { width: w - 4, align: 'right' }));
      doc.y = y + (bold ? 24 : 14);
    };
    line([first, ...cols.map((c) => c.label)], true);
    for (const r of rows) line(r);
    if (totalRow) line(totalRow, true);
    doc.moveDown();
  };
  doc.fontSize(18).fillColor('#102a43').text('Delphic One: lead performance').fontSize(10).fillColor('#486581').text(`${rep.from} to ${rep.to}`).moveDown();
  table('By person', 'Person', rep.people.map((p) => [p.name, ...cols.map((c) => p[c.key])]), ['Total', ...cols.map((c) => rep.totals[c.key])]);
  doc.addPage();
  table('By day', 'Day', rep.days.slice(0, 200).map((d) => [d.date, ...cols.map((c) => d[c.key])]), ['Total', ...cols.map((c) => rep.totals[c.key])]);
  doc.end();
  return { doc, from: rep.from, to: rep.to };
}

module.exports = { METRICS, SNAPSHOTS, report, details, exportWorkbook, exportPdf };
