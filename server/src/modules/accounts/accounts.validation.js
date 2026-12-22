const { z } = require('zod');
const { normaliseList } = require('../../lib/skills');

// A trimmed text field of the vendor's bank details: empty clears it (null); when a pattern is given the normalised value must match it.
const bankText = (max, pattern, message, normalise = (v) => v) => z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : normalise(v.replace(/[ \t]+/g, ' ').trim())) : v),
  (pattern ? z.string().regex(pattern, message) : z.string()).max(max).nullable().optional()
);

const contactSchema = z.object({
  name: z.string(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  designation: z.string().optional(),
  role_label: z.string().optional(),
});

const baseFields = {
  industry: z.string().optional(),
  company_size: z.enum(['startup', 'small', 'mid', 'enterprise']).optional(),
  website: z.string().optional(),
  location_city: z.string().optional(),
  location_country: z.string().optional(),
  gst_or_tax_id: z.string().optional(),
  billing_address: z.string().max(500).optional(),

  location: z.string().optional(),
  linkedin_url: z.string().optional(),

  poc_name: z.string().optional(),
  poc_email: z.string().email().optional().or(z.literal('')),
  poc_phone: z.string().optional(),
  poc_designation: z.string().optional(),

  additional_contacts: z.array(contactSchema).optional(),

  // The customer's default invoice email list: who is ticked in To when an invoice is emailed (optional; empty clears it).
  invoice_email_defaults: z.array(z.object({
    email: z.string().trim().toLowerCase().email().max(200),
    name: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(120).nullable().optional()),
  })).max(10).refine((list) => new Set(list.map((p) => p.email)).size === list.length, { message: 'An email address is on the list twice' }).optional(),

  source: z.string().optional(),
  is_premium: z.boolean().optional(),
  // Vendor type: assets or bgv; empty clears it.
  vendor_type: z.preprocess((v) => (v === '' ? null : v), z.enum(['assets', 'bgv']).nullable().optional()),

  // Saved in the standard names ("python" / "PYTHON" -> Python, "Dot net" -> .NET / ASP.NET), so every vendor's tech stack reads the same.
  vendor_specializations: z.array(z.string()).transform((list) => normaliseList(list).labels).optional(),
  vendor_rate_range: z.object({ min: z.number(), max: z.number(), currency: z.string() }).optional(),
  vendor_payment_terms: z.string().optional(),
  vendor_agreement_url: z.string().optional(),

  // Vendor bank details. Empty clears a field; the formats are checked so a typo is caught before a payment is made.
  vendor_bank_holder: bankText(120),
  vendor_bank_name: bankText(120),
  vendor_bank_branch: bankText(120),
  vendor_bank_account_number: bankText(34, /^[A-Za-z0-9]{5,34}$/, 'Account number: 5 to 34 letters or digits', (v) => v.replace(/[\s-]/g, '')),
  vendor_bank_ifsc: bankText(11, /^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC: 4 letters, a zero, then 6 letters or digits (for example HDFC0001234)', (v) => v.toUpperCase()),
  vendor_bank_swift: bankText(11, /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'SWIFT / BIC: 8 or 11 characters (for example HDFCINBB)', (v) => v.toUpperCase()),
  vendor_upi_id: bankText(80, /^[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{2,}$/, 'UPI ID looks like name@bank'),

  client_billing_currency: z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).optional(),
  client_payment_terms: z.string().optional(),
  client_agreement_url: z.string().optional(),

  // Project costing (Module C) — currency follows client_billing_currency above.
  budget_amount: z.coerce.number().nonnegative().nullable().optional(),
};

const createSchema = z.object({
  type: z.enum(['client', 'vendor']).optional(),
  name: z.string().min(1),
  ...baseFields,
});

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  owner_id: z.string().uuid().optional(),
  // The day a new owner takes over (YYYY-MM-DD, default today). Earlier days keep the previous owner in reports.
  owner_effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'owner_effective_from must be YYYY-MM-DD').optional(),
  // "Brought by" — normally immutable; honoured for admin/BDA/superadmin (enforced in the service).
  origin_owner_id: z.string().uuid().optional(),
  type: z.enum(['client', 'vendor']).optional(),
  ...baseFields,
});

