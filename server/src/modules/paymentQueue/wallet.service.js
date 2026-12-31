const prisma = require('../../config/db');
const { WORKING_STATUSES } = require('../../lib/employmentStatus');
const switches = require('../platform/switches.service');

// Company payment wallet: a ledger of money a company has sent for its payments, and what has been paid out of it (INR).
// Switched on per company by the platform, off by default. A company REPORTS a transfer (amount + bank reference); it counts only after a
// platform administrator has seen it in the bank and confirmed it, so no company can credit itself. Money for approved payments that are
// not yet paid is held back.

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const HELD = ['approved', 'exported'];

// A company outside our own groups (customer, trial, demo) may have a wallet only while the platform's "Customer wallets" switch is on.
const allowed = async (orgId, db = prisma) => {
  const org = await db.org.findUnique({ where: { id: orgId }, select: { org_group: { select: { kind: true } } } });
  return org?.org_group?.kind === 'owner' || switches.isOn('customer_wallets');
};
const isEnabled = async (orgId, db = prisma) => Boolean((await db.paySetting.findUnique({ where: { org_id: orgId }, select: { wallet_enabled: true } }))?.wallet_enabled) && allowed(orgId, db);

/** balance = confirmed entries; held = approved and unpaid INR payments; available = balance - held. */
async function figures(orgId, db = prisma) {
  const [ledger, held] = await Promise.all([
    db.payWalletEntry.aggregate({ where: { org_id: orgId, status: 'confirmed' }, _sum: { amount: true } }),
    db.payRequest.aggregate({ where: { org_id: orgId, status: { in: HELD }, currency: 'INR' }, _sum: { amount: true } }),
  ]);
  const balance = round2(ledger._sum.amount || 0);
  const onHold = round2(held._sum.amount || 0);
  return { balance, held: onHold, available: round2(balance - onHold) };
}

/** One payment decision at a time per company, so two approvals cannot both spend the same balance. */
const lock = (tx, orgId) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pay-wallet:${orgId}`}))`;

// everything but the receipt bytes
const ENTRY = { id: true, org_id: true, type: true, amount: true, status: true, reference: true, note: true, paid_on: true, request_id: true, created_by: true, created_at: true, decided_at: true, decision_reason: true, receipt_name: true };
const serialize = (e, names) => ({
  receipt_name: e.receipt_name || null,
  id: e.id, org_id: e.org_id, type: e.type, amount: Number(e.amount), status: e.status, reference: e.reference, note: e.note,
  paid_on: e.paid_on ? e.paid_on.toISOString().slice(0, 10) : null, created_at: e.created_at, created_by: e.created_by,
  created_by_name: names?.get(e.created_by) || null, decided_at: e.decided_at, decision_reason: e.decision_reason,
});

async function namesOf(rows) {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.created_by))] } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

async function view(orgId) {
  const [setting, rows, sums] = await Promise.all([
    prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { wallet_enabled: true, wallet_note: true } }),
    prisma.payWalletEntry.findMany({ where: { org_id: orgId }, orderBy: { created_at: 'desc' }, take: 300, select: ENTRY }),
    figures(orgId),
  ]);
  const names = await namesOf(rows);
  return { enabled: Boolean(setting?.wallet_enabled) && (await allowed(orgId)), note: setting?.wallet_note || '', ...sums, entries: rows.map((r) => serialize(r, names)) };
}

const audit = (orgId, userId, action, id, snapshot, reason) => prisma.auditLog.create({ data: { org_id: orgId, actor_id: userId, action, entity_type: 'pay_wallet', entity_id: id, reason: reason || '', snapshot } });

// PDF, PNG or JPG, told by its first bytes (a name can say anything)
const receiptType = (b) => (b.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'image/png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : null);

async function receipt(id, orgId) {
  const row = await prisma.payWalletEntry.findFirst({ where: { id, ...(orgId ? { org_id: orgId } : { org_id: { not: undefined } }) }, select: { receipt_file: true, receipt_name: true, receipt_type: true } });
  return row?.receipt_file ? { buffer: Buffer.from(row.receipt_file), name: row.receipt_name, type: row.receipt_type } : null;
}

/** Tell the platform administrators that a company says it has sent money. */
async function tellPlatform(orgId, user, entry) {
  const { notify } = require('../../lib/notifications');
  const [admins, org] = await Promise.all([
    prisma.platformAdmin.findMany({ select: { user_id: true } }),
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }),
  ]);
  if (!admins.length) return;
  await notify(prisma, { type: 'wallet_reload_reported', actorId: user.id, recipientIds: admins.map((a) => a.user_id), context: { skipAdmins: true, orgId, entryId: entry.id, company: org?.name, amount: Number(entry.amount) } });
}

async function reportReload(orgId, user, { amount, reference, paid_on: paidOn, note }, file) {
  if (file && !receiptType(file.buffer)) return { error: 'bad_receipt' };
  if (!(await isEnabled(orgId))) return { error: 'wallet_off' };
  const clash = await prisma.payWalletEntry.findFirst({ where: { org_id: { not: undefined }, type: 'reload', status: { not: 'rejected' }, reference: { equals: reference, mode: 'insensitive' } }, select: { id: true } });
  if (clash) return { error: 'reference_used' };
  const row = await prisma.payWalletEntry.create({ data: { org_id: orgId, type: 'reload', amount, reference, note: note || null, paid_on: paidOn ? new Date(`${paidOn}T00:00:00.000Z`) : null, created_by: user.id, ...(file ? { receipt_file: file.buffer, receipt_name: file.originalname.slice(0, 200), receipt_type: receiptType(file.buffer) } : {}) }, select: ENTRY });
  await audit(orgId, user.id, 'wallet_reload_reported', row.id, { amount: String(amount), reference });
  await tellPlatform(orgId, user, row);
  return { entry: serialize(row) };
}

