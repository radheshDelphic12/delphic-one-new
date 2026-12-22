const express = require('express');
const { z } = require('zod');
const { canMethod } = require('../../lib/permissions');
const { authenticate, authorize, authorizeGroupSuperadmin, authorizeSuperadmin, requireOrgMembership } = require('../../middleware/auth');
const { ok, created, fail } = require('../../utils/response');
const asyncHandler = require('../../utils/asyncHandler');
const service = require('./billing.service');
const pnlService = require('./projectPnl.service');
const invoices = require('./invoices.service');
const vendorPayout = require('./vendorPayout');
const invoicePdf = require('./invoices.pdf');
const invoiceEmail = require('./invoiceEmail.service');
const adjustments = require('./adjustments.service');
const vendorAdjustments = require('./vendorAdjustments.service');
const resourceBilling = require('./resourceBilling.service');
const vendorTracking = require('./vendorTracking.service');
const vendorPurchases = require('./vendorPurchases.service');
const charges = require('./charges.service');
const vendorCharges = require('./vendorCharges.service');
const exchangeRates = require('./exchangeRates.service');
const allocationsService = require('../allocations/allocations.service');
const { failFor: allocationsFailFor } = require('../allocations/allocations.routes');
const { WORKER_ERRORS } = require('../../lib/workerType');
const cashHooks = require('../cashPosition/cash.hooks');
const invoicePaymentsService = require('./invoicePayments.service');
const paymentsService = require('../payments/payments.service');
const {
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
  listBillingAdjustmentsQuerySchema,
  createInvoiceSchema,
  consolidatedInvoiceSchema,
  updateInvoiceSchema,
  previewInvoiceQuerySchema,
  listInvoicesQuerySchema,
  vendorInvoicePeriodSchema,
  vendorAdjustmentSchema,
  resourceRateSchema,
  applyProjectRateSchema,
  resourceRateQuerySchema,
  reasonBodySchema,
  billingRulesSchema,
  vendorTrackingSchema,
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
} = require('./billing.validation');

const vendorPayoutQuerySchema = z.object({
  period_month: z.coerce.number().int().min(1).max(12),
  period_year: z.coerce.number().int().min(2000).max(2100),
  sent_only: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  format: z.enum(['json', 'xlsx']).default('xlsx'),
});

const router = express.Router();
router.use(authenticate);

