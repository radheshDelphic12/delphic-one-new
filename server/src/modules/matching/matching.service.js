const prisma = require('../../config/db');
const { normaliseList, expand, keyOf } = require('../../lib/skills');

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
  return (b.percent - a.percent) || (b.matched.length - a.matched.length) || String(b.created_at).localeCompare(String(a.created_at));
}

async function loadMarks(requirementId, kind) {
  const rows = await prisma.requirementMatchMark.findMany({ where: { requirement_id: requirementId, kind } });
  if (!rows.length) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.marked_by))] } }, select: { id: true, name: true } });
  const names = new Map(users.map((u) => [u.id, u.name]));
  return new Map(rows.map((r) => [r.target_id, { status: r.status, note: r.note, by: names.get(r.marked_by) || null, at: r.updated_at }]));
}

function poc(user, role) {
  return user ? { id: user.id, name: user.name, email: user.email, role } : null;
}

async function profileSuggestions(requirement, skills, { includeMarked, limit }) {
  const [profiles, marks] = await Promise.all([
    prisma.profile.findMany({
      where: { is_active: true },
      select: {
        id: true, name: true, current_designation: true, current_company: true, current_location: true,
        total_experience_years: true, relevant_experience_years: true, primary_skills: true, secondary_skills: true,
        notice_period_days: true, is_serving_notice: true, on_bench: true, expected_ctc: true, expected_ctc_currency: true,
        source: true, resume_url: true, created_at: true,
        added_by_user: { select: { id: true, name: true, email: true } },
        vendor_account: { select: { id: true, name: true, poc_name: true, poc_email: true, poc_phone: true, owner: { select: { id: true, name: true, email: true } } } },
        submissions: { where: { seat: { requirement_id: requirement.id } }, select: { id: true } },
      },
    }),
    loadMarks(requirement.id, 'profile'),
  ]);
  const rows = [];
  let hidden = 0;
  for (const p of profiles) {
    const match = skillMatch(skills, [...(p.primary_skills || []), ...(p.secondary_skills || [])]);
    if (!match.matched.length) continue;
    const years = num(p.total_experience_years);
    const percent = percentOf({ skill: match.score, experience: experienceFit(requirement, years), notice: noticeFit(requirement, p.notice_period_days) });
    if (percent < MIN_PERCENT) continue;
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
      already_submitted: p.submissions.length > 0,
      mark,
      created_at: p.created_at,
    });
  }
  rows.sort(byBest);
  return { items: rows.slice(0, limit), total: rows.length, hidden };
}

async function vendorSuggestions(requirement, skills, { includeMarked, limit }) {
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
    const match = skillMatch(skills, v.vendor_specializations);
    if (!match.matched.length) continue;
    const percent = percentOf({ skill: match.score });
    if (percent < MIN_PERCENT) continue;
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
async function suggestionsFor(requirementId, { includeMarked = false, limit = DEFAULT_LIMIT } = {}) {
  const requirement = await prisma.requirement.findUnique({
    where: { id: requirementId },
    select: {
      id: true, title: true, status: true, primary_tech_stack: true, secondary_tech_stack: true, experience_min: true, experience_max: true,
      notice_period_max_days: true, sales_owner_id: true,
      assignments: { where: { unassigned_at: null }, select: { user_id: true } },
    },
  });
  if (!requirement) return { error: 'not_found' };
  const skills = requirementSkills(requirement);
  const base = {
    requirement: {
      id: requirement.id,
      title: requirement.title,
      primary: skills.primary,
      secondary: skills.secondary,
      experience_min: num(requirement.experience_min),
      experience_max: num(requirement.experience_max),
      notice_period_max_days: requirement.notice_period_max_days,
    },
    requirement_row: requirement,
  };
  if (!skills.primary.length && !skills.secondary.length) {
    return { ...base, no_tech_stack: true, profiles: { items: [], total: 0, hidden: 0 }, vendors: { items: [], total: 0, hidden: 0 } };
  }
  const opts = { includeMarked, limit };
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
