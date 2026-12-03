const { z } = require('zod');
const prisma = require('../../config/db');
const { hasPermission } = require('../../lib/permissions');
const { notify } = require('../../lib/notifications');

// People > My assets: an employee raises a ticket for a new asset or a problem with an asset they hold; whoever manages assets (Assets >
// Edit on a company with permissions, else an admin) works it: in progress, resolved or rejected, with a note the employee sees.

const KINDS = ['new_asset', 'problem'];
const PRIORITIES = ['low', 'normal', 'high'];
const STATUSES = ['open', 'in_progress', 'resolved', 'rejected', 'cancelled'];
const CLOSED = ['resolved', 'rejected', 'cancelled'];
const STATUS_LABEL = { open: 'open', in_progress: 'in progress', resolved: 'resolved', rejected: 'rejected', cancelled: 'cancelled' };

const uuid = z.string().uuid();
const raiseSchema = z.object({
  kind: z.enum(KINDS),
  asset_id: uuid.nullable().optional(),
  asset_type: z.string().trim().max(60).nullable().optional(),
  title: z.string().trim().min(3, 'Say in a few words what you need').max(150),
  description: z.string().trim().max(2000).nullable().optional(),
  priority: z.enum(PRIORITIES).default('normal'),
});
const updateSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'rejected']).optional(),
  priority: z.enum(PRIORITIES).optional(),
  resolution_note: z.string().trim().max(2000).nullable().optional(),
});
const listSchema = z.object({ status: z.enum([...STATUSES, 'active', 'all']).default('active') });

/** May this person work every ticket of the company? */
function isAssetManager(user) {
  const decided = hasPermission(user, 'assets.update');
  return decided === null ? user?.role === 'admin' : decided;
}

const assetLabel = (a) => (a ? [a.asset_type, a.serial_number].filter(Boolean).join(' · ') : null);

/** The assets a person holds or uses (issued or out for repair), for "My assets" and the problem picker. */
async function assetsOf(orgId, membershipId) {
  const rows = await prisma.asset.findMany({
    where: { org_id: orgId, status: { not: 'returned' }, OR: [{ org_membership_id: membershipId }, { used_by_ids: { has: membershipId } }] },
    select: { id: true, asset_type: true, serial_number: true, status: true, issue_date: true, device_details: true },
    orderBy: { issue_date: 'desc' },
  });
  return rows.map((a) => ({ ...a, issue_date: a.issue_date ? a.issue_date.toISOString().slice(0, 10) : null, label: assetLabel(a) }));
}