const ERRORS = {
  ...cashHooks.HOOK_ERRORS,
  ...require('../payments/payments.service').PAYMENT_ERRORS,
  account_not_found: [404, 'Account not found'],
  already_paid: [409, 'This vendor payment is already paid'],
  invoice_not_found: [404, 'That invoice was not found for this account'],
  invoice_cancelled: [409, 'That invoice is cancelled'],
  bad_email: [422, 'One of the email addresses is not valid'],
  no_recipients: [422, 'Pick at least one person to send the invoice to'],
  too_many_recipients: [422, 'An invoice can be emailed to at most ' + invoiceEmail.MAX_RECIPIENTS + ' people at once'],
  too_many_cc: [422, 'At most ' + invoiceEmail.MAX_CC + ' people can be kept in CC'],
  reminder_not_due: [409, 'A payment reminder is for an invoice that has been sent and is not fully paid yet'],
  pdf_too_large: [422, 'The invoice PDF is too large to email (over 3 MB)'],
  not_queued: [500, 'The email could not be queued. Try again'],
  too_many_invoices: [422, 'Email 10 invoices at most in one mail'],
  different_customers: [422, 'Pick invoices of one customer only: one email must not carry another customer\'s invoice'],
  attachments_too_large: [422, 'These invoices are over 3 MB together. Send fewer in one email'],
  already_cancelled: [409, 'This credit note is already cancelled'],
  cancelled_note: [409, 'A cancelled credit note cannot be edited'],
  other_financial_year: [422, 'The number belongs to its financial year. Keep the date in that year, or cancel this note and issue a new one'],
  nothing_credited: [422, 'After TDS there is nothing left to credit'],
  mixed_currencies: [422, 'This vendor has invoices in more than one currency for that month; pay it from Live Analytics > Vendor payments'],
  nothing_to_pay: [422, 'There is nothing to pay for this vendor and month'],
  not_approved: [409, 'The vendor payment must be approved first'],
  requirement_not_found: [404, 'Requirement not found for that account'],
  not_found: [404, 'Not found'],
  invoice_exists: [409, 'An invoice already exists for that client and period'],
  no_revenue_computed: [422, 'No daily revenue computed for that account/period yet — run compute first'],
  financial_locked: [423, 'This month is financially locked - reopen the financial lock (Live Analytics > Financials) before changing its invoices or payments'],
  consolidated_min: [422, 'Pick at least two contracts for a combined invoice'],
  consolidated_customer: [422, 'A combined invoice is for one customer - the selected contracts belong to different customers'],
  consolidated_already_invoiced: [409, 'One of the selected contracts already has an invoice for this month - delete it first, or leave that contract out'],
  consolidated_fixed_bid: [422, 'Fixed-bid contracts are invoiced one at a time (each invoice bills an amount against the contract value) - leave them out'],
  consolidated_currency: [422, 'The selected contracts bill in different currencies - choose one invoice currency to convert them all'],
  consolidated_currency_edit: [422, 'A combined invoice keeps the currency it was generated in - delete it and generate again to change it'],
  in_consolidated: [409, 'This contract is already part of a combined invoice for this month'],
  invoice_sent: [409, 'The invoice for this project and month has already been sent — it can no longer be changed'],
  exchange_rate_missing: [422, 'No exchange rate is set for that currency - add it under Finance exchange rates'],
  percent_too_large: [422, 'A percentage cannot be above 100'],
  reason_required: [422, 'Give a reason to change an invoice that has already been sent or paid'],
  cancel_reason_required: [422, 'Say why the invoice is cancelled (at least 3 characters)'],
  cancel_has_payments: [409, 'This invoice has payments recorded. Undo its payments first (Payments), then cancel it'],
  invoice_number_taken: [409, 'Another invoice already uses that invoice number'],
  nothing_to_invoice: [422, 'Nothing to invoice for that month — the amount is zero'],
  no_billing_rate: [422, 'This project has no billing rate for that month'],
  not_supported: [422, 'Invoicing is not enabled for this project type yet (recruitment)'],
  billing_locked: [423, "This project's billing for that month is locked - reopen it (Live Analytics > Billing & Sales) before changing its invoices"],
  fixed_bid_exceeds_balance: [422, 'That invoice is more than what is left of the fixed-bid contract value'],
  fixed_bid_exhausted: [422, 'The fixed-bid contract value has already been fully invoiced'],
  fixed_bid_currency: [422, "A fixed-bid invoice is always in the project's contract currency"],
  change_detected: [409, 'The locked month has a detected change — recalculate or dismiss it first'],
  invalid_transition: [409, 'Invalid status transition'],
  org_not_found: [404, 'Org not found'],
  membership_not_found: [404, 'Employee not found in this org'],
  category_not_found: [404, 'Group charge category not found (or deactivated)'],
  duration_invalid: [422, 'The end date cannot be before the start date'],
  location_not_found: [404, 'Office location not found'],
  charge_raised_by_group: [403, 'This charge was raised by the group — only a group superadmin can edit it'],
  client_not_lead: [422, 'Client must be one of this company\'s client accounts'],
  end_before_start: [422, 'The agreement end date cannot be before its start date'],
  hold_periods_invalid: [422, 'A hold period needs a valid start date'],
  hold_resume_before_from: [422, 'A hold period must resume after the day it starts'],
  hold_periods_overlap: [422, 'Hold periods cannot overlap - leave only the last one without a resume date'],
  project_requirement_not_found: [400, 'That requirement was not found in this company'],
  catalogue_account_read_only: [409, 'This is a client account from the Accounts catalogue, so Finance can’t edit it. Add a project for this client (People → Calendars → Add Project) and set its billing there.'],
  vendor_not_found: WORKER_ERRORS.vendor_not_found,
  vendor_line_not_found: [404, 'This vendor has no contractor work on that project for the month'],
  purchase_number_taken: [409, 'This vendor already has a purchase with that bill number'],
  purchase_cancelled: [409, 'This purchase has been cancelled'],
  purchase_paid: [409, 'This purchase is marked paid - mark it unpaid first, then cancel it'],
};

function failFor(res, error, result) {
  if (error === 'before_agreement_start') {
    return fail(res, 422, `That period ends before the client agreement starts (${result?.agreement_start}) — nothing is billed before the Agreement Start Date`);
  }
  if (error === 'after_agreement_end') {
    return fail(res, 422, `That period starts after the client agreement ended (${result?.agreement_end}) — nothing is billed after the Agreement End Date`);
  }
  if (error === 'range_overlap') {
    return fail(res, 409, `Those days are already on invoice ${result?.number || ''} (${result?.from} to ${result?.to}). Pick days that no other invoice of this project and month covers`.replace('  ', ' '));
  }
  if (error === 'bad_range') {
    return fail(res, 422, `Pick the billable days inside the month (${result?.first} to ${result?.last}), start before end`);
  }
  if (error === 'bad_arrears') {
    return fail(res, 422, 'Earlier days must be from months before the billing month, each stretch inside one month and not repeated');
  }
  if (error === 'benchmark_locked') {
    return fail(res, 409, "This month's billing is locked, so its benchmark hours cannot be changed. Unlock the billing first");
  }
  if (error === 'benchmark_not_applicable') {
    return fail(res, 422, 'Benchmark hours apply only to a monthly contract that bills overtime');
  }
  if (error === 'range_fixed_bid') {
    return fail(res, 422, 'A fixed-bid project is invoiced by amount, not by days');
  }
  if (error === 'fixed_bid_exceeds_balance') {
    return fail(res, 422, `That invoice is more than what is left of the fixed-bid contract value - at most ${result?.currency || ''} ${result?.remaining} can still be invoiced (contract value ${result?.total})`.replace('  ', ' '));
  }
  const mapped = ERRORS[error];
  return mapped ? fail(res, mapped[0], mapped[1]) : fail(res, 500, 'Unexpected error');
}

