const { z } = require('zod');
const { requiredDate, optionalDate, nullableDate } = require('../../lib/zodDate');

const CURRENCY = z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']);

const createRateSchema = z.object({
  account_id: z.string().uuid(),
  requirement_id: z.string().uuid().optional(),
  rate_type: z.enum(['hourly', 'monthly']),
  rate: z.coerce.number().positive(),
  currency: CURRENCY.default('INR'),
  effective_from: requiredDate,
});

// A resource's own rate on a project (monthly for one person, hourly for another, same month).
const resourceRateSchema = z.object({
  account_id: z.string().uuid(),
  org_membership_id: z.string().uuid(),
  rate_type: z.enum(['hourly', 'monthly']),
  rate: z.coerce.number().positive(),
  currency: CURRENCY.default('INR'),
  effective_from: requiredDate,
});
const applyProjectRateSchema = z.object({ effective_from: requiredDate });
const resourceRateQuerySchema = z.object({
  account_id: z.string().uuid().optional(),
  org_membership_id: z.string().uuid().optional(),
});
const reasonBodySchema = z.object({ reason: z.string().trim().min(3).max(500) });

// Client billing status rules: the fraction of a working day billed for each status (0 - 1).
const fraction = z.coerce.number().min(0).max(1);
const billingRulesSchema = z.object({
  rules: z
    .object({ present: fraction, full_day: fraction, half_day: fraction, pl: fraction, npl: fraction, comp_off: fraction, first_half: fraction, second_half: fraction, absent: fraction })
    .partial()
    .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' }),
  reason: z.string().trim().max(500).optional(),
});

// Vendor invoice tracking: sent / unsent, TDS withheld, other financial adjustment.
const vendorTrackingSchema = z
  .object({
    sent: z.boolean().optional(),
    gst_amount: z.coerce.number().min(0).optional(),
    tds_amount: z.coerce.number().min(0).optional(),
    adjustment_amount: z.coerce.number().optional(),
    adjustment_note: z.string().trim().max(500).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => Object.keys(v).filter((k) => k !== 'reason').length > 0, { message: 'Nothing to change' });

const listRatesQuerySchema = z.object({
  account_id: z.string().uuid().optional(),
  requirement_id: z.string().uuid().optional(),
});

// Always a range (a single day is date_from === date_to) — capped at 31 days
// so one call can't silently churn through months of history.
const computeDailyRevenueSchema = z
  .object({
    date_from: requiredDate,
    date_to: requiredDate,
  })
  .refine((v) => v.date_to >= v.date_from, { message: 'date_to must be on or after date_from', path: ['date_to'] })
  .refine((v) => (v.date_to - v.date_from) / 86400000 <= 30, { message: 'range cannot exceed 31 days', path: ['date_to'] });

const listDailyRevenueQuerySchema = z.object({
  account_id: z.string().uuid().optional(),
  requirement_id: z.string().uuid().optional(),
  from: optionalDate,
  to: optionalDate,
});

// The company's own invoice number (editable): letters, digits, - _ / . and spaces.
const INVOICE_NUMBER = z.string().trim().max(50).regex(/^[A-Za-z0-9][A-Za-z0-9\-_/. ]*$/, 'Use letters, digits, - _ / and .').optional().or(z.literal('').transform(() => undefined));
const invoiceDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional().or(z.literal('').transform(() => undefined));

// Bill-to details of the customer / vendor as printed on the invoice; save_to_account writes them back to the account.
const billTo = z.object({
  gstin: z.string().trim().max(20).optional().or(z.literal('').transform(() => undefined)),
  address: z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined)),
}).optional();
const saveToAccount = z.boolean().optional();

const INVOICE_CURRENCY = z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']).optional().or(z.literal('').transform(() => undefined));

const BILLABLE_DAY = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD').optional());
// Days of earlier months added to this invoice: [{ from, to }], each inside one month (a query string sends "from:to,from:to").
const ARREARS_DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD');
const ARREARS = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').filter(Boolean).map((p) => { const [from, to] = p.split(':'); return { from, to }; }) : v),
  z.array(z.object({ from: ARREARS_DAY, to: ARREARS_DAY })).max(24).optional(),
);
// Benchmark hours of the billing month (overtime rate on a monthly contract = rate / benchmark); empty = keep what the month has.
const BENCHMARK_HOURS = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(1).max(744).optional());
const createInvoiceSchema = z.object({
  client_account_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  invoice_number: INVOICE_NUMBER,
  invoice_date: invoiceDate,
  notes: z.string().trim().max(1000).nullable().optional(),
  currency: INVOICE_CURRENCY,
  bill_to: billTo,
  save_to_account: saveToAccount,
  // Fixed-bid projects only: what this invoice bills (<= what is left of the contract value).
  amount: z.coerce.number().positive().max(1e12).optional(),
  // Bill only some days of the month (inside it; empty = the whole month).
  billable_from: BILLABLE_DAY,
  billable_to: BILLABLE_DAY,
  arrears: ARREARS,
  benchmark_hours: BENCHMARK_HOURS,
});

