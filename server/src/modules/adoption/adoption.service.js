const prisma = require('../../config/db');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');
const { FEATURES, DAY_THRESHOLDS } = require('./registry');
const { runProbe } = require('./probes');
const { featuresForScreen, normaliseScreen } = require('./screens');

const DAY_MS = 86400000;
const GROUP = 'group'; // the key a group-level feature (no company) is counted under
const ROLE_OF = { A: 'admin', S: 'sales', B: 'bda', R: 'recruiter' };
const CACHE_MS = 2 * 60 * 1000;
const cache = new Map(); // days -> { at, data }

const COMMON_SCOPES = new Set(['all', 'master', 'group', 'trading', 'leads', 'contracts', 'projects', 'portfolio']);
// the heatmap has one column per shared area, and one for whatever a company's own workspace holds (Zephyr's rent, Novarex's stock ...)
const heatGroup = (f) => (COMMON_SCOPES.has(f.scope) ? f.group : 'Own workspace');

const featureByKey = new Map(FEATURES.map((f) => [f.key, f]));
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const daysAgo = (d) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / DAY_MS)) : null);

// ---------------------------------------------------------------------------------------------------------------- visits

/** Counts one opening of a screen by a person today. Never throws: usage counting must not break a page. */
async function recordVisit({ orgId, userId, screen }) {
  const clean = normaliseScreen(screen);
  if (!clean || !orgId || !userId) return false;
  try {
    await prisma.$executeRaw`
      INSERT INTO "feature_visits" ("org_id", "user_id", "screen", "day", "hits")
      VALUES (${orgId}::uuid, ${userId}::uuid, ${clean}, CURRENT_DATE, 1)
      ON CONFLICT ("org_id", "user_id", "screen", "day")
      DO UPDATE SET "hits" = "feature_visits"."hits" + 1, "last_at" = CURRENT_TIMESTAMP`;
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------- loading

async function loadScope(req) {
  const user = req.user;
  let orgWhere;
  if (user.is_group_superadmin) orgWhere = { org_group_id: { in: user.org_group_ids || [] }, status: 'active' };
  else orgWhere = { id: user.org_id, status: 'active' };
  const orgs = await prisma.org.findMany({
    where: orgWhere,
    orderBy: { name: 'asc' },
    select: { id: true, name: true, slug: true, enabled_modules: true, is_master_workspace: true },
  });
  return { orgs, isGroup: Boolean(user.is_group_superadmin) };
}

async function loadPeople(orgIds) {
  const rows = await prisma.orgMembership.findMany({
    where: { org_id: { in: orgIds }, employment_status: { in: WORKING_STATUSES }, deleted_at: null },
    select: {
      id: true, org_id: true, person_id: true, role: true, worker_type: true, manager_id: true,
      person: { select: { id: true, name: true, email: true, active: true, is_group_superadmin: true } },
      department: { select: { name: true } },
      manager: { select: { person: { select: { name: true } } } },
    },
  });
  const managerIds = new Set(rows.map((r) => r.manager_id).filter(Boolean));
  return rows
    .filter((r) => r.person && r.person.active)
    .map((r) => ({
      membership_id: r.id, org_id: r.org_id, person_id: r.person_id, name: r.person.name, email: r.person.email, role: r.role, worker_type: r.worker_type,
      is_group_admin: r.person.is_group_superadmin, is_manager: managerIds.has(r.id),
      department: r.department?.name || null, manager: r.manager?.person?.name || null,
    }));
}

async function loadGroupAdmins(groupIds) {
  const users = await prisma.user.findMany({
    where: { active: true, is_group_superadmin: true },
    select: { id: true, name: true, email: true, org_group_memberships: { select: { org_group_id: true } } },
  });
  return users
    .filter((u) => !groupIds || !u.org_group_memberships.length || u.org_group_memberships.some((m) => groupIds.includes(m.org_group_id)))
    .map((u) => ({ person_id: u.id, name: u.name, email: u.email, role: 'group admin', department: null, manager: null, is_group_admin: true, is_manager: false, worker_type: 'full_time_employee' }));
}

/** Runs every record probe and reads the visit table once; cached for two minutes per period. */
async function loadUsage(days) {
  const hit = cache.get(days);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const now = Date.now();
  const since = new Date(now - days * DAY_MS).toISOString();
  const prevSince = new Date(now - 2 * days * DAY_MS).toISOString();

  const records = new Map(); // key -> Map(orgKey -> Map(person -> { n, n_prev, last, first }))
  const jobs = [];
  for (const f of FEATURES) f.records.forEach((probe) => jobs.push({ f, probe }));
  for (let i = 0; i < jobs.length; i += 6) {
    const batch = jobs.slice(i, i + 6);
    const results = await Promise.all(batch.map(({ probe }) => runProbe(probe, since, prevSince).catch(() => [])));
    batch.forEach(({ f }, idx) => {
      const byOrg = records.get(f.key) || new Map();
      records.set(f.key, byOrg);
      for (const r of results[idx]) {
        const orgKey = f.scope === 'group' ? GROUP : r.org_id;
        if (!orgKey) continue;
        const persons = byOrg.get(orgKey) || new Map();
        byOrg.set(orgKey, persons);
        const cur = persons.get(r.person_id) || { n: 0, n_prev: 0, last: null, first: null };
        cur.n += r.n; cur.n_prev += r.n_prev;
        if (r.last_at && (!cur.last || r.last_at > cur.last)) cur.last = r.last_at;
        if (r.first_at && (!cur.first || r.first_at < cur.first)) cur.first = r.first_at;
        persons.set(r.person_id, cur);
      }
    });
  }

  const visits = new Map(); // key -> Map(orgKey -> Map(person -> { n, n_prev, last }))
  const rows = await prisma.$queryRawUnsafe(
    `SELECT org_id::text AS org_id, user_id::text AS user_id, screen,
            COALESCE(SUM(hits) FILTER (WHERE day >= $1::date), 0)::int AS n,
            COALESCE(SUM(hits) FILTER (WHERE day >= $2::date AND day < $1::date), 0)::int AS n_prev,
            MAX(day) AS last_day
     FROM feature_visits GROUP BY 1, 2, 3`,
    since, prevSince
  );
  for (const r of rows) {
    for (const key of featuresForScreen(r.screen)) {
      const f = featureByKey.get(key);
      const orgKey = f.scope === 'group' ? GROUP : r.org_id;
      const byOrg = visits.get(key) || new Map();
      visits.set(key, byOrg);
      const persons = byOrg.get(orgKey) || new Map();
      byOrg.set(orgKey, persons);
      const cur = persons.get(r.user_id) || { n: 0, n_prev: 0, last: null };
      cur.n += r.n; cur.n_prev += r.n_prev;
      if (r.last_day && (!cur.last || r.last_day > cur.last)) cur.last = r.last_day;
      persons.set(r.user_id, cur);
    }
  }
  const [{ first_day: trackingSince } = {}] = await prisma.$queryRawUnsafe('SELECT MIN(day) AS first_day FROM feature_visits');
  const data = { records, visits, trackingSince: trackingSince || null, since, prevSince, days, at: now };
  cache.set(days, { at: now, data });
  return data;
}

// ---------------------------------------------------------------------------------------------------------------- scope and eligibility

function appliesTo(f, org) {
  if (f.scope === 'all') return true;
  if (f.scope === 'master') return Boolean(org.is_master_workspace);
  if (f.scope === 'group') return false; // counted once, under the group
  return (org.enabled_modules || []).includes(f.scope);
}

function baseEligible(f, people) {
  if (f.who.includes('X')) return new Set();
  const roles = new Set([...f.who].filter((c) => ROLE_OF[c]).map((c) => ROLE_OF[c]));
  const everyone = f.who.includes('E');
  const managers = f.who.includes('M');
  const out = new Set();
  for (const p of people) {
    if (p.is_group_admin) continue; // a group admin holds an admin seat in every company; that is not a company's own team
    if (everyone && p.worker_type === 'full_time_employee') out.add(p.person_id);
    else if (roles.has(p.role)) out.add(p.person_id);
    else if (managers && (p.role === 'admin' || p.is_manager)) out.add(p.person_id);
  }
  return out;
}

function rolesText(f) {
  if (f.who.includes('X')) return 'people outside the company';
  if (f.who.includes('G')) return 'group admins';
  if (f.who.includes('E')) return 'every employee';
  const names = [...f.who].map((c) => ROLE_OF[c]).filter(Boolean);
  if (f.who.includes('M')) names.push('managers');
  return names.join(', ');
}

// ---------------------------------------------------------------------------------------------------------------- one feature in one company

function measure(f, orgKey, org, people, usage) {
  const recs = usage.records.get(f.key)?.get(orgKey) || new Map();
  const vis = usage.visits.get(f.key)?.get(orgKey) || new Map();
  const hasRecords = f.records.length > 0;
  const external = f.who.includes('X');
  const used = new Set();
  const usedPrev = new Set();
  const opened = new Set();
  let n = 0;
  let last = null;
  let first = null;
  let topShare = 0;
  if (hasRecords) {
    let top = 0;
    for (const [person, r] of recs) {
      if (r.n > 0) { used.add(person); n += r.n; if (r.n > top) top = r.n; }
      if (r.n_prev > 0) usedPrev.add(person);
      if (r.last && (!last || r.last > last)) last = r.last;
      if (r.first && (!first || r.first < first)) first = r.first;
    }
    topShare = n > 0 ? top / n : 0;
  }
  for (const [person, v] of vis) {
    if (v.n > 0) opened.add(person);
    if (!hasRecords) {
      if (v.n > 0) { used.add(person); n += v.n; }
      if (v.n_prev > 0) usedPrev.add(person);
    }
    if (v.last && (!last || v.last > last)) last = v.last;
  }
  for (const p of used) opened.add(p);

  const base = org ? baseEligible(f, people) : new Set(people.filter((p) => p.is_group_admin).map((p) => p.person_id));
  const eligible = external ? new Set([...used]) : new Set([...base, ...used, ...opened]);
  const eligibleBase = external ? 0 : base.size;
  const openedNotUsed = [...opened].filter((p) => !used.has(p) && eligible.has(p));
  const notOpened = [...eligible].filter((p) => !used.has(p) && !opened.has(p));
  return {
    eligible, used, usedPrev, opened, openedNotUsed, notOpened, n, last, first, topShare, hasRecords, external,
    eligible_base: eligibleBase,
  };
}

function statusOf(f, m, usage) {
  if (m.external) return 'external';
  if (!m.eligible.size) return 'no_audience';
  const visitOnly = !m.hasRecords;
  if (visitOnly) {
    const since = usage.trackingSince ? Date.now() - new Date(usage.trackingSince).getTime() : 0;
    if (!usage.trackingSince || since < 3 * DAY_MS) return 'measuring';
  }
  const p = pct(m.used.size, m.eligible.size) || 0;
  if (f.use === 'O') return 'occasional';
  if (p === 0) return 'unused';
  if (p >= DAY_THRESHOLDS[f.use]) return 'healthy';
  if (p >= 20) return 'low';
  return 'under';
}

function reasonOf(f, m, status, days, usage) {
  const N = m.eligible.size;
  const U = m.used.size;
  const lines = [];
  const where = f.where ? ` (${f.where})` : '';
  const visitNote = !m.hasRecords ? 'Opening the screen counts as use, because this feature saves nothing of its own.' : null;
  if (status === 'measuring') {
    return { code: 'measuring', headline: 'Counting has just started', lines: [
      'Screen openings are counted from the day the tracker went live' + (usage.trackingSince ? ` (${day(usage.trackingSince)})` : '') + '. A fair percentage appears after a few days of data.',
      visitNote,
    ].filter(Boolean) };
  }
  if (status === 'no_audience') return { code: 'no_audience', headline: 'Nobody is meant to use it here', lines: [`No active person holds the roles this feature is for (${rolesText(f)}).`] };
  if (status === 'external') return { code: 'external', headline: 'Used by people outside the company', lines: [`${U} outside ${U === 1 ? 'person' : 'people'} used it in the last ${days} days.`] };
  if (U === 0) {
    if (m.opened.size > 0) lines.push(`${m.opened.size} of ${N} opened it but nobody saved anything in the last ${days} days: they look at it and stop.`);
    else if (m.last) lines.push(`Last used on ${day(m.last)} (${daysAgo(m.last)} days ago). Nothing in the last ${days} days: it was used before and then dropped.`);
    else lines.push(`None of the ${N} people who should use it has ever used it${!m.hasRecords ? ' since counting began' : ''}.`);
    lines.push(`Who should use it: ${rolesText(f)}${where}.`);
    if (visitNote) lines.push(visitNote);
    return { code: m.opened.size ? 'drop_off' : m.last ? 'stopped' : 'never', headline: m.opened.size ? 'Opened but not used' : m.last ? 'Stopped being used' : 'Never used', lines };
  }
  const p = pct(U, N);
  lines.push(`${U} of ${N} (${p}%) used it in the last ${days} days.`);
  if (m.openedNotUsed.length) lines.push(`${m.openedNotUsed.length} opened it but saved nothing.`);
  if (m.notOpened.length) lines.push(`${m.notOpened.length} did not open it at all.`);
  if (m.hasRecords && U > 1 && m.topShare >= 0.6) lines.push(`One person made ${Math.round(m.topShare * 100)}% of everything saved here, so use is concentrated.`);
  if (m.hasRecords && m.last && daysAgo(m.last) > Math.min(days, 14)) lines.push(`Last record was ${daysAgo(m.last)} days ago.`);
  if (visitNote) lines.push(visitNote);
  const headline = status === 'healthy' ? 'Well used' : status === 'low' ? 'Used by some, not most' : status === 'under' ? 'Used by very few' : 'Occasional use';
  return { code: status, headline, lines };
}

// ---------------------------------------------------------------------------------------------------------------- overview

function perOrgRows(f, scope, peopleByOrg, groupAdmins, usage, orgFilter) {
  const rows = [];
  if (f.scope === 'group') {
    if (orgFilter) return rows; // a single company has no group-level features
    const m = measure(f, GROUP, null, groupAdmins, usage);
    rows.push({ org: { id: GROUP, name: 'Group' }, m });
    return rows;
  }
  for (const org of scope.orgs) {
    if (orgFilter && org.id !== orgFilter) continue;
    if (!appliesTo(f, org)) continue;
    rows.push({ org, m: measure(f, org.id, org, peopleByOrg.get(org.id) || [], usage) });
  }
  return rows;
}

async function overview(req, { days = 30, orgId = null } = {}) {
  const scope = await loadScope(req);
  const usage = await loadUsage(days);
  const people = await loadPeople(scope.orgs.map((o) => o.id));
  const peopleByOrg = new Map();
  for (const p of people) {
    if (!peopleByOrg.has(p.org_id)) peopleByOrg.set(p.org_id, []);
    peopleByOrg.get(p.org_id).push(p);
  }
  const groupAdmins = scope.isGroup ? await loadGroupAdmins(req.user.org_group_ids) : [];
  const orgFilter = orgId && scope.orgs.some((o) => o.id === orgId) ? orgId : null;

  const groups = new Map();
  const counts = { healthy: 0, low: 0, under: 0, unused: 0, occasional: 0, measuring: 0, external: 0 };
  const orgScores = new Map(); // org id -> { sum, count } over daily / weekly / monthly features
  const heat = new Map(); // `${org}|${group}` -> { sum, count }
  const activeNow = new Set();
  const cutoff = Date.now() - DAY_MS;

  for (const f of FEATURES) {
    const rows = perOrgRows(f, scope, peopleByOrg, groupAdmins, usage, orgFilter);
    if (!rows.length) continue;
    // all companies together: add up people and users (a person in two companies counts in each)
    let eligible = 0; let used = 0; let usedPrev = 0; let opened = 0; let n = 0; let last = null; let notOpened = 0; let openedNotUsed = 0;
    const merged = { eligible: new Set(), used: new Set(), usedPrev: new Set(), opened: new Set(), openedNotUsed: [], notOpened: [], n: 0, last: null, topShare: 0, hasRecords: f.records.length > 0, external: f.who.includes('X') };
    const byOrg = [];
    for (const { org, m } of rows) {
      const st = statusOf(f, m, usage);
      eligible += m.eligible.size; used += m.used.size; usedPrev += m.usedPrev.size; opened += m.opened.size; n += m.n;
      notOpened += m.notOpened.length; openedNotUsed += m.openedNotUsed.length;
      if (m.last && (!last || m.last > last)) last = m.last;
      for (const p of m.used) merged.used.add(`${org.id}|${p}`);
      for (const p of m.eligible) merged.eligible.add(`${org.id}|${p}`);
      for (const p of m.opened) merged.opened.add(`${org.id}|${p}`);
      merged.openedNotUsed.push(...m.openedNotUsed.map((p) => `${org.id}|${p}`));
      merged.notOpened.push(...m.notOpened.map((p) => `${org.id}|${p}`));
      merged.topShare = Math.max(merged.topShare, m.topShare);
      merged.last = last; merged.n = n;
      byOrg.push({ org_id: org.id, org_name: org.name, status: st, eligible: m.eligible.size, used: m.used.size, opened: m.opened.size, pct: pct(m.used.size, m.eligible.size), last_at: m.last, records: m.n });
      if (m.last && new Date(m.last).getTime() >= cutoff) for (const p of m.used) activeNow.add(`${org.id}|${p}`);
      if (st !== 'no_audience' && st !== 'external' && st !== 'measuring' && f.use !== 'O' && org.id !== GROUP) {
        const sc = orgScores.get(org.id) || { sum: 0, count: 0 };
        sc.sum += pct(m.used.size, m.eligible.size) || 0; sc.count += 1; orgScores.set(org.id, sc);
        const hk = `${org.id}|${heatGroup(f)}`;
        const h = heat.get(hk) || { sum: 0, count: 0 };
        h.sum += pct(m.used.size, m.eligible.size) || 0; h.count += 1; heat.set(hk, h);
      }
    }
    const status = rows.length === 1 ? byOrg[0].status : statusOf(f, { ...merged, eligible: merged.eligible, used: merged.used, hasRecords: merged.hasRecords, external: merged.external }, usage);
    const detail = rows.length === 1 ? rows[0].m : { ...merged, openedNotUsed: merged.openedNotUsed, notOpened: merged.notOpened, opened: merged.opened };
    if (counts[status] !== undefined) counts[status] += 1;
    const item = {
      key: f.key, name: f.name, where: f.where, use: f.use, who: rolesText(f), scope: f.scope, measured: f.records.length ? (f.screens.length ? 'records and visits' : 'records') : 'visits',
      status, eligible, used, opened, opened_not_used: openedNotUsed, not_opened: notOpened,
      pct: pct(used, eligible), prev_pct: pct(usedPrev, eligible), records: n, last_at: last,
      reason: reasonOf(f, detail, status, days, usage),
      by_org: byOrg.length > 1 ? byOrg : [],
    };
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push(item);
  }

  const groupList = [...groups.entries()].map(([name, features]) => {
    const scored = features.filter((x) => ['healthy', 'low', 'under', 'unused'].includes(x.status) && x.use !== 'O');
    return { name, adoption: scored.length ? Math.round(scored.reduce((a, x) => a + (x.pct || 0), 0) / scored.length) : null, features };
  });
  const allScored = groupList.flatMap((g) => g.features).filter((x) => ['healthy', 'low', 'under', 'unused'].includes(x.status) && x.use !== 'O');
  const totalPeople = new Set(people.filter((p) => !p.is_group_admin && (!orgFilter || p.org_id === orgFilter)).map((p) => `${p.org_id}|${p.person_id}`)).size;
  const heatmap = {
    orgs: scope.orgs.filter((o) => !orgFilter || o.id === orgFilter).map((o) => ({ id: o.id, name: o.name, slug: o.slug, score: orgScores.get(o.id) ? Math.round(orgScores.get(o.id).sum / orgScores.get(o.id).count) : null })),
    groups: [...new Set(groupList.filter((g) => g.features.some((x) => x.scope !== 'group')).map((g) => heatGroup({ group: g.name, scope: g.features.find((x) => x.scope !== 'group')?.scope })))],
  };
  heatmap.cells = heatmap.orgs.map((o) => heatmap.groups.map((g) => { const h = heat.get(`${o.id}|${g}`); return h ? Math.round(h.sum / h.count) : null; }));
  return {
    generated_at: new Date().toISOString(),
    window: { days, since: usage.since },
    tracking_since: usage.trackingSince ? day(usage.trackingSince) : null,
    scope: { is_group: scope.isGroup, orgs: scope.orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug })), org_id: orgFilter },
    kpis: {
      features: groupList.reduce((a, g) => a + g.features.length, 0),
      healthy: counts.healthy, low: counts.low, under: counts.under, unused: counts.unused, occasional: counts.occasional, measuring: counts.measuring,
      adoption: allScored.length ? Math.round(allScored.reduce((a, x) => a + (x.pct || 0), 0) / allScored.length) : null,
      people: totalPeople,
      active_24h: activeNow.size,
    },
    groups: groupList,
    heatmap,
  };
}

