const { z } = require('zod');
const prisma = require('../../config/db');
const { wonSeats } = require('./closureMatrix.service');

// Closure rate (Reports > Closure rate), month by month:
//   rate % = seats closed IN the month / total seats of the requirements CREATED in the month x 100.
// "Seats closed" is the same count as Reports > Client-wise closures (closureMatrix.wonSeats), whenever the requirement was created, so
// the two reports agree. A month can therefore be above 100% (older requirements closing), and has no rate when nothing new was created.
// Rows are "All requirements", or one row per recruiter / sales POC / BDA POC (Group by). The filters narrow the requirements first:
//   Sales POC     = the requirement's sales owner
//   BDA POC       = who brought the client (account.origin_owner, else the account owner), as in the BDA reports
//   Recruiter     = anyone assigned to the requirement as a recruiter (a requirement with two recruiters counts for each of them, so
//                   the recruiter rows can add up to more than the "All" row)
// Every number opens the requirements behind it (records()), built from the same list, so a count and its list always agree.
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_MS = 5.5 * 60 * 60 * 1000;
const RECORDS_LIMIT = 1000;
const MAX_MONTHS = 60;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.preprocess((v) => (v === '' ? undefined : v), z.string().uuid().optional());
const optionalEnum = (values) => z.preprocess((v) => (v === '' ? undefined : v), z.enum(values).optional());

const schema = z.object({
  date_from: day,
  date_to: day,
  group_by: z.preprocess((v) => (v === '' || v === undefined ? 'none' : v), z.enum(['none', 'recruiter', 'sales', 'bda'])),
  sales_id: uuid,
  bda_id: uuid,
  recruiter_id: uuid,
  req_type: optionalEnum(['managed_services', 'recruitment', 'project', 'internal_hiring']),
});
// The records behind one number: the same filters plus one row and / or one month. `row` is a person's id or "none" (nobody).
const recordsSchema = schema.extend({
  row: z.preprocess((v) => (v === '' ? undefined : v), z.union([z.string().uuid(), z.literal('none')]).optional()),
  month: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{4}-\d{2}$/).optional()),
});

const istMonth = (date) => new Date(date.getTime() + IST_MS).toISOString().slice(0, 7);
const istDay = (date) => new Date(date.getTime() + IST_MS).toISOString().slice(0, 10);
const rateOf = (closed, total) => (total ? Number(((closed / total) * 100).toFixed(2)) : null);
const closedIn = (r, month) => (month ? r.closed_by_month[month] || 0 : Object.values(r.closed_by_month).reduce((n, c) => n + c, 0));

