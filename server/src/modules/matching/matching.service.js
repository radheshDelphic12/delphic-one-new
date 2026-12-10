const prisma = require('../../config/db');
const { normaliseList, expand, keyOf, skillsInText } = require('../../lib/skills');

/**
 * Requirement page > Suggestions. Two lists, each best match first:
 *   - profiles already in our database that fit the requirement (and whose they are: a vendor's, or ours from the market),
 *   - vendors whose tech stack covers it (so the team knows where to look).
 * Nothing is stored for a match: it is worked out from the requirement's and the candidates' / vendors' skills each time, so it never goes stale.
 * Only the team's marks (checked / skipped / ignored) are stored, so a suggestion that has been dealt with stops showing.
 */

const STATUSES = ['checked', 'skipped', 'ignored'];
const KINDS = ['profile', 'vendor'];
const PRIMARY_WEIGHT = 3;
const SECONDARY_WEIGHT = 1;
const IMPLIED_CREDIT = 0.85; // MERN covers React, but a person who lists React is a surer match than one who lists MERN
const MIN_PERCENT = 25;
const DEFAULT_LIMIT = 50;

const num = (value) => (value === null || value === undefined ? null : Number(value));

/** The requirement's skills as standard names, primary first; a skill listed in both stays primary. */
function requirementSkills(requirement) {
  const primary = normaliseList(requirement.primary_tech_stack).labels;
  const primaryKeys = new Set(primary.map(keyOf));
  const secondary = normaliseList(requirement.secondary_tech_stack).labels.filter((label) => !primaryKeys.has(keyOf(label)));
  return { primary, secondary };
}

const SEARCH_STOP = new Set(['and', 'the', 'for', 'with', 'developer', 'developers', 'engineer', 'engineers', 'senior', 'junior', 'sr', 'jr', 'lead']);
const searchTerms = (q) => [...new Set(String(q || '').toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 2 && !SEARCH_STOP.has(w)))];

/**
 * What to match on, in this order: what the person typed in the search box; else the requirement's own primary / secondary stack;
 * else the skills named in the requirement title ("Senior Data Engineer" -> Data Engineering); else the first few named in the job description.
 * `from` says which one was used so the page can show it.
 */
function skillsToMatch(requirement, q) {
  const typed = String(q || '').trim();
  if (typed) return { primary: skillsInText(typed), secondary: [], from: 'search', terms: searchTerms(typed) };
  const own = requirementSkills(requirement);
  const fromTitle = skillsInText(requirement.title);
  if (own.primary.length || own.secondary.length) {
    // the title counts too ("Data Engineer" with only "Data" typed as the stack); a tag that is not a known skill is dropped once the title names one
    const known = new Set(normaliseList([...own.primary, ...own.secondary]).labels.filter((l) => !normaliseList([l]).unknown.length).map(keyOf));
    const keep = (list) => (fromTitle.length ? list.filter((l) => known.has(keyOf(l))) : list);
    const have = new Set([...keep(own.primary), ...keep(own.secondary)].map(keyOf));
    const added = fromTitle.filter((l) => !have.has(keyOf(l)));
    return { primary: [...keep(own.primary), ...added], secondary: keep(own.secondary), from: added.length ? 'stack_title' : 'stack', terms: [] };
  }
  if (fromTitle.length) return { primary: fromTitle, secondary: [], from: 'title', terms: [] };
  const fromText = skillsInText(`${requirement.job_description || ''} ${requirement.description || ''}`).slice(0, 5);
  if (fromText.length) return { primary: fromText, secondary: [], from: 'description', terms: [] };
  return { primary: [], secondary: [], from: 'none', terms: [] };
}

/** Plain-words search for what is not a known skill ("sap abap", a name): the share of the typed words found in the text. */
function termMatch(terms, haystack) {
  const text = String(haystack || '').toLowerCase();
  const hits = terms.filter((t) => text.includes(t));
  return { share: terms.length ? hits.length / terms.length : 0, hits };
}