async function view(orgId, rows) {
  const memberIds = [...new Set(rows.map((r) => r.org_membership_id))];
  const userIds = [...new Set(rows.flatMap((r) => [r.raised_by, r.handled_by]).filter(Boolean))];
  const assetIds = [...new Set(rows.map((r) => r.asset_id).filter(Boolean))];
  const [members, users, assets] = await Promise.all([
    prisma.orgMembership.findMany({ where: { id: { in: memberIds } }, select: { id: true, employee_code: true, person: { select: { name: true } } } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    prisma.asset.findMany({ where: { id: { in: assetIds }, org_id: orgId }, select: { id: true, asset_type: true, serial_number: true } }),
  ]);
  const m = new Map(members.map((x) => [x.id, x]));
  const u = new Map(users.map((x) => [x.id, x.name]));
  const a = new Map(assets.map((x) => [x.id, x]));
  return rows.map((r) => ({
    id: r.id, number: r.number, code: `AT-${r.number}`, kind: r.kind, title: r.title, description: r.description, priority: r.priority, status: r.status,
    asset_id: r.asset_id, asset: r.asset_id ? assetLabel(a.get(r.asset_id)) || 'An asset no longer listed' : null, asset_type: r.asset_type,
    for: { org_membership_id: r.org_membership_id, name: m.get(r.org_membership_id)?.person?.name || null, employee_code: m.get(r.org_membership_id)?.employee_code || null },
    raised_by: u.get(r.raised_by) || null, handled_by: r.handled_by ? u.get(r.handled_by) || null : null,
    resolution_note: r.resolution_note, resolved_at: r.resolved_at, created_at: r.created_at, updated_at: r.updated_at,
  }));
}

/** The person's own assets and tickets. */
async function mine(orgId, user) {
  if (!user.org_membership_id) return { assets: [], tickets: [], can_manage: isAssetManager(user) };
  const [assets, tickets] = await Promise.all([
    assetsOf(orgId, user.org_membership_id),
    prisma.assetTicket.findMany({ where: { org_id: orgId, org_membership_id: user.org_membership_id }, orderBy: { created_at: 'desc' }, take: 100 }),
  ]);
  return { assets, tickets: await view(orgId, tickets), can_manage: isAssetManager(user) };
}

/** Every ticket of the company, for the people who manage assets. */
async function list(orgId, user, q) {
  if (!isAssetManager(user)) return { error: 'not_allowed' };
  const where = { org_id: orgId, ...(q.status === 'all' ? {} : q.status === 'active' ? { status: { in: ['open', 'in_progress'] } } : { status: q.status }) };
  const [rows, counts] = await Promise.all([
    prisma.assetTicket.findMany({ where, orderBy: [{ created_at: 'desc' }], take: 300 }),
    prisma.assetTicket.groupBy({ by: ['status'], where: { org_id: orgId }, _count: { _all: true } }),
  ]);
  return { tickets: await view(orgId, rows), counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
}

async function raise(orgId, user, input) {
  if (!user.org_membership_id) return { error: 'no_membership' };
  let assetType = input.asset_type || null;
  if (input.kind === 'problem') {
    if (!input.asset_id) return { error: 'asset_required' };
    const held = (await assetsOf(orgId, user.org_membership_id)).find((a) => a.id === input.asset_id);
    if (!held) return { error: 'asset_not_yours' };
    assetType = held.asset_type;
  } else if (!assetType) {
    return { error: 'asset_type_required' };
  }
  // the next number of the company, under a lock on the company's tickets so two at once never share it
  const ticket = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`asset_tickets:${orgId}`}))`;
    const last = await tx.assetTicket.aggregate({ where: { org_id: orgId }, _max: { number: true } });
    return tx.assetTicket.create({
      data: {
        org_id: orgId, number: (last._max.number || 0) + 1, kind: input.kind, asset_id: input.kind === 'problem' ? input.asset_id : null, asset_type: assetType,
        title: input.title, description: input.description || null, priority: input.priority, org_membership_id: user.org_membership_id, raised_by: user.id,
      },
    });
  });
  await notify(prisma, { type: 'asset_ticket_raised', actorId: user.id, recipientIds: await managerIds(orgId), context: { actorName: user.name, ticketId: ticket.id, number: ticket.number, title: ticket.title, kind: ticket.kind, forName: null } });
  return { ticket: (await view(orgId, [ticket]))[0] };
}

/** People of the company who hold Assets > Edit on a custom role (admins are always told by notify itself). */
async function managerIds(orgId) {
  const rows = await prisma.orgMembership.findMany({ where: { org_id: orgId, deleted_at: null, custom_role_id: { not: null } }, select: { person_id: true, custom_role: { select: { permissions: true } } } }).catch(() => []);
  return rows.filter((r) => r.custom_role?.permissions?.['assets.update']).map((r) => r.person_id);
}

async function update(orgId, user, id, input) {
  if (!isAssetManager(user)) return { error: 'not_allowed' };
  const t = await prisma.assetTicket.findFirst({ where: { id, org_id: orgId } });
  if (!t) return { error: 'not_found' };
  if (t.status === 'cancelled') return { error: 'ticket_closed' };
  if (input.status === 'rejected' && !String(input.resolution_note || t.resolution_note || '').trim()) return { error: 'reason_required' };
  const closing = input.status && CLOSED.includes(input.status);
  const row = await prisma.assetTicket.update({
    where: { id },
    data: {
      ...input,
      handled_by: user.id,
      ...(input.status ? { resolved_at: closing ? new Date() : null } : {}),
    },
  });
  if (input.status && input.status !== t.status) {
    const person = await prisma.orgMembership.findUnique({ where: { id: t.org_membership_id }, select: { person_id: true } });
    if (person) await notify(prisma, { type: 'asset_ticket_updated', actorId: user.id, recipientIds: [person.person_id], context: { actorName: user.name, ticketId: row.id, number: row.number, title: row.title, statusLabel: STATUS_LABEL[row.status], note: row.resolution_note, metadata: { audience: 'raiser' } } });
  }
  return { ticket: (await view(orgId, [row]))[0] };
}

/** The person who raised it withdraws a ticket that is still open. */
async function cancel(orgId, user, id) {
  const t = await prisma.assetTicket.findFirst({ where: { id, org_id: orgId } });
  if (!t) return { error: 'not_found' };
  if (t.org_membership_id !== user.org_membership_id && !isAssetManager(user)) return { error: 'not_allowed' };
  if (t.status !== 'open') return { error: 'not_open' };
  const row = await prisma.assetTicket.update({ where: { id }, data: { status: 'cancelled', resolved_at: new Date() } });
  return { ticket: (await view(orgId, [row]))[0] };
}

module.exports = { raiseSchema, updateSchema, listSchema, isAssetManager, mine, list, raise, update, cancel };
