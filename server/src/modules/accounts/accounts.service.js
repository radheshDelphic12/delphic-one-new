const prisma = require('../../config/db');
const { decide } = require('../../lib/permissions');
const { notify, accountParticipants, admins } = require('../../lib/notifications');
const { STUCK_THRESHOLD_DAYS } = require('../../config/constants');
const { projectListWhere } = require('../../lib/projectScope');
const ownerHistory = require('./ownerHistory');

const STUCK_LEAD_STAGES = ['lead', 'meeting_scheduled', 'rescheduled'];
const stuckLeadCutoff = () => new Date(Date.now() - STUCK_THRESHOLD_DAYS * 86400000);

const TRANSITIONS = {
  lead: ['meeting_scheduled'],
  meeting_scheduled: ['active', 'rescheduled', 'dropped'],
  rescheduled: ['meeting_scheduled', 'dropped'],
  active: ['dropped'],
  // A dropped client / vendor can be reactivated with a reason; the lock set by the drop is lifted with it.
  dropped: ['active'],
};

// The account number is shown masked (last 4 only) in every response; the full number comes from getBankDetails().
const maskAccountNumber = (value) => (value ? `${'•'.repeat(Math.max(0, value.length - 4))}${value.slice(-4)}` : null);

function serialize(row) {
  if (!row) return null;
  const { owner_id, owner, origin_owner_id, origin_owner, classified_by, classified_by_user, meeting_attendees, ...rest } = row;
  return {
    ...rest,
    vendor_bank_account_number: maskAccountNumber(rest.vendor_bank_account_number),
    has_bank_account_number: Boolean(rest.vendor_bank_account_number),
    owner: owner ? { id: owner.id, name: owner.name } : null,
    origin_owner: origin_owner ? { id: origin_owner.id, name: origin_owner.name } : null,
    classified_by: classified_by_user ? { id: classified_by_user.id, name: classified_by_user.name } : null,
    meeting_attendees: meeting_attendees ? meeting_attendees.map((a) => ({ id: a.user.id, name: a.user.name })) : undefined,
  };
}

const ACCOUNT_INCLUDE = {
  owner: { select: { id: true, name: true } },
  origin_owner: { select: { id: true, name: true } },
  classified_by_user: { select: { id: true, name: true } },
  meeting_attendees: { include: { user: { select: { id: true, name: true } } } },
};

