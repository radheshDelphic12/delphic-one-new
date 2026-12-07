const { z } = require('zod');
const { requiredDate, optionalDate } = require('../../lib/zodDate');

const uuid = z.string().uuid().optional();

const settingsSchema = z.object({
  projects_per_resource: z.coerce.number().min(0.1).max(20),
});

const capacityQuerySchema = z.object({
  date: optionalDate,
  team_id: uuid,
  // Several teams at once: comma-separated ids (Team Capacity's multi-select).
  team_ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.string().uuid()).optional()),
  window_days: z.coerce.number().int().min(1).max(365).default(30),
  // Billable (a billing rate above 0 on the date) / non-billable projects; both on by default. '0' / 'false' switches one off.
  billable: z.enum(['1', '0', 'true', 'false']).optional().transform((v) => !(v === '0' || v === 'false')),
  non_billable: z.enum(['1', '0', 'true', 'false']).optional().transform((v) => !(v === '0' || v === 'false')),
  // Only the people of these departments (comma-separated ids); empty = everyone.
  department_ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.string().uuid()).optional()),
  // Projects tagged "not counted in capacity" are left out unless this is '1'.
  include_excluded: z.enum(['1', '0', 'true', 'false']).optional().transform((v) => v === '1' || v === 'true'),
});

const periodQuerySchema = capacityQuerySchema.extend({ period: z.enum(['week', 'month', 'quarter']).default('month') });

const endingSoonQuerySchema = z.object({
  from: optionalDate,
  to: optionalDate,
  team_id: uuid,
  client_account_id: uuid,
});

const unallocatedQuerySchema = z.object({ date: optionalDate, client_account_id: uuid });

const resourcesQuerySchema = z.object({
  team_id: uuid,
  org_membership_id: uuid,
  account_id: uuid,
  client_account_id: uuid,
  from: optionalDate,
  to: optionalDate,
  status: z.enum(['all', 'active', 'upcoming', 'ended']).default('all'),
});

const movementsQuerySchema = z.object({
  from: optionalDate,
  to: optionalDate,
  team_id: uuid,
  org_membership_id: uuid,
});

// Move a resource on a date: allocations in force end the day before, the
// new project (and/or team) starts on it.
const moveSchema = z
  .object({
    org_membership_id: z.string().uuid(),
    effective_date: requiredDate,
    from_account_id: uuid,
    to_account_id: uuid,
    to_team_id: z.string().uuid().nullable().optional(),
    allocation_percent: z.coerce.number().min(0).max(100).nullable().optional(),
    cost_rate_per_hr: z.coerce.number().positive().nullable().optional(),
  })
  .refine((v) => v.from_account_id || v.to_account_id || v.to_team_id !== undefined, { message: 'Pick what to move from or to', path: ['to_account_id'] });

const teamChangeSchema = z.object({
  org_membership_id: z.string().uuid(),
  team_id: z.string().uuid().nullable(),
  effective_date: optionalDate,
});

const endAllocationSchema = z.object({ end_date: optionalDate });

module.exports = { settingsSchema, capacityQuerySchema, periodQuerySchema, endingSoonQuerySchema, unallocatedQuerySchema, resourcesQuerySchema, movementsQuerySchema, moveSchema, teamChangeSchema, endAllocationSchema };