// One invoice for several contracts (projects) of the same customer, for one month.
const consolidatedInvoiceSchema = z.object({
  account_ids: z.array(z.string().uuid()).min(2).max(50),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  invoice_number: INVOICE_NUMBER,
  invoice_date: invoiceDate,
  notes: z.string().trim().max(1000).nullable().optional(),
  currency: INVOICE_CURRENCY,
  bill_to: billTo,
  save_to_account: saveToAccount,
});

// Deleting an invoice: a reason is required once it has been sent / paid.
const deleteInvoiceSchema = z.object({ reason: z.string().trim().max(500).optional() });
const cancelInvoiceSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const cancelledListQuerySchema = z.object({ period_month: z.coerce.number().int().min(1).max(12).optional(), period_year: z.coerce.number().int().min(2000).max(2100).optional() });

const updateInvoiceSchema = z.object({
  invoice_number: INVOICE_NUMBER,
  invoice_date: invoiceDate,
  notes: z.string().trim().max(1000).nullable().optional(),
  currency: INVOICE_CURRENCY,
  bill_to: billTo,
  save_to_account: saveToAccount,
  // Overrides the calculated amount (audited); `reason` is required once the invoice is sent / paid.
  amount: z.coerce.number().positive().max(1e12).optional(),
  reason: z.string().trim().max(500).optional(),
  // Free text printed under each entry of the invoice, by entry key (an empty text removes it)
  line_notes: z.record(z.string().max(200), z.string().trim().max(1000)).optional(),
  // Recalculates the invoice with these benchmark hours (kept for its project month)
  benchmark_hours: BENCHMARK_HOURS,
});

const previewInvoiceQuerySchema = z.object({
  account_id: z.string().uuid(),
  currency: INVOICE_CURRENCY,
  amount: z.coerce.number().positive().max(1e12).optional(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  billable_from: BILLABLE_DAY,
  billable_to: BILLABLE_DAY,
  arrears: ARREARS,
  benchmark_hours: BENCHMARK_HOURS,
});

// Admin tweak (+ or -) to a project's billed amount for a month; the reason is mandatory.
const billingAdjustmentSchema = z.object({
  account_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  amount: z.coerce.number().refine((n) => n !== 0, 'Enter a non-zero amount').refine((n) => Math.abs(n) <= 1e12, 'Too large'),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

const listBillingAdjustmentsQuerySchema = z.object({
  account_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
});

// A contract charge (GST, TDS, ...): percent of, or a fixed amount on, the month's final approved amount.
const contractChargeSchema = z.object({
  label: z.string().trim().min(1, 'Give the charge a name').max(60),
  mode: z.enum(['percent', 'fixed']),
  value: z.coerce.number().positive('Enter a value above zero').max(1e12),
  effect: z.enum(['add', 'deduct']),
}).refine((c) => c.mode !== 'percent' || c.value <= 100, { message: 'A percentage cannot be above 100', path: ['value'] });

const updateContractChargeSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  mode: z.enum(['percent', 'fixed']).optional(),
  value: z.coerce.number().positive().max(1e12).optional(),
  effect: z.enum(['add', 'deduct']).optional(),
}).refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });

const listInvoicesQuerySchema = z.object({
  client_account_id: z.string().uuid().optional(),
  status: z.enum(['draft', 'sent', 'paid']).optional(),
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
});

