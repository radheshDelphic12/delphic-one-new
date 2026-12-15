const prisma = require('../../config/db');
const cashHooks = require('../cashPosition/cash.hooks');

// A challan paid from a wallet is one 'out' entry in Book Keeping (reference_type 'tax_challan'): tax + interest + late fee. Editing the challan
// keeps that entry in step; removing the challan (or switching the wallet off) removes it.

const REF = 'tax_challan';
const toDate = (s) => new Date(`${s}T00:00:00.000Z`);
const plain = (o) => JSON.parse(JSON.stringify(o));
const totalPaid = (c) => Math.round((Number(c.amount) + Number(c.interest_amount || 0) + Number(c.fee_amount || 0)) * 100) / 100;

/** INR wallets of the groups a challan can be paid from. */
async function wallets(groupIds) {
  const rows = await prisma.wallet.findMany({
    where: { org_group_id: { in: groupIds }, active: true, hidden: false, currency: 'INR' },
    select: { id: true, name: true, bank_account: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  return rows.map((w) => ({ id: w.id, name: w.name, bank_account_name: w.bank_account?.name || null }));
}

async function check(groupIds, walletId) {
  const wallet = await prisma.wallet.findUnique({ where: { id: walletId } });
  if (!wallet || !groupIds.includes(wallet.org_group_id)) return { error: 'wallet_not_allowed' };
  if (!wallet.active) return { error: 'wallet_inactive' };
  if (wallet.currency !== 'INR') return { error: 'wallet_currency' };
  return { wallet };
}

/** The live wallet entry of each challan, by challan id. */
async function entriesOf(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.walletTransaction.findMany({ where: { reference_type: REF, reference_id: { in: ids }, deleted_at: null }, include: { wallet: { select: { id: true, name: true, org_group_id: true } } } });
  return new Map(rows.map((r) => [r.reference_id, r]));
}

/**
 * Brings the wallet entry of a saved challan in line with it, inside the caller's transaction.
 * choice: undefined = keep what there is (refresh amount / date), null = not paid from a wallet, { wallet_id, mode, date? } = this wallet.
 */
async function sync(tx, { user, challan, label, existing, choice, wallet }) {
  if (choice === null || challan.kind === 'gst_credit') {
    await cashHooks.unlink(tx, user.id, REF, challan.id);
    return;
  }
  if (!choice && !existing) return;
  const extras = [`tax ${Number(challan.amount).toFixed(2)}`];
  if (Number(challan.interest_amount) > 0) extras.push(`interest ${Number(challan.interest_amount).toFixed(2)}`);
  if (Number(challan.fee_amount) > 0) extras.push(`late fee ${Number(challan.fee_amount).toFixed(2)}`);
  const data = {
    wallet_id: choice ? wallet.id : existing.wallet_id,
    date: choice?.date ? toDate(choice.date) : challan.paid_on,
    direction: 'out',
    amount: totalPaid(challan),
    mode: choice ? choice.mode : existing.mode,
    category: label,
    party: challan.challan_number ? `Challan ${challan.challan_number}` : 'Government',
    notes: extras.join(' + '),
    reference_type: REF,
    reference_id: challan.id,
  };
  const groupId = choice ? wallet.org_group_id : existing.wallet.org_group_id;
  const row = existing
    ? await tx.walletTransaction.update({ where: { id: existing.id }, data })
    : await tx.walletTransaction.create({ data: { ...data, created_by: user.id } });
  await tx.walletAudit.create({
    data: { org_group_id: groupId, entity_type: 'transaction', entity_id: row.id, action: existing ? 'update' : 'create', before: existing ? plain({ ...existing, wallet: undefined }) : undefined, after: plain(row), actor_id: user.id },
  });
}

const unlink = (tx, userId, challanId) => cashHooks.unlink(tx, userId, REF, challanId);

module.exports = { wallets, check, entriesOf, sync, unlink, totalPaid };
