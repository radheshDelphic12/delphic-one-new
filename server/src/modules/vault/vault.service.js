const crypto = require('crypto');
const prisma = require('../../config/db');
const secretBox = require('../../lib/secretBox');
const { adminPower } = require('../../lib/access/guard');
const { isWorking } = require('../../lib/employmentStatus');
const { notify } = require('../../lib/notifications/dispatch');

// Password Logger: logins of each company and of clients' platforms.
// Admins (group superadmin: every company of their groups; company admin: that company) manage everything there and may name
// "password managers", who get the same rights over one company's logins without being its admin. Every employee can add logins of
// their own and edit or remove them. Anyone else sees only what was shared with them, to view or to view and edit.
// Access stops by itself when it expires or the person no longer works in the group. When someone who saw a password loses access,
// the login is flagged until the password is changed: taking access away cannot make a person forget it.

/** What this person may do: `admin` = companies they administer, `manage` = those plus the ones they manage, `add` = where they may add a login. */
async function contextOf(user) {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { is_group_superadmin: true, org_group_memberships: { select: { org_group_id: true } } } });
  let adminOrgs = [];
  if (u?.is_group_superadmin) {
    adminOrgs = await prisma.org.findMany({ where: { org_group_id: { in: u.org_group_memberships.map((m) => m.org_group_id) }, deleted_at: null }, select: { id: true } });
  } else if (user.org_id && user.org_membership_id && adminPower(user)) {
    adminOrgs = [{ id: user.org_id }];
  }
  const me = (await standing([user.id])).get(user.id);
  const admin = new Set(adminOrgs.map((o) => o.id));
  const manage = new Set([...admin, ...(me.active ? me.managerOrgs : [])]);
  const add = new Set([...manage, ...(me.active ? me.staffOrgs : [])]);
  const orgs = await prisma.org.findMany({ where: { id: { in: [...add] }, deleted_at: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return {
    userId: user.id,
    me,
    admin,
    manage,
    add,
    companies: orgs.map((o) => ({ id: o.id, name: o.name, can_manage: manage.has(o.id), is_admin: admin.has(o.id) })),
  };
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
  const managing = await prisma.vaultManager.findMany({ where: { user_id: { in: users.map((u) => u.id) } }, select: { user_id: true, org_id: true } });
  const managedOrgs = await prisma.org.findMany({ where: { id: { in: managing.map((m) => m.org_id) }, deleted_at: null }, select: { id: true, org_group_id: true } });
  const groupOf = new Map(managedOrgs.map((o) => [o.id, o.org_group_id]));
  return new Map(users.map((u) => {
    const mine = memberships.filter((m) => m.person_id === u.id && !m.org.deleted_at);
    const working = mine.filter((m) => isWorking(m.employment_status));
    const staff = working.filter((m) => m.worker_type !== 'contractor');
    const left = new Set(mine.filter((m) => !isWorking(m.employment_status)).map((m) => m.org_id));
    const groups = new Set(working.map((m) => m.org.org_group_id));
    return [u.id, {
      name: u.name,
      active: u.active,
      superGroups: new Set(u.is_group_superadmin ? u.org_group_memberships.map((g) => g.org_group_id) : []),
      leftOrgs: left,
      groups,
      staffOrgs: new Set(staff.map((m) => m.org_id)),
      adminOrgs: new Set(staff.filter((m) => m.role === 'admin').map((m) => m.org_id)),
      // a password manager must still be a non-contractor working somewhere in that company's group, and not gone from it
      managerOrgs: new Set(managing
        .filter((m) => m.user_id === u.id && staff.length && !left.has(m.org_id) && groups.has(groupOf.get(m.org_id)))
        .map((m) => m.org_id)),
    }];
  }));
}

// still works where a grant on this company's login can apply: not gone from that company, and working somewhere in its group
const employed = (who, entry) => Boolean(who?.active) && !who.leftOrgs.has(entry.org_id) && (who.groups.has(entry.org.org_group_id) || who.superGroups.has(entry.org.org_group_id));
const managesByRole = (who, entry) => Boolean(who?.active) && (who.superGroups.has(entry.org.org_group_id) || who.adminOrgs.has(entry.org_id) || who.managerOrgs.has(entry.org_id));
const liveGrant = (grant) => !grant.revoked_at && (!grant.expires_at || grant.expires_at > new Date());
const owns = (who, userId, entry) => entry.owner_id === userId && employed(who, entry) && who.staffOrgs.size > 0;

/** What the caller may do with one login, or null when it is not theirs to see. */
function rightsOn(ctx, entry) {
  const manager = ctx.manage.has(entry.org_id);
  const owner = owns(ctx.me, ctx.userId, entry);
  const grant = employed(ctx.me, entry) ? entry.grants.find((g) => g.user_id === ctx.userId && liveGrant(g)) : null;
  if (!manager && !owner && !grant) return null;
  return { manager, owner, grant, edit: manager || owner || grant?.level === 'edit', remove: manager || owner };
}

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

async function list(user, { removed = false } = {}) {
  const ctx = await contextOf(user);
  const managed = { org_id: { in: [...ctx.manage] } };
  const rows = await withOrg(await prisma.vaultEntry.findMany({
    where: removed
      ? { archived_at: { not: null }, ...managed }
      : { archived_at: null, OR: [managed, { owner_id: ctx.userId }, { grants: { some: { user_id: ctx.userId, revoked_at: null } } }] },
    include: INCLUDE,
    orderBy: [{ title: 'asc' }],
  }));
  const people = await standing(rows.flatMap((r) => [r.created_by, r.owner_id, ...r.grants.map((g) => g.user_id), ...r.events.map((e) => e.user_id)]).filter(Boolean));
  const accounts = await prisma.account.findMany({ where: { id: { in: rows.map((r) => r.account_id).filter(Boolean) } }, select: { id: true, name: true } });
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  const entries = [];
  for (const r of rows) {
    const rights = rightsOn(ctx, r);
    if (!rights) continue;
    const entry = {
      id: r.id, org_id: r.org_id, company: r.org.name, kind: r.kind, account_id: r.account_id,
      client: r.account_id ? accountName.get(r.account_id) || r.client_name : r.client_name,
      title: r.title, url: r.url, username: r.username, notes: r.notes,
      has_password: Boolean(r.secret_enc), password_changed_at: r.password_changed_at,
      added_by: people.get(r.created_by)?.name || 'A former user', is_mine: rights.owner,
      can_manage: rights.manager, can_edit: rights.edit, can_remove: rights.remove,
      access_until: rights.manager || rights.owner ? null : rights.grant.expires_at,
    };
    if (removed) entry.removed_at = r.archived_at;
    if (rights.manager) {
      entry.owner = r.owner_id ? { id: r.owner_id, name: people.get(r.owner_id)?.name || 'A former user' } : null;
      entry.grants = r.grants.map((g) => ({
        id: g.id, user_id: g.user_id, name: people.get(g.user_id)?.name || 'Unknown', level: g.level, granted_at: g.granted_at, expires_at: g.expires_at,
        revoked_at: g.revoked_at, revoke_reason: g.revoke_reason, status: grantStatus(g, people.get(g.user_id), r),
      }));
      // who saw the current password and can no longer open this login
      const saw = r.events.filter((e) => !r.password_changed_at || e.created_at >= r.password_changed_at).map((e) => e.user_id);
      entry.change_password_because = [...new Set(saw)]
        .filter((id) => {
          const who = people.get(id);
          return !managesByRole(who, r) && !owns(who, id, r) && !(employed(who, r) && r.grants.some((g) => g.user_id === id && liveGrant(g)));
        })
        .map((id) => people.get(id)?.name || 'A former user');
    }
    entries.push(entry);
  }

  const managers = ctx.admin.size ? await prisma.vaultManager.findMany({ where: { org_id: { in: [...ctx.admin] } }, orderBy: { created_at: 'asc' } }) : [];
  const who = await standing(managers.map((m) => m.user_id));
  return {
    configured: secretBox.configured(),
    companies: ctx.companies,
    entries,
    managers: managers.map((m) => ({ org_id: m.org_id, user_id: m.user_id, name: who.get(m.user_id)?.name || 'Unknown', active: Boolean(who.get(m.user_id)?.managerOrgs.has(m.org_id)) })),
  };
}

const event = (entryId, userId, action, detail = null) => prisma.vaultEvent.create({ data: { entry_id: entryId, user_id: userId, action, detail } });

async function findEntry(id, { removed = false } = {}) {
  const row = await prisma.vaultEntry.findFirst({ where: { id, archived_at: removed ? { not: null } : null }, include: INCLUDE });
  return row ? (await withOrg([row]))[0] : null;
}

/** The entry with the caller's rights on it, when they hold `need` (view | edit | remove | manager). Anything else reads as missing. */
async function allowed(user, id, need = 'manager', options) {
  const ctx = await contextOf(user);
  const entry = await findEntry(id, options);
  const rights = entry && rightsOn(ctx, entry);
  if (!rights) return { error: 'not_found' };
  if (need !== 'view' && !rights[need]) return { error: need === 'manager' ? 'not_found' : 'forbidden' };
  return { ctx, entry, rights };
}

async function clientAccount(orgId, accountId) {
  return prisma.account.findFirst({ where: { id: accountId, org_id: orgId }, select: { id: true, name: true } });
}

async function create(user, input) {
  const ctx = await contextOf(user);
  if (!ctx.add.has(input.org_id)) return { error: 'forbidden' };
  const manager = ctx.manage.has(input.org_id);
  if (input.password && !secretBox.configured()) return { error: 'no_key' };
  // the company's client list is for managers; others type the client's name
  if (input.account_id && !(manager && (await clientAccount(input.org_id, input.account_id)))) return { error: 'bad_client' };
  const id = crypto.randomUUID();
  const { password, ...fields } = input;
  await prisma.vaultEntry.create({
    data: {
      ...fields, id, secret_enc: password ? secretBox.seal(password, id) : null, password_changed_at: password ? new Date() : null,
      created_by: user.id, owner_id: manager ? null : user.id,
    },
  });
  await event(id, user.id, 'created');
  if (password) await event(id, user.id, 'password_set');
  return { id };
}

const FIELD_LABEL = { kind: 'type', account_id: 'client', client_name: 'client', title: 'name', url: 'web address', username: 'username', notes: 'notes' };

async function update(user, id, input) {
  const found = await allowed(user, id, 'edit');
  if (found.error) return found;
  const { password, ...fields } = input;
  delete fields.org_id;
  if (password && !secretBox.configured()) return { error: 'no_key' };
  if (fields.account_id && fields.account_id !== found.entry.account_id && !(found.rights.manager && (await clientAccount(found.entry.org_id, fields.account_id)))) return { error: 'bad_client' };
  const changed = [...new Set(Object.keys(fields).filter((k) => FIELD_LABEL[k] && (fields[k] || null) !== (found.entry[k] || null)).map((k) => FIELD_LABEL[k]))];
  await prisma.vaultEntry.update({
    where: { id },
    data: { ...fields, updated_at: new Date(), ...(password ? { secret_enc: secretBox.seal(password, id), password_changed_at: new Date() } : {}) },
  });
  if (changed.length) await event(id, user.id, 'updated', `Changed: ${changed.join(', ')}`);
  if (password) await event(id, user.id, 'password_set', 'Password changed');
  return { id };
}

async function archive(user, id) {
  const found = await allowed(user, id, 'remove');
  if (found.error) return found;
  await prisma.vaultEntry.update({ where: { id }, data: { archived_at: new Date() } });
  await event(id, user.id, 'removed');
  return { id };
}

async function restore(user, id) {
  const found = await allowed(user, id, 'manager', { removed: true });
  if (found.error) return found;
  await prisma.vaultEntry.update({ where: { id }, data: { archived_at: null } });
  await event(id, user.id, 'restored');
  return { id };
}

/** The password, for someone who may see the login. Every reading is recorded. */
async function reveal(user, id) {
  const found = await allowed(user, id, 'view');
  if (found.error) return found;
  const { entry } = found;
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
    select: { employment_status: true, worker_type: true, person: { select: { id: true, name: true } }, org: { select: { name: true } } },
  });
  const byId = new Map();
  for (const r of rows.filter((m) => isWorking(m.employment_status))) {
    const p = byId.get(r.person.id) || { id: r.person.id, name: r.person.name, companies: [], contractor: true };
    p.companies.push(r.org.name);
    if (r.worker_type !== 'contractor') p.contractor = false;
    byId.set(r.person.id, p);
  }
  const accounts = await prisma.account.findMany({ where: { org_id: orgId, type: 'client' }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return { people: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)), clients: accounts };
}

