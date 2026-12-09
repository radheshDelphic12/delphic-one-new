const { z } = require('zod');
const prisma = require('../../config/db');

// Closure rate (Reports > Closure rate): of the seats on the requirements CREATED in a month, how many are closed now.
//   rate % = seats closed / total seats x 100, per month of the requirement's creation date (IST).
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
const rateOf = (closed, total) => (total ? Number(((closed / total) * 100).toFixed(2)) : 0);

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

/** Every requirement created in the window (the req type applies here), one plain object each; the people filters come after. */
async function loadRequirements(orgId, q) {
  const from = new Date(`${q.date_from.slice(0, 7)}-01T00:00:00.000+05:30`);
  const [ty, tm] = q.date_to.slice(0, 7).split('-').map(Number);
  // the first instant (IST) of the month after the last month
  const to = new Date(`${tm === 12 ? ty + 1 : ty}-${String(tm === 12 ? 1 : tm + 1).padStart(2, '0')}-01T00:00:00.000+05:30`);
  const rows = await prisma.requirement.findMany({
    // the company comes from the client account, as in the other reports (older requirements have no org_id of their own)
    where: { account: { org_id: orgId, deleted_at: null }, created_at: { gte: from, lt: to }, ...(q.req_type ? { req_type: q.req_type } : {}) },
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
    const seats = r.seats.length || r.seats_total || 0;
    const closed = r.seats.filter((s) => s.seat_status === 'closed').length;
    const bda = r.account?.origin_owner || r.account?.owner || null;
    const recruiters = [...new Map(r.assignments.filter((a) => a.user).map((a) => [a.user.id, a.user])).values()];
    return {
      id: r.id, title: r.title, req_type: r.req_type, status: r.status, created_at: r.created_at, month: istMonth(r.created_at),
      client: r.account ? { id: r.account.id, name: r.account.name } : null,
      sales: r.sales_owner ? { id: r.sales_owner.id, name: r.sales_owner.name } : null,
      bda: bda ? { id: bda.id, name: bda.name } : null,
      recruiters,
      seats_total: seats,
      seats_closed: closed,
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

const cellOf = () => ({ requirements: 0, seats_total: 0, seats_closed: 0, rate: 0 });
function addTo(cell, r) {
  cell.requirements += 1;
  cell.seats_total += r.seats_total;
  cell.seats_closed += r.seats_closed;
  cell.rate = rateOf(cell.seats_closed, cell.seats_total);
}

async function closureRate(orgId, query) {
  const q = schema.parse(query);
  const months = monthsBetween(q.date_from, q.date_to);
  const all = await loadRequirements(orgId, q);
  const list = narrow(all, q);
  const rows = new Map();
  const totals = { all: cellOf(), months: Object.fromEntries(months.map((m) => [m.key, cellOf()])) };
  for (const r of list) {
    addTo(totals.all, r);
    addTo(totals.months[r.month] || (totals.months[r.month] = cellOf()), r);
    for (const row of rowsOf(r, q.group_by, q)) {
      if (!rows.has(row.id)) rows.set(row.id, { id: row.id, name: row.name, months: {}, all: cellOf() });
      const entry = rows.get(row.id);
      addTo(entry.all, r);
      addTo(entry.months[r.month] || (entry.months[r.month] = cellOf()), r);
    }
  }
  const sorted = [...rows.values()].sort((a, b) => (a.id === 'none') - (b.id === 'none') || a.name.localeCompare(b.name));
  return { months, group_by: q.group_by, rows: sorted, totals, people: peopleOptions(all) };
}

async function closureRateRecords(orgId, query) {
  const q = recordsSchema.parse(query);
  const all = await loadRequirements(orgId, q);
  let list = narrow(all, q);
  if (q.month) list = list.filter((r) => r.month === q.month);
  if (q.row && q.group_by !== 'none') list = list.filter((r) => rowsOf(r, q.group_by, q).some((x) => x.id === q.row));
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
    seats_total: r.seats_total,
    seats_closed: r.seats_closed,
    rate: rateOf(r.seats_closed, r.seats_total),
  }));
  return {
    total: list.length,
    truncated: list.length > RECORDS_LIMIT,
    seats_total: list.reduce((n, r) => n + r.seats_total, 0),
    seats_closed: list.reduce((n, r) => n + r.seats_closed, 0),
    records,
  };
}

module.exports = { closureRate, closureRateRecords };