// Superadmin-only free-form stage move: any target stage (incl. lead / backward),
// reason required, may also flip the lock.
const stageOverrideSchema = z.object({
  to_stage: z.enum(['lead', 'meeting_scheduled', 'active', 'rescheduled', 'dropped']),
  reason: z.string().min(1),
  is_locked: z.boolean().optional(),
  meeting_mode: z.enum(['online', 'offline']).optional(),
  meeting_date: z.string().datetime().optional(),
  meeting_location: z.string().optional(),
  meeting_notes: z.string().optional(),
  meeting_duration_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  meeting_attendee_ids: z.array(z.string().uuid()).optional(),
});

const stageSchema = z.object({
  to_stage: z.enum(['meeting_scheduled', 'active', 'rescheduled', 'dropped']),
  reason: z.string().optional(),
  meeting_mode: z.enum(['online', 'offline']).optional(),
  meeting_date: z.string().datetime().optional(),
  meeting_location: z.string().optional(),
  meeting_notes: z.string().optional(),
  meeting_duration_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  meeting_attendee_ids: z.array(z.string().uuid()).optional(),
});

// Edit an account's meeting details (mode/date/location/notes/attendees) without
// a stage transition — so a scheduled meeting stays editable after the fact
// (reschedule details, fix attendees) instead of only being settable once while
// moving into `meeting_scheduled`.
const meetingSchema = z.object({
  meeting_mode: z.enum(['online', 'offline']),
  meeting_date: z.string().datetime(),
  meeting_location: z.string().optional(),
  meeting_notes: z.string().optional(),
  meeting_duration_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  meeting_attendee_ids: z.array(z.string().uuid()).optional(),
});

// Extra meetings with an active client / vendor (does not change the account stage).
const clientMeetingBase = {
  title: z.string().trim().min(1).max(200),
  mode: z.enum(['online', 'offline']).optional(),
  scheduled_at: z.string().datetime(),
  duration_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  location: z.string().trim().max(300).optional(),
  link: z.string().trim().max(500).optional(),
  notes: z.string().max(5000).optional(),
  attendee_ids: z.array(z.string().uuid()).optional(),
};
const clientMeetingCreateSchema = z.object(clientMeetingBase);
const clientMeetingUpdateSchema = z
  .object({ ...clientMeetingBase, status: z.enum(['scheduled', 'completed', 'cancelled']).optional() })
  .partial();

const classifySchema = z.object({
  type: z.enum(['client', 'vendor']),
});

const listQuerySchema = z.object({
  type: z.enum(['client', 'vendor', 'unclassified']).optional(),
  // Lead pipeline: pair with type=client to also surface not-yet-classified leads
  // (type IS NULL), which is where every account still in the `lead` stage sits.
  include_unclassified: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
  // Single stage, or a CSV of stages (e.g. `meeting_scheduled,rescheduled`).
  stage: z
    .string()
    .optional()
    .refine(
      (v) =>
        !v ||
        v
          .split(',')
          .every((s) => ['lead', 'meeting_scheduled', 'active', 'rescheduled', 'dropped'].includes(s.trim())),
      { message: 'stage must be one or more of lead, meeting_scheduled, active, rescheduled, dropped' }
    ),
  owner_id: z.string().uuid().optional(),
  origin_owner_id: z.string().uuid().optional(),
  // "stuck" = a lead/meeting/rescheduled account with no update for STUCK_THRESHOLD_DAYS
  // (mirrors the dashboard "Stuck leads" tile so its click-through is exact).
  stuck: z.enum(['stuck', 'not_stuck']).optional(),
  industry: z.string().optional(),
  // Location filter: matches the Location text, the city or the country.
  location: z.string().trim().max(100).optional(),
  /** Exact vendor specialization tag (matches `vendor_specializations` array element). */
  specialization: z.string().min(1).max(120).optional(),
  search: z.string().optional(),
  // Premium accounts only (yes) or the rest (no).
  premium: z.enum(['yes', 'no']).optional(),
  vendor_type: z.enum(['assets', 'bgv']).optional(),
  created_from: z.string().optional(),
  created_to: z.string().optional(),
  sort_by: z.enum(['name', 'created_at', 'updated_at']).default('created_at'),
  sort_order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

module.exports = {
  createSchema,
  updateSchema,
  stageSchema,
  stageOverrideSchema,
  meetingSchema,
  clientMeetingCreateSchema,
  clientMeetingUpdateSchema,
  classifySchema,
  listQuerySchema,
};
