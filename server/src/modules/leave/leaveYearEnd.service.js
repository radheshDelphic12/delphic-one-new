const { z } = require('zod');
const prisma = require('../../config/db');
const leave = require('./leave.service');
const adjustments = require('../payroll/salaryAdjustments.service');

// Leave > Balances > Year-end and New year (docs/features/LEAVE-YEAR-END.md).
//
// Year-end: when a year ends, admin decides for each employee and paid leave type what happens to the unused days:
//   - carry them forward (added to the next year's balance, on top of its allotment),
//   - pay them in salary (an "addition" salary adjustment in a payroll month chosen by admin, worth days x per-day pay, editable),
//   - or neither (they lapse).
// Any mix is allowed as long as carry + pay is not more than what is unused. The decision can be saved again to change it; the salary
// adjustment follows (created, changed or removed). Nothing happens by itself.
//
// New year: add the yearly balance for a new year in one step: days per leave type, for every active employee, new joiners pro-rata.

const DAYS_IN_MONTH_FOR_PAY = 30; // per-day pay = monthly CTC / 30, shown to admin and editable per row
const r1 = (n) => Math.round(Number(n) * 10) / 10;
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const half = (n) => Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;
const days = z.coerce.number().min(0).max(366).refine(half, { message: 'Days go in halves (0.5)' });

const querySchema = z.object({ year: z.coerce.number().int().min(2000).max(2100), department_id: z.string().uuid().optional(), search: z.string().trim().max(100).optional() });
const saveSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  pay_month: z.coerce.number().int().min(1).max(12).optional(),
  pay_year: z.coerce.number().int().min(2000).max(2100).optional(),
  decisions: z.array(z.object({
    org_membership_id: z.string().uuid(),
    leave_type_id: z.string().uuid(),
    carry_days: days.default(0),
    pay_days: days.default(0),
    pay_amount: z.coerce.number().min(0).max(1e9).optional(), // blank = pay days x the per-day pay
    note: z.string().trim().max(300).nullish(),
  })).min(1).max(1000),
});
const newYearSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  types: z.array(z.object({ leave_type_id: z.string().uuid(), days })).min(1).max(20),
  pro_rata: z.boolean().default(true), // someone who joined during the year gets the joiner rule of the balances (not the full figure)
  overwrite: z.boolean().default(false), // replace a balance admin already set by hand for that year
  set_quota: z.boolean().default(false), // also make the days the standing yearly quota of the type
  department_id: z.string().uuid().optional(),
  dry_run: z.boolean().default(false),
});

const eligible = (b, t) => b.paid && !b.unlimited && !leave.isCompOff({ name: t?.name });

/** Monthly CTC of each employee as it stood at the end of `year` (the latest salary structure from then or before): Map membership -> CTC. */
async function ctcAtYearEnd(orgId, membershipIds, year) {
  if (!membershipIds.length) return new Map();
  const rows = await prisma.salaryStructure.findMany({
    where: { org_id: orgId, org_membership_id: { in: membershipIds }, effective_from: { lte: new Date(Date.UTC(year, 11, 31)) } },
    orderBy: { effective_from: 'desc' },
    select: { org_membership_id: true, ctc: true },
  });
  const out = new Map();
  for (const r of rows) if (!out.has(r.org_membership_id)) out.set(r.org_membership_id, Number(r.ctc));
  return out;
}

const defaultPayMonth = (year) => ({ pay_month: 1, pay_year: year + 1 });

