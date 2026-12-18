const { z } = require('zod');
const prisma = require('../../config/db');

// Reports > Skills trend: which skills the market is asking for and which candidates are coming, month by month.
//   Requirements = requirements created in the month, counted under each skill of their tech stack.
//   Profiles     = candidate profiles added in the month, counted under each skill they list.
// A requirement (or profile) with several skills counts once under each of them, so skill rows can add up to more than the month's total.
// Skills are matched without regard to case or spacing ("Java", "java " and "JAVA" are one skill) and shown the way they are most often written.
// "Primary skills" (default) counts only the main tech stack; "All skills" adds the secondary ones. The window is whole months (IST).
// Every number opens the requirements / profiles behind it (records()), built from the same list, so a count and its list always agree.
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_MS = 5.5 * 60 * 60 * 1000;
const RECORDS_LIMIT = 1000;
const MAX_MONTHS = 36;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const blank = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
const schema = z.object({
  date_from: day,
  date_to: day,
  skill_scope: z.preprocess((v) => (v === '' || v === undefined ? 'primary' : v), z.enum(['primary', 'all'])),
  top: z.preprocess((v) => (v === '' || v === undefined ? 10 : Number(v)), z.number().int().min(3).max(30)),
  search: blank(z.string().trim().max(60)),
  req_type: blank(z.enum(['managed_services', 'recruitment', 'project', 'internal_hiring'])),
  account_id: blank(z.string().uuid()),
  source: blank(z.enum(['direct', 'vendor', 'linkedin'])),
});
const recordsSchema = schema.extend({
  metric: z.enum(['requirements', 'profiles']),
  // a skill key, "*" (any of the skills shown), or "none" (no skill listed)
  skill: blank(z.string().trim().max(80)),
  month: blank(z.string().regex(/^\d{4}-\d{2}$/)),
});

const istMonth = (date) => new Date(date.getTime() + IST_MS).toISOString().slice(0, 7);
const istDay = (date) => new Date(date.getTime() + IST_MS).toISOString().slice(0, 10);
const keyOf = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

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

const windowOf = (q) => {
  const from = new Date(`${q.date_from.slice(0, 7)}-01T00:00:00.000+05:30`);
  const [ty, tm] = q.date_to.slice(0, 7).split('-').map(Number);
  const to = new Date(`${tm === 12 ? ty + 1 : ty}-${String(tm === 12 ? 1 : tm + 1).padStart(2, '0')}-01T00:00:00.000+05:30`);
  return { from, to };
};

/** The skills an item lists under the chosen scope: [{ key, label }], each skill once. */
function skillsOf(primary, secondary, scope) {
  const seen = new Map();
  for (const raw of scope === 'all' ? [...(primary || []), ...(secondary || [])] : primary || []) {
    const key = keyOf(raw);
    if (key && !seen.has(key)) seen.set(key, String(raw).trim().replace(/\s+/g, ' '));
  }
  return [...seen].map(([key, label]) => ({ key, label }));
}

/** Requirements and profiles of the window with their skills. Plain objects; the skill ranking comes after. */
async function load(orgId, q) {
  const { from, to } = windowOf(q);
  const [reqRows, profRows] = await Promise.all([
    prisma.requirement.findMany({
      where: {
        deleted_at: null,
        created_at: { gte: from, lt: to },
        account: { org_id: orgId, deleted_at: null, ...(q.account_id ? { id: q.account_id } : {}) },
        ...(q.req_type ? { req_type: q.req_type } : {}),
      },
      select: {
        id: true, title: true, status: true, req_type: true, seats_total: true, created_at: true, primary_tech_stack: true, secondary_tech_stack: true,
        account: { select: { id: true, name: true } },
      },
      orderBy: { created_at: 'desc' },
    }),
    prisma.profile.findMany({
      where: { deleted_at: null, created_at: { gte: from, lt: to }, ...(q.source ? { source: q.source } : {}) },
      select: {
        id: true, name: true, source: true, created_at: true, current_designation: true, total_experience_years: true, primary_skills: true, secondary_skills: true,
        vendor_account: { select: { name: true } },
      },
      orderBy: { created_at: 'desc' },
    }),
  ]);
  const requirements = reqRows.map((r) => ({ ...r, month: istMonth(r.created_at), skills: skillsOf(r.primary_tech_stack, r.secondary_tech_stack, q.skill_scope) }));
  const profiles = profRows.map((p) => ({ ...p, month: istMonth(p.created_at), skills: skillsOf(p.primary_skills, p.secondary_skills, q.skill_scope) }));
  return { requirements, profiles };
}

