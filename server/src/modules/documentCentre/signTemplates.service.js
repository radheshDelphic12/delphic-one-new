const { z } = require('zod');
const prisma = require('../../config/db');

// Sign documents > Templates: a saved way of sending a document for signature. It keeps what is the same every time (the title, what the
// document is for, which document it is, a note and who signs in which order); the PDF and the sign boxes are chosen each time.

const TAGS = ['client', 'vendor', 'employee', 'project', 'invoice', 'other'];
const stepSchema = z.object({ user_id: z.string().uuid(), role: z.enum(['sign', 'view']).default('sign') });
const templateSchema = z.object({
  name: z.string().trim().min(1, 'Give the template a name').max(80),
  title: z.string().trim().max(200).nullable().optional(),
  tag_kind: z.enum(TAGS).default('other'),
  doc_type: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  steps: z.array(stepSchema).max(10).default([]),
});
const templateUpdateSchema = templateSchema.partial();

const view = (t) => ({ id: t.id, name: t.name, title: t.title, tag_kind: t.tag_kind, doc_type: t.doc_type, note: t.note, steps: Array.isArray(t.steps) ? t.steps : [], updated_at: t.updated_at });

/** Each person may be in the order once, and has to belong to the company. */
async function checkSteps(orgId, steps) {
  if (!steps) return null;
  if (new Set(steps.map((s) => s.user_id)).size !== steps.length) return 'duplicate_step';
  if (!steps.length) return null;
  const members = await prisma.orgMembership.findMany({ where: { org_id: orgId, person_id: { in: steps.map((s) => s.user_id) } }, select: { person_id: true } });
  return new Set(members.map((m) => m.person_id)).size === steps.length ? null : 'signer_not_found';
}

async function list(orgId) {
  const rows = await prisma.signTemplate.findMany({ where: { org_id: orgId, deleted_at: null }, orderBy: { name: 'asc' } });
  return rows.map(view);
}

async function create(orgId, user, input) {
  const bad = await checkSteps(orgId, input.steps);
  if (bad) return { error: bad };
  if (await prisma.signTemplate.findFirst({ where: { org_id: orgId, deleted_at: null, name: { equals: input.name, mode: 'insensitive' } }, select: { id: true } })) return { error: 'template_exists' };
  const row = await prisma.signTemplate.create({ data: { ...input, org_id: orgId, created_by: user.id } });
  return { template: view(row) };
}

async function update(orgId, id, input) {
  const existing = await prisma.signTemplate.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  const bad = await checkSteps(orgId, input.steps);
  if (bad) return { error: bad };
  if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()
    && await prisma.signTemplate.findFirst({ where: { org_id: orgId, deleted_at: null, id: { not: id }, name: { equals: input.name, mode: 'insensitive' } }, select: { id: true } })) return { error: 'template_exists' };
  const row = await prisma.signTemplate.update({ where: { id }, data: input });
  return { template: view(row) };
}

async function remove(orgId, id) {
  const existing = await prisma.signTemplate.findFirst({ where: { id, org_id: orgId, deleted_at: null } });
  if (!existing) return { error: 'not_found' };
  await prisma.signTemplate.update({ where: { id }, data: { deleted_at: new Date() } }); // requests already sent from it are not touched
  return { deleted: true };
}

module.exports = { templateSchema, templateUpdateSchema, list, create, update, remove };