/** The year-end screen: every employee's unused days per leave type, the decision made so far and the per-day pay. */
async function view(orgId, query) {
  const { year, department_id, search } = querySchema.parse(query || {});
  const today = leave.todayIst();
  const overview = await leave.balancesOverview(orgId, { year, department_id, search }, today);
  const ids = overview.employees.map((e) => e.org_membership_id);
  const [decisions, ctcs, types] = await Promise.all([
    prisma.leaveYearEndDecision.findMany({ where: { org_id: orgId, year, org_membership_id: { in: ids } } }),
    ctcAtYearEnd(orgId, ids, year),
    prisma.leaveType.findMany({ where: { org_id: orgId }, select: { id: true, name: true } }),
  ]);
  const typeById = new Map(types.map((t) => [t.id, t]));
  const decided = new Map(decisions.map((d) => [`${d.org_membership_id}|${d.leave_type_id}`, d]));
  const pay = decisions.find((d) => d.pay_month)?.pay_month ? { pay_month: decisions.find((d) => d.pay_month).pay_month, pay_year: decisions.find((d) => d.pay_month).pay_year } : defaultPayMonth(year);

  const employees = [];
  for (const e of overview.employees) {
    const ctc = ctcs.get(e.org_membership_id) ?? null;
    const daily = ctc ? r2(ctc / DAYS_IN_MONTH_FOR_PAY) : null;
    const items = [];
    for (const b of e.balances) {
      const t = typeById.get(b.leave_type_id);
      const d = decided.get(`${e.org_membership_id}|${b.leave_type_id}`);
      if (!eligible(b, t) || (b.remaining <= 0 && !d)) continue;
      items.push({
        leave_type_id: b.leave_type_id, leave_type: b.leave_type_name, code: b.code,
        allocated: b.allocated, used: b.used, pending: b.pending, unused: b.remaining || 0, carried_in: b.carried_forward || 0,
        decided: Boolean(d), carry_days: d ? Number(d.carry_days) : 0, pay_days: d ? Number(d.pay_days) : 0, pay_amount: d ? Number(d.pay_amount) : 0,
        note: d?.note || null, decided_at: d?.decided_at || null, in_payroll: Boolean(d?.salary_adjustment_id),
      });
    }
    if (items.length) employees.push({ org_membership_id: e.org_membership_id, name: e.name, department: e.department, daily_rate: daily, monthly_ctc: ctc, items });
  }
  const all = employees.flatMap((e) => e.items);
  return {
    year, as_of: overview.as_of, year_over: today.getUTCFullYear() > year, ...pay,
    next_year: year + 1,
    types: overview.types.filter((t) => t.paid && t.counts_in_balance && !leave.isCompOff(t)).map((t) => ({ id: t.id, name: t.name, code: t.code })),
    employees,
    summary: {
      employees: employees.length,
      unused_days: r1(all.reduce((s, i) => s + i.unused, 0)),
      decided_rows: all.filter((i) => i.decided).length,
      rows: all.length,
      carry_days: r1(all.reduce((s, i) => s + i.carry_days, 0)),
      pay_days: r1(all.reduce((s, i) => s + i.pay_days, 0)),
      pay_amount: r2(all.reduce((s, i) => s + i.pay_amount, 0)),
    },
  };
}

const note = (typeName, year, d) => `Leave encashment: ${d} day${d === 1 ? '' : 's'} of ${typeName} ${year} (unused at year end)`;