async function list({ type, include_unclassified, stage, stuck, owner_id, origin_owner_id, premium, vendor_type, industry, location, specialization, search, created_from, created_to, sort_by, sort_order, page, limit }) {
  // Accumulate into an AND array so multiple OR-bearing clauses (type scope +
  // search) can coexist without one clobbering the other in the object literal.
  // Projects share this table (type 'client', is_project) but are managed in
  // Finance → Projects / People → Calendars, never in the Accounts catalogue.
  const and = [{ is_project: false }];
  if (type === 'client' && include_unclassified) and.push({ OR: [{ type: 'client' }, { type: null }] });
  else if (type === 'unclassified') and.push({ type: null });
  else if (type) and.push({ type });
  const stages = stage ? String(stage).split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (stages.length === 1) and.push({ stage: stages[0] });
  else if (stages.length > 1) and.push({ stage: { in: stages } });
  if (stuck === 'stuck') and.push({ stage: { in: STUCK_LEAD_STAGES }, updated_at: { lte: stuckLeadCutoff() } });
  if (stuck === 'not_stuck') {
    and.push({ NOT: { stage: { in: STUCK_LEAD_STAGES }, updated_at: { lte: stuckLeadCutoff() } } });
  }
  if (owner_id) and.push({ owner_id });
  if (origin_owner_id) and.push({ origin_owner_id });
  if (premium) and.push({ is_premium: premium === 'yes' });
  if (vendor_type) and.push({ vendor_type });
  if (industry) and.push({ industry: { contains: industry, mode: 'insensitive' } });
  if (location) and.push({ OR: [{ location: { contains: location, mode: 'insensitive' } }, { location_city: { contains: location, mode: 'insensitive' } }, { location_country: { contains: location, mode: 'insensitive' } }] });
  if (specialization) and.push({ vendor_specializations: { has: specialization } });
  if (search) {
    and.push({
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { poc_name: { contains: search, mode: 'insensitive' } },
        { poc_email: { contains: search, mode: 'insensitive' } },
      ],
    });
  }
  if (created_from || created_to) {
    and.push({
      created_at: {
        ...(created_from ? { gte: new Date(created_from) } : {}),
        ...(created_to ? { lte: new Date(created_to) } : {}),
      },
    });
  }
  const where = and.length ? { AND: and } : {};

  const [total, rows] = await Promise.all([
    prisma.account.count({ where }),
    prisma.account.findMany({
      where,
      include: ACCOUNT_INCLUDE,
      orderBy: { [sort_by]: sort_order },
      take: limit,
      skip: (page - 1) * limit,
    }),
  ]);

  return { rows: rows.map(serialize), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

/** Distinct vendor specialization tags for list filters (any authenticated role). */
async function listSpecializations() {
  const rows = await prisma.account.findMany({
    where: { vendor_specializations: { isEmpty: false } },
    select: { vendor_specializations: true },
  });
  const tags = new Set();
  for (const row of rows) {
    for (const tag of row.vendor_specializations || []) {
      const trimmed = String(tag || '').trim();
      if (trimmed) tags.add(trimmed);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

/**
 * The full bank details of a vendor, for the people who may edit that account (admin, BDA, or the account's own permissions).
 * Every read is written to the audit log, so there is a record of who looked at the account number.
 */
async function getBankDetails(id, user) {
  const row = await prisma.account.findUnique({ where: { id } });
  if (!row || row.type !== 'vendor') return { error: 'not_found' };
  if (!canMutateAccount(row, user)) return { error: 'forbidden' };
  await logActivity(user.id, id, 'view_bank_details', 'Viewed the full bank details', {});
  return {
    details: {
      holder: row.vendor_bank_holder, bank_name: row.vendor_bank_name, account_number: row.vendor_bank_account_number, ifsc: row.vendor_bank_ifsc,
      branch: row.vendor_bank_branch, swift: row.vendor_bank_swift, upi_id: row.vendor_upi_id,
    },
  };
}

async function getById(id) {
  const row = await prisma.account.findUnique({ where: { id }, include: ACCOUNT_INCLUDE });
  return serialize(row);
}

// The projects still running under a client: the client's own row when it doubles as a project (older
// projects), plus its project rows. Dropping the client in Sales does not stop them billing, so the drop
// screen warns with this list. Completed projects are not live.
async function liveProjects(account) {
  if (!account) return [];
  const rows = await prisma.account.findMany({
    where: {
      AND: [
        projectListWhere(account.org_id),
        { deleted_at: null },
        { OR: [{ id: account.id }, { client_account_id: account.id }] },
        { OR: [{ contract_status: null }, { contract_status: { not: 'completed' } }] },
      ],
    },
    select: { id: true, project_code: true, project_name: true, name: true, contract_status: true, agreement_end_date: true },
    orderBy: { project_code: 'asc' },
  });
  return rows.map((r) => ({ id: r.id, project_code: r.project_code, project_name: r.project_name || r.name, contract_status: r.contract_status, agreement_end_date: r.agreement_end_date }));
}

// `perms`: what a custom role needs for this action (any one of them); a plain role keeps the old rule.
const CLASSIFY_PERMS = ['accounts.update', 'accounts.create', 'vendors.onboard'];
const MEETING_PERMS = ['meetings.schedule', 'accounts.update'];

function canMutateAccount(account, user, perms = ['accounts.update']) {
  if (!account || account.is_project) return false;
  const decided = perms.map((key) => decide(user, key, account.owner_id));
  if (decided[0] !== null) return decided.some(Boolean);
  // Admin and BDA may edit any account (clients, vendors, unclassified) and move stages / schedule meetings.
  return user.role === 'admin' || user.role === 'bda';
}

// ---- who did what ----
// Every edit of a lead / client / vendor by a person writes one audit_logs row (entity_type 'account'), so the detail page can
// say "edited by Chahak". Stage moves and meeting edits are already in stage_history; getActivity() merges both.
const IGNORED_FIELDS = new Set(['updated_at', 'created_at']);
// empty text, empty list and null all mean "not set", so saving a form without touching a field is not a change
const plainValue = (v) => {
  const x = v instanceof Date ? v.toISOString() : Array.isArray(v) ? (v.length ? v.join(', ') : null) : v;
  return x === '' || x === undefined ? null : x;
};
function changedFields(before, after, patch) {
  const out = {};
  for (const key of Object.keys(patch)) {
    if (IGNORED_FIELDS.has(key)) continue;
    const a = plainValue(before[key]) ?? null;
    const b = plainValue(after[key]) ?? null;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const simple = (x) => x === null || ['string', 'number', 'boolean'].includes(typeof x);
    // the full account number is never written to the audit log: only that it changed
    out[key.replace(/_/g, ' ')] = key === 'vendor_bank_account_number' ? { changed: true } : simple(a) && simple(b) ? { from: a, to: b } : { changed: true };
  }
  return out;
}
async function logActivity(userId, accountId, action, reason, snapshot = {}) {
  await prisma.auditLog.create({ data: { actor_id: userId, action, entity_type: 'account', entity_id: accountId, reason, snapshot } });
}

// Who the owner (POC) was, newest first: who, and from which day.
async function ownerHistoryOf(accountId) {
  const account = await prisma.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!account) return null;
  const rows = await prisma.accountOwnerHistory.findMany({ where: { account_id: accountId }, orderBy: { effective_from: 'desc' } });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.owner_id))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ owner: { id: r.owner_id, name: name.get(r.owner_id) || 'Unknown' }, effective_from: r.effective_from.toISOString().slice(0, 10) }));
}