/** How much of the requirement's stack the given skills cover (0..1), and which ones are covered / missing. */
function skillMatch(skills, offered) {
  const have = expand(normaliseList(offered).labels);
  const rows = [...skills.primary.map((label) => ({ label, primary: true })), ...skills.secondary.map((label) => ({ label, primary: false }))];
  let got = 0;
  let total = 0;
  const matched = [];
  const missing = [];
  for (const row of rows) {
    const weight = row.primary ? PRIMARY_WEIGHT : SECONDARY_WEIGHT;
    total += weight;
    const hit = have.get(keyOf(row.label));
    if (hit) {
      got += weight * (hit.via === 'direct' ? 1 : IMPLIED_CREDIT);
      matched.push({ label: row.label, primary: row.primary, via: hit.via });
    } else missing.push({ label: row.label, primary: row.primary });
  }
  return { score: total ? got / total : null, matched, missing };
}

/** Experience against the requirement's range: full inside it, less the further outside; null when the requirement sets no range. */
function experienceFit(requirement, years) {
  const min = num(requirement.experience_min);
  const max = num(requirement.experience_max);
  if ((min === null && max === null) || years === null) return null;
  if (min !== null && years < min) return Math.max(0, 1 - (min - years) / Math.max(min, 1));
  if (max !== null && years > max) return Math.max(0.6, 1 - ((years - max) / Math.max(max, 1)) * 0.5);
  return 1;
}

/** Notice period against the longest the requirement allows; null when either is unknown. */
function noticeFit(requirement, days) {
  const max = requirement.notice_period_max_days;
  if (max === null || max === undefined || days === null || days === undefined) return null;
  if (days <= max) return 1;
  return Math.max(0, 1 - (days - max) / Math.max(max, 30));
}

/** Weighted mix of the parts that can be judged (skills 70, experience 20, notice 10), as a whole percent. */
function percentOf(parts) {
  const weights = { skill: 0.7, experience: 0.2, notice: 0.1 };
  let sum = 0;
  let used = 0;
  for (const [name, value] of Object.entries(parts)) {
    if (value === null || value === undefined) continue;
    sum += weights[name] * value;
    used += weights[name];
  }
  return used ? Math.round((sum / used) * 100) : 0;
}

function byBest(a, b) {
  return (b.percent - a.percent) || (Number(b.ai_interview?.result === 'pass') - Number(a.ai_interview?.result === 'pass')) || (b.matched.length - a.matched.length) || String(b.created_at).localeCompare(String(a.created_at));
}

async function loadMarks(requirementId, kind) {
  const rows = await prisma.requirementMatchMark.findMany({ where: { requirement_id: requirementId, kind } });
  if (!rows.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.marked_by))] } }, select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  return new Map(rows.map((r) => [r.target_id, { status: r.status, note: r.note, by: names.get(r.marked_by) || null, at: r.updated_at }]));
}

/**
 * The latest AI interview result of every profile that has one (a person's decision wins over the AI's). A later pass replaces an
 * earlier rejection and the other way round.
 */
async function aiResults() {
  const interviews = await prisma.aiInterview.findMany({
    where: { deleted_at: null, OR: [{ outcome: { in: ['pass', 'borderline', 'below_pass'] } }, { override_outcome: { not: null } }] },
    select: { submission_id: true, outcome: true, override_outcome: true, score_percent: true, invited_at: true },
    orderBy: { invited_at: 'asc' },
  });
  if (!interviews.length) return new Map();
  const submissions = await prisma.submission.findMany({ where: { id: { in: interviews.map((i) => i.submission_id) } }, select: { id: true, profile_id: true } });
  const profileOf = new Map(submissions.map((x) => [x.id, x.profile_id]));
  const latest = new Map();
  for (const i of interviews) {
    const profileId = profileOf.get(i.submission_id);
    if (profileId) latest.set(profileId, { result: i.override_outcome || i.outcome, percent: num(i.score_percent) });
  }
  return latest;
}

