const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { ensureRegister } = require('../groupCompanies/groupCompanies.service');

// Our Group: every employee of the group sees the operating companies (name and industry only, no ownership or money) and the documents
// shared with them. Who uploads and sets access: the group superadmin and the admins of the master workspace (everything), and a company's
// admin (that company's documents). A SaaS customer workspace is not part of the group and sees nothing.

const VISIBILITY = ['all', 'some', 'none'];

/** Who is asking: their holding group(s), the companies they may manage, and whether they manage everything. */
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
    groupIds,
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
        can_manage: ctx.manageAll || Boolean(c.org_id && c.org_id === ctx.ownOrgId),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const canManage = (ctx, companies, doc) => ctx.manageAll || Boolean(doc.company_id && companies.find((c) => c.id === doc.company_id)?.can_manage);
const canSee = (ctx, companies, doc) => canManage(ctx, companies, doc) || doc.visibility === 'all' || (doc.visibility === 'some' && doc.viewers.some((v) => v.user_id === ctx.userId));

async function overview(user) {
  const ctx = await contextOf(user);
  if (!ctx) return { group_name: null, companies: [], documents: [], can_manage_common: false };
  const [companies, groups, docs] = await Promise.all([
    companiesOf(ctx),
    prisma.orgGroup.findMany({ where: { id: { in: ctx.groupIds } }, select: { name: true } }),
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
  return { group_name: groups[0]?.name || null, companies, documents, can_manage_common: ctx.manageAll };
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
      org_group_id: companyRow?.org_group_id || ctx.groupIds[0], company_id: company_id || null, title, visibility, uploaded_by: user.id,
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
  if (doc.company_id && !companies.some((c) => c.id === doc.company_id) && !ctx.manageAll) return { error: 'not_found' };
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

module.exports = { describe, overview, people, create, update, remove, file, VISIBILITY };