// ---- Monthly subscription: a fixed amount, or a rate for each person working in the company
const monthNow = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
async function subscriptionOf(orgId, setting) {
  const rate = setting?.sub_rate === null || setting?.sub_rate === undefined ? null : Number(setting.sub_rate);
  if (rate === null) return null;
  const employees = await prisma.orgMembership.count({ where: { org_id: orgId, employment_status: { in: WORKING_STATUSES }, person: { active: true } } });
  const month = monthNow();
  const charged = await prisma.payWalletEntry.findFirst({ where: { org_id: orgId, type: 'fee', reference: `SUB-${month}` }, select: { id: true } });
  return { basis: setting.sub_basis, rate, employees, amount: round2(setting.sub_basis === 'fixed' ? rate : rate * employees), month, charged: Boolean(charged) };
}

async function setSubscription(orgId, user, { basis, rate }) {
  const org = await prisma.org.findFirst({ where: { id: orgId, deleted_at: null }, select: { id: true } });
  if (!org) return { error: 'not_found' };
  const data = { sub_basis: rate === null ? null : basis, sub_rate: rate, updated_by: user.id };
  await prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  await audit(orgId, user.id, 'subscription_price_set', orgId, { basis, rate });
  return { ok: true };
}

/** Takes this month's subscription out of the company's wallet, once. */
async function chargeSubscription(orgId, user) {
  const setting = await prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { wallet_enabled: true, sub_basis: true, sub_rate: true } });
  if (!setting?.wallet_enabled || !(await allowed(orgId))) return { error: 'wallet_off' };
  const sub = await subscriptionOf(orgId, setting);
  if (!sub || !(sub.amount > 0)) return { error: 'no_price' };
  return prisma.$transaction(async (tx) => {
    await lock(tx, orgId);
    if (await tx.payWalletEntry.findFirst({ where: { org_id: orgId, type: 'fee', reference: `SUB-${sub.month}` }, select: { id: true } })) return { error: 'already_charged' };
    if ((await figures(orgId, tx)).available < sub.amount) return { error: 'wallet_short' };
    const what = sub.basis === 'fixed' ? 'fixed' : `${sub.employees} employees x ${sub.rate}`;
    const row = await tx.payWalletEntry.create({ data: { org_id: orgId, type: 'fee', amount: -sub.amount, status: 'confirmed', reference: `SUB-${sub.month}`, note: `Delphic One subscription ${sub.month} (${what})`, created_by: user.id } });
    await tx.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'subscription_charged', entity_type: 'pay_wallet', entity_id: row.id, reason: '', snapshot: { month: sub.month, amount: String(sub.amount) } } });
    return { ok: true };
  });
}

// ---- Platform side (platform administrators only; the routes check that)
async function platformOverview() {
  const orgs = await prisma.org.findMany({ where: { deleted_at: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const ids = orgs.map((o) => o.id);
  const [settings, pending] = await Promise.all([
    prisma.paySetting.findMany({ where: { org_id: { in: ids } }, select: { org_id: true, wallet_enabled: true, wallet_note: true, sub_basis: true, sub_rate: true } }),
    prisma.payWalletEntry.findMany({ where: { org_id: { in: ids }, status: 'pending' }, orderBy: { created_at: 'asc' }, select: ENTRY }),
  ]);
  const setting = new Map(settings.map((s) => [s.org_id, s]));
  const names = await namesOf(pending);
  const companies = [];
  for (const o of orgs) {
    const on = Boolean(setting.get(o.id)?.wallet_enabled) && (await allowed(o.id));
    companies.push({ id: o.id, name: o.name, enabled: on, note: setting.get(o.id)?.wallet_note || '', ...(on ? await figures(o.id) : {}), subscription: await subscriptionOf(o.id, setting.get(o.id)) });
  }
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  return { companies, pending: pending.map((e) => ({ ...serialize(e, names), company: orgName.get(e.org_id) })) };
}

async function platformSet(orgId, user, { enabled, note }) {
  const org = await prisma.org.findFirst({ where: { id: orgId, deleted_at: null }, select: { id: true } });
  if (!org) return { error: 'not_found' };
  if (enabled && !(await allowed(orgId))) return { error: 'customer_wallets_off' };
  const data = { wallet_enabled: enabled, wallet_note: note || null, updated_by: user.id };
  await prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  await audit(orgId, user.id, enabled ? 'wallet_switched_on' : 'wallet_switched_off', orgId, { note: note || null });
  return { ok: true };
}

async function platformDecide(user, id, { confirm, reason }) {
  const row = await prisma.payWalletEntry.findUnique({ where: { id } });
  if (!row || row.type !== 'reload') return { error: 'not_found' };
  if (confirm && row.created_by === user.id) return { error: 'own_reload' };
  const done = await prisma.payWalletEntry.updateMany({
    where: { id, org_id: row.org_id, status: 'pending' },
    data: { status: confirm ? 'confirmed' : 'rejected', decided_by: user.id, decided_at: new Date(), decision_reason: reason || null },
  });
  if (!done.count) return { error: 'already_decided' };
  await audit(row.org_id, user.id, confirm ? 'wallet_reload_confirmed' : 'wallet_reload_rejected', id, { amount: String(row.amount), reference: row.reference }, reason);
  return { ok: true };
}

module.exports = { receipt, isEnabled, figures, lock, view, reportReload, platformOverview, platformSet, platformDecide, setSubscription, chargeSubscription };
