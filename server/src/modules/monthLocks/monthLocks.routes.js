const express = require('express');
const { z } = require('zod');
const prisma = require('../../config/db');
const { authenticate, authorizeGroupSuperadmin } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const monthLock = require('../../lib/monthLock');

// Group Dashboard > Month lock (Super Admin): lock a month for the whole group or one company. A locked month and every month
// before it can no longer be changed anywhere (lib/monthLock.js enforces it for every write). Unlocking removes the lock.
const router = express.Router();
router.use(authenticate, authorizeGroupSuperadmin);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

router.get('/', asyncHandler(async (req, res) => {
  const groupIds = req.user.org_group_ids;
  const [rows, companies] = await Promise.all([
    prisma.monthLock.findMany({ where: { org_group_id: { in: groupIds } }, orderBy: [{ year: 'desc' }, { month: 'desc' }] }),
    prisma.org.findMany({ where: { org_group_id: { in: groupIds } }, select: { id: true, name: true, org_group_id: true }, orderBy: { name: 'asc' } }),
  ]);
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.locked_by).filter(Boolean))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return ok(res, {
    locks: rows.map((r) => ({
      id: r.id, year: r.year, month: r.month, label: `${MONTHS[r.month - 1]} ${r.year}`, org_id: r.org_id, company: r.org_id ? names.get(r.org_id) || 'Company' : 'All companies',
      reason: r.reason, locked_by: r.locked_by ? { id: r.locked_by, name: users.get(r.locked_by) || null } : null, locked_at: r.locked_at,
    })),
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
  });
}));

const lockSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), org_id: z.string().uuid().nullable().optional(), reason: z.string().max(300).optional() });

router.post('/', asyncHandler(async (req, res) => {
  const body = lockSchema.parse(req.body || {});
  const [year, month] = body.month.split('-').map(Number);
  let groupId = req.user.org_group_ids[0];
  if (body.org_id) {
    const org = await prisma.org.findFirst({ where: { id: body.org_id, org_group_id: { in: req.user.org_group_ids } }, select: { org_group_id: true } });
    if (!org) return fail(res, 422, 'Choose a company of this group');
    groupId = org.org_group_id;
  }
  const now = new Date();
  if (year * 12 + month > now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) return fail(res, 422, 'A future month cannot be locked');
  const exists = await prisma.monthLock.findFirst({ where: { org_group_id: groupId, org_id: body.org_id || null, year, month } });
  if (exists) return fail(res, 409, 'This month is already locked');
  const row = await prisma.monthLock.create({ data: { org_group_id: groupId, org_id: body.org_id || null, year, month, reason: body.reason || null, locked_by: req.user.id } });
  await prisma.auditLog.create({ data: { actor_id: req.user.id, action: 'month_lock', entity_type: 'month_lock', entity_id: row.id, reason: body.reason || 'Month locked', snapshot: JSON.parse(JSON.stringify(row)) } }).catch(() => {});
  monthLock.clearCache();
  return created(res, row);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const reason = z.object({ reason: z.string().max(300).optional() }).parse(req.body || {}).reason;
  const row = await prisma.monthLock.findFirst({ where: { id, org_group_id: { in: req.user.org_group_ids } } });
  if (!row) return fail(res, 404, 'Lock not found');
  await prisma.monthLock.delete({ where: { id } });
  await prisma.auditLog.create({ data: { actor_id: req.user.id, action: 'month_unlock', entity_type: 'month_lock', entity_id: id, reason: reason || 'Month unlocked', snapshot: JSON.parse(JSON.stringify(row)) } }).catch(() => {});
  monthLock.clearCache();
  return ok(res, { ok: true });
}));

module.exports = router;