async function create(data, ownerId) {
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.account.create({
      // origin_owner_id is the immutable "brought by" — same as the first owner, never updated after.
      data: { ...data, owner_id: ownerId, origin_owner_id: ownerId },
      include: ACCOUNT_INCLUDE,
    });
    await ownerHistory.recordFirstOwner(tx, { accountId: created.id, ownerId, actorId: ownerId });
    return created;
  });
  await logActivity(ownerId, row.id, 'create', 'Added this account', { name: row.name, stage: row.stage });
  return serialize(row);
}

async function update(id, rawPatch, user) {
  // owner_effective_from is not a column: it only dates an owner change
  const { owner_effective_from: ownerEffectiveFrom, ...patch } = rawPatch;
  const existing = await prisma.account.findUnique({ where: { id } });
  if (!existing) return { error: 'not_found' };
  if (existing.is_project) return { error: 'is_project' };
  if (!canMutateAccount(existing, user)) return { error: 'forbidden' };

  const ownerChanging = Boolean(patch.owner_id && patch.owner_id !== existing.owner_id);
  let ownerEffective = null;
  if (ownerChanging) {
    // Anyone who can edit the account may reassign the owner. The owner is just the
    // current POC from our end — any active user of any role is a valid target.
    const target = await prisma.user.findUnique({ where: { id: patch.owner_id } });
    if (!target || !target.active) return { error: 'user_not_found' };
    // The new owner holds the account from this day: reports keep the previous owner for earlier days. Not before the account existed,
    // and not in the future (the current owner is always the latest one on record).
    ownerEffective = ownerEffectiveFrom || ownerHistory.istToday();
    if (!ownerHistory.isDay(ownerEffective) || ownerEffective > ownerHistory.istToday() || ownerEffective < ownerHistory.istDay(existing.created_at)) return { error: 'bad_effective_date' };
  }

  if ('origin_owner_id' in patch) {
    // "Brought by" is normally set once at creation; admin or BDA may correct it (not a superadmin-only power).
    if (user.role !== 'admin' && user.role !== 'bda' && !user.is_superadmin) {
      return { error: 'forbidden_brought_by' };
    }
    if (patch.origin_owner_id !== existing.origin_owner_id) {
      const t = await prisma.user.findUnique({ where: { id: patch.origin_owner_id } });
      if (!t || !t.active) return { error: 'user_not_found' };
    }
  }

  const data = { ...patch };
  if (patch.type && patch.type !== existing.type) {
    // Re-classifying an already-typed account is an admin/BDA correction (account flow owners).
    if (user.role !== 'admin' && user.role !== 'bda') return { error: 'forbidden_type_change' };
    data.classified_at = new Date();
    data.classified_by = user.id;
  } else {
    delete data.type;
  }

  const row = await prisma.$transaction(async (tx) => {
    const updated = await tx.account.update({
      where: { id },
      data,
      include: ACCOUNT_INCLUDE,
    });
    if (ownerChanging) {
      await ownerHistory.setOwnerFrom(tx, { accountId: id, ownerId: patch.owner_id, effectiveFrom: ownerEffective, previousOwnerId: existing.owner_id, createdAt: existing.created_at, actorId: user.id });
    }
    return updated;
  });
  const changes = changedFields(existing, row, data);
  if (ownerChanging) changes['owner effective from'] = { from: null, to: ownerEffective };
  if (Object.keys(changes).length) await logActivity(user.id, id, 'update', `Edited ${Object.keys(changes).join(', ')}`, { changes });
  return { account: serialize(row) };
}