/** Counts per skill (top N by requirements + profiles, after the skill search) and the skills shown. */
function rank(data, q) {
  const stats = new Map();
  const labels = new Map(); // key -> Map(label -> uses), to show the commonest spelling
  const touch = (metric, item) => {
    for (const s of item.skills) {
      const cur = stats.get(s.key) || { key: s.key, requirements: new Set(), profiles: new Set() };
      cur[metric].add(item.id);
      stats.set(s.key, cur);
      const l = labels.get(s.key) || new Map();
      l.set(s.label, (l.get(s.label) || 0) + 1);
      labels.set(s.key, l);
    }
  };
  data.requirements.forEach((r) => touch('requirements', r));
  data.profiles.forEach((p) => touch('profiles', p));
  const labelOf = (key) => [...labels.get(key)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const needle = keyOf(q.search);
  const ranked = [...stats.values()]
    .filter((s) => !needle || s.key.includes(needle))
    .sort((a, b) => (b.requirements.size + b.profiles.size) - (a.requirements.size + a.profiles.size) || a.key.localeCompare(b.key));
  return { ranked, shown: ranked.slice(0, q.top), labelOf, matching: ranked.length };
}

async function skillsTrend(orgId, query) {
  const q = schema.parse(query);
  if (q.date_to < q.date_from) return { error: 'bad_dates' };
  const data = await load(orgId, q);
  const { shown, labelOf, matching } = rank(data, q);
  const months = monthsBetween(q.date_from, q.date_to);
  const byMonth = (set, items) => {
    const out = {};
    for (const it of items) if (set.has(it.id)) out[it.month] = (out[it.month] || 0) + 1;
    return out;
  };
  const skills = shown.map((s) => ({
    key: s.key,
    label: labelOf(s.key),
    requirements: { total: s.requirements.size, by_month: byMonth(s.requirements, data.requirements) },
    profiles: { total: s.profiles.size, by_month: byMonth(s.profiles, data.profiles) },
  }));
  // "any of the skills shown": each requirement / profile once, however many of the shown skills it lists
  const shownKeys = new Set(shown.map((s) => s.key));
  const any = (items) => {
    const hit = items.filter((i) => i.skills.some((s) => shownKeys.has(s.key)));
    const by = {};
    hit.forEach((i) => { by[i.month] = (by[i.month] || 0) + 1; });
    return { total: hit.length, by_month: by };
  };
  const noSkills = (items) => items.filter((i) => i.skills.length === 0).length;
  // the client filter's choices: the company's clients
  const clients = await prisma.account.findMany({ where: { org_id: orgId, deleted_at: null, type: 'client', is_project: false }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 500 });
  return {
    clients,
    months,
    skills,
    totals: { requirements: any(data.requirements), profiles: any(data.profiles) },
    summary: {
      requirements: data.requirements.length,
      profiles: data.profiles.length,
      skills_matching: matching,
      skills_shown: skills.length,
      no_skills: { requirements: noSkills(data.requirements), profiles: noSkills(data.profiles) },
    },
  };
}

/** The requirements or profiles behind one number (a cell, a skill total, a month total, a tile). */
async function skillsTrendRecords(orgId, query) {
  const q = recordsSchema.parse(query);
  const data = await load(orgId, q);
  const items = data[q.metric];
  const { shown } = rank(data, q);
  const shownKeys = new Set(shown.map((s) => s.key));
  let list = items;
  if (q.month) list = list.filter((i) => i.month === q.month);
  if (q.skill === 'none') list = list.filter((i) => i.skills.length === 0);
  else if (q.skill === '*') list = list.filter((i) => i.skills.some((s) => shownKeys.has(s.key)));
  else if (q.skill) list = list.filter((i) => i.skills.some((s) => s.key === keyOf(q.skill)));
  const shape = q.metric === 'requirements'
    ? (r) => ({
      id: r.id, title: r.title, path: `/requirements/${r.id}`, client: r.account ? { id: r.account.id, name: r.account.name } : null,
      created: istDay(r.created_at), status: r.status, seats_total: r.seats_total, skills: r.skills.map((s) => s.label),
    })
    : (p) => ({
      id: p.id, title: p.name, path: `/profiles/${p.id}`, designation: p.current_designation || null,
      experience: p.total_experience_years == null ? null : Number(p.total_experience_years), source: p.source, vendor: p.vendor_account?.name || null,
      created: istDay(p.created_at), skills: p.skills.map((s) => s.label),
    });
  return { metric: q.metric, total: list.length, truncated: list.length > RECORDS_LIMIT, records: list.slice(0, RECORDS_LIMIT).map(shape) };
}

module.exports = { skillsTrend, skillsTrendRecords, schema, recordsSchema, keyOf, skillsOf };
