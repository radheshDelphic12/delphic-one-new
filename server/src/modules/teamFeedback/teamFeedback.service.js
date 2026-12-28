const prisma = require('../../config/db');
const { adminPower } = require('../../lib/access/guard');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');

// Team Feedback (Delphic Global): any colleague (a team member, HR, the founders) gives feedback ABOUT another colleague, to spot a problem early or
// say thanks. It is read only by the viewers an admin names, and by the admins who manage it. The person it is about never sees it, and a giver sees
// only what they gave themselves.

const KINDS = [
  { id: 'appreciation', label: 'Appreciation' },
  { id: 'improvement', label: 'Needs improvement' },
  { id: 'concern', label: 'Concern / problem' },
  { id: 'other', label: 'Other' },
];
const KIND_IDS = KINDS.map((k) => k.id);

async function viewer(user) {
  const person = await prisma.user.findUnique({ where: { id: user.id }, select: { is_group_superadmin: true } });
  const canManage = Boolean(person?.is_group_superadmin) || adminPower(user, 'team_feedback.manage');
  const named = await prisma.teamFeedbackViewer.findFirst({ where: { org_id: user.org_id, org_membership_id: user.org_membership_id }, select: { id: true } });
  return { canManage, canRead: canManage || Boolean(named) };
}

async function memberNames(orgId, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, id: { in: list } }, select: { id: true, person: { select: { name: true } } } });
  return new Map(rows.map((m) => [m.id, m.person?.name || '']));
}

async function workingPeople(orgId) {
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, employment_status: { in: WORKING_STATUSES } }, select: { id: true, person: { select: { name: true } } } });
  return rows.map((p) => ({ id: p.id, name: p.person?.name || '' })).filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name));
}

async function meta(user) {
  const v = await viewer(user);
  return { kinds: KINDS, can_read: v.canRead, can_manage: v.canManage, people: (await workingPeople(user.org_id)).filter((p) => p.id !== user.org_membership_id) };
}

/** Give feedback about a colleague (never about yourself). */
async function submit(user, body) {
  if (body.about_membership_id === user.org_membership_id) return { error: 'self' };
  const about = await prisma.orgMembership.findFirst({ where: { id: body.about_membership_id, org_id: user.org_id }, select: { id: true } });
  if (!about) return { error: 'bad_person' };
  const row = await prisma.teamFeedback.create({
    data: { org_id: user.org_id, about_membership_id: about.id, from_membership_id: user.org_membership_id, kind: body.kind, kind_other: body.kind === 'other' ? body.kind_other : null, rating: body.rating ?? null, message: body.message },
  });
  return { id: row.id };
}

/** What this person gave (they cannot see anyone else's). */
async function mine(user) {
  const rows = await prisma.teamFeedback.findMany({ where: { org_id: user.org_id, from_membership_id: user.org_membership_id }, orderBy: { created_at: 'desc' } });
  const names = await memberNames(user.org_id, rows.map((r) => r.about_membership_id));
  return rows.map((r) => ({ id: r.id, about: names.get(r.about_membership_id) || 'Former employee', kind: r.kind, kind_other: r.kind_other, rating: r.rating, message: r.message, created_at: r.created_at }));
}

/** Viewers only: the feedback (filter by person, giver and kind) and a per-person summary. */
async function list(user, q = {}) {
  const v = await viewer(user);
  if (!v.canRead) return { error: 'forbidden' };
  const where = {
    org_id: user.org_id,
    ...(q.about ? { about_membership_id: q.about } : {}),
    ...(q.from ? { from_membership_id: q.from } : {}),
    ...(q.kind ? { kind: q.kind } : {}),
  };
  const rows = await prisma.teamFeedback.findMany({ where, orderBy: { created_at: 'desc' }, take: 1000 });
  const names = await memberNames(user.org_id, rows.flatMap((r) => [r.about_membership_id, r.from_membership_id]));
  const nameOf = (id) => names.get(id) || 'Former employee';

  const byPerson = new Map();
  for (const r of rows) {
    const s = byPerson.get(r.about_membership_id) || { id: r.about_membership_id, name: nameOf(r.about_membership_id), total: 0, appreciation: 0, improvement: 0, concern: 0, other: 0, rated: 0, rating_sum: 0, last_at: r.created_at };
    s.total += 1;
    s[r.kind] = (s[r.kind] || 0) + 1;
    if (r.rating) { s.rated += 1; s.rating_sum += r.rating; }
    byPerson.set(r.about_membership_id, s);
  }
  const summary = [...byPerson.values()]
    .map(({ rated, rating_sum: sum, ...s }) => ({ ...s, avg_rating: rated ? Math.round((sum / rated) * 10) / 10 : null }))
    .sort((a, b) => b.concern - a.concern || b.total - a.total || a.name.localeCompare(b.name));

  return {
    summary,
    items: rows.map((r) => ({ id: r.id, about_id: r.about_membership_id, about: nameOf(r.about_membership_id), from_id: r.from_membership_id, from: nameOf(r.from_membership_id), kind: r.kind, kind_other: r.kind_other, rating: r.rating, message: r.message, created_at: r.created_at })),
  };
}

// ---------- who can read it (admin-editable) ----------

/** The named viewers, and the people who could be added. Needs Team Feedback > manage (or the group admin). */
async function getViewers(user) {
  const v = await viewer(user);
  if (!v.canManage) return { error: 'forbidden' };
  const members = await prisma.teamFeedbackViewer.findMany({ where: { org_id: user.org_id }, orderBy: { created_at: 'asc' } });
  const names = await memberNames(user.org_id, members.map((m) => m.org_membership_id));
  return { members: members.map((m) => ({ org_membership_id: m.org_membership_id, name: names.get(m.org_membership_id) || '' })), people: await workingPeople(user.org_id) };
}

/** Replaces the viewers with exactly these people. */
async function setViewers(user, membershipIds) {
  const v = await viewer(user);
  if (!v.canManage) return { error: 'forbidden' };
  const ids = [...new Set(membershipIds)];
  if (ids.length && (await prisma.orgMembership.count({ where: { org_id: user.org_id, id: { in: ids } } })) !== ids.length) return { error: 'bad_people' };
  await prisma.$transaction(async (tx) => {
    await tx.teamFeedbackViewer.deleteMany({ where: { org_id: user.org_id } });
    if (ids.length) await tx.teamFeedbackViewer.createMany({ data: ids.map((id) => ({ org_id: user.org_id, org_membership_id: id, added_by: user.id })) });
  });
  return { count: ids.length };
}

/** Managers only: remove a wrong entry (audited by the row going away; the giver can fix a mistake this way too). */
async function remove(user, id) {
  const v = await viewer(user);
  if (!v.canManage) return { error: 'forbidden' };
  const row = await prisma.teamFeedback.findFirst({ where: { id, org_id: user.org_id }, select: { id: true } });
  if (!row) return { error: 'not_found' };
  await prisma.teamFeedback.delete({ where: { id } });
  return { id };
}

module.exports = { KIND_IDS, meta, submit, mine, list, getViewers, setViewers, remove };
