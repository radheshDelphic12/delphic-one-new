const prisma = require('../../config/db');

/**
 * Can this person hand out the full Admin level (every permission)? Only the Super Admin and a company Admin (flagged
 * `is_superadmin`). A new Admin they create, or someone they make Admin, gets every permission straight away.
 */
async function grantsFullAdmin(actor) {
  if (!actor?.id) return false;
  const u = await prisma.user.findUnique({ where: { id: actor.id }, select: { is_superadmin: true, is_group_superadmin: true, active: true } });
  return Boolean(u?.active && (u.is_superadmin || u.is_group_superadmin));
}

module.exports = { grantsFullAdmin };