// Finance → Projects: monthly P&L (client billing - internal salary allocation
// - vendor contractor cost) and per-project vendor invoices. See
// projectPnl.service for the rules.
const adminInOrg = [requireOrgMembership, canMethod('financials', 'admin')];

// The vendor account list is a pick-list (People profile, Assets, Users: assigning a contractor's vendor), not a money screen,
// so it stays open to every admin, including a custom role that has no financials permission.
router.get(
  '/vendors',
  requireOrgMembership,
  authorize('admin'),
  asyncHandler(async (req, res) => ok(res, await pnlService.listVendors(req.user.org_id)))
);

router.get(
  '/projects-pnl',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await pnlService.listProjectsPnl(req.user.org_id, pnlListQuerySchema.parse(req.query))))
);

// INR value of each foreign currency, used to convert the P&L and project totals.
router.get(
  '/exchange-rates',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await exchangeRates.listRates(req.user.org_id)))
);

router.put(
  '/exchange-rates',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await exchangeRates.setRates(req.user.org_id, exchangeRatesSchema.parse(req.body).rates)))
);

router.get(
  '/projects/:id/pnl',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await pnlService.computeProjectPnl(req.user.org_id, req.params.id, periodQuerySchema.parse(req.query));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.pnl);
  })
);

router.get(
  '/projects/:id/vendor-invoices',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const period = periodQuerySchema.partial().parse(req.query);
    return ok(res, await pnlService.listVendorInvoices(req.user.org_id, req.params.id, period));
  })
);

router.post(
  '/projects/:id/vendor-invoices',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await pnlService.createVendorInvoice(req.user.org_id, req.user.id, req.params.id, vendorInvoiceSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.invoice);
  })
);

// Live Analytics → Vendors: generated vendor invoices (one per vendor and
// month, a row per project and currency).
router.get(
  '/vendor-invoices',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await invoices.listVendorInvoices(req.user.org_id, listVendorInvoicesQuerySchema.parse(req.query))))
);

// Vendor bank payout: the unpaid vendor invoices of a month added up per vendor with the bank details on the vendor record.
// `format=json` previews it, otherwise an Excel file downloads. Same access as the vendor invoices (finance / admin).
router.get(
  '/vendor-invoices/payout',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { format, ...query } = vendorPayoutQuerySchema.parse(req.query);
    if (format === 'json') return ok(res, await vendorPayout.payoutData(req.user.org_id, query));
    const buffer = await vendorPayout.payoutWorkbook(req.user.org_id, query);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="vendor-payout-${query.period_year}-${String(query.period_month).padStart(2, '0')}.xlsx"`);
    return res.send(Buffer.from(buffer));
  })
);

// Several vendor invoices in one PDF: [{ vendor_account_id, period_month, period_year }].
router.post(
  '/vendor-invoices/pdf',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { groups } = z.object({ groups: z.array(vendorInvoicePeriodSchema).min(1).max(100) }).parse(req.body);
    const rowGroups = [];
    for (const g of groups) {
      const rows = (await invoices.listVendorInvoices(req.user.org_id, g)).filter((r) => r.generated);
      if (rows.length) rowGroups.push(rows);
    }
    if (!rowGroups.length) return fail(res, 404, 'No generated vendor invoices found');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="vendor-invoices.pdf"', 'Cache-Control': 'private, no-store' });
    return res.send(await invoicePdf.vendorInvoicesPdf(req.user.org_id, rowGroups));
  })
);

router.get(
  '/vendor-invoices/pdf',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listVendorInvoicesQuerySchema.parse(req.query);
    if (!query.vendor_account_id || !query.period_month || !query.period_year) return fail(res, 422, 'Give the vendor, month and year of the invoice');
    const rows = (await invoices.listVendorInvoices(req.user.org_id, query)).filter((r) => r.generated);
    if (!rows.length) return fail(res, 404, 'No generated vendor invoice for that vendor and month');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${String(rows[0].invoice_number || 'vendor-invoice').replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`, 'Cache-Control': 'private, no-store' });
    return res.send(await invoicePdf.vendorInvoicePdf(req.user.org_id, rows));
  })
);

router.get(
  '/vendor-invoices/preview',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { vendor_account_id, ...period } = vendorInvoicePeriodSchema.parse(req.query);
    const result = await invoices.previewVendorInvoice(req.user.org_id, vendor_account_id, period);
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result.preview);
  })
);

router.post(
  '/vendor-invoices/generate',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = generateVendorInvoiceSchema.parse(req.body);
    const result = await invoices.generateVendorInvoice(req.user.org_id, req.user, body);
    if (result.error) return failFor(res, result.error, result);
    return created(res, result.invoices);
  })
);

router.patch(
  '/vendor-invoices/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await pnlService.updateVendorInvoice(req.user.org_id, req.params.id, updateVendorInvoiceSchema.parse(req.body), req.user.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.invoice);
  })
);

