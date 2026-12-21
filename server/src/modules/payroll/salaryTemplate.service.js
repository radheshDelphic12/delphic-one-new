const { z } = require('zod');
const prisma = require('../../config/db');

/**
 * Payroll > Salary template: the company's own split of a monthly CTC into components (a percent of CTC each) and the statutory rules
 * payroll follows (Provident Fund and ESIC: on or off, rates, wage ceilings). No row = the defaults below, so every company has a template.
 *
 * - Salary structures are filled from the template ("Apply template"); a structure keeps its own figures once saved, so changing the template
 *   never rewrites an employee's salary or a processed payslip.
 * - PF off: payroll takes no PF at all (the employee's enrolment is kept but not applied). PF on: the rates and ceiling below are used.
 * - ESIC off: no ESIC. ESIC on: an employee whose monthly gross is at or below the ceiling pays the employee rate (taken from net pay) and the
 *   employer rate is shown as the company's cost, both on the Basic, like PF; the ESIC register lists them month by month.
 */

const DEFAULT_COMPONENTS = [
  { name: 'Basic', percent: 30 },
  { name: 'HRA', percent: 20 },
  { name: 'Conveyance', percent: 5 },
  { name: 'Medical', percent: 5 },
  { name: 'Special Allowance', percent: 40 },
];

const DEFAULTS = {
  components: DEFAULT_COMPONENTS,
  pf_enabled: true,
  pf_for_all: false,
  pf_employee_rate: 12,
  pf_employer_rate: 12,
  pf_wage_ceiling: 15000,
  esi_enabled: false,
  esi_employee_rate: 0.75,
  esi_employer_rate: 3.25,
  esi_gross_ceiling: 21000,
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const rate = z.coerce.number().min(0).max(100);
const money = z.coerce.number().min(0).max(100000000);

const templateSchema = z.object({
  components: z.array(z.object({ name: z.string().trim().min(1, 'Every component needs a name').max(60), percent: z.coerce.number().min(0).max(100) })).min(1).max(20),
  pf_enabled: z.boolean(),
  pf_for_all: z.boolean(),
  pf_employee_rate: rate,
  pf_employer_rate: rate,
  pf_wage_ceiling: money,
  esi_enabled: z.boolean(),
  esi_employee_rate: rate,
  esi_employer_rate: rate,
  esi_gross_ceiling: money,
});

const view = (row) => {
  if (!row) return { ...DEFAULTS, components: DEFAULT_COMPONENTS.map((c) => ({ ...c })), is_default: true, updated_at: null };
  const n = (v) => Number(v);
  return {
    components: Array.isArray(row.components) ? row.components.map((c) => ({ name: String(c.name), percent: n(c.percent) })) : DEFAULT_COMPONENTS.map((c) => ({ ...c })),
    pf_enabled: row.pf_enabled,
    pf_for_all: row.pf_for_all,
    pf_employee_rate: n(row.pf_employee_rate),
    pf_employer_rate: n(row.pf_employer_rate),
    pf_wage_ceiling: n(row.pf_wage_ceiling),
    esi_enabled: row.esi_enabled,
    esi_employee_rate: n(row.esi_employee_rate),
    esi_employer_rate: n(row.esi_employer_rate),
    esi_gross_ceiling: n(row.esi_gross_ceiling),
    is_default: false,
    updated_at: row.updated_at,
  };
};

async function getTemplate(orgId) {
  return view(await prisma.payrollSalaryTemplate.findUnique({ where: { org_id: orgId } }));
}

/** Validates and saves; the percentages must add up to 100 and no component name may repeat. */
async function saveTemplate(orgId, user, body) {
  const input = templateSchema.parse(body);
  const total = round2(input.components.reduce((s, c) => s + c.percent, 0));
  if (Math.abs(total - 100) > 0.005) return { error: 'percent_total', total };
  const names = input.components.map((c) => c.name.toLowerCase());
  if (new Set(names).size !== names.length) return { error: 'duplicate_component' };
  const before = await getTemplate(orgId);
  const data = { ...input, components: input.components.map((c) => ({ name: c.name, percent: round2(c.percent) })), updated_by: user.id, updated_at: new Date() };
  const row = await prisma.payrollSalaryTemplate.upsert({ where: { org_id: orgId }, update: data, create: { ...data, org_id: orgId } });
  await prisma.auditLog.create({
    data: { actor_id: user.id, org_id: orgId, action: 'salary_template_update', entity_type: 'payroll_salary_template', entity_id: row.id, reason: 'Salary template updated', snapshot: { before, after: view(row) } },
  });
  return { template: view(row) };
}

/** The template's components as rupee amounts for a CTC; the last one takes the rounding so they add up to the CTC exactly. */
function componentsFor(template, ctc) {
  const monthly = Number(ctc) || 0;
  const out = {};
  let used = 0;
  template.components.forEach((c, i) => {
    const amount = i === template.components.length - 1 ? round2(monthly - used) : round2((monthly * c.percent) / 100);
    used = round2(used + amount);
    out[c.name] = amount;
  });
  return out;
}

module.exports = { DEFAULTS, DEFAULT_COMPONENTS, getTemplate, saveTemplate, componentsFor, templateSchema };
