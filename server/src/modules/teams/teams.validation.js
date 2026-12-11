const { z } = require('zod');

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  department_id: z.string().uuid().nullable().optional(),
  lead_membership_id: z.string().uuid().nullable().optional(),
  // Org chart: who the team hangs off when it has no lead (else the lead's
  // manager), seats still open (drawn as vacant circles), sibling order.
  manager_membership_id: z.string().uuid().nullable().optional(),
  open_positions: z.coerce.number().int().min(0).max(50).optional(),
  sort_order: z.coerce.number().int().min(0).max(9999).optional(),
  // Which office the open positions are for; together they cannot be more than open_positions.
  office_openings: z.array(z.object({ location_id: z.string().uuid(), positions: z.coerce.number().int().min(0).max(50) }))
    .max(100)
    .refine((rows) => new Set(rows.map((r) => r.location_id)).size === rows.length, 'List each office once')
    .optional(),
  // People → Capacity: projects one member can carry; null = the org default.
  projects_per_resource: z.coerce.number().min(0.1).max(20).nullable().optional(),
});

const updateSchema = createSchema.partial();

module.exports = { createSchema, updateSchema };