/**
 * Shares logins with people. Everything is checked before anything is written; giving again replaces the earlier access.
 */
async function share(user, entryIds, { user_ids, expires_at, level = 'view' }) {
  const entries = [];
  for (const id of [...new Set(entryIds)]) {
    const found = await allowed(user, id);
    if (found.error) return found;
    entries.push(found.entry);
  }
  const userIds = [...new Set(user_ids)];
  const who = await standing(userIds);
  if (entries.some((entry) => userIds.some((u) => !employed(who.get(u), entry)))) return { error: 'bad_person' };
  if (level === 'edit' && userIds.some((u) => !who.get(u).staffOrgs.size)) return { error: 'contractor_view_only' };
  const until = expires_at ? new Date(`${expires_at}T23:59:59.999+05:30`) : null;
  if (until && until <= new Date()) return { error: 'bad_expiry' };

  for (const entry of entries) {
    for (const userId of userIds) {
      await prisma.vaultGrant.updateMany({ where: { entry_id: entry.id, user_id: userId, revoked_at: null }, data: { revoked_at: new Date(), revoked_by: user.id, revoke_reason: 'Replaced by a new grant' } });
      await prisma.vaultGrant.create({ data: { entry_id: entry.id, user_id: userId, granted_by: user.id, level, expires_at: until } });
      await event(entry.id, user.id, 'access_given', `${who.get(userId).name} (${level === 'edit' ? 'view and edit' : 'view'})`);
    }
  }
  await notify(prisma, { type: 'vault_access_given', actorId: user.id, recipientIds: userIds, context: { actorName: user.name, titles: entries.map((e) => e.title), skipAdmins: true } });
  return { shared: entries.length, people: userIds.length };
}