// Vendor invoice tracking (sent / unsent, TDS, financial adjustment) and the full trace behind one invoice.
router.patch(
  '/vendor-invoices/:id/tracking',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorTracking.updateTracking(req.user.org_id, req.user, req.params.id, vendorTrackingSchema.parse(req.body));
    if (result.error === 'not_found') return fail(res, 404, 'Vendor invoice not found');
    if (result.error) return failFor(res, result.error);
    return ok(res, result.invoice);
  })
);
router.get(
  '/vendor-invoices/:id/trace',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorTracking.trace(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Vendor invoice not found');
    return ok(res, result);
  })
);

// Normal purchases: a vendor bill that is not tied to a client project (office, software, equipment ...). It is booked as a company expense
// (a linked expense row) and tracked paid / unpaid here; see vendorPurchases.service.
router.get(
  '/vendor-purchases',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await vendorPurchases.list(req.user.org_id, listVendorPurchasesQuerySchema.parse(req.query))))
);
router.post(
  '/vendor-purchases',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorPurchases.create(req.user.org_id, req.user, vendorPurchaseSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.purchase);
  })
);
router.patch(
  '/vendor-purchases/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorPurchases.update(req.user.org_id, req.user, req.params.id, updateVendorPurchaseSchema.parse(req.body));
    if (result.error === 'not_found') return fail(res, 404, 'Purchase not found');
    if (result.error) return failFor(res, result.error);
    return ok(res, result.purchase);
  })
);
router.post(
  '/vendor-purchases/:id/cancel',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorPurchases.cancel(req.user.org_id, req.user, req.params.id, purchaseCancelSchema.parse(req.body || {}).reason);
    if (result.error === 'not_found') return fail(res, 404, 'Purchase not found');
    if (result.error) return failFor(res, result.error);
    return ok(res, result.purchase);
  })
);
router.post(
  '/vendor-purchases/:id/pay',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorPurchases.markPaid(req.user.org_id, req.params.id, purchasePaySchema.parse(req.body || {}));
    if (result.error === 'not_found') return fail(res, 404, 'Purchase not found');
    if (result.error) return failFor(res, result.error);
    return ok(res, result.purchase);
  })
);
router.post(
  '/vendor-purchases/:id/unpay',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorPurchases.markUnpaid(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Purchase not found');
    if (result.error) return failFor(res, result.error);
    return ok(res, result.purchase);
  })
);

// A resource's own billing rate on a project (monthly for one person, hourly for another in the same month).
router.get(
  '/resource-rates',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await resourceBilling.list(req.user.org_id, resourceRateQuerySchema.parse(req.query))))
);
router.post(
  '/resource-rates',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await resourceBilling.create(req.user.org_id, req.user, resourceRateSchema.parse(req.body));
    if (result.error === 'account_not_found') return fail(res, 404, 'Project not found');
    if (result.error === 'membership_not_found') return fail(res, 404, 'Resource not found in this company');
    return created(res, result.rate);
  })
);
router.post(
  '/projects/:id/resource-rates/apply-project-rate',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const { effective_from } = applyProjectRateSchema.parse(req.body);
    const result = await resourceBilling.applyProjectRate(req.user.org_id, req.user, req.params.id, { effective_from });
    if (result.error === 'account_not_found') return fail(res, 404, 'Project not found');
    if (result.error === 'no_project_rate') return fail(res, 422, 'The project has no billing rate in force on that date');
    return ok(res, result);
  })
);
router.delete(
  '/resource-rates/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await resourceBilling.remove(req.user.org_id, req.user, req.params.id, reasonBodySchema.parse(req.body || {}));
    if (result.error === 'not_found') return fail(res, 404, 'Rate not found');
    return ok(res, { deleted: true });
  })
);

// Client billing status rules of a project (PL / NPL / comp off / FH / SH / half day ...): separate from salary leave rules.
router.get(
  '/projects/:id/billing-rules',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await resourceBilling.getRules(req.user.org_id, req.params.id);
    if (result.error === 'not_found') return fail(res, 404, 'Project not found');
    return ok(res, result);
  })
);
router.put(
  '/projects/:id/billing-rules',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const body = billingRulesSchema.parse(req.body);
    const current = await resourceBilling.getRules(req.user.org_id, req.params.id);
    if (current.error === 'not_found') return fail(res, 404, 'Project not found');
    const result = await resourceBilling.setRules(req.user.org_id, req.user, req.params.id, { ...(current.custom || {}), ...body.rules }, { reason: body.reason });
    return ok(res, result);
  })
);

router.delete(
  '/vendor-invoices/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await pnlService.removeVendorInvoice(req.user.org_id, req.params.id, deleteInvoiceSchema.parse(req.body || {}).reason, req.user.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Finance → Projects (project profile: name, client, blank requirement, billing
// type, agreement start date). Registered first so '/projects' is not shadowed.
router.get(
  '/projects',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await service.listProjectProfiles(req.user.org_id)))
);

router.get(
  '/projects/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await service.getProjectProfile(req.user.org_id, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.profile);
  })
);

router.patch(
  '/projects/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = updateProjectProfileSchema.parse(req.body);
    const result = await service.updateProjectProfile(req.user.org_id, req.user.id, req.params.id, body);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.profile);
  })
);