/** Saves the decisions: checked first as a whole (nothing is written when one row is wrong), then each row and its salary adjustment. */
async function save(orgId, adminUser, input) {
  const { year, decisions, pay_month: payMonthIn, pay_year: payYearIn } = saveSchema.parse(input || {});
  const payMonth = payMonthIn || defaultPayMonth(year).pay_month;
  const payYear = payYearIn || defaultPayMonth(year).pay_year;
  if (payYear * 12 + payMonth < year * 12 + 12) return { error: 'pay_month_too_early' }; // salary for a month before the year ended cannot hold it

  const current = await view(orgId, { year });
  const rows = new Map(current.employees.flatMap((e) => e.items.map((i) => [`${e.org_membership_id}|${i.leave_type_id}`, { ...i, employee: e }])));
  const checked = [];
  for (const d of decisions) {
    const row = rows.get(`${d.org_membership_id}|${d.leave_type_id}`);
    if (!row) return { error: 'not_eligible', org_membership_id: d.org_membership_id, leave_type_id: d.leave_type_id };
    if (d.carry_days + d.pay_days > row.unused + 1e-9) return { error: 'more_than_unused', employee: row.employee.name, leave_type: row.leave_type, unused: row.unused };
    const rate = row.employee.daily_rate;
    const amount = d.pay_days > 0 ? (d.pay_amount !== undefined ? r2(d.pay_amount) : rate ? r2(d.pay_days * rate) : null) : 0;
    if (amount === null) return { error: 'no_salary', employee: row.employee.name };
    checked.push({ d, row, amount });
  }

  const existing = await prisma.leaveYearEndDecision.findMany({ where: { org_id: orgId, year, org_membership_id: { in: checked.map((c) => c.d.org_membership_id) } } });
  const byKey = new Map(existing.map((e) => [`${e.org_membership_id}|${e.leave_type_id}`, e]));
  let saved = 0;
  for (const { d, row, amount } of checked) {
    const before = byKey.get(`${d.org_membership_id}|${d.leave_type_id}`) || null;
    let adjustmentId = before?.salary_adjustment_id || null;
    const text = note(row.leave_type, year, d.pay_days);
    if (d.pay_days > 0) {
      if (adjustmentId) {
        const r = await adjustments.update(orgId, adminUser, adjustmentId, { amount, period_month: payMonth, period_year: payYear, note: text });
        if (r.error === 'not_found') adjustmentId = null;
      }
      if (!adjustmentId) {
        const r = await adjustments.create(orgId, adminUser, { org_membership_id: d.org_membership_id, period_month: payMonth, period_year: payYear, kind: 'addition', amount, note: text });
        if (r.error) return { error: r.error, saved };
        adjustmentId = r.adjustment.id;
      }
    } else if (adjustmentId) {
      await adjustments.remove(orgId, adminUser, adjustmentId, { reason: 'Year-end leave decision changed: nothing is paid in salary any more' }).catch(() => null);
      adjustmentId = null;
    }
    const data = {
      unused_days: row.unused, carry_days: d.carry_days, pay_days: d.pay_days, pay_amount: amount,
      pay_month: d.pay_days > 0 ? payMonth : null, pay_year: d.pay_days > 0 ? payYear : null, salary_adjustment_id: adjustmentId, note: d.note || null, decided_by: adminUser.id, decided_at: new Date(),
    };
    await prisma.leaveYearEndDecision.upsert({
      where: { org_membership_id_leave_type_id_year: { org_membership_id: d.org_membership_id, leave_type_id: d.leave_type_id, year } },
      create: { org_id: orgId, org_membership_id: d.org_membership_id, leave_type_id: d.leave_type_id, year, ...data },
      update: data,
    });
    await prisma.auditLog.create({
      data: {
        org_id: orgId, actor_id: adminUser.id, action: 'leave_year_end_decide', entity_type: 'leave_year_end', entity_id: d.org_membership_id,
        reason: `${row.employee.name}: ${row.leave_type} ${year} - carry ${d.carry_days}, pay ${d.pay_days}${d.pay_days ? ` (${amount})` : ''}, lapse ${r1(row.unused - d.carry_days - d.pay_days)}`,
        snapshot: { year, leave_type_id: d.leave_type_id, unused: row.unused, before: before ? { carry_days: Number(before.carry_days), pay_days: Number(before.pay_days), pay_amount: Number(before.pay_amount) } : null, after: { carry_days: d.carry_days, pay_days: d.pay_days, pay_amount: amount, pay_month: data.pay_month, pay_year: data.pay_year } },
      },
    });
    saved += 1;
  }
  return { saved, view: await view(orgId, { year }) };
}

