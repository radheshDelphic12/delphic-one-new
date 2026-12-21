const prisma = require('../../config/db');

/**
 * Payroll > PF: what the company owes the Provident Fund each month and whether it has been deposited.
 *
 * - The contributions come from the processed payroll: every payslip of an enrolled employee carries `breakdown.pf`
 *   (PF wage, employee share taken from net pay, employer share), frozen when the run was processed or updated.
 * - The deposits are PF challans in the group's tax register (`tax_challans`, kind `pf`, this company): the same rows
 *   Group Dashboard > GST & TDS shows, so a challan is entered once and seen in both places.
 * - A month is Paid when its challans add up to at least the month's total (employee + employer); a challan that lists
 *   employees (`parties`) marks those employees deposited even while the month is not fully covered.
 */

const MAX_MONTHS = 24;
const TOLERANCE = 1; // rupee rounding between the payroll total and the amount on the challan
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => (v == null ? 0 : Number(v));
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const keyOf = (year, month) => `${year}-${String(month).padStart(2, '0')}`;
const labelOf = (year, month) => `${MONTHS[month - 1]} ${year}`;
const monthIdx = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
const monthAt = (i) => keyOf(Math.floor(i / 12), (i % 12) + 1);

/**
 * The register logic is shared by PF and ESIC: `cfg` = { key: the payslip breakdown part ('pf' | 'esi'), kind: the challan kind in the tax register, label }.
 */