router.post(
  '/rates',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = createRateSchema.parse(req.body);
    const result = await service.createRate(req.user.org_id, req.user.id, body);
    if (result.error) return failFor(res, result.error);
    return created(res, result.billingRate);
  })
);

router.get(
  '/rates',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listRatesQuerySchema.parse(req.query);
    const rows = await service.listRates(req.user.org_id, query);
    return ok(res, rows);
  })
);

router.post(
  '/daily-revenue/compute',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { date_from, date_to } = computeDailyRevenueSchema.parse(req.body);
    const result = await service.computeRevenueRange(req.user.org_id, date_from, date_to);
    return ok(res, result);
  })
);

router.get(
  '/daily-revenue',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listDailyRevenueQuerySchema.parse(req.query);
    const rows = await service.listDailyRevenue(req.user.org_id, query);
    return ok(res, rows);
  })
);

// Contract charges - GST, TDS or any other line a contract's client invoices carry (percent or fixed,
// added or deducted, on the final approved amount). Added / edited / deleted one by one, audited.
router.get(
  '/projects/:id/charges',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await charges.listCharges(req.user.org_id, req.params.id)))
);

router.post(
  '/projects/:id/charges',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await charges.createCharge(req.user.org_id, req.user, req.params.id, contractChargeSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.charge);
  })
);

router.patch(
  '/charges/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await charges.updateCharge(req.user.org_id, req.user, req.params.id, updateContractChargeSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.charge);
  })
);

router.delete(
  '/charges/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await charges.removeCharge(req.user.org_id, req.user, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Vendor charges - GST, TDS or any other line a vendor's invoices carry; set up exactly like contract charges.
router.get(
  '/vendors/:id/charges',
  ...adminInOrg,
  asyncHandler(async (req, res) => ok(res, await vendorCharges.listCharges(req.user.org_id, req.params.id)))
);

router.post(
  '/vendors/:id/charges',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorCharges.createCharge(req.user.org_id, req.user, req.params.id, contractChargeSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.charge);
  })
);

router.patch(
  '/vendor-charges/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorCharges.updateCharge(req.user.org_id, req.user, req.params.id, updateContractChargeSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return ok(res, result.charge);
  })
);

router.delete(
  '/vendor-charges/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorCharges.removeCharge(req.user.org_id, req.user, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Billing adjustments — an admin's + / - tweak to a project's month (reason required, audited).
router.get(
  '/adjustments',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const { account_id, ...period } = listBillingAdjustmentsQuerySchema.parse(req.query);
    return ok(res, await adjustments.listAdjustments(req.user.org_id, account_id, period));
  })
);

router.post(
  '/adjustments',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const { account_id, ...rest } = billingAdjustmentSchema.parse(req.body);
    const result = await adjustments.createAdjustment(req.user.org_id, req.user, account_id, rest);
    if (result.error) return failFor(res, result.error);
    return created(res, result.adjustment);
  })
);

router.delete(
  '/adjustments/:id',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await adjustments.removeAdjustment(req.user.org_id, req.user, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Vendor adjustments (Live Analytics > Vendors) - an admin's + / - tweak to what a vendor is owed for a month (reason required, audited).
router.get(
  '/vendor-adjustments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { vendor_account_id, ...period } = vendorInvoicePeriodSchema.parse(req.query);
    return ok(res, await vendorAdjustments.listAdjustments(req.user.org_id, vendor_account_id, period));
  })
);

router.post(
  '/vendor-adjustments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await vendorAdjustments.createAdjustment(req.user.org_id, req.user, vendorAdjustmentSchema.parse(req.body));
    if (result.error) return failFor(res, result.error);
    return created(res, result.adjustment);
  })
);

router.delete(
  '/vendor-adjustments/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await vendorAdjustments.removeAdjustment(req.user.org_id, req.user, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

// Client invoices — one builder (invoices.service) for every path: the
// project's contract month (its locked version when billing is locked).
router.post(
  '/invoices',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { client_account_id, ...body } = createInvoiceSchema.parse(req.body);
    const result = await invoices.generateClientInvoice(req.user.org_id, req.user, { account_id: client_account_id, ...body });
    if (result.error) return failFor(res, result.error, result);
    return created(res, result.invoice);
  })
);

router.get(
  '/invoices',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listInvoicesQuerySchema.parse(req.query);
    return ok(res, await invoices.listClientInvoices(req.user.org_id, query));
  })
);

// What an invoice for that project and month would contain (form preview).
router.get(
  '/invoices/preview',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { account_id, currency, amount, billable_from, billable_to, arrears, benchmark_hours, ...period } = previewInvoiceQuerySchema.parse(req.query);
    const result = await invoices.previewClientInvoice(req.user.org_id, account_id, period, currency, amount, { billable_from, billable_to, arrears, benchmark_hours });
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result.preview);
  })
);

// One invoice for several contracts of the same customer.
router.post(
  '/invoices/consolidated',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await invoices.generateConsolidatedInvoice(req.user.org_id, req.user, consolidatedInvoiceSchema.parse(req.body));
    if (result.error) return failFor(res, result.error, result);
    return created(res, result.invoice);
  })
);