async function setLevel(user, grantId, level) {
  const row = await prisma.vaultGrant.findUnique({ where: { id: grantId } });
  if (!row || row.revoked_at) return { error: 'not_found' };
  const found = await allowed(user, row.entry_id);
  if (found.error) return found;
  const who = (await standing([row.user_id])).get(row.user_id);
  if (level === 'edit' && !who?.staffOrgs.size) return { error: 'contractor_view_only' };
  if (row.level !== level) {
    await prisma.vaultGrant.update({ where: { id: grantId }, data: { level } });
    await event(row.entry_id, user.id, 'access_changed', `${who?.name}: ${level === 'edit' ? 'view and edit' : 'view only'}`);
  }
  return { id: grantId };
}

async function revoke(user, grantId, reason) {
  const row = await prisma.vaultGrant.findUnique({ where: { id: grantId } });
  if (!row) return { error: 'not_found' };
  const found = await allowed(user, row.entry_id);
  if (found.error) return found;
  if (!row.revoked_at) {
    await prisma.vaultGrant.update({ where: { id: grantId }, data: { revoked_at: new Date(), revoked_by: user.id, revoke_reason: reason || null } });
    const name = (await standing([row.user_id])).get(row.user_id)?.name;
    await event(row.entry_id, user.id, 'access_removed', [name, reason].filter(Boolean).join(': '));
  }
  return { id: grantId };
}