// ---------------------------------------------------------------------------------------------------------------- one feature: the people behind the numbers

async function featurePeople(req, key, { days = 30, orgId = null } = {}) {
  const f = featureByKey.get(key);
  if (!f) return { error: 'not_found' };
  const scope = await loadScope(req);
  const usage = await loadUsage(days);
  const orgs = f.scope === 'group' ? [{ id: GROUP, name: 'Group' }] : scope.orgs.filter((o) => (!orgId || o.id === orgId) && appliesTo(f, o));
  const people = f.scope === 'group' ? await loadGroupAdmins(req.user.org_group_ids) : await loadPeople(orgs.map((o) => o.id));
  const out = [];
  for (const org of orgs) {
    const list = f.scope === 'group' ? people : people.filter((p) => p.org_id === org.id);
    const m = measure(f, org.id, f.scope === 'group' ? null : org, list, usage);
    const recs = usage.records.get(f.key)?.get(org.id) || new Map();
    const vis = usage.visits.get(f.key)?.get(org.id) || new Map();
    const byId = new Map(list.map((p) => [p.person_id, p]));
    const unknown = [...m.eligible].filter((p) => !byId.has(p));
    let extra = new Map();
    if (unknown.length && !f.who.includes('X')) {
      const users = await prisma.user.findMany({ where: { id: { in: unknown } }, select: { id: true, name: true, email: true, role: true } });
      extra = new Map(users.map((u) => [u.id, { person_id: u.id, name: u.name, email: u.email, role: u.role, department: null, manager: null }]));
    }
    for (const person of m.eligible) {
      const p = byId.get(person) || extra.get(person) || { person_id: person, name: f.who.includes('X') ? 'Outside user' : 'Unknown', email: null, role: null, department: null, manager: null };
      const bucket = m.used.has(person) ? 'used' : m.opened.has(person) ? 'opened' : 'not_opened';
      const r = recs.get(person);
      const v = vis.get(person);
      const lastUsed = r?.last || v?.last || null;
      out.push({
        person_id: person, name: p.name, email: p.email, role: p.role, department: p.department, manager: p.manager, org_id: org.id, org_name: org.name,
        bucket, records: r ? r.n : 0, opens: v ? v.n : 0, last_active: lastUsed,
      });
    }
  }
  out.sort((a, b) => (b.records + b.opens) - (a.records + a.opens) || String(a.name).localeCompare(String(b.name)));
  return { feature: { key: f.key, name: f.name, where: f.where, use: f.use, who: rolesText(f) }, window: { days }, people: out };
}