// Several client invoices in one PDF, in the order given.
router.post(
  '/invoices/pdf',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(req.body);
    const found = [];
    for (const id of ids) {
      const result = await invoices.getClientInvoice(req.user.org_id, id);
      if (!result.error) found.push(result.invoice);
    }
    if (!found.length) return fail(res, 404, 'No invoices found');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="invoices.pdf"', 'Cache-Control': 'private, no-store' });
    return res.send(await invoicePdf.clientInvoicesPdf(req.user.org_id, found));
  })
);

router.get(
  '/invoices/:id/pdf',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoices.getClientInvoice(req.user.org_id, req.params.id);
    if (result.error) return failFor(res, result.error);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${String(result.invoice.invoice_number || 'invoice').replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf"`, 'Cache-Control': 'private, no-store' });
    return res.send(await invoicePdf.clientInvoicePdf(req.user.org_id, result.invoice));
  })
);

// Email the invoice PDF to the customer, or (mode=reminder) a payment reminder for a sent, unpaid invoice. GET: the customer's contacts, who is kept in CC,
// the exact text and earlier emails; POST: send ONE email to everyone (a draft is marked sent when asked; a reminder is logged as a follow-up).
const emailInvoiceSchema = z.object({
  mode: z.enum(['invoice', 'reminder']).default('invoice'),
  to: z.array(z.string().trim().max(200)).min(1).max(10),
  cc: z.array(z.string().trim().max(200)).max(15).optional(),
  next_followup_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(2000).optional(),
  signature: z.string().max(800).optional(), // added under 'Regards,' only when the sender ticks 'Add my signature'
  salutation: z.string().max(200).optional(), // the greeting: absent = the standard one, '' = none, text = that greeting
  cc_me: z.boolean().optional(),
  mark_sent: z.boolean().optional(),
  save_default: z.boolean().optional(), // keep the To list as this customer's default invoice email list
});

router.get(
  '/invoices/:id/email',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoiceEmail.preview(req.user.org_id, req.user, req.params.id, req.query.mode === 'reminder' ? 'reminder' : 'invoice');
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

router.post(
  '/invoices/:id/email',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoiceEmail.send(req.user.org_id, req.user, req.params.id, emailInvoiceSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result);
  })
);

// Several invoices of one customer in one email: separate PDFs or one combined PDF.
const batchIds = z.array(z.string().uuid()).min(1).max(10);
const emailManySchema = emailInvoiceSchema.omit({ mode: true, next_followup_date: true, cc_me: true }).extend({ ids: batchIds, format: z.enum(['separate', 'single']).default('separate') });
router.get(
  '/invoices-email',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoiceEmail.previewMany(req.user.org_id, req.user, batchIds.parse(String(req.query.ids || '').split(',').filter(Boolean)));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result);
  })
);
router.post(
  '/invoices-email',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoiceEmail.sendMany(req.user.org_id, req.user, emailManySchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result);
  })
);

// Cancelled invoices (which invoice, month and contracts, who cancelled it and why). Before the /:id routes so "cancelled" is not read as an id.
router.get(
  '/invoices-cancelled',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => ok(res, await invoices.listCancelledInvoices(req.user.org_id, cancelledListQuerySchema.parse(req.query))))
);

router.post(
  '/invoices/:id/cancel',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoices.cancelClientInvoice(req.user.org_id, req.user, req.params.id, cancelInvoiceSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, { cancelled: true });
  })
);

router.get(
  '/invoices/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoices.getClientInvoice(req.user.org_id, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.invoice);
  })
);

router.patch(
  '/invoices/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoices.updateClientInvoice(req.user.org_id, req.user, req.params.id, updateInvoiceSchema.parse(req.body));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, result.invoice);
  })
);

router.delete(
  '/invoices/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoices.deleteClientInvoice(req.user.org_id, req.user, req.params.id, deleteInvoiceSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error, result);
    return ok(res, { deleted: true });
  })
);

// Part payments on a client invoice. Recording is for Finance; undoing one is for the group admin only (with a reason).
router.get(
  '/invoices/:id/payments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoicePaymentsService.list(req.user.org_id, req.params.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.payments);
  })
);

router.post(
  '/invoices/:id/payments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await invoicePaymentsService.record(req.user.org_id, req.user, req.params.id, paymentsService.paymentInputSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error);
    return created(res, result);
  })
);

router.patch(
  '/invoices/:id/payments/:paymentId',
  authorizeGroupSuperadmin,
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const input = paymentsService.paymentInputSchema.extend({ reason: z.string().trim().max(500).optional() }).parse(req.body || {});
    const result = await invoicePaymentsService.edit(req.user.org_id, req.user, req.params.id, req.params.paymentId, input);
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

router.delete(
  '/invoices/:id/payments/:paymentId',
  authorizeGroupSuperadmin,
  requireOrgMembership,
  asyncHandler(async (req, res) => {
    const { reason } = paymentsService.undoSchema.parse(req.body || {});
    const result = await invoicePaymentsService.undo(req.user.org_id, req.user, req.params.id, req.params.paymentId, reason);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.invoice);
  })
);

