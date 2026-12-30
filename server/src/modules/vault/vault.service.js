const crypto = require('crypto');
const prisma = require('../../config/db');
const secretBox = require('../../lib/secretBox');
const { adminPower } = require('../../lib/access/guard');
const { isWorking } = require('../../lib/employmentStatus');

// Password Logger: logins of each company and of clients' platforms, with access given person by person and taken back.
// Who manages: the group superadmin (every company of their groups) and a company's admin (that company). Everyone else sees only the
// logins they were given. A grant stops by itself when it expires or the person no longer works in the group. When someone who saw a
// password loses access, the login is flagged until the password is changed: taking access away cannot make a person forget it.

async function contextOf(user) {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { is_group_superadmin: true, org_group_memberships: { select: { org_group_id: true } } } });
  let orgs = [];
  if (u?.is_group_superadmin) {
    orgs = await prisma.org.findMany({ where: { org_group_id: { in: u.org_group_memberships.map((m) => m.org_group_id) }, deleted_at: null }, select: { id: true, name: true } });
  } else if (user.org_id && user.org_membership_id && adminPower(user)) {
    orgs = await prisma.org.findMany({ where: { id: user.org_id, deleted_at: null }, select: { id: true, name: true } });
  }
  return { userId: user.id, manage: new Map(orgs.map((o) => [o.id, o.name])) };
}

/**
 * For each of these people: which companies they still work in, their holding groups, and which companies they manage.
 * A person who is inactive, or works nowhere any more, has no entry and therefore no access.
 */
async function standing(userIds) {
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(userIds)] } },
    select: {
      id: true, name: true, active: true, is_group_superadmin: true,
      org_group_memberships: { select: { org_group_id: true } },
    },
  });
  const memberships = await prisma.orgMembership.findMany({
    where: { person_id: { in: users.map((u) => u.id) } },
    select: { person_id: true, org_id: true, role: true, worker_type: true, employment_status: true, org: { select: { org_group_id: true, deleted_at: true } } },
  });
  return new Map(users.map((u) => {
    const mine = memberships.filter((m) => m.person_id === u.id && !m.org.deleted_at);
    const working = mine.filter((m) => isWorking(m.employment_status));
    return [u.id, {
      name: u.name,
      active: u.active,
      superGroups: new Set(u.is_group_superadmin ? u.org_group_memberships.map((g) => g.org_group_id) : []),
      leftOrgs: new Set(mine.filter((m) => !isWorking(m.employment_status)).map((m) => m.org_id)),
      groups: new Set(working.map((m) => m.org.org_group_id)),
      adminOrgs: new Set(working.filter((m) => m.role === 'admin' && m.worker_type !== 'contractor').map((m) => m.org_id)),
    }];
  }));
}

// still works where a grant on this company's login can apply: not gone from that company, and working somewhere in its group
const employed = (who, entry) => Boolean(who?.active) && !who.leftOrgs.has(entry.org_id) && (who.groups.has(entry.org.org_group_id) || who.superGroups.has(entry.org.org_group_id));
const managesByRole = (who, entry) => Boolean(who?.active) && (who.superGroups.has(entry.org.org_group_id) || who.adminOrgs.has(entry.org_id));
const liveGrant = (grant) => !grant.revoked_at && (!grant.expires_at || grant.expires_at > new Date());

function grantStatus(grant, who, entry) {
  if (grant.revoked_at) return 'revoked';
  if (grant.expires_at && grant.expires_at <= new Date()) return 'expired';
  return employed(who, entry) ? 'active' : 'left';
}

const INCLUDE = {
  grants: { orderBy: { granted_at: 'desc' } },
  events: { where: { action: { in: ['revealed', 'password_set'] } }, select: { user_id: true, created_at: true } },
};

async function withOrg(rows) {
  const orgs = await prisma.org.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.org_id))] } }, select: { id: true, name: true, org_group_id: true } });
  const byId = new Map(orgs.map((o) => [o.id, o]));
  return rows.filter((r) => byId.has(r.org_id)).map((r) => ({ ...r, org: byId.get(r.org_id) }));
}

