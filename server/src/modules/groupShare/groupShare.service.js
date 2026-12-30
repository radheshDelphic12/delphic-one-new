const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { ensureRegister } = require('../groupCompanies/groupCompanies.service');

// Our Group: every employee of the group sees the operating companies (name and industry only, no ownership or money) and the documents
// shared with them, and each company's projected and achieved milestones. Who uploads and sets access: the group superadmin and the admins of the master workspace (everything), and a company's
// admin (that company's documents). A SaaS customer workspace is not part of the group and sees nothing.

const VISIBILITY = ['all', 'some', 'none'];

/**
 * Our own holding groups (kind 'owner') are one "Our Group": without this an employee saw only the companies of their own workspace's
 * holding group, while the group superadmin saw all of them. A customer, trial or demo group neither adds to nor joins it.
 */
async function familyOf(groupIds) {
  const owners = (await prisma.orgGroup.findMany({ where: { kind: 'owner' }, select: { id: true } })).map((g) => g.id);
  if (!groupIds.some((id) => owners.includes(id))) return groupIds;
  return [...new Set([...groupIds, ...owners])];
}

/**
 * Who is asking: the groups they see (groupIds), the groups they may manage (ownGroupIds), the company they manage, and whether they
 * manage everything in their own groups.
 */
async function contextOf(user) {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { is_group_superadmin: true, org_group_memberships: { select: { org_group_id: true } } } });
  const org = user.org_id ? await prisma.org.findUnique({ where: { id: user.org_id }, select: { id: true, org_group_id: true, is_master_workspace: true } }) : null;
  const customer = org ? await prisma.saasCustomer.findFirst({ where: { org_id: org.id, status: { not: 'deleted' } }, select: { id: true } }) : null;
  if (customer) return null;
  const groupIds = [...new Set([org?.org_group_id, ...(u?.is_group_superadmin ? u.org_group_memberships.map((m) => m.org_group_id) : [])].filter(Boolean))];
  if (!groupIds.length) return null;
  const orgAdmin = Boolean(org && user.org_membership_id && user.role === 'admin');
  return {
    userId: user.id,
    groupIds: await familyOf(groupIds),
    ownGroupIds: groupIds,
    manageAll: Boolean(u?.is_group_superadmin) || Boolean(orgAdmin && org.is_master_workspace),
    ownOrgId: orgAdmin ? org.id : null,
  };
}