// Payment collection: due date, next follow-up date, and the log of every chase of an unpaid invoice.
const followupsService = require('./invoiceFollowups.service');
const COLLECTION_ERRORS = { not_found: [404, 'Invoice not found'], nothing_to_change: [422, 'Nothing to change'], cancelled: [409, 'A cancelled invoice cannot be changed'] };
const collectionFail = (res, error) => { const [status, message] = COLLECTION_ERRORS[error] || [400, 'Bad request']; return fail(res, status, message); };
router.patch(
  '/invoices/:id/collection',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await followupsService.setTerms('client_invoice', { orgId: req.user.org_id }, req.params.id, followupsService.termsSchema.parse(req.body || {}));
    return result.error ? collectionFail(res, result.error) : ok(res, result.terms);
  })
);
router.get(
  '/invoices/:id/followups',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await followupsService.list('client_invoice', { orgId: req.user.org_id }, req.params.id);
    return result.error ? collectionFail(res, result.error) : ok(res, result);
  })
);
router.post(
  '/invoices/:id/followups',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await followupsService.add('client_invoice', { orgId: req.user.org_id }, req.user, req.params.id, followupsService.followupSchema.parse(req.body || {}));
    return result.error ? collectionFail(res, result.error) : created(res, result.followup);
  })
);

// Client and vendor payments side by side for a month (contractors only): did the client pay, did we pay the vendor, and both due dates.
const paymentTracker = require('./paymentTracker.service');
router.get(
  '/payment-tracker',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const r = await paymentTracker.paymentTracker(req.user.org_id, paymentTracker.querySchema.parse(req.query));
    return r.error ? fail(res, 422, 'Choose an end month on or after the start month, at most 24 months') : ok(res, r);
  })
);

// One vendor resource marked paid (or not) for a month, on its own.
const trackerError = (res, code) => {
  const map = { not_a_vendor_resource: [404, 'That person is not a vendor resource of this company'], project_not_found: [404, 'Project not found'], not_marked: [404, 'This resource was not marked paid'] };
  const [status, message] = map[code] || [400, 'Bad request'];
  return fail(res, status, message);
};
router.put(
  '/payment-tracker/resource-payment',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const r = await paymentTracker.markResourcePaid(req.user.org_id, req.user, paymentTracker.markSchema.parse(req.body || {}));
    return r.error ? trackerError(res, r.error) : ok(res, r.payment);
  })
);
router.delete(
  '/payment-tracker/resource-payment',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const r = await paymentTracker.unmarkResourcePaid(req.user.org_id, paymentTracker.unmarkSchema.parse(req.query));
    return r.error ? trackerError(res, r.error) : ok(res, { unmarked: true });
  })
);

// Record the payment of a vendor invoice from Finance > Vendor Invoices (the month's vendor payment, which covers all of the vendor's
// invoices of that month): GET what it would pay, POST to pay it through the payment popup.
const vendorInvoicePay = require('./vendorInvoicePay.service');
router.get(
  '/vendor-invoices/:id/payment',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const p = await vendorInvoicePay.paymentPreview(req.user.org_id, req.params.id);
    if (p.error) return failFor(res, p.error);
    return ok(res, { amount: p.amount, paid_amount: p.paid_amount, pending_amount: p.pending_amount, currency: p.currency, vendor_name: p.vendor_name, status: p.payment?.status || null, invoices: p.invoices });
  })
);
router.post(
  '/vendor-invoices/:id/payment',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await vendorInvoicePay.recordPayment(req.user.org_id, req.user, req.params.id, paymentsService.paymentInputSchema.parse(req.body || {}));
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

// Credit notes: a numbered credit of an amount to a client or from a vendor, optionally against one invoice.
const creditNotes = require('./creditNotes.service');
router.get('/credit-notes', ...adminInOrg, asyncHandler(async (req, res) => ok(res, await creditNotes.list(req.user.org_id, creditNotes.listSchema.parse(req.query)))));
router.post('/credit-notes', ...adminInOrg, asyncHandler(async (req, res) => {
  const r = await creditNotes.create(req.user.org_id, req.user, creditNotes.createSchema.parse(req.body || {}));
  if (r.error === 'more_than_open') return fail(res, 422, `The credit note is more than what is still open on the invoice (${r.currency} ${r.open})`);
  return r.error ? failFor(res, r.error) : created(res, r.note);
}));
router.put('/credit-notes/:id', ...adminInOrg, asyncHandler(async (req, res) => {
  const r = await creditNotes.update(req.user.org_id, req.user, req.params.id, creditNotes.updateSchema.parse(req.body || {}));
  if (r.error === 'more_than_open') return fail(res, 422, `The credit note is more than what is still open on the invoice (${r.currency} ${r.open})`);
  return r.error ? failFor(res, r.error) : ok(res, r.note);
}));
router.post('/credit-notes/:id/cancel', ...adminInOrg, asyncHandler(async (req, res) => {
  const r = await creditNotes.cancel(req.user.org_id, req.user, req.params.id, creditNotes.cancelSchema.parse(req.body || {}).reason);
  return r.error ? failFor(res, r.error) : ok(res, r.note);
}));
router.get('/credit-notes/:id/pdf', ...adminInOrg, asyncHandler(async (req, res) => {
  const r = await creditNotes.pdf(req.user.org_id, req.params.id);
  if (r.error) return failFor(res, r.error);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  return res.send(r.buffer);
}));

// The same collection routes for a vendor invoice: due date, next follow-up date, follow-up log.
router.patch(
  '/vendor-invoices/:id/collection',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await followupsService.setTerms('vendor_invoice', { orgId: req.user.org_id }, req.params.id, followupsService.termsSchema.parse(req.body || {}));
    return result.error ? collectionFail(res, result.error) : ok(res, result.terms);
  })
);
router.get(
  '/vendor-invoices/:id/followups',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await followupsService.list('vendor_invoice', { orgId: req.user.org_id }, req.params.id);
    return result.error ? collectionFail(res, result.error) : ok(res, result);
  })
);
router.post(
  '/vendor-invoices/:id/followups',
  ...adminInOrg,
  asyncHandler(async (req, res) => {
    const result = await followupsService.add('vendor_invoice', { orgId: req.user.org_id }, req.user, req.params.id, followupsService.followupSchema.parse(req.body || {}));
    return result.error ? collectionFail(res, result.error) : created(res, result.followup);
  })
);