function canClassifyAccount(account, user) {
  return canMutateAccount(account, user, CLASSIFY_PERMS) && account?.type == null;
}

async function classifyLead(id, { type }, user) {
  const account = await prisma.account.findUnique({ where: { id } });
  if (!account) return { error: 'not_found' };
  if (account.is_project) return { error: 'is_project' };
  if (!canMutateAccount(account, user, CLASSIFY_PERMS)) return { error: 'forbidden' };
  if (account.type != null) return { error: 'already_classified' };

  const [row] = await prisma.$transaction([
    prisma.account.update({
      where: { id },
      data: { type, classified_at: new Date(), classified_by: user.id },
      include: ACCOUNT_INCLUDE,
    }),
    prisma.stageHistory.create({
      data: {
        entity_type: 'account',
        entity_id: id,
        from_stage: null,
        to_stage: type,
        changed_by: user.id,
        reason: 'Lead classified',
      },
    }),
  ]);

  await logActivity(user.id, id, 'classify', `Classified as ${type}`, { type });
  return { account: serialize(row) };
}

function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

async function changeStage(id, { to_stage, reason, meeting_mode, meeting_date, meeting_location, meeting_notes, meeting_duration_minutes, meeting_attendee_ids }, user) {
  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id } });
    if (!account) return { error: 'not_found' };
    if (account.is_project) return { error: 'is_project' };
    if (!canMutateAccount(account, user, MEETING_PERMS)) return { error: 'forbidden' };
    // Reactivating a dropped account is the one move allowed while it is locked (the drop locks it).
    const reactivating = account.stage === 'dropped' && to_stage === 'active';
    if (account.is_locked && !reactivating) return { error: 'locked' };
    if (!canTransition(account.stage, to_stage)) return { error: 'invalid_transition' };
    if ((to_stage === 'dropped' || reactivating) && !reason) return { error: 'reason_required' };
    if (to_stage === 'meeting_scheduled' && (!meeting_mode || !meeting_date)) {
      return { error: 'meeting_fields_required' };
    }
    if (to_stage === 'meeting_scheduled' && meeting_mode === 'offline' && !meeting_location) {
      return { error: 'meeting_location_required' };
    }

    const patch = { stage: to_stage };
    if (to_stage === 'meeting_scheduled') {
      patch.meeting_mode = meeting_mode;
      patch.meeting_date = new Date(meeting_date);
      patch.meeting_location = meeting_mode === 'offline' ? meeting_location : null;
      if (meeting_notes !== undefined) patch.meeting_notes = meeting_notes || null;
      if (meeting_duration_minutes !== undefined) patch.meeting_duration_minutes = meeting_duration_minutes;
    }
    if (to_stage === 'dropped') patch.is_locked = true;
    if (reactivating) patch.is_locked = false;

    const updated = await tx.account.update({
      where: { id },
      data: patch,
      include: ACCOUNT_INCLUDE,
    });

    if (to_stage === 'meeting_scheduled' && meeting_attendee_ids) {
      await tx.accountMeetingAttendee.deleteMany({ where: { account_id: id } });
      if (meeting_attendee_ids.length > 0) {
        await tx.accountMeetingAttendee.createMany({
          data: meeting_attendee_ids.map((user_id) => ({ account_id: id, user_id })),
          skipDuplicates: true,
        });
      }
    }

    const withAttendees = meeting_attendee_ids
      ? await tx.account.findUnique({ where: { id }, include: ACCOUNT_INCLUDE })
      : updated;

    const historyRow = await tx.stageHistory.create({
      data: {
        entity_type: 'account',
        entity_id: id,
        from_stage: account.stage,
        to_stage,
        changed_by: user.id,
        reason: reason ? (reactivating ? `[reactivated] ${reason}` : reason) : null,
      },
    });

    if (to_stage === 'active') {
      await notify(tx, {
        type: 'account_activated',
        actorId: user.id,
        recipientIds: [
          ...(await accountParticipants(tx, id)),
          ...(await admins(tx)),
        ],
        context: { actorName: user.name, accountName: updated.name, accountId: id },
      });
    }

    return { account: serialize(withAttendees), history: historyRow };
  });
}

