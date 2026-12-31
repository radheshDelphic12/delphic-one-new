const prisma = require('../../config/db');
const orgContext = require('../../lib/orgContext');
const queue = require('./paymentQueue.service');
const wallet = require('./wallet.service');
const bankTemplate = require('./bankTemplate');

// Payments Delphic makes for companies that have a wallet: every company's approved payments in one list, one bank file out of
// Delphic's own account, then the bank reference (UTR) on each. The routes are for platform administrators only.

const PAY_ACCOUNT = 'payments.pay_account';
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const inOrg = (orgId, fn) => orgContext.runAs('Payments made for a company', async () => fn(), { org_id: orgId });

const getAccount = async () => (await prisma.saasSetting.findUnique({ where: { key: PAY_ACCOUNT } }))?.value || '';
async function setAccount(user, account) {
  await prisma.saasSetting.upsert({ where: { key: PAY_ACCOUNT }, create: { key: PAY_ACCOUNT, value: account, note: 'Account that company payments are made from', updated_by: user.id }, update: { value: account, updated_by: user.id } });
  return { account_number: account };
}

async function walletCompanies() {
  const on = await prisma.paySetting.findMany({ where: { wallet_enabled: true, org_id: { not: undefined } }, select: { org_id: true } });
  const orgs = await prisma.org.findMany({ where: { id: { in: on.map((s) => s.org_id) }, deleted_at: null }, select: { id: true, name: true } });
  const usable = [];
  for (const o of orgs) if (await wallet.isEnabled(o.id)) usable.push(o);
  return new Map(usable.map((o) => [o.id, o.name]));
}

const list = async () => {
  const companies = await walletCompanies();
  const rows = await prisma.payRequest.findMany({ where: { org_id: { in: [...companies.keys()] }, status: { in: ['approved', 'exported', 'paid'] } }, orderBy: [{ status: 'asc' }, { due_date: 'asc' }], take: 500 });
  return {
    account_number: await getAccount(),
    items: rows.map((r) => ({ ...queue.serialize({ ...r, approvals: [] }), company: companies.get(r.org_id), company_id: r.org_id })),
  };
};

async function fileFor(rows, batchRef, account) {
  return { batch_ref: batchRef, ...bankTemplate.axisFile(await queue.axisLines(rows, batchRef), { debitAccount: account, date: istToday() }) };
}

async function exportBatch(user, ids) {
  const companies = await walletCompanies();
  const rows = await prisma.payRequest.findMany({ where: { id: { in: ids }, org_id: { in: [...companies.keys()] } }, orderBy: [{ org_id: 'asc' }, { created_at: 'asc' }] });
  if (!rows.length) return { error: 'nothing_selected' };
  const account = await getAccount();
  const problems = account ? [] : ['Save the account the payments are made from'];
  for (const r of rows) {
    const who = `${companies.get(r.org_id)} - ${r.payee_name}`;
    if (r.status !== 'approved') problems.push(`${who}: not waiting for a bank file`);
    else if (r.currency !== 'INR') problems.push(`${who}: the bank file is INR only`);
    else if (queue.missingBank(r)) problems.push(`${who}: bank account number or IFSC is missing`);
    else if (!(await queue.stillOwed(r.org_id, r))) problems.push(`${who}: already paid`);
  }
  if (problems.length) return { error: 'cannot_export', problems };
  const day = istToday().replace(/-/g, '');
  const sameDay = await prisma.payRequest.findMany({ where: { org_id: { not: undefined }, batch_ref: { startsWith: `PW-${day}-` } }, distinct: ['batch_ref'], select: { batch_ref: true } });
  const batchRef = `PW-${day}-${sameDay.length + 1}`;
  for (const orgId of [...new Set(rows.map((r) => r.org_id))]) {
    const mine = rows.filter((r) => r.org_id === orgId);
    await inOrg(orgId, async () => {
      await prisma.payRequest.updateMany({ where: { org_id: orgId, id: { in: mine.map((r) => r.id) }, status: 'approved' }, data: { status: 'exported', batch_ref: batchRef, exported_at: new Date(), exported_by: user.id } });
      await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'pay_batch_export', entity_type: 'pay_request', entity_id: mine[0].id, reason: '', snapshot: { batch_ref: batchRef, count: mine.length, total: round2(mine.reduce((s, r) => s + Number(r.amount), 0)) } } });
    });
  }
  return fileFor(rows, batchRef, account);
}

async function batchFile(batchRef) {
  if (!batchRef.startsWith('PW-')) return { error: 'not_found' };
  const rows = await prisma.payRequest.findMany({ where: { org_id: { not: undefined }, batch_ref: batchRef }, orderBy: [{ org_id: 'asc' }, { created_at: 'asc' }] });
  return rows.length ? fileFor(rows, batchRef, await getAccount()) : { error: 'not_found' };
}

async function markPaid(user, id, body) {
  const companies = await walletCompanies();
  const r = await prisma.payRequest.findFirst({ where: { id, org_id: { in: [...companies.keys()] } }, select: { org_id: true } });
  if (!r) return { error: 'not_found' };
  return inOrg(r.org_id, () => queue.markPaid(r.org_id, user, id, body, { platform: true }));
}

module.exports = { list, setAccount, exportBatch, batchFile, markPaid };