// A requirement that stopped before the person could be taken forward: worth offering them again.
const STOPPED = { on_hold: 'on hold', closed: 'closed', dropped: 'dropped' };

function poc(user, role) {
  return user ? { id: user.id, name: user.name, email: user.email, role } : null;
}

async function profileSuggestions(requirement, skills, { includeMarked, limit, viewer, searching }) {
  const [profiles, marks, ai] = await Promise.all([
    prisma.profile.findMany({
      // a recruiter is shown their own profiles (added or submitted by them); an admin, or anyone else who may open the requirement, sees all
      where: { is_active: true, ...(viewer?.mine ? { OR: [{ added_by: viewer.id }, { submissions: { some: { submitted_by: viewer.id } } }] } : {}) },
      select: {
        id: true, name: true, current_designation: true, current_company: true, current_location: true,
        total_experience_years: true, relevant_experience_years: true, primary_skills: true, secondary_skills: true,
        notice_period_days: true, is_serving_notice: true, on_bench: true, expected_ctc: true, expected_ctc_currency: true,
        source: true, resume_url: true, created_at: true,
        added_by_user: { select: { id: true, name: true, email: true } },
        vendor_account: { select: { id: true, name: true, poc_name: true, poc_email: true, poc_phone: true, owner: { select: { id: true, name: true, email: true } } } },
        submissions: { select: { id: true, seat: { select: { requirement: { select: { id: true, title: true, status: true } } } } }, orderBy: { created_at: 'desc' } },
      },
    }),
    loadMarks(requirement.id, 'profile'),
    aiResults(),
  ]);
  const rows = [];
  let hidden = 0;
  for (const p of profiles) {
    const interview = ai.get(p.id) || null;
    if (interview?.result === 'below_pass') continue; // rejected in the AI interview: never suggested
    const earlier = p.submissions.map((x) => x.seat.requirement).find((r) => r.id !== requirement.id && STOPPED[r.status]);
    const years = num(p.total_experience_years);
    let match;
    let percent;
    if (skills.from === 'search' && !skills.primary.length) {
      // the search words are not a known skill: look for them in the profile's own words
      const t = termMatch(skills.terms, [p.name, p.current_designation, p.current_company, ...(p.primary_skills || []), ...(p.secondary_skills || [])].join(' '));
      if (!t.hits.length) continue;
      match = { matched: t.hits.map((label) => ({ label, primary: true, via: 'direct' })), missing: skills.terms.filter((x) => !t.hits.includes(x)).map((label) => ({ label, primary: true })) };
      percent = Math.round(t.share * 100);
    } else {
      // the designation counts too: a "Data Engineer" lists Data Engineering even when it is not among the typed skills
      match = skillMatch(skills, [...(p.primary_skills || []), ...(p.secondary_skills || []), ...skillsInText(p.current_designation)]);
      if (!match.matched.length) continue;
      percent = searching
        ? percentOf({ skill: match.score })
        : percentOf({ skill: match.score, experience: experienceFit(requirement, years), notice: noticeFit(requirement, p.notice_period_days) });
      if (percent < (searching ? 1 : MIN_PERCENT)) continue;
    }
    const mark = marks.get(p.id) || null;
    if (mark && !includeMarked) { hidden += 1; continue; }
    const vendor = p.source === 'vendor' ? p.vendor_account : null;
    rows.push({
      id: p.id,
      name: p.name,
      current_designation: p.current_designation,
      current_company: p.current_company,
      current_location: p.current_location,
      total_experience_years: years,
      notice_period_days: p.notice_period_days,
      is_serving_notice: p.is_serving_notice,
      on_bench: p.on_bench,
      expected_ctc: num(p.expected_ctc),
      expected_ctc_currency: p.expected_ctc_currency,
      resume_url: p.resume_url,
      percent,
      matched: match.matched,
      missing: match.missing,
      // where the profile came from: a vendor's, or ours from the market (direct / LinkedIn)
      source: p.source,
      source_group: p.source === 'vendor' ? 'vendor' : 'market',
      source_label: p.source === 'vendor' ? `Vendor: ${vendor?.name || 'unknown'}` : p.source === 'linkedin' ? 'Market: LinkedIn' : 'Market: direct',
      vendor: vendor ? { id: vendor.id, name: vendor.name, contact_name: vendor.poc_name, contact_email: vendor.poc_email, contact_phone: vendor.poc_phone } : null,
      // our side's contact: the vendor's owner for a vendor's profile, the recruiter who added a market profile
      our_poc: p.source === 'vendor' ? poc(vendor?.owner, 'Vendor owner') : poc(p.added_by_user, 'Recruiter'),
      already_submitted: p.submissions.some((x) => x.seat.requirement.id === requirement.id),
      ai_interview: interview,
      earlier_requirement: earlier ? { id: earlier.id, title: earlier.title, status: STOPPED[earlier.status] } : null,
      mark,
      created_at: p.created_at,
    });
  }
  rows.sort(byBest);
  return { items: rows.slice(0, limit), total: rows.length, hidden };
}