/** Takes away the rights of the person who added a login; it stays, managed by admins and password managers. */
async function removeOwner(user, id) {
  const found = await allowed(user, id);
  if (found.error) return found;
  const { owner_id: ownerId } = found.entry;
  if (ownerId) {
    await prisma.vaultEntry.update({ where: { id }, data: { owner_id: null } });
    await event(id, user.id, 'access_removed', (await standing([ownerId])).get(ownerId)?.name || null);
  }
  return { id };
}

/** Takes away every login of one person, shared with them or added by them, in the companies the caller manages. */
async function revokePerson(user, userId, reason) {
  const ctx = await contextOf(user);
  if (!ctx.manage.size) return { error: 'forbidden' };
  const inScope = { org_id: { in: [...ctx.manage] } };
  const grants = await prisma.vaultGrant.findMany({ where: { user_id: userId, revoked_at: null, entry: inScope } });
  for (const g of grants) await revoke(user, g.id, reason);
  const owned = await prisma.vaultEntry.findMany({ where: { owner_id: userId, archived_at: null, ...inScope }, select: { id: true } });
  for (const e of owned) await removeOwner(user, e.id);
  return { revoked: new Set([...grants.map((g) => g.entry_id), ...owned.map((e) => e.id)]).size };
}

async function addManager(user, { org_id: orgId, user_id: userId }) {
  const ctx = await contextOf(user);
  if (!ctx.admin.has(orgId)) return { error: 'forbidden' };
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  const who = (await standing([userId])).get(userId);
  if (!(employed(who, { org_id: orgId, org }) && who.staffOrgs.size)) return { error: 'bad_manager' };
  await prisma.vaultManager.upsert({ where: { org_id_user_id: { org_id: orgId, user_id: userId } }, update: {}, create: { org_id: orgId, user_id: userId, added_by: user.id } });
  return { user_id: userId };
}

async function removeManager(user, orgId, userId) {
  const ctx = await contextOf(user);
  if (!ctx.admin.has(orgId)) return { error: 'forbidden' };
  await prisma.vaultManager.deleteMany({ where: { org_id: orgId, user_id: userId } });
  return { user_id: userId };
}

async function history(user, id) {
  const found = await allowed(user, id, 'remove');
  if (found.error) return found;
  const rows = await prisma.vaultEvent.findMany({ where: { entry_id: id }, orderBy: { created_at: 'desc' }, take: 100 });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.user_id) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return { events: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, at: r.created_at, by: names.get(r.user_id) || 'Unknown' })) };
}

module.exports = { list, create, update, archive, restore, reveal, people, share, setLevel, revoke, removeOwner, revokePerson, addManager, removeManager, history };