// Live Analytics → Vendors: a vendor's generated invoice for a month.
const vendorInvoicePeriodSchema = z.object({
  vendor_account_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
});
const generateVendorInvoiceSchema = vendorInvoicePeriodSchema.extend({
  invoice_number: INVOICE_NUMBER,
  invoice_date: invoiceDate,
  bill_to: billTo,
  save_to_account: saveToAccount,
  notes: z.string().trim().max(1000).nullable().optional(),
  // When the vendor has to be paid (optional); a regenerated invoice keeps the due date it already had.
  due_date: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31').nullable().optional()),
  // Optional per-project amount typed over the calculated figure (audited via details.manual_override).
  amounts: z.array(z.object({ project_id: z.string().uuid(), currency: CURRENCY, amount: z.coerce.number().positive().max(1e12) })).max(200).optional(),
});
// Live Analytics > Vendors: an admin's + / - adjustment to a vendor's month, tied to one of its projects.
const vendorAdjustmentSchema = vendorInvoicePeriodSchema.extend({
  account_id: z.string().uuid(),
  amount: z.coerce.number().refine((n) => n !== 0, { message: 'Amount cannot be zero' }).refine((n) => Math.abs(n) <= 1e12),
  reason: z.string().trim().min(3).max(500),
});
const queryDay = z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD').optional());
const listVendorInvoicesQuerySchema = z.object({
  vendor_account_id: z.string().uuid().optional(),
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
  // by the date printed on the invoice (instead of the billing month): both ends optional
  invoice_from: queryDay,
  invoice_to: queryDay,
});

const transitionInvoiceSchema = z.object({
  status: z.enum(['sent', 'paid']),
});

// A group charge belongs to a month (period_*) and, when known, the day it
// was paid (payment_date) — the period defaults to that day's month. Category
// is either an admin-managed Group Charge category (category_id) or, for
// older callers, free text (kind).
const groupChargeFields = {
  org_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
  payment_date: optionalDate,
  duration_start: nullableDate,
  duration_end: nullableDate,
  kind: z.string().trim().min(1).max(200).optional(),
  category_id: z.string().uuid().optional(),
  location_id: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).optional(),
  amount: z.coerce.number().positive(),
  currency: CURRENCY.default('INR'),
};

const durationOk = (v) => !v.duration_start || !v.duration_end || v.duration_end >= v.duration_start;
const DURATION_ERR = { message: 'End date cannot be before the start date', path: ['duration_end'] };

function withGroupChargeRules(schema) {
  return schema
    .refine(durationOk, DURATION_ERR)
    .refine((v) => v.kind || v.category_id, { message: 'Pick a category', path: ['category_id'] })
    .refine((v) => v.payment_date || (v.period_month && v.period_year), { message: 'Give the payment date or the month', path: ['payment_date'] })
    .transform((v) => ({
      ...v,
      period_month: v.period_month || v.payment_date.getUTCMonth() + 1,
      period_year: v.period_year || v.payment_date.getUTCFullYear(),
    }));
}

const createGroupChargeSchema = withGroupChargeRules(z.object(groupChargeFields));

// Finance → Group Charges "Add Group Expense": an admin records a group
// expense against their OWN company, so the org comes from the session.
const ownFields = Object.fromEntries(Object.entries(groupChargeFields).filter(([key]) => key !== 'org_id'));
const createOwnGroupChargeSchema = withGroupChargeRules(z.object(ownFields));