router.post(
  '/invoices/:id/status',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { status } = transitionInvoiceSchema.parse(req.body);
    const walletPayment = cashHooks.walletPaymentSchema.optional().parse(req.body?.wallet_payment);
    const result = await service.transitionInvoice(req.user.org_id, req.params.id, status, { user: req.user, walletPayment });
    if (result.error) return failFor(res, result.error);
    return ok(res, result.invoice);
  })
);

router.post(
  '/group-charges',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const body = createGroupChargeSchema.parse(req.body);
    const result = await service.createGroupCharge(req.user.id, body);
    if (result.error) return failFor(res, result.error);
    return created(res, result.charge);
  })
);

// Finance → Group Charges "Add Group Expense" — admin of the current company,
// charged to that company. Raising against ANOTHER company stays group-superadmin only (above).
router.post(
  '/group-charges/mine',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = createOwnGroupChargeSchema.parse(req.body);
    const result = await service.createGroupCharge(req.user.id, { ...body, org_id: req.user.org_id });
    if (result.error) return failFor(res, result.error);
    return created(res, result.charge);
  })
);

// Finance → Group Charges "Edit" — admin of the current company, on that company's charges.
router.patch(
  '/group-charges/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = updateGroupChargeSchema.parse(req.body);
    const result = await service.updateGroupCharge(req.user.org_id, req.user.id, req.params.id, body);
    if (result.error) return failFor(res, result.error);
    return ok(res, result.charge);
  })
);

// Finance → Group Charges "Delete" — superadmin only, on the current company's charges.
router.delete(
  '/group-charges/:id',
  requireOrgMembership,
  authorizeSuperadmin,
  asyncHandler(async (req, res) => {
    const result = await service.deleteGroupCharge(req.user.org_id, req.params.id, req.user.id);
    if (result.error) return failFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

router.get(
  '/group-charges',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const query = listMyGroupChargesQuerySchema.parse(req.query);
    const rows = await service.listMyGroupCharges(req.user.org_id, query);
    return ok(res, rows);
  })
);

router.get(
  '/group-charges/all',
  authorizeGroupSuperadmin,
  asyncHandler(async (req, res) => {
    const query = listAllGroupChargesQuerySchema.parse(req.query);
    const rows = await service.listAllGroupCharges(query);
    return ok(res, rows);
  })
);

// --- Module C: project costing (developer cost rate + live budget summary). ---

// Project team allocations — effective-dated spans (see allocations.service).
// POST creates one, or changes the one in force (from `effective_date` when
// given, else as a correction); DELETE removes one entered by mistake — to
// take someone OFF a project, end it (POST /allocations/:id/end) so history stays.
router.post(
  '/cost-assignments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const body = costAssignmentSchema.parse(req.body);
    const result = await allocationsService.assign(req.user.org_id, req.user.id, body);
    if (result.error) return allocationsFailFor(res, result.error);
    return created(res, result.assignment);
  })
);

router.delete(
  '/cost-assignments/:id',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await allocationsService.deleteAllocation(req.user.org_id, req.user.id, req.params.id);
    if (result.error) return allocationsFailFor(res, result.error);
    return ok(res, { deleted: true });
  })
);

router.get(
  '/cost-assignments',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { account_id, include_ended } = listCostAssignmentsQuerySchema.parse(req.query);
    return ok(res, await allocationsService.listForProject(req.user.org_id, account_id, { include_ended }));
  })
);

router.get(
  '/budget-summary',
  requireOrgMembership,
  canMethod('financials', 'admin'),
  asyncHandler(async (req, res) => {
    const { account_id } = accountBudgetQuerySchema.parse(req.query);
    const result = await service.getAccountBudgetSummary(req.user.org_id, account_id);
    if (result.error) return failFor(res, result.error);
    return ok(res, result);
  })
);

module.exports = router;
