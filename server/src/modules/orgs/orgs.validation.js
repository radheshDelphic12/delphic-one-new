const { z } = require('zod');
const { optionalDate, requiredDate } = require('../../lib/zodDate');

const MODULES = ['trading', 'leads', 'contracts', 'projects'];

// Group superadmin: which vertical modules a company uses, and how its
// valuation is derived. `valuation_multiple: null` falls back to the method default.
const updateOrgSettingsSchema = z
  .object({
    enabled_modules: z.array(z.enum(MODULES)).max(MODULES.length),
    // Company not built yet: shown on the group dashboard as "Coming soon" and cannot be opened.
    coming_soon: z.boolean(),
    valuation_method: z.enum(['manual', 'revenue_multiple', 'ebitda_multiple']),
    valuation_multiple: z.coerce.number().positive().max(1000).nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one setting' });

// A wish on today's birthday / work anniversary of a colleague; the message is optional (a default is used).
// Only Giphy's own media hosts are accepted for a GIF, over https (nobody can plant an arbitrary image URL in a colleague's feed).
const GIF_HOST = /^(media\d*|i)\.giphy\.com$/;
const gifUrl = z.string().max(500).refine((v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && GIF_HOST.test(u.hostname);
  } catch { return false; }
}, 'Pick a GIF from the suggestions');

const wishSchema = z.object({
  org_membership_id: z.string().uuid(),
  kind: z.enum(['birthday', 'anniversary']),
  message: z.string().trim().max(300).optional(),
  gif_url: gifUrl.optional(),
});

const gifSearchSchema = z.object({ q: z.string().trim().min(1).max(100) });

const updateLocationSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    city: z.string().max(100).nullable().optional(),
    country: z.string().max(100).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    legal_name: z.string().trim().max(150).nullable().optional(),
    letter_prefix: z.string().trim().max(12).regex(/^[A-Za-z0-9-]*$/, 'The prefix can hold letters, digits and a dash').nullable().optional(),
    registration_info: z.string().trim().max(300).nullable().optional(),
    is_default: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Change at least one field' });

const createLocationSchema = z.object({
  name: z.string().min(1).max(100),
  city: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  address: z.string().trim().max(500).optional(),
  legal_name: z.string().trim().max(150).optional(),
  letter_prefix: z.string().trim().max(12).regex(/^[A-Za-z0-9-]*$/, 'The prefix can hold letters, digits and a dash').optional(),
  registration_info: z.string().trim().max(300).optional(),
  is_default: z.boolean().default(false),
});

const createOrgSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  logo_url: z.string().url().max(500).nullable().optional(),
  timezone: z.string().min(1).max(80).default('Asia/Kolkata'),
  default_currency: z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).default('INR'),
});

// Admin or HR corrects an employee's date of joining — the only field the
// HR-department route may change.
const joiningDateSchema = z.object({ joined_at: requiredDate, appointment_date: optionalDate.nullable() });