async function list(user) {
  const ctx = await contextOf(user);
  const rows = await withOrg(await prisma.vaultEntry.findMany({
    where: { archived_at: null, OR: [{ org_id: { in: [...ctx.manage.keys()] } }, { grants: { some: { user_id: ctx.userId, revoked_at: null } } }] },
    include: INCLUDE,
    orderBy: [{ title: 'asc' }],
  }));
  const people = await standing([ctx.userId, ...rows.flatMap((r) => [...r.grants.map((g) => g.user_id), ...r.events.map((e) => e.user_id)])]);
  const accounts = await prisma.account.findMany({ where: { id: { in: rows.map((r) => r.account_id).filter(Boolean) } }, select: { id: true, name: true } });
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const me = people.get(ctx.userId);

  const entries = [];
  for (const r of rows) {
    const canManage = ctx.manage.has(r.org_id);
    const mine = r.grants.find((g) => g.user_id === ctx.userId && liveGrant(g));
    if (!canManage && !(mine && employed(me, r))) continue;
    const entry = {
      id: r.id, org_id: r.org_id, company: r.org.name, kind: r.kind, account_id: r.account_id,
      client: r.account_id ? accountName.get(r.account_id) || r.client_name : r.client_name,
      title: r.title, url: r.url, username: r.username, notes: r.notes,
      has_password: Boolean(r.secret_enc), password_changed_at: r.password_changed_at, can_manage: canManage,
      access_until: canManage ? null : mine.expires_at,
    };
    if (canManage) {
      entry.grants = r.grants.map((g) => ({
        id: g.id, user_id: g.user_id, name: people.get(g.user_id)?.name || 'Unknown', granted_at: g.granted_at, expires_at: g.expires_at,
        revoked_at: g.revoked_at, revoke_reason: g.revoke_reason, status: grantStatus(g, people.get(g.user_id), r),
      }));
      // who saw the current password and can no longer open this login
      const saw = r.events.filter((e) => !r.password_changed_at || e.created_at >= r.password_changed_at).map((e) => e.user_id);
      entry.change_password_because = [...new Set(saw)]
        .filter((id) => {
          const who = people.get(id);
          return !managesByRole(who, r) && !(employed(who, r) && r.grants.some((g) => g.user_id === id && liveGrant(g)));
        })
        .map((id) => people.get(id)?.name || 'A former user');
    }
    entries.push(entry);
  }
  return { configured: secretBox.configured(), companies: [...ctx.manage].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), entries };
}

const event = (entryId, userId, action, detail = null) => prisma.vaultEvent.create({ data: { entry_id: entryId, user_id: userId, action, detail } });

async function findEntry(id) {
  const row = await prisma.vaultEntry.findFirst({ where: { id, archived_at: null }, include: INCLUDE });
  return row ? (await withOrg([row]))[0] : null;
}

/** The entry, when the person manages its company; a login of a company they do not manage reads as missing. */
async function managed(user, id) {
  const ctx = await contextOf(user);
  const entry = await findEntry(id);
  if (!entry || !ctx.manage.has(entry.org_id)) return { error: 'not_found' };
  return { ctx, entry };
}

async function clientAccount(orgId, accountId) {
  return prisma.account.findFirst({ where: { id: accountId, org_id: orgId }, select: { id: true, name: true } });
}

async function create(user, input) {
  const ctx = await contextOf(user);
  if (!ctx.manage.has(input.org_id)) return { error: 'forbidden' };
  if (input.password && !secretBox.configured()) return { error: 'no_key' };
  if (input.account_id && !(await clientAccount(input.org_id, input.account_id))) return { error: 'bad_client' };
  const id = crypto.randomUUID();
  const { password, ...fields } = input;
  await prisma.vaultEntry.create({
    data: { ...fields, id, secret_enc: password ? secretBox.seal(password, id) : null, password_changed_at: password ? new Date() : null, created_by: user.id },
  });
  await event(id, user.id, 'created');
  if (password) await event(id, user.id, 'password_set');
  return { id };
}

async function update(user, id, input) {
  const found = await managed(user, id);
  if (found.error) return found;
  const { password, ...fields } = input;
  delete fields.org_id;
  if (password && !secretBox.configured()) return { error: 'no_key' };
  if (fields.account_id && !(await clientAccount(found.entry.org_id, fields.account_id))) return { error: 'bad_client' };
  await prisma.vaultEntry.update({
    where: { id },
    data: { ...fields, updated_at: new Date(), ...(password ? { secret_enc: secretBox.seal(password, id), password_changed_at: new Date() } : {}) },
  });
  await event(id, user.id, 'updated');
  if (password) await event(id, user.id, 'password_set', 'Password changed');
  return { id };
}