// ---------------------------------------------------------------------------------------------------------------- people view

async function peopleView(req, { days = 30, orgId = null, search = '' } = {}) {
  const scope = await loadScope(req);
  const usage = await loadUsage(days);
  const orgs = scope.orgs.filter((o) => !orgId || o.id === orgId);
  const people = (await loadPeople(orgs.map((o) => o.id))).filter((p) => !p.is_group_admin);
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const stats = new Map(); // org|person -> { applicable, used, last }
  const key = (o, p) => `${o}|${p}`;
  for (const p of people) stats.set(key(p.org_id, p.person_id), { p, applicable: 0, used: 0, last: null });
  for (const f of FEATURES) {
    if (f.scope === 'group' || f.use === 'O' || f.who.includes('X')) continue;
    for (const org of orgs) {
      if (!appliesTo(f, org)) continue;
      const list = people.filter((p) => p.org_id === org.id);
      const base = baseEligible(f, list);
      const m = measure(f, org.id, org, list, usage);
      for (const person of base) {
        const s = stats.get(key(org.id, person));
        if (!s) continue;
        s.applicable += 1;
        if (m.used.has(person)) s.used += 1;
      }
      for (const person of m.used) {
        const s = stats.get(key(org.id, person));
        if (!s) continue;
        const t = usage.records.get(f.key)?.get(org.id)?.get(person)?.last || usage.visits.get(f.key)?.get(org.id)?.get(person)?.last;
        if (t && (!s.last || t > s.last)) s.last = t;
      }
    }
  }
  const needle = String(search || '').trim().toLowerCase();
  const rows = [...stats.values()]
    .filter((s) => !needle || s.p.name.toLowerCase().includes(needle) || (s.p.email || '').toLowerCase().includes(needle))
    .map((s) => ({
      person_id: s.p.person_id, name: s.p.name, email: s.p.email, role: s.p.role, department: s.p.department, manager: s.p.manager,
      org_id: s.p.org_id, org_name: orgById.get(s.p.org_id)?.name, applicable: s.applicable, used: s.used, pct: pct(s.used, s.applicable), last_active: s.last,
    }))
    .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || String(a.name).localeCompare(String(b.name)));
  return { window: { days }, total: rows.length, people: rows.slice(0, 500) };
}

module.exports = { recordVisit, overview, featurePeople, peopleView, loadUsage, loadScope, loadPeople, statusOf, measure, appliesTo, FEATURE_COUNT: FEATURES.length };
