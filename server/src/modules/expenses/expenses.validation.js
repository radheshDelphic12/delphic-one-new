const { z } = require('zod');
const { optionalDate, nullableDate } = require('../../lib/zodDate');

const CURRENCY = z.enum(['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP']);

// Category: an admin-managed Expense category (category_id) or, for older
// callers, free text (category). expense_date = when the money was spent.
const claimFields = {
  location_id: z.string().uuid(),
  category: z.string().trim().min(1).max(200).optional(),
  category_id: z.string().uuid().optional(),
  expense_date: optionalDate,
  // Optional reimbursement duration (start to end); an edit can clear either.
  duration_start: nullableDate,
  duration_end: nullableDate,
  amount: z.coerce.number().positive(),
  currency: CURRENCY.default('INR'),
  // What it was for; required when the category is "Other".
  description: z.string().trim().max(2000).nullable().optional(),
};

const durationOk = (v) => !v.duration_start || !v.duration_end || v.duration_end >= v.duration_start;
const DURATION_ERR = { message: 'End date cannot be before the start date', path: ['duration_end'] };

const isOther = (v) => !v.category_id && String(v.category || '').trim().toLowerCase() === 'other';

// An admin may file a claim for any employee (org_membership_id).
const createClaimSchema = z
  .object({ ...claimFields, org_membership_id: z.string().uuid().optional() })
  .refine((v) => v.category || v.category_id, { message: 'Pick a category', path: ['category_id'] })
  .refine((v) => !isOther(v) || Boolean(v.description), { message: 'Describe the expense when the category is Other', path: ['description'] })
  .refine(durationOk, DURATION_ERR);

// Edit a pending claim — any subset of the submitted fields, at least one.
const updateClaimSchema = z
  .object(claimFields)
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' })
  .refine(durationOk, DURATION_ERR);

// A rejection always carries a reason (the employee sees it); an approval may carry a note.
const decideClaimSchema = z
  .object({
    status: z.enum(['approved', 'rejected']),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.status !== 'rejected' || (v.reason && v.reason.length >= 3), { message: 'Give a reason for the rejection (at least 3 characters)', path: ['reason'] });

// The clearance policy: the company default days and, per expense category, its own days (null = follows the default).
const DAYS = z.coerce.number().int().min(1, 'Days must be at least 1').max(365, 'Days cannot be more than 365');
const clearancePolicySchema = z.object({
  default_days: DAYS,
  categories: z.array(z.object({ category_id: z.string().uuid(), clearance_days: z.preprocess((v) => (v === '' || v === undefined ? null : v), DAYS.nullable()) })).default([]),
});
// Finance changes the clearance date of an approved claim: days from approval, or a date.
const claimClearanceSchema = z
  .object({ days: DAYS.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31').optional() })
  .refine((v) => Boolean(v.days) !== Boolean(v.date), { message: 'Give either the days from approval or a date', path: ['days'] });

// Approving a rejected claim back: a note is optional.
const reapproveClaimSchema = z.object({ reason: z.string().trim().max(500).optional() });

// Filters (combinable): month (expense date, else the submission date for
// older claims), category, office — plus employee on the admin list.
const listMyClaimsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'reimbursed']).optional(),
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
  category_id: z.string().uuid().optional(),
  location_id: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const listClaimsQuerySchema = listMyClaimsQuerySchema.extend({
  org_membership_id: z.string().uuid().optional(),
});

// The approval queue narrowed by month, category, office and employee (the same filters as the other lists; no paging, it is one person's queue).
const listApprovalsQuerySchema = listClaimsQuerySchema.omit({ status: true, page: true, limit: true });

// Bank payout of reimbursements: one month (by expense date) and one status (approved = still to be paid out); json previews, xlsx downloads.
const claimsPayoutQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'reimbursed']).default('approved'),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  format: z.enum(['json', 'xlsx']).default('xlsx'),
});

// Processed reimbursements: claims marked reimbursed between two dates (the day the payout was recorded); json previews, xlsx downloads.
const dateDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const claimsProcessedQuerySchema = z.object({
  from: dateDay.optional(),
  to: dateDay.optional(),
  org_membership_id: z.string().uuid().optional(),
  format: z.enum(['json', 'xlsx']).default('json'),
});

const createVendorPaymentSchema =z.object({
  vendor_name: z.string().min(1).max(200),
  vendor_type: z.enum(['contractor', 'external_resource', 'third_party']),
  amount: z.coerce.number().positive(),
  currency: CURRENCY.default('INR'),
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
});

const decideVendorPaymentSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reason: z.string().max(500).optional(),
});

const listVendorPaymentsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'paid', 'rejected']).optional(),
  vendor_type: z.enum(['contractor', 'external_resource', 'third_party']).optional(),
  period_month: z.coerce.number().int().min(1).max(12).optional(),
  period_year: z.coerce.number().int().min(2000).max(2100).optional(),
});

module.exports = {
  createClaimSchema,
  updateClaimSchema,
  decideClaimSchema,
  reapproveClaimSchema,
  clearancePolicySchema,
  claimClearanceSchema,
  listMyClaimsQuerySchema,
  listClaimsQuerySchema,
  listApprovalsQuerySchema,
  claimsPayoutQuerySchema,
  claimsProcessedQuerySchema,
  createVendorPaymentSchema,
  decideVendorPaymentSchema,
  listVendorPaymentsQuerySchema,
};