// Finance → Group Charges "Edit": any subset of the fields. A new payment date
// moves the charge to that day's month (see billing.service.updateGroupCharge).
const updateGroupChargeSchema = z
  .object({
    payment_date: optionalDate,
    duration_start: nullableDate,
    duration_end: nullableDate,
    category_id: z.string().uuid().optional(),
    location_id: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    amount: z.coerce.number().positive().optional(),
    currency: CURRENCY.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' })
  .refine(durationOk, DURATION_ERR);

// Filters: a month (period_month + period_year — matches the payment date
// when there is one, else the charge's month), an exact payment date, a
// payment-date range, category and office.
const listMyGroupChargesQuerySchema = z.object({
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
  date: optionalDate,
  date_from: optionalDate,
  date_to: optionalDate,
  category_id: z.string().uuid().optional(),
  location_id: z.string().uuid().optional(),
});

const listAllGroupChargesQuerySchema = z.object({
  org_id: z.string().uuid().optional(),
});

// Module C — per-project developer cost rate. Upsert semantics: posting again
// for the same (account, org_membership) updates the rate rather than erroring.
// cost_rate_per_hr is optional: an assignment is first an Employee <-> Project
// ALLOCATION (which also gates the IT timesheet's project dropdown); a pay
// rate is an extra layer. resource_type is schema-ready for contractors /
// vendor resources, but only company employees are offered for now.
const costAssignmentSchema = z.object({
  account_id: z.string().uuid(),
  org_membership_id: z.string().uuid(),
  cost_rate_per_hr: z.coerce.number().positive().optional(),
  // Share of the person's monthly cost charged to this project; null = even
  // split across their projects. resource_type follows the person's worker type.
  allocation_percent: z.coerce.number().min(0).max(100).nullable().optional(),
  // Hours a day this person can bill the client on this project (client / project timesheet cap); default 8.
  billable_hours_per_day: z.coerce.number().positive().max(24).optional(),
  // Effective-dated allocation (both inclusive; null = open). `effective_date`
  // applies a change to the allocation in force from that day on (the old
  // values stay for the days before) — see allocations.service.assign.
  start_date: optionalDate.nullable(),
  end_date: optionalDate.nullable(),
  effective_date: optionalDate,
});

// Monthly project P&L / vendor invoices.
const periodQuerySchema = z.object({
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
});

// Project P&L list filters: project type (the project's service category;
// 'none' = not set yet) and client.
const pnlListQuerySchema = periodQuerySchema.extend({
  project_type: z.enum(['all', 'managed_services', 'project', 'none']).default('all'),
  client_account_id: z.string().uuid().optional(),
});

const vendorInvoiceSchema = z.object({
  vendor_account_id: z.string().uuid(),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  invoice_number: z.string().trim().max(100).nullable().optional(),
  amount: z.coerce.number().positive().max(1e12),
  currency: CURRENCY.default('INR'),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const updateVendorInvoiceSchema = vendorInvoiceSchema
  .partial()
  .extend({ invoice_date: invoiceDate })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });

// Normal purchases (Finance > Vendor Invoices): a vendor bill that is not tied to a client project.
// An empty or null date clears it, a missing one leaves it alone (update).
const clearableDate = z.string().nullish().transform((v, ctx) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date' }); return z.NEVER; }
  return d;
});
const purchaseMoney = z.coerce.number().min(0).max(1e12);

const vendorPurchaseSchema = z.object({
  vendor_account_id: z.string().uuid(),
  bill_number: z.string().trim().min(1, "Enter the vendor bill number").max(100),
  bill_date: requiredDate,
  due_date: clearableDate,
  description: z.string().trim().max(1000).nullish(),
  category_id: z.string().uuid().nullish(),
  location_id: z.string().uuid().nullish(),
  amount: z.coerce.number().positive().max(1e12),
  currency: CURRENCY.default('INR'),
  gst_amount: purchaseMoney.default(0),
  tds_amount: purchaseMoney.default(0),
  adjustment_amount: z.coerce.number().min(-1e12).max(1e12).default(0),
  adjustment_note: z.string().trim().max(500).nullish(),
  // false = left out of Financials (no expense row); on by default
  track_in_financials: z.boolean().optional(),
});
const updateVendorPurchaseSchema = vendorPurchaseSchema
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });
const listVendorPurchasesQuerySchema = z.object({
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
  vendor_account_id: z.string().uuid().optional(),
  invoice_from: queryDay,
  invoice_to: queryDay,
});
const purchasePaySchema = z.object({
  paid_on: optionalDate,
  paid_amount: z.coerce.number().positive().max(1e12).optional(),
  payment_mode: z.string().trim().max(40).optional(),
  payment_reference: z.string().trim().max(120).optional(),
});
const purchaseCancelSchema = z.object({ reason: z.string().trim().max(500).optional() });

const listCostAssignmentsQuerySchema = z.object({
  account_id: z.string().uuid(),
  // Ended allocations are history — listed unless include_ended=false.
  include_ended: z.enum(['true', 'false']).default('true').transform((x) => x === 'true'),
});

const accountBudgetQuerySchema = z.object({
  account_id: z.string().uuid(),
});