function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ey, em] = to.slice(0, 7).split('-').map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < MAX_MONTHS) {
    out.push({ key: `${y}-${String(m).padStart(2, '0')}`, label: `${MONTHS_SHORT[m - 1]} ${y}` });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** The requirements of the report: created in the window, or with a seat closed in it. One plain object each; people filters come after. */
async function loadRequirements(orgId, q) {
  const from = new Date(`${q.date_from.slice(0, 7)}-01T00:00:00.000+05:30`);
  const [ty, tm] = q.date_to.slice(0, 7).split('-').map(Number);
  // the first instant (IST) of the month after the last month
  const to = new Date(`${tm === 12 ? ty + 1 : ty}-${String(tm === 12 ? 1 : tm + 1).padStart(2, '0')}-01T00:00:00.000+05:30`);
  const closedByReq = new Map();
  for (const { requirement, month } of await wonSeats(orgId, q.date_from.slice(0, 7), q.date_to.slice(0, 7), q.req_type)) {
    const counts = closedByReq.get(requirement.id) || {};
    counts[month] = (counts[month] || 0) + 1;
    closedByReq.set(requirement.id, counts);
  }
  const rows = await prisma.requirement.findMany({
    // the company comes from the client account, as in the other reports (older requirements have no org_id of their own);
    // client accounts only, the same rows as Client-wise closures
    where: {
      deleted_at: null,
      account: { org_id: orgId, deleted_at: null, type: 'client', is_project: false },
      OR: [{ created_at: { gte: from, lt: to } }, { id: { in: [...closedByReq.keys()] } }],
      ...(q.req_type ? { req_type: q.req_type } : {}),
    },
    select: {
      id: true, title: true, req_type: true, status: true, created_at: true, seats_total: true,
      account: { select: { id: true, name: true, owner: { select: { id: true, name: true } }, origin_owner: { select: { id: true, name: true } } } },
      sales_owner: { select: { id: true, name: true } },
      assignments: { where: { role_on_req: 'recruiter' }, select: { user: { select: { id: true, name: true } } } },
      seats: { select: { seat_status: true } },
    },
    orderBy: { created_at: 'asc' },
  });
  return rows.map((r) => {
    const createdHere = r.created_at >= from && r.created_at < to;
    const bda = r.account?.origin_owner || r.account?.owner || null;
    const recruiters = [...new Map(r.assignments.filter((a) => a.user).map((a) => [a.user.id, a.user])).values()];
    return {
      id: r.id, title: r.title, req_type: r.req_type, status: r.status, created_at: r.created_at,
      month: createdHere ? istMonth(r.created_at) : null, // null = created outside the period, listed for its closures
      client: r.account ? { id: r.account.id, name: r.account.name } : null,
      sales: r.sales_owner ? { id: r.sales_owner.id, name: r.sales_owner.name } : null,
      bda: bda ? { id: bda.id, name: bda.name } : null,
      recruiters,
      seats_total: createdHere ? r.seats.length || r.seats_total || 0 : 0,
      closed_by_month: closedByReq.get(r.id) || {},
    };
  });
}

/** The people who appear on the requirements of the window, for the filter lists (before the people filters narrow anything). */
function peopleOptions(all) {
  const pick = (get) => {
    const map = new Map();
    for (const r of all) for (const p of [].concat(get(r) || [])) if (p) map.set(p.id, p.name);
    return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  };
  return { sales: pick((r) => r.sales), bda: pick((r) => r.bda), recruiters: pick((r) => r.recruiters) };
}

function narrow(all, q) {
  return all.filter((r) => (!q.sales_id || r.sales?.id === q.sales_id)
    && (!q.bda_id || r.bda?.id === q.bda_id)
    && (!q.recruiter_id || r.recruiters.some((p) => p.id === q.recruiter_id)));
}

/** The row(s) a requirement counts in for the chosen grouping: [{ id, name }]. */
function rowsOf(r, groupBy, q) {
  if (groupBy === 'none') return [{ id: 'all', name: 'All requirements' }];
  if (groupBy === 'sales') return [r.sales || { id: 'none', name: 'No sales POC' }];
  if (groupBy === 'bda') return [r.bda || { id: 'none', name: 'No BDA POC' }];
  const list = q.recruiter_id ? r.recruiters.filter((p) => p.id === q.recruiter_id) : r.recruiters; // filtered to one recruiter: only that row
  return list.length ? list : [{ id: 'none', name: 'No recruiter assigned' }];
}

const cellOf = () => ({ requirements: 0, seats_total: 0, seats_closed: 0, rate: null });
/** Add a requirement to a cell: its new seats if it was created in the cell's month(s), and the seats it closed in them. */
function addTo(cell, r, month) {
  if (r.month && (!month || r.month === month)) {
    cell.requirements += 1;
    cell.seats_total += r.seats_total;
  }
  cell.seats_closed += closedIn(r, month);
  cell.rate = rateOf(cell.seats_closed, cell.seats_total);
}
const monthsOf = (r) => [...new Set([...(r.month ? [r.month] : []), ...Object.keys(r.closed_by_month)])];

async function closureRate(orgId, query) {
  const q = schema.parse(query);
  const months = monthsBetween(q.date_from, q.date_to);
  const all = await loadRequirements(orgId, q);
  const list = narrow(all, q);
  const rows = new Map();
  const totals = { all: cellOf(), months: Object.fromEntries(months.map((m) => [m.key, cellOf()])) };
  for (const r of list) {
    addTo(totals.all, r);
    for (const m of monthsOf(r)) addTo(totals.months[m] || (totals.months[m] = cellOf()), r, m);
    for (const row of rowsOf(r, q.group_by, q)) {
      if (!rows.has(row.id)) rows.set(row.id, { id: row.id, name: row.name, months: {}, all: cellOf() });
      const entry = rows.get(row.id);
      addTo(entry.all, r);
      for (const m of monthsOf(r)) addTo(entry.months[m] || (entry.months[m] = cellOf()), r, m);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => (a.id === 'none') - (b.id === 'none') || a.name.localeCompare(b.name));
  return { months, group_by: q.group_by, rows: sorted, totals, people: peopleOptions(all) };
}

async function closureRateRecords(orgId, query) {
  const q = recordsSchema.parse(query);
  const all = await loadRequirements(orgId, q);
  let list = narrow(all, q);
  if (q.month) list = list.filter((r) => monthsOf(r).includes(q.month));
  if (q.row && q.group_by !== 'none') list = list.filter((r) => rowsOf(r, q.group_by, q).some((x) => x.id === q.row));
  const seatsIn = (r) => (q.month && r.month !== q.month ? 0 : r.seats_total); // new seats count only in the month of creation
  const records = list.slice(0, RECORDS_LIMIT).map((r) => ({
    id: r.id,
    title: r.title,
    path: `/requirements/${r.id}`,
    client: r.client,
    created: istDay(r.created_at),
    status: r.status,
    sales: r.sales?.name || null,
    bda: r.bda?.name || null,
    recruiters: r.recruiters.map((p) => p.name),
    seats_total: seatsIn(r),
    seats_closed: closedIn(r, q.month),
  }));
  return {
    total: list.length,
    truncated: list.length > RECORDS_LIMIT,
    seats_total: list.reduce((n, r) => n + seatsIn(r), 0),
    seats_closed: list.reduce((n, r) => n + closedIn(r, q.month), 0),
    records,
  };
}

module.exports = { closureRate, closureRateRecords };