async function archive(user, id) {
  const found = await managed(user, id);
  if (found.error) return found;
  await prisma.vaultEntry.update({ where: { id }, data: { archived_at: new Date() } });
  await event(id, user.id, 'removed');
  return { id };
}

/** The password, for someone who manages the login or holds a live grant. Every reading is recorded. */
async function reveal(user, id) {
  const ctx = await contextOf(user);
  const entry = await findEntry(id);
  if (!entry) return { error: 'not_found' };
  if (!ctx.manage.has(entry.org_id)) {
    const me = (await standing([user.id])).get(user.id);
    if (!(employed(me, entry) && entry.grants.some((g) => g.user_id === user.id && liveGrant(g)))) return { error: 'not_found' };
  }
  if (!entry.secret_enc) return { error: 'no_password' };
  if (!secretBox.configured()) return { error: 'no_key' };
  const password = secretBox.open(entry.secret_enc, entry.id);
  if (password === null) return { error: 'unreadable' };
  await event(id, user.id, 'revealed');
  return { password };
}

/** The people a login can be given to: everyone working in the holding group of a company the person manages. */
async function people(user, orgId) {
  const ctx = await contextOf(user);
  if (!ctx.manage.has(orgId)) return { error: 'forbidden' };
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  const rows = await prisma.orgMembership.findMany({
    where: { org: { org_group_id: org.org_group_id, deleted_at: null }, person: { active: true } },
    select: { employment_status: true, person: { select: { id: true, name: true } }, org: { select: { name: true } } },
  });
  const byId = new Map();
  for (const r of rows.filter((m) => isWorking(m.employment_status))) {
    const p = byId.get(r.person.id) || { id: r.person.id, name: r.person.name, companies: [] };
    p.companies.push(r.org.name);
    byId.set(r.person.id, p);
  }
  const accounts = await prisma.account.findMany({ where: { org_id: orgId, type: 'client' }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return { people: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)), clients: accounts };
}

async function grant(user, id, { user_ids, expires_at }) {
  const found = await managed(user, id);
  if (found.error) return found;
  const who = await standing(user_ids);
  if (user_ids.some((u) => !employed(who.get(u), found.entry))) return { error: 'bad_person' };
  const until = expires_at ? new Date(`${expires_at}T23:59:59.999+05:30`) : null;
  if (until && until <= new Date()) return { error: 'bad_expiry' };
  for (const userId of [...new Set(user_ids)]) {
    // one live grant per person: giving again replaces the earlier one
    await prisma.vaultGrant.updateMany({ where: { entry_id: id, user_id: userId, revoked_at: null }, data: { revoked_at: new Date(), revoked_by: user.id, revoke_reason: 'Replaced by a new grant' } });
    await prisma.vaultGrant.create({ data: { entry_id: id, user_id: userId, granted_by: user.id, expires_at: until } });
    await event(id, user.id, 'access_given', who.get(userId).name);
  }
  return { id };
}

async function revoke(user, grantId, reason) {
  const row = await prisma.vaultGrant.findUnique({ where: { id: grantId } });
  if (!row) return { error: 'not_found' };
  const found = await managed(user, row.entry_id);
  if (found.error) return found;
  if (!row.revoked_at) {
    await prisma.vaultGrant.update({ where: { id: grantId }, data: { revoked_at: new Date(), revoked_by: user.id, revoke_reason: reason || null } });
    const name = (await standing([row.user_id])).get(row.user_id)?.name;
    await event(row.entry_id, user.id, 'access_removed', [name, reason].filter(Boolean).join(': '));
  }
  return { id: grantId };
}

/** Takes away every login given to one person, in the companies the caller manages. */
async function revokePerson(user, userId, reason) {
  const ctx = await contextOf(user);
  if (!ctx.manage.size) return { error: 'forbidden' };
  const grants = await prisma.vaultGrant.findMany({ where: { user_id: userId, revoked_at: null, entry: { org_id: { in: [...ctx.manage.keys()] } } } });
  for (const g of grants) await revoke(user, g.id, reason);
  return { revoked: grants.length };
}

async function history(user, id) {
  const found = await managed(user, id);
  if (found.error) return found;
  const rows = await prisma.vaultEvent.findMany({ where: { entry_id: id }, orderBy: { created_at: 'desc' }, take: 100 });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.user_id) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return { events: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, at: r.created_at, by: names.get(r.user_id) || 'Unknown' })) };
}

module.exports = { list, create, update, archive, reveal, people, grant, revoke, revokePerson, history };
