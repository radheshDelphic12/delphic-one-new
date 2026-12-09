import { userCan } from '../../lib/permissions.js';
import { allowed } from '../../lib/access.js';

export const ACCOUNT_TRANSITIONS = {
  lead: ['meeting_scheduled'],
  meeting_scheduled: ['active', 'rescheduled', 'dropped'],
  rescheduled: ['meeting_scheduled', 'dropped'],
  active: ['dropped'],
  dropped: ['active'], // reactivate (reason required)
};

// Every stage, for the superadmin override drawer (backward moves + straight to lead).
export const VENDOR_TYPES = [
  { value: 'assets', label: 'Assets' },
  { value: 'bgv', label: 'BGV' },
];
export const vendorTypeLabel = (value) => VENDOR_TYPES.find((t) => t.value === value)?.label || '';

export const ACCOUNT_ALL_STAGES = ['lead', 'meeting_scheduled', 'active', 'rescheduled', 'dropped'];

export function canOverrideStage(user) {
  return Boolean(user?.is_superadmin);
}

export function canEditBroughtBy(user) {
  return userCan(user, 'editBroughtBy');
}

export function formatAccountValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  return String(value).replace(/_/g, ' ');
}

export function accountKey(id) {
  return `ACC-${String(id || '').slice(0, 8).toUpperCase()}`;
}

export function canCreateAccount(user) {
  return allowed(user, ['accounts.create'], user?.role === 'bda' || user?.role === 'admin');
}

export function canMutateAccount(account, user) {
  if (!account || !user) return false;
  // Admin and BDA may edit any account and schedule / move meeting stages.
  return allowed(user, ['accounts.update', 'meetings.schedule', 'vendors.onboard'], user.role === 'admin' || user.role === 'bda');
}

// Saving the account's details (PATCH /accounts/:id) needs accounts.update on its own; meetings.schedule / vendors.onboard only
// cover stages and meetings, so they must not open the edit form (it would fail on Save).
export function canEditAccountDetails(account, user) {
  if (!account || !user || account.is_project) return false;
  return allowed(user, ['accounts.update'], user.role === 'admin' || user.role === 'bda');
}

export function canClassifyAccount(account, user) {
  return canMutateAccount(account, user) && account?.type == null;
}

export { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

export const EMPTY_CONTACT = { name: '', email: '', phone: '', designation: '', role_label: '' };

export const EMPTY_FORM = {
  type: '',
  name: '',
  owner_id: '',
  origin_owner_id: '',
  industry: '',
  company_size: '',
  website: '',
  location_city: '',
  location_country: '',
  gst_or_tax_id: '',
  billing_address: '',
  location: '',
  linkedin_url: '',
  poc_name: '',
  poc_email: '',
  poc_phone: '',
  poc_designation: '',
  additional_contacts: [{ ...EMPTY_CONTACT }],
  invoice_email_defaults: [], // [{ email, name }]: ticked in To when an invoice is emailed to this customer
  source: '',
  is_premium: false,
  vendor_type: '',
  vendor_specializations: [],
  vendor_rate_min: '',
  vendor_rate_max: '',
  vendor_rate_currency: 'INR',
  vendor_payment_terms: '',
  vendor_agreement_url: '',
  vendor_bank_holder: '',
  vendor_bank_name: '',
  vendor_bank_branch: '',
  vendor_bank_account_number: '', // never prefilled: the saved number is masked, a new value replaces it
  vendor_bank_account_masked: '',
  clear_bank_account_number: false,
  vendor_bank_ifsc: '',
  vendor_bank_swift: '',
  vendor_upi_id: '',
  client_billing_currency: 'INR',
  client_payment_terms: '',
  client_agreement_url: '',
  budget_amount: '',
};

function optionalEnum(value) {
  return value || undefined;
}

/** Trim tolerant of null/undefined/number field values loaded from the API. */
export function str(value) {
  return value == null ? '' : String(value).trim();
}

function sanitizeContact(contact) {
  return Object.fromEntries(
    Object.entries(contact || {}).map(([key, value]) => [key, value == null ? '' : value])
  );
}

/**
 * Shape an account API row into the edit-form state. The API returns unset optional
 * columns as null; a bare `...account` spread would clobber the '' defaults with null,
 * and buildAccountBody() would then call .trim() on null — the crash behind a generic
 * "Failed to update account" toast. Every text field is coerced back to a string here.
 */
export function formFromAccount(account) {
  const contacts = Array.isArray(account.additional_contacts) ? account.additional_contacts : [];
  const rateRange = account.vendor_rate_range || {};
  const merged = {
    ...EMPTY_FORM,
    ...account,
    type: account.type || '',
    owner_id: account.owner?.id || '',
    origin_owner_id: account.origin_owner?.id || '',
    additional_contacts: contacts.length
      ? contacts.map((contact) => ({ ...EMPTY_CONTACT, ...sanitizeContact(contact) }))
      : [{ ...EMPTY_CONTACT }],
    vendor_specializations: Array.isArray(account.vendor_specializations) ? account.vendor_specializations : [],
    invoice_email_defaults: Array.isArray(account.invoice_email_defaults) ? account.invoice_email_defaults.map((p) => ({ email: String(p.email || '').toLowerCase(), name: p.name || '' })) : [],
    // the account number arrives masked: keep it only as a hint, so the masked text is never saved back
    vendor_bank_account_masked: account.vendor_bank_account_number || '',
    vendor_bank_account_number: '',
    clear_bank_account_number: false,
    vendor_rate_min: rateRange.min ?? '',
    vendor_rate_max: rateRange.max ?? '',
    vendor_rate_currency: rateRange.currency || 'INR',
    client_billing_currency: account.client_billing_currency || 'INR',
    budget_amount: account.budget_amount != null ? String(account.budget_amount) : '',
    is_premium: Boolean(account.is_premium),
  };
  Object.keys(EMPTY_FORM).forEach((key) => {
    if (typeof EMPTY_FORM[key] === 'string' && typeof merged[key] !== 'string') {
      merged[key] = merged[key] == null ? '' : String(merged[key]);
    }
  });
  return merged;
}

/** Build the PATCH/POST body from edit-form state. Null-safe on every field. */
export function buildAccountBody(form, isEditing, canEditType, canEditOriginOwner) {
  const body = {
    name: str(form.name),
    industry: str(form.industry),
    company_size: optionalEnum(form.company_size),
    website: str(form.website),
    location_city: str(form.location_city),
    location_country: str(form.location_country),
    gst_or_tax_id: str(form.gst_or_tax_id),
    billing_address: str(form.billing_address),
    location: str(form.location),
    linkedin_url: str(form.linkedin_url),
    poc_name: str(form.poc_name),
    poc_email: str(form.poc_email),
    poc_phone: str(form.poc_phone),
    poc_designation: str(form.poc_designation),
    additional_contacts: form.additional_contacts
      .map((contact) => Object.fromEntries(Object.entries(contact).map(([key, value]) => [key, str(value)])))
      .filter((contact) => contact.name),
    invoice_email_defaults: (form.invoice_email_defaults || []).map((p) => ({ email: String(p.email || '').trim().toLowerCase(), name: str(p.name) })),
    source: str(form.source),
    is_premium: Boolean(form.is_premium),
  };

  if (form.type && (!isEditing || canEditType)) body.type = form.type;
  if (isEditing && form.owner_id) body.owner_id = form.owner_id;
  if (isEditing && canEditOriginOwner && form.origin_owner_id) body.origin_owner_id = form.origin_owner_id;

  if (form.type === 'vendor') {
    body.vendor_type = form.vendor_type || null;
    body.vendor_specializations = (Array.isArray(form.vendor_specializations) ? form.vendor_specializations : []).filter(Boolean);
    body.vendor_payment_terms = str(form.vendor_payment_terms);
    body.vendor_agreement_url = str(form.vendor_agreement_url);
    for (const key of ['vendor_bank_holder', 'vendor_bank_name', 'vendor_bank_branch', 'vendor_bank_ifsc', 'vendor_bank_swift', 'vendor_upi_id']) body[key] = str(form[key]);
    // a typed number replaces the saved one; empty keeps it, unless it is being removed on purpose
    if (str(form.vendor_bank_account_number)) body.vendor_bank_account_number = str(form.vendor_bank_account_number);
    else if (form.clear_bank_account_number) body.vendor_bank_account_number = '';
    if (form.vendor_rate_min !== '' && form.vendor_rate_max !== '') {
      body.vendor_rate_range = {
        min: Number(form.vendor_rate_min),
        max: Number(form.vendor_rate_max),
        currency: form.vendor_rate_currency,
      };
    }
  } else {
    body.client_billing_currency = form.client_billing_currency;
    body.client_payment_terms = str(form.client_payment_terms);
    body.client_agreement_url = str(form.client_agreement_url);
    body.budget_amount = form.budget_amount !== '' ? Number(form.budget_amount) : null;
  }

  return body;
}