// Edit an account's meeting details in place — no stage change, so it works
// whether the meeting is upcoming (`meeting_scheduled`) or already happened
// (the account has since moved to `active`/`rescheduled`). Lets BDA/admin fix a
// wrong attendee list or correct the date/location after the fact.
async function updateMeeting(id, { meeting_mode, meeting_date, meeting_location, meeting_notes, meeting_duration_minutes, meeting_attendee_ids }, user) {
  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id } });
    if (!account) return { error: 'not_found' };
    if (account.is_project) return { error: 'is_project' };
    if (!canMutateAccount(account, user, MEETING_PERMS)) return { error: 'forbidden' };
    if (account.is_locked) return { error: 'locked' };
    if (meeting_mode === 'offline' && !meeting_location) return { error: 'meeting_location_required' };

    const patch = {
      meeting_mode,
      meeting_date: new Date(meeting_date),
      meeting_location: meeting_mode === 'offline' ? meeting_location : null,
    };
    if (meeting_notes !== undefined) patch.meeting_notes = meeting_notes || null;
    if (meeting_duration_minutes !== undefined) patch.meeting_duration_minutes = meeting_duration_minutes;

    await tx.account.update({ where: { id }, data: patch });

    if (meeting_attendee_ids) {
      await tx.accountMeetingAttendee.deleteMany({ where: { account_id: id } });
      if (meeting_attendee_ids.length > 0) {
        await tx.accountMeetingAttendee.createMany({
          data: meeting_attendee_ids.map((user_id) => ({ account_id: id, user_id })),
          skipDuplicates: true,
        });
      }
    }

    const updated = await tx.account.findUnique({ where: { id }, include: ACCOUNT_INCLUDE });

    const historyRow = await tx.stageHistory.create({
      data: {
        entity_type: 'account',
        entity_id: id,
        from_stage: account.stage,
        to_stage: account.stage,
        changed_by: user.id,
        reason: 'Meeting details updated',
      },
    });

    return { account: serialize(updated), history: historyRow };
  });
}