async function vendorSuggestions(requirement, skills, { includeMarked, limit, searching }) {
  const [vendors, marks, shares] = await Promise.all([
    prisma.account.findMany({
      where: { type: 'vendor', stage: { not: 'dropped' } },
      select: {
        id: true, name: true, stage: true, vendor_specializations: true, vendor_rate_range: true, created_at: true,
        poc_name: true, poc_email: true, poc_phone: true,
        owner: { select: { id: true, name: true, email: true } },
      },
    }),
    loadMarks(requirement.id, 'vendor'),
    prisma.vendorRequirementShare.findMany({ where: { requirement_id: requirement.id }, select: { vendor_account_id: true } }),
  ]);
  const shared = new Set(shares.map((s) => s.vendor_account_id));
  const rows = [];
  let hidden = 0;
  for (const v of vendors) {
    let match;
    let percent;
    if (skills.from === 'search' && !skills.primary.length) {
      const t = termMatch(skills.terms, [v.name, ...(v.vendor_specializations || [])].join(' '));
      if (!t.hits.length) continue;
      match = { matched: t.hits.map((label) => ({ label, primary: true, via: 'direct' })), missing: skills.terms.filter((x) => !t.hits.includes(x)).map((label) => ({ label, primary: true })) };
      percent = Math.round(t.share * 100);
    } else {
      match = skillMatch(skills, v.vendor_specializations);
      if (!match.matched.length) continue;
      percent = percentOf({ skill: match.score });
      if (percent < (searching ? 1 : MIN_PERCENT)) continue;
    }
    const mark = marks.get(v.id) || null;
    if (mark && !includeMarked) { hidden += 1; continue; }
    rows.push({
      id: v.id,
      name: v.name,
      stage: v.stage,
      percent,
      matched: match.matched,
      missing: match.missing,
      tech_stack: normaliseList(v.vendor_specializations).labels,
      contact: { name: v.poc_name, email: v.poc_email, phone: v.poc_phone },
      our_poc: poc(v.owner, 'Vendor owner'),
      rate_range: v.vendor_rate_range || null,
      already_shared: shared.has(v.id),
      mark,
      created_at: v.created_at,
    });
  }
  rows.sort(byBest);
  return { items: rows.slice(0, limit), total: rows.length, hidden };
}

/** Just enough of a requirement to decide who may open its suggestions: whether it exists and who is assigned to it. */
async function requirementAccess(requirementId) {
  return prisma.requirement.findUnique({ where: { id: requirementId }, select: { id: true, assignments: { where: { unassigned_at: null }, select: { user_id: true } } } });
}