/** New year: the yearly balance of every active employee for `year`, from the days given per leave type. dry_run only counts. */
async function addNewYear(orgId, adminUser, input) {
  const body = newYearSchema.parse(input || {});
  await leave.listTypes(orgId); // makes sure the standard types exist
  const types = await prisma.leaveType.findMany({ where: { org_id: orgId, id: { in: body.types.map((t) => t.leave_type_id) } } });
  if (types.length !== new Set(body.types.map((t) => t.leave_type_id)).size) return { error: 'leave_type_not_found' };
  const bad = types.find((t) => !t.paid || t.counts_in_balance === false || leave.isCompOff(t) || t.is_applicable === false);
  if (bad) return { error: 'type_has_no_balance', leave_type: bad.name };
  const daysOf = new Map(body.types.map((t) => [t.leave_type_id, t.days]));
  const typesWithDays = types.map((t) => ({ ...t, annual_quota: daysOf.get(t.id) }));
  const shareCount = leave.newJoinerShareCount(typesWithDays);

  const members = await prisma.orgMembership.findMany({
    where: { org_id: orgId, left_at: null, worker_type: { not: 'contractor' }, ...(body.department_id ? { department_id: body.department_id } : {}) },
    select: { id: true, joined_at: true },
  });
  const balances = await prisma.leaveBalance.findMany({ where: { year: body.year, org_membership_id: { in: members.map((m) => m.id) }, leave_type_id: { in: types.map((t) => t.id) } } });
  const have = new Map(balances.map((b) => [`${b.org_membership_id}|${b.leave_type_id}`, b]));

  const writes = [];
  let skipped = 0;
  for (const m of members) {
    for (const t of typesWithDays) {
      const before = have.get(`${m.id}|${t.id}`);
      const set = before && before.allocated !== null && before.allocated !== undefined;
      if (set && !body.overwrite) { skipped += 1; continue; }
      const value = body.pro_rata ? leave.entitlementFor(t, null, 0, { joinedAt: m.joined_at, year: body.year, joinerShare: shareCount }) : t.annual_quota;
      if (value === null || value === undefined) continue;
      const previous = set ? Number(before.allocated) : null;
      if (previous === value) { skipped += 1; continue; }
      writes.push({ membership: m.id, type: t.id, value, previous });
    }
  }
  const summary = { year: body.year, employees: members.length, balances_to_set: writes.length, skipped_already_set: skipped, types: types.map((t) => ({ id: t.id, name: t.name, days: daysOf.get(t.id) })) };
  if (body.dry_run) return { dry_run: true, ...summary };

  const actor = adminUser.id;
  await prisma.$transaction(async (tx) => {
    for (const w of writes) {
      await tx.leaveBalance.upsert({
        where: { org_membership_id_leave_type_id_year: { org_membership_id: w.membership, leave_type_id: w.type, year: body.year } },
        create: { org_membership_id: w.membership, leave_type_id: w.type, year: body.year, allocated: w.value },
        update: { allocated: w.value },
      });
      await tx.leaveBalanceChange.create({ data: { org_id: orgId, org_membership_id: w.membership, leave_type_id: w.type, year: body.year, previous: w.previous, allocated: w.value, note: `New year ${body.year} balance`, changed_by: actor } });
    }
    if (body.set_quota) for (const t of types) await tx.leaveType.update({ where: { id: t.id }, data: { annual_quota: Math.round(daysOf.get(t.id)) } });
  }, { timeout: 60000, maxWait: 15000 });
  await prisma.auditLog.create({
    data: { org_id: orgId, actor_id: actor, action: 'leave_new_year_balances', entity_type: 'leave_type', entity_id: types[0].id, reason: `Yearly leave balance for ${body.year}: ${summary.types.map((t) => `${t.name} ${t.days}`).join(', ')} for ${members.length} employees (${writes.length} set, ${skipped} left as they were)`, snapshot: { ...summary, pro_rata: body.pro_rata, overwrite: body.overwrite, set_quota: body.set_quota } },
  });
  return { dry_run: false, ...summary, set: writes.length };
}

module.exports = { view, save, addNewYear, DAYS_IN_MONTH_FOR_PAY };
