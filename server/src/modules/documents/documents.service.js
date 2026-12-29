const path = require('path');
const fs = require('fs');
const prisma = require('../../config/db');
const env = require('../../config/env');
const { assertCanAccessEntity, hasRecruitmentAccess } = require('../../lib/entityAccess');

function serialize(row) {
  if (!row) return null;
  const { uploaded_by, uploaded_by_user, ...rest } = row;
  return { ...rest, uploaded_by: uploaded_by_user };
}

async function list({ entity_type, entity_id }, user) {
  if (!entity_type || !entity_id) {
    if (user.role !== 'admin') return { error: 'filters_required' };
    // The unfiltered listing spans every entity type, CVs included — master
    // workspace admins only, never a global-role admin with no membership.
    if (!(await hasRecruitmentAccess(user))) return { error: 'membership_required' };
    const rows = await prisma.document.findMany({
      orderBy: { uploaded_at: 'desc' },
      include: { uploaded_by_user: { select: { id: true, name: true } } },
    });
    return { documents: rows.map(serialize) };
  }

  // Reading attachments (resumes, JDs, agreements, …) is open to any
  // authenticated user once they know the entity — files must be visible and
  // downloadable across roles (a sales rep needs a recruiter's attached CV,
  // etc). Only the parent entity's `not_found` and the caller's active
  // membership still apply. Uploading and deleting stay gated (see create /
  // remove below).
  const entity = await assertCanAccessEntity(user, entity_type, entity_id);
  if (['not_found', 'bad_entity', 'membership_required'].includes(entity.error)) return { error: entity.error };

  const rows = await prisma.document.findMany({
    where: { entity_type, entity_id },
    orderBy: { uploaded_at: 'desc' },
    include: { uploaded_by_user: { select: { id: true, name: true } } },
  });
  return { documents: rows.map(serialize) };
}

async function create({ entity_type, entity_id, label, doc_type, file }, user) {
  if (!file) return { error: 'file_required' };

  const access = await assertCanAccessEntity(user, entity_type, entity_id, { forWrite: true });
  if (access.error) return { error: access.error };

  const row = await prisma.document.create({
    data: {
      entity_type,
      entity_id,
      label,
      file_url: `/uploads/${file.filename}`,
      file_type: file.mimetype,
      file_size_bytes: file.size,
      uploaded_by: user.id,
      doc_type: doc_type || null,
    },
    include: { uploaded_by_user: { select: { id: true, name: true } } },
  });

  return { document: serialize(row) };
}

async function remove(id, user) {
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return { error: 'not_found' };
  const access = await assertCanAccessEntity(user, doc.entity_type, doc.entity_id, { forWrite: true });
  if (access.error === 'membership_required') return { error: access.error };
  if (doc.uploaded_by !== user.id && user.role !== 'admin') return { error: 'forbidden' };
  // A decided expense claim's receipts are part of the record.
  if (doc.entity_type === 'expense_claim' && access.error) return { error: access.error };

  await prisma.document.delete({ where: { id } });
  const filePath = path.join(env.uploadDir, path.basename(doc.file_url));
  fs.unlink(filePath, () => {});

  return { ok: true };
}

/**
 * The kinds of document an employee can file under "My details > Documents" (Aadhaar, PAN, Experience certificate ...). It is the company's own
 * list of employee documents in People > Documents (admin-editable), so a file uploaded here counts as that document being on file there.
 */
async function employeeTypes(user) {
  const { listRequirements } = require('../documentCentre/documentCentre.service');
  const rows = await listRequirements(user.org_id);
  return rows.filter((r) => r.kind === 'employee').map((r) => ({ id: r.id, name: r.name }));
}

module.exports = { list, create, remove, employeeTypes };