// Superadmin-only: move an account to any stage (backward, or straight to `lead`),
// ignoring ownership, the lock, and the transition map. Still audited in stage_history.
async function changeStageOverride(id, body, user) {
  const { to_stage, reason, is_locked, meeting_mode, meeting_date, meeting_location, meeting_notes, meeting_duration_minutes, meeting_attendee_ids } =
    body;
  return prisma.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id } });
    if (!account) return { error: 'not_found' };

    const patch = { stage: to_stage };
    if (is_locked !== undefined) patch.is_locked = is_locked;
    if (to_stage === 'meeting_scheduled') {
      if (meeting_mode) patch.meeting_mode = meeting_mode;
      if (meeting_date) patch.meeting_date = new Date(meeting_date);
      if (meeting_mode === 'offline' && meeting_location) patch.meeting_location = meeting_location;
      if (meeting_notes !== undefined) patch.meeting_notes = meeting_notes || null;
      if (meeting_duration_minutes !== undefined) patch.meeting_duration_minutes = meeting_duration_minutes;
    }

    const updated = await tx.account.update({ where: { id }, data: patch, include: ACCOUNT_INCLUDE });

    if (meeting_attendee_ids) {
      await tx.accountMeetingAttendee.deleteMany({ where: { account_id: id } });
      if (meeting_attendee_ids.length > 0) {
        await tx.accountMeetingAttendee.createMany({
          data: meeting_attendee_ids.map((user_id) => ({ account_id: id, user_id })),
          skipDuplicates: true,
        });
      }
    }

    const withAttendees = meeting_attendee_ids
      ? await tx.account.findUnique({ where: { id }, include: ACCOUNT_INCLUDE })
      : updated;

    const historyRow = await tx.stageHistory.create({
      data: {
        entity_type: 'account',
        entity_id: id,
        from_stage: account.stage,
        to_stage,
        changed_by: user.id,
        reason: `[override] ${reason}`,
      },
    });

    return { account: serialize(withAttendees), history: historyRow };
  });
}

/** Everything that happened to an account, newest first, each tagged with the person who did it. */
async function getActivity(id) {
  const [logs, stages] = await Promise.all([
    prisma.auditLog.findMany({ where: { entity_type: 'account', entity_id: id, action: { not: 'soft_delete' } }, orderBy: { created_at: 'desc' }, take: 200 }),
    prisma.stageHistory.findMany({ where: { entity_type: 'account', entity_id: id }, orderBy: { changed_at: 'desc' }, take: 200 }),
  ]);
  const ids = [...new Set([...logs.map((l) => l.actor_id), ...stages.map((s) => s.changed_by)].filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, role: true } }) : [];
  const by = new Map(users.map((u) => [u.id, u]));
  const who = (uid) => (by.get(uid) ? { id: uid, name: by.get(uid).name, role: by.get(uid).role } : null);
  const rows = [
    ...logs.map((l) => ({ id: l.id, kind: l.action, summary: l.reason, details: l.snapshot, by: who(l.actor_id), at: l.created_at })),
    ...stages.map((s) => ({ id: s.id, kind: 'stage', summary: s.reason === 'Meeting details updated' ? 'Meeting details updated' : `Stage ${(s.from_stage || '-').replace(/_/g, ' ')} → ${s.to_stage.replace(/_/g, ' ')}${s.reason && s.reason !== 'Lead classified' ? ` (${s.reason})` : ''}`, details: { reason: s.reason }, by: who(s.changed_by), at: s.changed_at })),
  ];
  return rows.sort((a, b) => new Date(b.at) - new Date(a.at));
}

async function getHistory(id) {
  const rows = await prisma.stageHistory.findMany({
    where: { entity_type: 'account', entity_id: id },
    orderBy: { changed_at: 'asc' },
    include: { changed_by_user: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    from_stage: r.from_stage,
    to_stage: r.to_stage,
    changed_by: r.changed_by_user,
    reason: r.reason,
    changed_at: r.changed_at,
  }));
}

module.exports = {
  list,
  listSpecializations,
  getById,
  ownerHistoryOf,
  liveProjects,
  getBankDetails,
  create,
  update,
  changeStage,
  changeStageOverride,
  updateMeeting,
  classifyLead,
  getHistory,
  getActivity,
  canTransition,
  canMutateAccount,
  canClassifyAccount,
};