function build(cfg) {
/** The PF part of a payslip, or null when the employee was not enrolled that month. */
function pfOf(payslip) {
  const pf = payslip.breakdown && payslip.breakdown[cfg.key];
  if (!pf || !pf.enrolled) return null;
  const employee = round2(num(pf.employee));
  const employer = round2(num(pf.employer));
  return { wage: round2(num(pf.wage)), rate: num(pf.rate), employee, employer, total: round2(employee + employer) };
}

function statusOf(total, paid) {
  if (total <= 0) return paid > 0 ? 'paid' : 'none';
  if (paid >= total - TOLERANCE) return 'paid';
  return paid > 0 ? 'partly_paid' : 'unpaid';
}

const challanOut = (c) => ({
  id: c.id,
  challan_number: c.challan_number,
  bank: c.bank,
  bsr_code: c.bsr_code,
  amount: num(c.amount),
  paid_on: ymd(c.paid_on),
  period_month: c.period_month,
  period_year: c.period_year,
  note: c.note,
  parties: Array.isArray(c.parties) ? c.parties : [],
  file_name: c.file_name || null,
  has_file: Boolean(c.file_path),
  created_at: c.created_at,
});

const pfChallans = (orgId, where = {}) => prisma.taxChallan.findMany({
  where: { org_id: orgId, kind: cfg.kind, deleted_at: null, ...where },
  orderBy: [{ paid_on: 'desc' }, { created_at: 'desc' }],
});

/** Month by month (default the last 12): employees enrolled, the two shares, what was deposited and the status. */
async function summary(orgId, q = {}, now = new Date()) {
  const to = q.to || now.toISOString().slice(0, 7);
  const from = q.from || monthAt(monthIdx(to) - 11);
  if (from > to || monthIdx(to) - monthIdx(from) + 1 > MAX_MONTHS) return { error: 'bad_range' };
  const keys = [];
  for (let i = monthIdx(from); i <= monthIdx(to); i += 1) keys.push(monthAt(i));
  const periods = keys.map((k) => ({ period_year: Number(k.slice(0, 4)), period_month: Number(k.slice(5)) }));

  const [runs, challans] = await Promise.all([
    prisma.payrollRun.findMany({
      where: { org_id: orgId, OR: periods },
      select: { id: true, status: true, period_month: true, period_year: true, payslips: { select: { breakdown: true } } },
    }),
    pfChallans(orgId, { OR: periods }),
  ]);
  const runBy = new Map(runs.map((r) => [keyOf(r.period_year, r.period_month), r]));
  const paidBy = new Map();
  for (const c of challans) {
    const k = keyOf(c.period_year, c.period_month);
    const t = paidBy.get(k) || { amount: 0, challans: [] };
    t.amount = round2(t.amount + num(c.amount));
    t.challans.push(c);
    paidBy.set(k, t);
  }

  const months = keys.map((k) => {
    const run = runBy.get(k);
    const processed = run && run.status === 'processed';
    let employees = 0;
    let employee = 0;
    let employer = 0;
    if (processed) {
      for (const p of run.payslips) {
        const pf = pfOf(p);
        if (!pf) continue;
        employees += 1;
        employee = round2(employee + pf.employee);
        employer = round2(employer + pf.employer);
      }
    }
    const total = round2(employee + employer);
    const paid = paidBy.get(k) || { amount: 0, challans: [] };
    const year = Number(k.slice(0, 4));
    const month = Number(k.slice(5));
    return {
      key: k,
      label: labelOf(year, month),
      period_year: year,
      period_month: month,
      payroll: run ? run.status : 'none',
      employees,
      employee_share: employee,
      employer_share: employer,
      total,
      deposited: paid.amount,
      outstanding: round2(Math.max(total - paid.amount, 0)),
      status: processed ? statusOf(total, paid.amount) : (paid.amount > 0 ? 'paid' : 'not_processed'),
      challans: paid.challans.map((c) => ({ id: c.id, challan_number: c.challan_number, paid_on: ymd(c.paid_on), amount: num(c.amount) })),
    };
  }).reverse();

  const sum = (f) => round2(months.reduce((s, m) => s + m[f], 0));
  return {
    from,
    to,
    months,
    totals: { employee_share: sum('employee_share'), employer_share: sum('employer_share'), total: sum('total'), deposited: sum('deposited'), outstanding: sum('outstanding') },
  };
}

/** One month: every enrolled employee with their wage and shares, whether it was deposited, and the month's challans. */
async function month(orgId, year, monthNo, filters = {}) {
  const run = await prisma.payrollRun.findUnique({
    where: { org_id_period_month_period_year: { org_id: orgId, period_month: monthNo, period_year: year } },
    select: {
      id: true,
      status: true,
      payslips: {
        select: {
          id: true,
          breakdown: true,
          org_membership_id: true,
          org_membership: { select: { id: true, employee_code: true, department_id: true, team_id: true, person: { select: { name: true } }, department: { select: { name: true } }, team: { select: { name: true } } } },
        },
      },
    },
  });
  const challans = await pfChallans(orgId, { period_year: year, period_month: monthNo });
  const deposited = round2(challans.reduce((s, c) => s + num(c.amount), 0));
  const listed = new Map(); // membership -> challan numbers that name them
  for (const c of challans) {
    for (const p of Array.isArray(c.parties) ? c.parties : []) {
      if (p.kind !== 'employee') continue;
      listed.set(p.id, [...(listed.get(p.id) || []), c.challan_number || 'challan']);
    }
  }

  const processed = run && run.status === 'processed';
  const all = [];
  if (processed) {
    for (const s of run.payslips) {
      const pf = pfOf(s);
      if (!pf) continue;
      const m = s.org_membership;
      all.push({
        payslip_id: s.id,
        org_membership_id: s.org_membership_id,
        name: m?.person?.name || 'Unknown',
        employee_code: m?.employee_code || null,
        department_id: m?.department_id || null,
        team_id: m?.team_id || null,
        department: m?.department?.name || null,
        team: m?.team?.name || null,
        ...pf,
      });
    }
  }
  const total = round2(all.reduce((s, r) => s + r.total, 0));
  const status = processed ? statusOf(total, deposited) : (deposited > 0 ? 'paid' : 'not_processed');
  const monthPaid = status === 'paid';
  const rows = all
    .filter((r) => (!filters.org_membership_id || r.org_membership_id === filters.org_membership_id)
      && (!filters.department_id || r.department_id === filters.department_id)
      && (!filters.team_id || r.team_id === filters.team_id))
    .map((r) => ({ ...r, deposited: monthPaid || listed.has(r.org_membership_id), challan_numbers: listed.get(r.org_membership_id) || (monthPaid ? challans.map((c) => c.challan_number || 'challan') : []) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const employee = round2(all.reduce((s, r) => s + r.employee, 0));
  const employer = round2(all.reduce((s, r) => s + r.employer, 0));
  return {
    key: keyOf(year, monthNo),
    label: labelOf(year, monthNo),
    period_year: year,
    period_month: monthNo,
    payroll: run ? run.status : 'none',
    status,
    totals: { employees: all.length, employee_share: employee, employer_share: employer, total, deposited, outstanding: round2(Math.max(total - deposited, 0)) },
    rows,
    challans: challans.map(challanOut),
  };
}

/** Employees named on a challan must be people of this company; the names are taken from the register, not the form. */
async function cleanParties(orgId, list) {
  if (!list || !list.length) return { parties: [] };
  const ids = [...new Set(list.map((p) => p.id))];
  const members = await prisma.orgMembership.findMany({ where: { org_id: orgId, id: { in: ids } }, select: { id: true, person: { select: { name: true } } } });
  const byId = new Map(members.map((m) => [m.id, m]));
  const out = [];
  for (const p of list) {
    const m = byId.get(p.id);
    if (!m) return { error: 'party_not_found' };
    if (out.some((o) => o.id === p.id)) continue;
    out.push({ kind: 'employee', id: p.id, label: m.person?.name || 'Unknown', ...(p.amount ? { amount: round2(p.amount) } : {}) });
  }
  return { parties: out };
}

const audit = (user, action, entityId, reason, snapshot) => prisma.auditLog.create({
  data: { actor_id: user.id, org_id: user.org_id || null, action, entity_type: `${cfg.kind}_challan`, entity_id: entityId, reason, snapshot },
});

const fileData = (file) => (file ? { file_path: file.path, file_name: file.originalname.slice(0, 150), file_mime: file.mimetype } : {});

async function createChallan(orgId, user, body, file) {
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { org_group_id: true } });
  if (!org) return { error: 'not_found' };
  const checked = await cleanParties(orgId, body.parties);
  if (checked.error) return checked;
  const row = await prisma.taxChallan.create({
    data: {
      org_group_id: org.org_group_id,
      org_id: orgId,
      kind: cfg.kind,
      challan_number: body.challan_number || null,
      bsr_code: null,
      bank: body.bank || null,
      period_month: body.period_month,
      period_year: body.period_year,
      covers_months: 1,
      amount: body.amount,
      paid_on: new Date(body.paid_on),
      parties: checked.parties,
      note: body.note || null,
      ...fileData(file),
      created_by: user.id,
    },
  });
  await audit(user, `${cfg.kind}_challan_add`, row.id, `${cfg.label} challan ${body.challan_number || ''} ${labelOf(body.period_year, body.period_month)}: ${body.amount}`.replace(/\s+/g, ' '), { amount: body.amount, challan_number: body.challan_number || null, employees: checked.parties.length });
  return { challan: challanOut(row) };
}

const findOwn = (orgId, id) => prisma.taxChallan.findFirst({ where: { id, org_id: orgId, kind: cfg.kind, deleted_at: null } });

async function updateChallan(orgId, user, id, body, file) {
  const existing = await findOwn(orgId, id);
  if (!existing) return { error: 'not_found' };
  const data = {};
  for (const k of ['challan_number', 'bank', 'period_month', 'period_year', 'amount', 'note']) if (body[k] !== undefined) data[k] = body[k] === '' ? null : body[k];
  if (body.paid_on) data.paid_on = new Date(body.paid_on);
  if (body.parties !== undefined) {
    const checked = await cleanParties(orgId, body.parties);
    if (checked.error) return checked;
    data.parties = checked.parties;
  }
  Object.assign(data, fileData(file));
  const row = await prisma.taxChallan.update({ where: { id }, data });
  await audit(user, `${cfg.kind}_challan_edit`, id, `${cfg.label} challan ${row.challan_number || id} edited`, { before: { amount: num(existing.amount), challan_number: existing.challan_number }, after: { amount: num(row.amount), challan_number: row.challan_number } });
  return { challan: challanOut(row) };
}

async function removeChallan(orgId, user, id, reason) {
  const existing = await findOwn(orgId, id);
  if (!existing) return { error: 'not_found' };
  await prisma.taxChallan.update({ where: { id }, data: { deleted_at: new Date(), deleted_by: user.id, delete_reason: reason || null } });
  await audit(user, `${cfg.kind}_challan_remove`, id, reason || `${cfg.label} challan ${existing.challan_number || id} removed`, { amount: num(existing.amount), challan_number: existing.challan_number });
  return { ok: true };
}

async function challanFile(orgId, id) {
  const c = await findOwn(orgId, id);
  return c && c.file_path ? { path: c.file_path, name: c.file_name || 'challan' } : null;
}

return { summary, month, createChallan, updateChallan, removeChallan, challanFile, statusOf, pfOf };
}

const pf = build({ key: 'pf', kind: 'pf', label: 'PF' });
const esi = build({ key: 'esi', kind: 'esi', label: 'ESIC' });

module.exports = { ...pf, esi, build };