// Finance → Projects: edit a project's profile and/or its billing terms. Only
// Manage Services and Projects are offered as a category (no Recruitment yet).
// `billing` adds a new rate version — see billing.service.updateProjectProfile.
const updateProjectProfileSchema = z
  .object({
    project_name: z.string().trim().min(1).max(200).optional(),
    // Free text: the resource who is the face of the project to the client; printed on its invoices. Empty / null clears it.
    face_resource: z.string().trim().max(200).nullable().optional().transform((v) => (v === undefined ? undefined : v || null)),
    // HSN / SAC code printed on the project's GST invoices (6 to 8 digits); empty / null clears it (the default 998519 is used).
    hsn_sac: z.string().trim().regex(/^\d{4,8}$/, 'HSN / SAC is 4 to 8 digits').nullable().optional().or(z.literal('')).transform((v) => (v === undefined ? undefined : v || null)),
    // A Lead account of this org (validated in the service); null unlinks.
    client_account_id: z.string().uuid().nullable().optional(),
    // A requirement of this org (validated in the service); null unlinks.
    requirement_id: z.string().uuid().nullable().optional(),
    service_category: z.enum(['managed_services', 'project']).optional(),
    agreement_start_date: optionalDate.nullable(),
    agreement_end_date: optionalDate.nullable(),
    // Manual override; null = follow the agreement dates.
    contract_status: z.enum(['on_hold', 'completed']).nullable().optional(),
    // Periods on hold (monthly-rate projects skip billing for them); `resume` null = still on hold.
    contract_hold_periods: z
      .array(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), resume: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().transform((v) => v || null) }))
      .max(50)
      .optional(),
    benchmark_hours: z.coerce.number().int().min(1).max(744).optional(),
    // Reporting only: HH:MM (24-hour); null clears.
    work_start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').nullable().optional(),
    work_end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').nullable().optional(),
    // Whether this client pays overtime, and at what multiple of the
    // hourly-equivalent rate. Admin-only (the route is).
    overtime_billable: z.boolean().optional(),
    // Public holidays on this project: billed (true), deducted (false), or null = just not working days.
    public_holidays_billable: z.boolean().nullable().optional(),
    overtime_multiplier: z.coerce.number().min(1).max(5).optional(),
    // Tag: not counted in Team Capacity (People > Capacity & Allocation)
    exclude_from_capacity: z.boolean().optional(),
    // Hourly projects: the client's approximate hours per month (forecast only); null clears it.
    estimated_monthly_hours: z.coerce.number().positive().max(10000).nullable().optional(),
    // Hourly projects: the client's committed minimum hours per month; null clears it.
    minimum_monthly_hours: z.coerce.number().positive().max(10000).nullable().optional(),
    // How a monthly client rate is billed (contract retainer vs approved hours per day), how contractors'
    // vendor payout is worked out for this project, and the hours that make a full day under approved_hours.
    client_billing_basis: z.enum(['contract', 'approved_hours']).optional(),
    billing_day_basis: z.enum(['working', 'calendar']).optional(),
    vendor_payout_basis: z.enum(['contract', 'approved_hours']).optional(),
    billable_day_hours: z.coerce.number().min(1).max(24).optional(),
    billing: z
      .object({
        rate_type: z.enum(['hourly', 'monthly', 'one_time']),
        rate: z.coerce.number().positive(),
        currency: CURRENCY.default('INR'),
        effective_from: optionalDate,
      })
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });

// Finance → Project P&L: INR value of one unit of each foreign currency; null clears it.
const exchangeRatesSchema = z.object({
  rates: z
    .array(z.object({ currency: z.enum(['USD', 'AED', 'SAR', 'EUR', 'GBP']), rate_to_inr: z.coerce.number().positive().max(100000).nullable() }))
    .min(1),
});

module.exports = {
  exchangeRatesSchema,
  createRateSchema,
  listRatesQuerySchema,
  computeDailyRevenueSchema,
  listDailyRevenueQuerySchema,
  deleteInvoiceSchema,
  cancelInvoiceSchema,
  cancelledListQuerySchema,
  contractChargeSchema,
  updateContractChargeSchema,
  billingAdjustmentSchema,
  vendorAdjustmentSchema,
  listBillingAdjustmentsQuerySchema,
  createInvoiceSchema,
  consolidatedInvoiceSchema,
  updateInvoiceSchema,
  previewInvoiceQuerySchema,
  listInvoicesQuerySchema,
  vendorInvoicePeriodSchema,
  generateVendorInvoiceSchema,
  listVendorInvoicesQuerySchema,
  transitionInvoiceSchema,
  createGroupChargeSchema,
  createOwnGroupChargeSchema,
  updateGroupChargeSchema,
  listMyGroupChargesQuerySchema,
  listAllGroupChargesQuerySchema,
  costAssignmentSchema,
  listCostAssignmentsQuerySchema,
  accountBudgetQuerySchema,
  updateProjectProfileSchema,
  periodQuerySchema,
  pnlListQuerySchema,
  vendorInvoiceSchema,
  updateVendorInvoiceSchema,
  vendorPurchaseSchema,
  updateVendorPurchaseSchema,
  listVendorPurchasesQuerySchema,
  purchasePaySchema,
  purchaseCancelSchema,
  resourceRateSchema,
  resourceRateQuerySchema,
  applyProjectRateSchema,
  reasonBodySchema,
  billingRulesSchema,
  vendorTrackingSchema,
};