/** Both lists for a requirement. `user` is checked by the route (a recruiter may only open requirements they are assigned to). */
async function suggestionsFor(requirementId, { includeMarked = false, limit = DEFAULT_LIMIT, viewer = null, q = '' } = {}) {
  const requirement = await prisma.requirement.findUnique({
    where: { id: requirementId },
    select: {
      id: true, title: true, status: true, description: true, job_description: true, primary_tech_stack: true, secondary_tech_stack: true, experience_min: true, experience_max: true,
      notice_period_max_days: true, sales_owner_id: true,
      assignments: { where: { unassigned_at: null }, select: { user_id: true } },
    },
  });
  if (!requirement) return { error: 'not_found' };
  const skills = skillsToMatch(requirement, q);
  const searching = skills.from === 'search';
  const base = {
    requirement: {
      id: requirement.id,
      title: requirement.title,
      primary: skills.primary,
      secondary: skills.secondary,
      skills_from: skills.from, // stack | title | description | search | none: what the matching used
      scope: viewer?.mine ? 'mine' : 'all', // mine = only the profiles this recruiter added or submitted
      experience_min: num(requirement.experience_min),
      experience_max: num(requirement.experience_max),
      notice_period_max_days: requirement.notice_period_max_days,
    },
    requirement_row: requirement,
  };
  if (!skills.primary.length && !skills.secondary.length && !skills.terms.length) {
    return { ...base, no_tech_stack: true, profiles: { items: [], total: 0, hidden: 0 }, vendors: { items: [], total: 0, hidden: 0 } };
  }
  const opts = { includeMarked, limit, viewer, searching };
  const [profiles, vendors] = await Promise.all([profileSuggestions(requirement, skills, opts), vendorSuggestions(requirement, skills, opts)]);
  return { ...base, no_tech_stack: false, profiles, vendors };
}

async function setMark({ orgId, userId, requirementId, kind, targetId, status, note }) {
  if (!KINDS.includes(kind) || !STATUSES.includes(status)) return { error: 'invalid' };
  const target = kind === 'profile'
    ? await prisma.profile.findUnique({ where: { id: targetId }, select: { id: true } })
    : await prisma.account.findFirst({ where: { id: targetId, type: 'vendor' }, select: { id: true } });
  if (!target) return { error: 'target_not_found' };
  const data = { status, note: note || null, marked_by: userId };
  const row = await prisma.requirementMatchMark.upsert({
    where: { requirement_id_kind_target_id: { requirement_id: requirementId, kind, target_id: targetId } },
    create: { org_id: orgId, requirement_id: requirementId, kind, target_id: targetId, ...data },
    update: data,
  });
  return { mark: row };
}

async function clearMark({ requirementId, kind, targetId }) {
  await prisma.requirementMatchMark.deleteMany({ where: { requirement_id: requirementId, kind, target_id: targetId } });
  return { ok: true };
}

const sameList = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * One-time (and repeatable) clean-up of the vendors that already exist: every vendor's tech stack is rewritten in the standard names
 * ("python" / "PYTHON" -> Python, "Dot net" -> .NET / ASP.NET, "Data Enginner (Remote)" -> Data Engineering). With apply=false it only reports.
 */
async function standardiseVendorTechStacks({ apply = false } = {}) {
  const vendors = await prisma.account.findMany({ where: { type: 'vendor' }, select: { id: true, name: true, vendor_specializations: true }, orderBy: { name: 'asc' } });
  const changes = [];
  const unknown = new Map();
  for (const v of vendors) {
    const before = v.vendor_specializations || [];
    const { labels, unknown: odd } = normaliseList(before);
    for (const label of odd) unknown.set(label, (unknown.get(label) || 0) + 1);
    if (!sameList(before, labels)) changes.push({ id: v.id, name: v.name, before, after: labels });
  }
  if (apply && changes.length) {
    await prisma.$transaction(changes.map((c) => prisma.account.update({ where: { id: c.id }, data: { vendor_specializations: c.after } })), { timeout: 60000 });
  }
  return {
    applied: Boolean(apply),
    total_vendors: vendors.length,
    changed: changes.length,
    unchanged: vendors.length - changes.length,
    changes: changes.slice(0, 500),
    unknown: [...unknown.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

module.exports = { suggestionsFor, setMark, clearMark, standardiseVendorTechStacks, STATUSES, KINDS, skillMatch, requirementSkills, percentOf, requirementAccess };
