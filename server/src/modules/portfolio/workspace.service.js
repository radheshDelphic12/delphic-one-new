const crypto = require('crypto');
const prisma = require('../../config/db');

// A company Acconcy invests in (Acconcy > Investments > Portfolio companies) gets its own workspace in the group, made automatically when
// the company is added: a basic workspace (People, Attendance ...) with the "portfolio" module (its revenue / expenses / profit by period).
// It also shows in the group chart (Group Dashboard > Companies & Stakes) as held by Acconcy Finance with Acconcy's stake, and both follow
// the company: name, stage and stake are kept in step every time it changes on the Acconcy side.
//   stage discussion / committed -> register status "planning", the stake shown is the proposed one
//   stage funded / taken over    -> "operational", the stake held
//   stage exited / dropped       -> no stake any more; a dropped company's workspace is set inactive (its data stays)
const PLANNING = ['discussion', 'committed'];
const GONE = ['exited', 'dropped'];

const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'company';

/** The percentage Acconcy holds (or plans to hold) in the company, for the group chart. */
function stakeOf(investee) {
  if (GONE.includes(investee.stage)) return null;
  const pct = PLANNING.includes(investee.stage) ? investee.proposed_stake_pct ?? investee.stake_pct : investee.stake_pct ?? investee.proposed_stake_pct;
  return pct != null && Number(pct) > 0 ? Math.min(100, Number(pct)) : null;
}

/** The register row of a workspace, made if missing (a business added by hand under the same name and with no workspace is reused). */
async function registerRow(org, extra = {}) {
  const have = await prisma.groupCompany.findUnique({ where: { org_id: org.id } });
  if (have) return have;
  const twin = await prisma.groupCompany.findFirst({ where: { org_group_id: org.org_group_id, name: org.name, org_id: null } });
  if (twin) return prisma.groupCompany.update({ where: { id: twin.id }, data: { org_id: org.id, ...extra } });
  for (const name of [org.name, `${org.name} (portfolio)`, `${org.name} (${org.id.slice(0, 4)})`]) {
    try {
      return await prisma.groupCompany.create({ data: { org_group_id: org.org_group_id, org_id: org.id, name, status: 'operational', ...extra } });
    } catch (err) {
      if (err.code !== 'P2002') throw err;
    }
  }
  return null;
}

/** Keeps the workspace, its register row and Acconcy's stake in it in step with the company on the Acconcy side. */
async function sync(investee) {
  if (!investee.portfolio_org_id) return;
  const org = await prisma.org.findUnique({ where: { id: investee.portfolio_org_id } });
  if (!org) return;
  const active = investee.stage !== 'dropped' && !investee.deleted_at;
  if (org.name !== investee.name || org.status !== (active ? 'active' : 'inactive')) {
    await prisma.org.update({ where: { id: org.id }, data: { name: investee.name, status: active ? 'active' : 'inactive' } });
  }
  const status = PLANNING.includes(investee.stage) ? 'planning' : 'operational';
  const row = await registerRow({ ...org, name: investee.name }, { status, sector: investee.sector || null });
  if (!row) return;
  const data = { status, ...(investee.sector ? { sector: investee.sector } : {}) };
  if (row.name !== investee.name) {
    try { await prisma.groupCompany.update({ where: { id: row.id }, data: { ...data, name: investee.name } }); } catch (err) { if (err.code !== 'P2002') throw err; await prisma.groupCompany.update({ where: { id: row.id }, data }); }
  } else {
    await prisma.groupCompany.update({ where: { id: row.id }, data });
  }
  // Acconcy's own register row is the holder
  const acconcyOrg = await prisma.org.findUnique({ where: { id: investee.org_id } });
  const holder = acconcyOrg ? await registerRow(acconcyOrg) : null;
  if (!holder) return;
  const pct = investee.deleted_at ? null : stakeOf(investee);
  await prisma.groupCompanyStake.deleteMany({ where: { held_company_id: row.id, holder_kind: 'company', holder_company_id: holder.id } });
  if (pct != null) {
    await prisma.groupCompanyStake.create({
      data: { org_group_id: row.org_group_id, held_company_id: row.id, holder_kind: 'company', holder_company_id: holder.id, pct, notes: PLANNING.includes(investee.stage) ? 'Proposed (under discussion)' : 'Held by Acconcy Finance' },
    });
  }
}

/**
 * Makes the company's workspace (once) and links it to the Acconcy company. The person who added the company becomes its admin, so they
 * can open it at once; group superadmins open it like any company of the group.
 */
async function ensureWorkspace(investeeId, actorId) {
  const investee = await prisma.axInvestee.findUnique({ where: { id: investeeId } });
  if (!investee || investee.deleted_at) return null;
  if (!investee.portfolio_org_id) {
    const acconcyOrg = await prisma.org.findUnique({ where: { id: investee.org_id }, select: { org_group_id: true, default_currency: true, timezone: true } });
    if (!acconcyOrg) return null;
    const org = await prisma.org.create({
      data: {
        org_group_id: acconcyOrg.org_group_id,
        name: investee.name,
        slug: `pf-${slugify(investee.name)}-${crypto.randomBytes(3).toString('hex')}`,
        default_currency: acconcyOrg.default_currency,
        timezone: acconcyOrg.timezone,
        enabled_modules: ['portfolio'],
      },
    });
    if (actorId) {
      await prisma.orgMembership.upsert({
        where: { person_id_org_id: { person_id: actorId, org_id: org.id } },
        create: { person_id: actorId, org_id: org.id, role: 'admin', employment_status: 'active' },
        update: {},
      });
    }
    await prisma.axInvestee.update({ where: { id: investee.id }, data: { portfolio_org_id: org.id } });
    investee.portfolio_org_id = org.id;
  }
  await sync(investee);
  return investee.portfolio_org_id;
}

/** Re-reads the company and keeps its workspace in step (after an edit, a funding round, a drop or a delete). */
async function syncById(investeeId) {
  const investee = await prisma.axInvestee.findUnique({ where: { id: investeeId } });
  if (investee) await sync(investee);
}

module.exports = { ensureWorkspace, syncById, stakeOf, PLANNING, GONE };
