const { z } = require('zod');
const prisma = require('../../config/db');
const { cleanHtml, plainText } = require('../../lib/richText');

// Group Dashboard > Notebook: a personal notebook with many pages for a group super admin. Each page has a title and formatted text. The
// notebook belongs to the person (nobody else of the group reads it), is kept per holding group, and the text is cleaned of anything unsafe
// before it is stored. Saving a page carries the time the page was loaded: when the page was changed meanwhile (a second tab) the save is
// refused with 'stale' instead of silently overwriting the newer text.

const MAX_PAGES = 200;
const MAX_BODY = 200000; // of the cleaned text that is stored
const MAX_RAW_BODY = 2000000; // as sent: pasted styling is removed by cleanHtml before the size above is checked

const titleField = z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().max(150));
const bodyField = z.string().max(MAX_RAW_BODY);
const createSchema = z.object({ title: titleField.optional(), body: bodyField.optional() });
const updateSchema = z.object({
  title: titleField.optional(),
  body: bodyField.optional(),
  base_updated_at: z.string().datetime().optional(), // the page's updated_at when it was loaded
}).refine((v) => v.title !== undefined || v.body !== undefined, { message: 'Nothing to save' });
const orderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_PAGES) });
const listQuerySchema = z.object({ q: z.string().trim().max(100).optional() });

const mine = (groupIds, userId) => ({ org_group_id: groupIds[0], user_id: userId });

const snippet = (body) => plainText(body).replace(/\s+/g, ' ').slice(0, 140);
const metaOut = (p) => ({ id: p.id, title: p.title || 'Untitled page', snippet: snippet(p.body), position: p.position, updated_at: p.updated_at, created_at: p.created_at });
const pageOut = (p) => ({ ...metaOut(p), body: p.body });

async function list(groupIds, userId, query) {
  const { q } = listQuerySchema.parse(query || {});
  const rows = await prisma.groupNotebookPage.findMany({ where: mine(groupIds, userId), orderBy: [{ position: 'asc' }, { created_at: 'asc' }] });
  const needle = (q || '').toLowerCase();
  const pages = rows
    .filter((p) => !needle || p.title.toLowerCase().includes(needle) || plainText(p.body).toLowerCase().includes(needle))
    .map(metaOut);
  return { pages, total: rows.length, max_pages: MAX_PAGES };
}

async function get(groupIds, userId, id) {
  const p = await prisma.groupNotebookPage.findFirst({ where: { id, ...mine(groupIds, userId) } });
  return p ? { page: pageOut(p) } : { error: 'not_found' };
}

async function create(groupIds, userId, input) {
  const data = createSchema.parse(input || {});
  const where = mine(groupIds, userId);
  if ((await prisma.groupNotebookPage.count({ where })) >= MAX_PAGES) return { error: 'too_many_pages' };
  const last = await prisma.groupNotebookPage.findFirst({ where, orderBy: { position: 'desc' }, select: { position: true } });
  const body = cleanHtml(data.body || '');
  if (body.length > MAX_BODY) return { error: 'too_long' };
  const p = await prisma.groupNotebookPage.create({ data: { ...where, title: data.title || 'Untitled page', body, position: (last?.position ?? -1) + 1 } });
  return { page: pageOut(p) };
}

async function update(groupIds, userId, id, input) {
  const data = updateSchema.parse(input || {});
  const existing = await prisma.groupNotebookPage.findFirst({ where: { id, ...mine(groupIds, userId) } });
  if (!existing) return { error: 'not_found' };
  if (data.base_updated_at && new Date(data.base_updated_at).getTime() !== existing.updated_at.getTime()) return { error: 'stale', page: pageOut(existing) };
  const body = data.body === undefined ? undefined : cleanHtml(data.body);
  if (body !== undefined && body.length > MAX_BODY) return { error: 'too_long' };
  const p = await prisma.groupNotebookPage.update({
    where: { id },
    data: { ...(data.title !== undefined ? { title: data.title || 'Untitled page' } : {}), ...(body !== undefined ? { body } : {}) },
  });
  return { page: pageOut(p) };
}

/** Puts the pages in the given order (the ids the person sees); pages not named keep their place after them. */
async function reorder(groupIds, userId, input) {
  const { ids } = orderSchema.parse(input || {});
  const where = mine(groupIds, userId);
  const rows = await prisma.groupNotebookPage.findMany({ where, orderBy: [{ position: 'asc' }, { created_at: 'asc' }], select: { id: true } });
  const known = new Set(rows.map((r) => r.id));
  if (ids.some((id) => !known.has(id))) return { error: 'not_found' };
  const order = [...new Set(ids), ...rows.map((r) => r.id).filter((id) => !ids.includes(id))];
  await prisma.$transaction(order.map((id, i) => prisma.groupNotebookPage.update({ where: { id }, data: { position: i } })));
  return list(groupIds, userId, {});
}

async function remove(groupIds, userId, id) {
  const where = { id, ...mine(groupIds, userId) };
  const existing = await prisma.groupNotebookPage.findFirst({ where });
  if (!existing) return { error: 'not_found' };
  await prisma.groupNotebookPage.delete({ where: { id } });
  return { removed: true };
}

module.exports = { list, get, create, update, reorder, remove, MAX_PAGES };