// Admin sets an employee's directory/reporting fields — all optional, patch
// semantics. `null` clears a field (e.g. removing a manager).
const updateMembershipSchema = z.object({
  location_id: z.string().uuid().nullable().optional(),
  shift_id: z.string().uuid().nullable().optional(),
  manager_id: z.string().uuid().nullable().optional(),
  hr_poc_id: z.string().uuid().nullable().optional(),
  sourcing_poc_id: z.string().uuid().nullable().optional(),
  referred_by: z.string().trim().max(150).nullable().optional().transform((v) => (v === undefined ? undefined : v || null)),
  department_id: z.string().uuid().nullable().optional(),
  designation_id: z.string().uuid().nullable().optional(),
  team_id: z.string().uuid().nullable().optional(),
  // HR's own code (e.g. E0174). New employees get the next E-number by
  // default; unique within the company. Blank clears it.
  employee_code: z
    .string()
    .trim()
    .max(20)
    .regex(/^[A-Za-z0-9-]*$/, 'Letters, digits and dashes only')
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v.toUpperCase() : null)),
  // When a team change takes effect (default today; never in the future) —
  // the old team keeps everything before it (TeamMembershipPeriod).
  team_effective_date: optionalDate,
  // Date of joining — also editable by HR (see joiningDateSchema).
  joined_at: optionalDate,
  // Appointment date: salary is calculated from it (blank = the joining date). Probation end: paid leave types closed to
  // probation cannot be applied for up to that day.
  appointment_date: optionalDate.nullable(),
  probation_end_date: optionalDate.nullable(),
  // Lifecycle: notice period (resignation date → last working day) and exit.
  employment_status: z.enum(['active', 'on_leave', 'pending_onboarding', 'notice_period', 'terminated']).optional(),
  notice_start_date: optionalDate.nullable(),
  notice_end_date: optionalDate.nullable(),
  // Bench period (People): end defaults to start + 30 days; being allocated to a project takes the person off the bench.
  bench_start_date: optionalDate.nullable(),
  bench_end_date: optionalDate.nullable(),
  work_mode: z.enum(['remote', 'onsite', 'hybrid']).nullable().optional(),
  // People → user type. Contractor needs a vendor account and a monthly vendor rate.
  worker_type: z.enum(['full_time_employee', 'contractor']).optional(),
  vendor_account_id: z.string().uuid().nullable().optional(),
  vendor_rate: z.coerce.number().nonnegative().max(1e12).nullable().optional(),
  vendor_rate_currency: z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).nullable().optional(),
});

const membershipListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  include_terminated: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
});

// Group superadmin, Group Overview dashboard — a manually-entered figure,
// null clears it back to "not set".
const updateValuationSchema = z.object({
  valuation: z.coerce.number().nonnegative().nullable(),
});

// Bank + emergency contact — self-service from the employee portal, or admin.
// Blank clears a field; an absent one is left as it is.
const optionalText = (max) => z.string().trim().max(max).nullable().optional().transform((v) => (v === undefined ? undefined : v || null));
const personalDetailsSchema = z
  .object({
    personal_email: optionalText(200).transform((v) => (v ? v.toLowerCase() : v)).refine((v) => !v || z.string().email().safeParse(v).success, 'Enter a valid email'),
    bank_account_holder: optionalText(120),
    bank_name: optionalText(120),
    bank_account_number: optionalText(34).refine((v) => !v || /^[A-Za-z0-9 -]{4,34}$/.test(v), 'Enter a valid account number'),
    bank_ifsc: optionalText(20).transform((v) => (v ? v.toUpperCase() : v)).refine((v) => !v || /^[A-Z0-9]{4,20}$/.test(v), 'Enter a valid IFSC / SWIFT code'),
    bank_branch: optionalText(120),
    aadhaar_number: optionalText(14).transform((v) => (v ? v.replace(/\s+/g, '') : v)).refine((v) => !v || /^[0-9]{12}$/.test(v), 'Aadhaar must be 12 digits'),
    pan_number: optionalText(10).transform((v) => (v ? v.toUpperCase() : v)).refine((v) => !v || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v), 'Enter a valid PAN (e.g. ABCDE1234F)'),
    emergency_contact_name: optionalText(120),
    emergency_contact_relation: optionalText(60),
    emergency_contact_phone: optionalText(30).refine((v) => !v || /^[+0-9 ()-]{6,30}$/.test(v), 'Enter a valid phone number'),
    // Birthday: the Announcements card shows day and month only
    date_of_birth: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional()).transform((v) => (v ? new Date(`${v}T00:00:00.000Z`) : v)),
    emergency_contact_email: optionalText(160).refine((v) => !v || z.string().email().safeParse(v).success, 'Enter a valid email'),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });

module.exports = {
  wishSchema,
  gifSearchSchema,
  personalDetailsSchema,
  MODULES,
  updateOrgSettingsSchema,
  createOrgSchema,
  createLocationSchema,
  updateLocationSchema,
  updateMembershipSchema,
  joiningDateSchema,
  membershipListQuerySchema,
  updateValuationSchema,
};