async function companiesOf(ctx) {
  await ensureRegister(ctx.groupIds);
  const rows = await prisma.groupCompany.findMany({
    where: { org_group_id: { in: ctx.groupIds }, status: 'operational' },
    include: { org: { select: { id: true, name: true, slug: true, logo_url: true, deleted_at: true, enabled_modules: true } } },
    orderBy: { created_at: 'asc' },
  });
  const live = rows.filter((c) => !c.org || (!c.org.deleted_at && !c.org.enabled_modules.includes('coming_soon')));
  const customers = new Set((await prisma.saasCustomer.findMany({ where: { org_id: { in: live.map((c) => c.org_id).filter(Boolean) }, status: { not: 'deleted' } }, select: { org_id: true } })).map((r) => r.org_id));
  const classes = await prisma.businessClassification.findMany({
    where: { entity_kind: 'group_company', entity_id: { in: live.map((c) => c.id) } },
    include: { sector: { select: { name: true } }, industry: { select: { name: true } } },
  });
  return live
    .filter((c) => !customers.has(c.org_id))
    .map((c) => {
      const named = classes.filter((k) => k.entity_id === c.id).map((k) => k.industry?.name || k.sector.name);
      return {
        id: c.id,
        name: c.org?.name || c.name,
        industry: [...new Set(named)].join(', ') || c.sector || null,
        tagline: c.tagline,
        description: c.description,
        slug: c.org?.slug || null,
        logo_url: c.org?.logo_url || null,
        can_manage: (ctx.manageAll && ctx.ownGroupIds.includes(c.org_group_id)) || Boolean(c.org_id && c.org_id === ctx.ownOrgId),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// a group-wide document is managed by those who manage its group; a company's document by those who manage the company
const canManage = (ctx, companies, doc) =>
  doc.company_id
    ? Boolean(companies.find((c) => c.id === doc.company_id)?.can_manage) || (ctx.manageAll && ctx.ownGroupIds.includes(doc.org_group_id))
    : ctx.manageAll && ctx.ownGroupIds.includes(doc.org_group_id);
const canSee = (ctx, companies, doc) => canManage(ctx, companies, doc) || doc.visibility === 'all' || (doc.visibility === 'some' && doc.viewers.some((v) => v.user_id === ctx.userId));

async function overview(user) {
  const ctx = await contextOf(user);
  if (!ctx) return { group_name: null, companies: [], documents: [], can_manage_common: false, group_milestones: [], growth: { months: [], group: [] } };
  const [companies, groups, docs] = await Promise.all([
    companiesOf(ctx),
    prisma.orgGroup.findMany({ where: { id: { in: ctx.groupIds } }, select: { id: true, name: true } }),
    prisma.groupShareDoc.findMany({ where: { org_group_id: { in: ctx.groupIds } }, include: { viewers: true }, orderBy: { created_at: 'desc' } }),
  ]);
  const listed = new Set(companies.map((c) => c.id));
  const documents = docs
    .filter((d) => (!d.company_id || listed.has(d.company_id)) && canSee(ctx, companies, d))
    .map((d) => {
      const manage = canManage(ctx, companies, d);
      return {
        id: d.id, company_id: d.company_id, title: d.title, file_name: d.file_name, size_bytes: d.size_bytes, created_at: d.created_at, can_manage: manage,
        ...(manage ? { visibility: d.visibility, viewer_ids: d.viewers.map((v) => v.user_id) } : {}),
      };
    });
  const [milestones, groupRows, workspaces] = await Promise.all([
    milestonesOf([...listed]),
    prisma.groupCompanyMilestone.findMany({ where: { org_group_id: { in: ctx.groupIds }, company_id: null }, orderBy: { created_at: 'asc' } }),
    prisma.groupCompany.findMany({ where: { id: { in: [...listed] }, org_id: { not: null } }, select: { id: true, org_id: true } }),
  ]);
  const orgOf = new Map(workspaces.map((w) => [w.id, w.org_id]));
  const growth = await growthOf([...orgOf.values()]);
  return {
    group_name: groups.find((x) => x.id === ctx.ownGroupIds[0])?.name || null,
    companies: companies.map((c) => ({ ...c, milestones: milestones.get(c.id), headcount: growth.byOrg.get(orgOf.get(c.id)) || null })),
    documents,
    can_manage_common: ctx.manageAll,
    group_milestones: groupRows.map(shape),
    growth: { months: growth.months, group: growth.group },
  };
}

const ymd = (d) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (v) => (v === undefined ? undefined : v ? new Date(v) : null);
const shape = (m) => ({
  id: m.id, title: m.title, projected_date: ymd(m.projected_date), achieved_date: ymd(m.achieved_date), note: m.note,
  announce_from: ymd(m.announce_from), announce_until: ymd(m.announce_until),
});
// the calendar day in India, where the group works
const todayYmd = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const when = (m) => m.achieved_date || m.projected_date || '';

/** The milestones of the listed companies, oldest first, by company id. */
async function milestonesOf(companyIds) {
  const rows = await prisma.groupCompanyMilestone.findMany({ where: { company_id: { in: companyIds } }, orderBy: { created_at: 'asc' } });
  const byCompany = new Map(companyIds.map((id) => [id, []]));
  for (const r of rows) byCompany.get(r.company_id).push(shape(r));
  for (const list of byCompany.values()) list.sort((a, b) => when(a).localeCompare(when(b)));
  return byCompany;
}

/** The company the person may write milestones for, or why not. */
async function managedCompany(user, companyId) {
  const ctx = await contextOf(user);
  const company = ctx && (await companiesOf(ctx)).find((c) => c.id === companyId);
  if (!company) return { error: 'company_not_found' };
  return company.can_manage ? { company } : { error: 'forbidden_milestone' };
}

const fields = (user, input) => ({
  title: input.title, note: input.note || null, projected_date: toDate(input.projected_date), achieved_date: toDate(input.achieved_date),
  announce_from: toDate(input.announce_from), announce_until: toDate(input.announce_until), created_by: user.id,
});

async function addMilestone(user, companyId, input) {
  const found = await managedCompany(user, companyId);
  if (found.error) return found;
  const company = await prisma.groupCompany.findUnique({ where: { id: companyId }, select: { org_group_id: true } });
  const row = await prisma.groupCompanyMilestone.create({ data: { ...fields(user, input), company_id: companyId, org_group_id: company.org_group_id } });
  return shape(row);
}

/** A milestone of the whole group: by those who manage everything. */
async function addGroupMilestone(user, input) {
  const ctx = await contextOf(user);
  if (!ctx?.manageAll) return { error: 'forbidden_milestone' };
  const row = await prisma.groupCompanyMilestone.create({ data: { ...fields(user, input), org_group_id: ctx.ownGroupIds[0] } });
  return shape(row);
}

/** The milestones being announced today, of the group and of its listed companies, for every employee. */
async function announcements(user) {
  const ctx = await contextOf(user);
  if (!ctx) return { items: [] };
  const today = new Date(todayYmd());
  const [companies, groups, rows] = await Promise.all([
    companiesOf(ctx),
    prisma.orgGroup.findMany({ where: { id: { in: ctx.ownGroupIds } }, select: { name: true } }),
    prisma.groupCompanyMilestone.findMany({
      where: { org_group_id: { in: ctx.groupIds }, announce_from: { lte: today }, announce_until: { gte: today } },
      orderBy: [{ announce_from: 'desc' }, { created_at: 'desc' }],
    }),
  ]);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return {
    items: rows
      .filter((r) => !r.company_id || names.has(r.company_id))
      .map((r) => ({ ...shape(r), company: r.company_id ? names.get(r.company_id) : groups[0]?.name || 'Our Group' })),
  };
}

async function milestoneFor(user, id) {
  const row = await prisma.groupCompanyMilestone.findUnique({ where: { id } });
  if (!row) return { error: 'milestone_not_found' };
  if (!row.company_id) {
    const ctx = await contextOf(user);
    if (!ctx?.groupIds.includes(row.org_group_id)) return { error: 'milestone_not_found' };
    return ctx.manageAll && ctx.ownGroupIds.includes(row.org_group_id) ? { row } : { error: 'forbidden_milestone' };
  }
  const found = await managedCompany(user, row.company_id);
  // a company outside the person's group reads as a missing milestone
  if (found.error) return { error: found.error === 'company_not_found' ? 'milestone_not_found' : found.error };
  return { row };
}

async function updateMilestone(user, id, input) {
  const found = await milestoneFor(user, id);
  if (found.error) return found;
  const projected = input.projected_date === undefined ? found.row.projected_date : toDate(input.projected_date);
  const achieved = input.achieved_date === undefined ? found.row.achieved_date : toDate(input.achieved_date);
  if (!projected && !achieved) return { error: 'milestone_date_required' };
  const row = await prisma.groupCompanyMilestone.update({
    where: { id },
    data: {
      title: input.title, note: input.note === undefined ? undefined : input.note || null, projected_date: projected, achieved_date: achieved,
      announce_from: toDate(input.announce_from), announce_until: toDate(input.announce_until),
    },
  });
  return shape(row);
}

async function removeMilestone(user, id) {
  const found = await milestoneFor(user, id);
  if (found.error) return found;
  await prisma.groupCompanyMilestone.delete({ where: { id } });
  return { id };
}

const GROWTH_MONTHS = 12;

/**
 * Headcount at the end of each of the last 12 months, per company workspace and for the group (a person in two companies counts once).
 * Numbers only: no names and no money. Platform and group superadmins are left out: they sit in every workspace.
 */
async function growthOf(orgIds) {
  const [y, m] = todayYmd().split('-').map(Number);
  const months = Array.from({ length: GROWTH_MONTHS }, (_, i) => new Date(Date.UTC(y, m - GROWTH_MONTHS + i, 1)));
  const rows = await prisma.orgMembership.findMany({
    where: { org_id: { in: orgIds }, person: { is_superadmin: false, is_group_superadmin: false } },
    select: { org_id: true, person_id: true, joined_at: true, left_at: true, employment_status: true },
  });
  const perOrg = new Map(orgIds.map((id) => [id, months.map(() => new Set())]));
  const all = months.map(() => new Set());
  months.forEach((start, i) => {
    const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    for (const r of rows) {
      // someone who left without a leaving date cannot be placed in time, so is not counted
      if (r.employment_status === 'terminated' && !r.left_at) continue;
      if (r.joined_at >= next || (r.left_at && r.left_at < next)) continue;
      perOrg.get(r.org_id)[i].add(r.person_id);
      all[i].add(r.person_id);
    }
  });
  return {
    months: months.map((d) => d.toISOString().slice(0, 7)),
    group: all.map((s) => s.size),
    byOrg: new Map([...perOrg].map(([id, sets]) => [id, sets.map((s) => s.size)])),
  };
}

/** The description of a company, written by whoever manages that company; everyone who sees the page reads it. */
async function describe(user, companyId, description) {
  const ctx = await contextOf(user);
  const company = ctx && (await companiesOf(ctx)).find((c) => c.id === companyId);
  if (!company) return { error: 'company_not_found' };
  if (!company.can_manage) return { error: 'forbidden_description' };
  await prisma.groupCompany.update({ where: { id: companyId }, data: { description: description || null } });
  return { id: companyId, description: description || null };
}

/** The people a document can be shared with: everyone working in the group. Only for those who manage documents. */
async function people(user) {
  const ctx = await contextOf(user);
  if (!ctx || (!ctx.manageAll && !ctx.ownOrgId)) return { error: 'forbidden' };
  const rows = await prisma.orgMembership.findMany({
    where: { org: { org_group_id: { in: ctx.groupIds }, deleted_at: null }, employment_status: { not: 'terminated' }, person: { active: true } },
    select: { person: { select: { id: true, name: true } }, org: { select: { name: true } } },
  });
  const byId = new Map();
  for (const r of rows) {
    const p = byId.get(r.person.id) || { id: r.person.id, name: r.person.name, companies: [] };
    p.companies.push(r.org.name);
    byId.set(r.person.id, p);
  }
  return { people: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

const removeFile = (stored) => fs.unlink(path.join(env.uploadDir, path.basename(stored)), () => {});

async function create(user, { company_id, title, visibility, viewer_ids }, file) {
  if (!file) return { error: 'file_required' };
  const ctx = await contextOf(user);
  const companies = ctx ? await companiesOf(ctx) : [];
  const company = company_id ? companies.find((c) => c.id === company_id) : null;
  const allowed = ctx && (company_id ? company?.can_manage : ctx.manageAll);
  if (!allowed) {
    removeFile(file.filename);
    return { error: company_id && !company ? 'not_found' : 'forbidden' };
  }
  const companyRow = company_id ? await prisma.groupCompany.findUnique({ where: { id: company_id }, select: { org_group_id: true } }) : null;
  const doc = await prisma.groupShareDoc.create({
    data: {
      org_group_id: companyRow?.org_group_id || ctx.ownGroupIds[0], company_id: company_id || null, title, visibility, uploaded_by: user.id,
      file_name: file.originalname, stored_name: file.filename, mime_type: file.mimetype, size_bytes: file.size,
      viewers: { create: visibility === 'some' ? [...new Set(viewer_ids)].map((user_id) => ({ user_id })) : [] },
    },
  });
  return { id: doc.id };
}

async function findFor(user, id) {
  const ctx = await contextOf(user);
  const doc = ctx && (await prisma.groupShareDoc.findFirst({ where: { id, org_group_id: { in: ctx.groupIds } }, include: { viewers: true } }));
  if (!doc) return { error: 'not_found' };
  const companies = await companiesOf(ctx);
  // a document of a company no longer listed is closed to viewers
  if (doc.company_id && !companies.some((c) => c.id === doc.company_id) && !canManage(ctx, companies, doc)) return { error: 'not_found' };
  return { ctx, companies, doc };
}

async function update(user, id, { title, visibility, viewer_ids }) {
  const found = await findFor(user, id);
  if (found.error) return found;
  if (!canManage(found.ctx, found.companies, found.doc)) return { error: 'forbidden' };
  const next = visibility || found.doc.visibility;
  const ids = next !== 'some' ? [] : [...new Set(viewer_ids || found.doc.viewers.map((v) => v.user_id))];
  await prisma.$transaction([
    prisma.groupShareViewer.deleteMany({ where: { doc_id: id } }),
    prisma.groupShareDoc.update({ where: { id }, data: { title: title || undefined, visibility: next, viewers: { create: ids.map((user_id) => ({ user_id })) } } }),
  ]);
  return { id };
}

async function remove(user, id) {
  const found = await findFor(user, id);
  if (found.error) return found;
  if (!canManage(found.ctx, found.companies, found.doc)) return { error: 'forbidden' };
  await prisma.groupShareDoc.delete({ where: { id } });
  removeFile(found.doc.stored_name);
  return { id };
}

async function file(user, id) {
  const found = await findFor(user, id);
  if (found.error) return found;
  // a document the person may not see reads as missing, so its name is not confirmed
  if (!canSee(found.ctx, found.companies, found.doc)) return { error: 'not_found' };
  const root = path.resolve(env.uploadDir);
  if (!fs.existsSync(path.join(root, path.basename(found.doc.stored_name)))) return { error: 'not_found' };
  return { root, stored: path.basename(found.doc.stored_name), name: found.doc.file_name };
}

module.exports = { announcements, addGroupMilestone, addMilestone, updateMilestone, removeMilestone, describe, overview, people, create, update, remove, file, VISIBILITY };
