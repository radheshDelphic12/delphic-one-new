const prisma = require('../../config/db');
const cashHooks = require('../cashPosition/cash.hooks');

// A group expense paid from a wallet is one 'out' entry in Book Keeping (reference_type 'group_expense'). Editing the expense keeps that entry in
// step; deleting the expense (or taking the wallet off it) removes it. Same pattern as a challan paid from a wallet.

const REF = 'group_expense';
const toDate = (s) => new Date(`${s}T00:00:00.000Z`);
const plain = (o) => JSON.parse(JSON.stringify(o));

/** Wallets a group expense can be paid from: active, not hidden, of the expense currency when one is given. */
async function wallets(groupIds, currency) {
  const rows = await prisma.wallet.findMany({
    where: { org_group_id: { in: groupIds }, active: true, hidden: false, ...(currency ? { currency } : {}) },
    select: { id: true, name: true, currency: true, bank_account: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  return rows.map((w) => ({ id: w.id, name: w.name, currency: w.currency, bank_account_name: w.bank_account?.name || null }));
}

async function check(groupIds, walletId, currency) {
  const wallet = await prisma.wallet.findUnique({ where: { id: walletId } });
  if (!wallet || !groupIds.includes(wallet.org_group_id)) return { error: 'wallet_not_allowed' };
  if (!wallet.active) return { error: 'wallet_inactive' };
  if (wallet.currency !== currency) return { error: 'wallet_currency' };
  return { wallet };
}

/** The live wallet entry of each expense, by expense id. */
async function entriesOf(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.walletTransaction.findMany({ where: { reference_type: REF, reference_id: { in: ids }, deleted_at: null }, include: { wallet: { select: { id: true, name: true, org_group_id: true } } } });
  return new Map(rows.map((r) => [r.reference_id, r]));
}

/**
 * Brings the wallet entry of a saved expense in line with it, inside the caller's transaction.
 * choice: undefined = keep what there is (refresh amount / date / text), null = not paid from a wallet, { wallet_id, mode, date? } = this wallet.
 */
async function sync(tx, { userId, expense, categoryName, existing, choice, wallet }) {
  if (choice === null) { await cashHooks.unlink(tx, userId, REF, expense.id); return; }
  if (!choice && !existing) return;
  const data = {
    wallet_id: choice ? wallet.id : existing.wallet_id,
    date: choice?.date ? toDate(choice.date) : expense.expense_date,
    direction: 'out',
    amount: expense.amount,
    mode: choice ? choice.mode : existing.mode,
    category: categoryName,
    party: expense.vendor_name || 'Group expense',
    notes: expense.title,
    reference_type: REF,
    reference_id: expense.id,
  };
  const groupId = choice ? wallet.org_group_id : existing.wallet.org_group_id;
  const row = existing
    ? await tx.walletTransaction.update({ where: { id: existing.id }, data })
    : await tx.walletTransaction.create({ data: { ...data, created_by: userId } });
  await tx.walletAudit.create({
    data: { org_group_id: groupId, entity_type: 'transaction', entity_id: row.id, action: existing ? 'update' : 'create', before: existing ? plain({ ...existing, wallet: undefined }) : undefined, after: plain(row), actor_id: userId },
  });
}

const unlink = (tx, userId, expenseId) => cashHooks.unlink(tx, userId, REF, expenseId);

module.exports = { wallets, check, entriesOf, sync, unlink };
