import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Check, Loader2, Plus, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { runValidations, fieldErrorClass } from '../../lib/alerts/formValidation.js';
import {
  EMPTY_CONTACT,
  EMPTY_FORM,
  accountKey,
  apiErrorMessage,
  buildAccountBody,
  canCreateAccount,
  canEditAccountDetails,
  VENDOR_TYPES,
  canEditBroughtBy,
  formFromAccount,
} from './accountUtils.js';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import SkillPicker from '../../components/ui/SkillPicker.jsx';
import FormActionsBar from '../../components/ui/FormActionsBar.jsx';
import { FIELD_INPUT } from '../../components/ui/formLayout.jsx';

const INPUT_CLASS = FIELD_INPUT;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The customer's default invoice email list (optional): who is ticked in To when an invoice is emailed. Anyone can still be ticked / unticked for one email. */
function InvoiceEmailList({ form, updateField }) {
  const [draft, setDraft] = useState('');
  const list = form.invoice_email_defaults || [];
  const seen = new Set();
  const contacts = [
    { name: form.poc_name, email: form.poc_email, role: form.poc_designation || 'Main contact' },
    ...form.additional_contacts.map((c) => ({ name: c.name, email: c.email, role: c.designation || 'Contact' })),
  ]
    .map((c) => ({ ...c, email: String(c.email || '').trim().toLowerCase() }))
    .filter((c) => EMAIL.test(c.email) && !seen.has(c.email) && seen.add(c.email));
  const has = (email) => list.some((p) => p.email === email);
  const extras = list.filter((p) => !contacts.some((c) => c.email === p.email));
  const toggle = (c) => updateField('invoice_email_defaults', has(c.email) ? list.filter((p) => p.email !== c.email) : [...list, { email: c.email, name: c.name || '' }]);
  function addDraft() {
    const email = draft.trim().toLowerCase();
    if (!EMAIL.test(email) || has(email) || list.length >= 10) return;
    updateField('invoice_email_defaults', [...list, { email, name: '' }]);
    setDraft('');
  }
  return (
    <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-soft" data-testid="invoice-email-list">
      <h2 className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-2.5 font-heading text-sm font-semibold text-tertiary-800">
        Invoice email list <span className="font-normal text-tertiary-400">(optional)</span>
      </h2>
      <div className="space-y-3 p-4 text-sm">
        <p className="text-xs text-tertiary-500">The people ticked here are ticked in <b>To</b> when an invoice or a payment reminder is emailed to this customer. It is only a starting choice: whoever sends the email can tick or untick anyone for that email. Leave it empty to start with the main contact.</p>
        {contacts.length === 0 && extras.length === 0 && <p className="text-xs text-tertiary-500">Add an email to a contact above, or type an address below.</p>}
        <ul className="space-y-1">
          {contacts.map((c) => (
            <li key={c.email}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-tertiary-100 px-3 py-2 hover:bg-tertiary-50/60">
                <input type="checkbox" checked={has(c.email)} onChange={() => toggle(c)} aria-label={`Default invoice email: ${c.email}`} />
                <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{c.name || c.email}</span>{c.name && <span className="ml-2 text-xs text-tertiary-500">{c.email}</span>}</span>
                <span className="shrink-0 rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] text-tertiary-600">{c.role}</span>
              </label>
            </li>
          ))}
          {extras.map((p) => (
            <li key={p.email} className="flex items-center gap-2.5 rounded-lg border border-tertiary-100 px-3 py-2">
              <input type="checkbox" checked readOnly aria-label={`Default invoice email: ${p.email}`} />
              <span className="min-w-0 flex-1 font-medium text-tertiary-900">{p.email}</span>
              <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => updateField('invoice_email_defaults', list.filter((x) => x.email !== p.email))}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <input type="email" value={draft} placeholder="Add another address (for example accounts@client.com)" aria-label="Add a default invoice email address" className={INPUT_CLASS} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDraft(); } }} />
          <button type="button" className="btn-secondary shrink-0" onClick={addDraft}>Add</button>
        </div>
      </div>
    </section>
  );
}

function Field({ label, children, required = false }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-tertiary-600">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </span>
      {children}
    </label>
  );
}

export default function AccountFormPage({ asPanel = false, onDone, onCancel, accountId: accountIdProp }) {
  const { id: paramId } = useParams();
  const id = accountIdProp || paramId;
  const { user } = useAuth();
  const { pushError } = useAlerts();
  const navigate = useNavigate();
  const isEditing = Boolean(id);
  const [account, setAccount] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(isEditing);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [loadFailed, setLoadFailed] = useState(false);
  // The day a new owner (POC) takes over. Reports keep the previous owner for earlier days, so a change never rewrites old records.
  const istDay = (value) => new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 10);
  const [today] = useState(() => istDay(Date.now()));
  const [ownerEffective, setOwnerEffective] = useState('');
  const [ownerOptions, setOwnerOptions] = useState([]);
  // Anyone who can edit the account can also reassign its owner/POC to any active user.
  const canEditOwner = isEditing && canEditAccountDetails(account, user);
  const canEditType = isEditing && (user?.role === 'admin' || user?.role === 'bda');
  // "Brought by" is normally set once at creation — admin or BDA may correct it (not superadmin-only).
  const canEditOriginOwner = isEditing && canEditBroughtBy(user);

  useEffect(() => {
    if (!canEditOwner && !canEditOriginOwner) return;
    // /users/directory: readable by every role, includes inactive users.
    apiClient
      .get('/users/directory')
      .then(({ data }) => setOwnerOptions(data.data || []))
      .catch(() => setOwnerOptions([]));
  }, [canEditOwner, canEditOriginOwner]);

  useEffect(() => {
    if (!isEditing) return;
    setLoading(true);
    setLoadFailed(false);
    apiClient
      .get(`/accounts/${id}`)
      .then(({ data }) => {
        setAccount(data.data);
        setForm(formFromAccount(data.data));
      })
      .catch((requestError) => {
        setLoadFailed(true);
        pushError(apiErrorMessage(requestError, 'Failed to load account'), 'Something went wrong');
      })
      .finally(() => setLoading(false));
  }, [id, isEditing]);

  if (!asPanel && !isEditing && !canCreateAccount(user)) return <Navigate to="/accounts" replace />;
  if (asPanel && !isEditing && !canCreateAccount(user)) {
    return (
      <div className="rounded-lg border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
        Only BDA or admin can create accounts.
      </div>
    );
  }

  function updateField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
  }

  function updateContact(index, name, value) {
    setForm((current) => ({
      ...current,
      additional_contacts: current.additional_contacts.map((contact, contactIndex) =>
        contactIndex === index ? { ...contact, [name]: value } : contact
      ),
    }));
  }

  function addContact() {
    setForm((current) => ({ ...current, additional_contacts: [...current.additional_contacts, { ...EMPTY_CONTACT }] }));
  }

  function removeContact(index) {
    setForm((current) => ({
      ...current,
      additional_contacts: current.additional_contacts.filter((contact, contactIndex) => contactIndex !== index),
    }));
  }

  async function saveAccount(event) {
    event.preventDefault();
    const vendorRatesMismatch =
      form.type === 'vendor' && (form.vendor_rate_min === '') !== (form.vendor_rate_max === '');
    const isVendorForm = form.type === 'vendor';
    const clean = (v) => String(v || '').trim();
    // spaces and dashes in an account number are tidied (by the server too), so they are not an error
    const badFormat = (key, pattern, message, upper = false) => {
      let v = clean(form[key]);
      if (key === 'vendor_bank_account_number') v = v.replace(/[\s-]/g, '');
      if (upper) v = v.toUpperCase();
      return isVendorForm && clean(form[key]) && !pattern.test(v) ? message : null;
    };
    const validation = runValidations([
      ['vendor_rate_min', vendorRatesMismatch ? 'Enter both minimum and maximum vendor rates, or leave both blank.' : null],
      ['vendor_bank_account_number', badFormat('vendor_bank_account_number', /^[A-Za-z0-9]{5,34}$/, 'Account number: 5 to 34 letters or digits.')],
      ['vendor_bank_ifsc', badFormat('vendor_bank_ifsc', /^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC: 4 letters, a zero, then 6 letters or digits (for example HDFC0001234).', true)],
      ['vendor_bank_swift', badFormat('vendor_bank_swift', /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'SWIFT / BIC: 8 or 11 characters (for example HDFCINBB).', true)],
      ['vendor_upi_id', badFormat('vendor_upi_id', /^[A-Za-z0-9._-]{2,}@[A-Za-z0-9]{2,}$/, 'UPI ID looks like name@bank.')],
    ]);
    if (!validation.valid) {
      setFieldErrors(validation.fieldErrors);
      pushError(validation.messages.join(' '), 'Please fix the form');
      return;
    }

    setSaving(true);
    setFieldErrors({});
    try {
      const body = buildAccountBody(form, isEditing, canEditType, canEditOriginOwner);
      if (isEditing && account?.owner?.id && form.owner_id && form.owner_id !== account.owner.id) body.owner_effective_from = ownerEffective || today;
      const { data } = isEditing ? await apiClient.patch(`/accounts/${id}`, body) : await apiClient.post('/accounts', body);
      if (asPanel && onDone) onDone(data.data.id);
      else navigate(`/accounts/${data.data.id}`, { replace: true });
    } catch (requestError) {
      pushError(apiErrorMessage(requestError, `Failed to ${isEditing ? 'update' : 'create'} account`), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="text-sm text-tertiary-500">Loading account…</div>;
  if (isEditing && (!account || loadFailed)) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-tertiary-600">Account not found or could not be loaded.</p>
        {!asPanel && <Link to="/accounts" className="text-sm text-primary-700 hover:underline">Back to accounts</Link>}
      </div>
    );
  }
  if (
    !asPanel &&
    isEditing &&
    account &&
    (!canEditAccountDetails(account, user) || (account.is_locked && !canEditBroughtBy(user)))
  ) {
    return <Navigate to={`/accounts/${id}`} replace />;
  }

  const backPath = isEditing ? `/accounts/${id}` : '/accounts';

  function handleCancel() {
    if (asPanel && onCancel) onCancel();
    else navigate(backPath);
  }

  return (
    <div className={asPanel ? 'space-y-4' : 'mx-auto max-w-5xl space-y-4'}>
      {!asPanel && (
        <div className="flex items-start justify-between gap-4 border-b pb-3">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs text-tertiary-500">
              <Link to="/accounts" className="text-primary-700 hover:underline">Accounts</Link>
              <span>/</span>
              <span>{isEditing ? accountKey(id) : 'Create'}</span>
            </div>
            <h1 className="font-heading text-xl font-semibold text-tertiary-900">
              {isEditing ? `Edit ${account?.name || 'account'}` : 'Create client or vendor'}
            </h1>
          </div>
          <button type="button" className="btn-secondary" onClick={handleCancel}>
            <X className="h-4 w-4" /> Cancel
          </button>
        </div>
      )}

      <form id="account-form" onSubmit={saveAccount} className="space-y-4">
        {asPanel && (
          <FormActionsBar>
            <button type="submit" form="account-form" disabled={saving} className="btn-primary">
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isEditing ? (
                <Check className="h-4 w-4" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Create account'}
            </button>
          </FormActionsBar>
        )}
        <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-soft">
          <h2 className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-2.5 font-heading text-sm font-semibold text-tertiary-800">Company</h2>
          <div className={`grid gap-4 p-4 sm:grid-cols-2`}>
            <Field label="Account type">
              <select
                value={form.type}
                onChange={(event) => updateField('type', event.target.value)}
                disabled={isEditing && !canEditType}
                className={INPUT_CLASS}
              >
                <option value="">Undecided (lead)</option>
                <option value="client">Client</option>
                <option value="vendor">Vendor</option>
              </select>
              {canEditType && (
                <span className="mt-1 block text-xs text-tertiary-500">
                  Admin only · changing the type re-classifies the account
                </span>
              )}
            </Field>
            {canEditOwner && (
              <Field label="Owner (POC from our end)" required>
                <SearchableSelect
                  required
                  value={form.owner_id}
                  onChange={(v) => updateField('owner_id', v)}
                  placeholder="Select owner…"
                  searchPlaceholder="Search users…"
                  options={[
                    ...ownerOptions.map((u) => ({ value: u.id, label: `${u.name} · ${u.role}` })),
                    ...(account?.owner && !ownerOptions.some((u) => u.id === account.owner.id)
                      ? [{ value: account.owner.id, label: `${account.owner.name} (current)` }]
                      : []),
                  ]}
                />
                {isEditing && account?.owner?.id && form.owner_id && form.owner_id !== account.owner.id && (
                  <div className="mt-2 rounded-xl border border-primary-100 bg-primary-50/60 p-3">
                    <label className="block text-xs font-medium text-tertiary-700">
                      New owner takes over from
                      <input
                        type="date"
                        className="mt-1 block rounded-xl border border-tertiary-200 bg-white px-3 py-1.5 text-sm"
                        value={ownerEffective || today}
                        min={account.created_at ? istDay(account.created_at) : undefined}
                        max={today}
                        onChange={(e) => setOwnerEffective(e.target.value)}
                      />
                    </label>
                    <span className="mt-1 block text-xs text-tertiary-500">
                      Records and reports before this date stay with {account.owner.name}; from this date they go to the new owner.
                    </span>
                  </div>
                )}
              </Field>
            )}
            {canEditOriginOwner && (
              <Field label="Brought by (origin owner)">
                <SearchableSelect
                  value={form.origin_owner_id}
                  onChange={(v) => updateField('origin_owner_id', v)}
                  placeholder="Select origin owner…"
                  searchPlaceholder="Search users…"
                  options={[
                    ...ownerOptions.map((u) => ({ value: u.id, label: `${u.name} · ${u.role}` })),
                    ...(account?.origin_owner && !ownerOptions.some((u) => u.id === account.origin_owner.id)
                      ? [{ value: account.origin_owner.id, label: `${account.origin_owner.name} (current)` }]
                      : []),
                  ]}
                />
                <span className="mt-1 block text-xs text-tertiary-500">Admin only · normally set at creation</span>
              </Field>
            )}
            <Field label="Company name" required>
              <input required value={form.name} onChange={(event) => updateField('name', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Industry">
              <input value={form.industry} onChange={(event) => updateField('industry', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Company size">
              <select value={form.company_size} onChange={(event) => updateField('company_size', event.target.value)} className={INPUT_CLASS}>
                <option value="">Not specified</option>
                <option value="startup">Startup</option>
                <option value="small">Small</option>
                <option value="mid">Mid</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </Field>
            <Field label="Website">
              <input type="url" value={form.website} onChange={(event) => updateField('website', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Lead source">
              <input value={form.source} onChange={(event) => updateField('source', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Premium">
              <select value={form.is_premium ? 'yes' : 'no'} onChange={(event) => updateField('is_premium', event.target.value === 'yes')} className={INPUT_CLASS}>
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </select>
            </Field>
            <Field label="Location">
              <input value={form.location} onChange={(event) => updateField('location', event.target.value)} className={INPUT_CLASS} placeholder="e.g. Pune, India" />
            </Field>
            <Field label="LinkedIn URL">
              <input type="url" value={form.linkedin_url} onChange={(event) => updateField('linkedin_url', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="City">
              <input value={form.location_city} onChange={(event) => updateField('location_city', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Country">
              <input value={form.location_country} onChange={(event) => updateField('location_country', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="GST / Tax ID">
              <input value={form.gst_or_tax_id} onChange={(event) => updateField('gst_or_tax_id', event.target.value.toUpperCase())} className={INPUT_CLASS} placeholder="e.g. 27ABCDE1234F1Z5" />
            </Field>
            <Field label="Billing address (printed on invoices)">
              <textarea rows={2} maxLength={500} value={form.billing_address} onChange={(event) => updateField('billing_address', event.target.value)} className={INPUT_CLASS} />
            </Field>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-soft">
          <h2 className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-2.5 font-heading text-sm font-semibold text-tertiary-800">Primary contact</h2>
          <div className={`grid gap-4 p-4 sm:grid-cols-2`}>
            <Field label="Name">
              <input value={form.poc_name} onChange={(event) => updateField('poc_name', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Designation">
              <input value={form.poc_designation} onChange={(event) => updateField('poc_designation', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Email">
              <input type="email" value={form.poc_email} onChange={(event) => updateField('poc_email', event.target.value)} className={INPUT_CLASS} />
            </Field>
            <Field label="Phone">
              <input value={form.poc_phone} onChange={(event) => updateField('poc_phone', event.target.value)} className={INPUT_CLASS} />
            </Field>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-soft">
          <div className="flex items-center justify-between border-b bg-tertiary-50 px-4 py-2">
            <h2 className="text-sm font-semibold text-tertiary-800">Additional contacts</h2>
            <button type="button" onClick={addContact} className="text-xs font-medium text-primary-700 hover:underline">+ Add contact</button>
          </div>
          <div className="space-y-3 p-4">
            {form.additional_contacts.map((contact, index) => (
              <div key={index} className={`grid gap-3 rounded-lg border border-tertiary-200 bg-tertiary-50/60 p-3 sm:grid-cols-2`}>
                {Object.keys(EMPTY_CONTACT).map((name) => (
                  <Field key={name} label={name.replace(/_/g, ' ')}>
                    <input
                      type={name === 'email' ? 'email' : 'text'}
                      value={contact[name]}
                      onChange={(event) => updateContact(index, name, event.target.value)}
                      className={INPUT_CLASS}
                    />
                  </Field>
                ))}
                {form.additional_contacts.length > 1 && (
                  <button type="button" onClick={() => removeContact(index)} className="text-left text-xs text-red-700 hover:underline">
                    Remove contact
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {form.type === 'client' && <InvoiceEmailList form={form} updateField={updateField} />}

        {form.type ? (
        <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-soft">
          <h2 className="border-b border-tertiary-100 bg-tertiary-50/60 px-4 py-2.5 font-heading text-sm font-semibold capitalize text-tertiary-800">
            {form.type} commercial details
          </h2>
          {form.type === 'client' ? (
            <div className={`grid gap-4 p-4 sm:grid-cols-2`}>
              <Field label="Billing currency">
                <SearchableSelect
                  value={form.client_billing_currency}
                  onChange={(v) => updateField('client_billing_currency', v)}
                  options={['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'].map((currency) => ({ value: currency, label: currency }))}
                />
              </Field>
              <Field label="Payment terms">
                <input
                  value={form.client_payment_terms}
                  onChange={(event) => updateField('client_payment_terms', event.target.value)}
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Agreement URL">
                <input
                  type="url"
                  value={form.client_agreement_url}
                  onChange={(event) => updateField('client_agreement_url', event.target.value)}
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Project budget">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.budget_amount}
                  onChange={(event) => updateField('budget_amount', event.target.value)}
                  className={INPUT_CLASS}
                />
                <p className="mt-1 text-xs text-tertiary-500">Used by Finance → Billing Rates to show remaining budget as project cost accrues.</p>
              </Field>
            </div>
          ) : (
            <div className={`grid gap-4 p-4 sm:grid-cols-2`}>
              <Field label="Vendor type">
                <select value={form.vendor_type} onChange={(event) => updateField('vendor_type', event.target.value)} className={INPUT_CLASS}>
                  <option value="">Select…</option>
                  {VENDOR_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Tech stack">
                  <SkillPicker
                    value={form.vendor_specializations}
                    onChange={(list) => updateField('vendor_specializations', list)}
                    placeholder="Search a tech stack, e.g. Python, Java, .NET"
                  />
                </Field>
              </div>
              <Field label="Minimum rate">
                <input
                  type="number"
                  min="0"
                  value={form.vendor_rate_min}
                  onChange={(event) => updateField('vendor_rate_min', event.target.value)}
                  className={fieldErrorClass(fieldErrors, 'vendor_rate_min', INPUT_CLASS)}
                />
                {fieldErrors.vendor_rate_min && (
                  <p className="text-xs text-danger-600 mt-1">{fieldErrors.vendor_rate_min}</p>
                )}
              </Field>
              <Field label="Maximum rate">
                <input
                  type="number"
                  min="0"
                  value={form.vendor_rate_max}
                  onChange={(event) => updateField('vendor_rate_max', event.target.value)}
                  className={INPUT_CLASS}
                />
              </Field>
              <Field label="Rate currency">
                <SearchableSelect
                  value={form.vendor_rate_currency}
                  onChange={(v) => updateField('vendor_rate_currency', v)}
                  options={['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'].map((currency) => ({ value: currency, label: currency }))}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Payment terms">
                  <input
                    value={form.vendor_payment_terms}
                    onChange={(event) => updateField('vendor_payment_terms', event.target.value)}
                    className={INPUT_CLASS}
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Agreement URL">
                  <input
                    type="url"
                    value={form.vendor_agreement_url}
                    onChange={(event) => updateField('vendor_agreement_url', event.target.value)}
                    className={INPUT_CLASS}
                  />
                </Field>
              </div>
              <div className="sm:col-span-2 mt-2 border-t pt-4" data-testid="vendor-bank-form">
                <h3 className="text-sm font-semibold text-tertiary-900">Bank details</h3>
                <p className="mt-0.5 text-xs text-tertiary-500">Where this vendor is paid. The account number is shown masked on screen; only people who can edit this vendor can see the full number.</p>
              </div>
              <Field label="Account holder name">
                <input value={form.vendor_bank_holder} onChange={(event) => updateField('vendor_bank_holder', event.target.value)} maxLength={120} className={INPUT_CLASS} aria-label="Account holder name" />
              </Field>
              <Field label="Bank name">
                <input value={form.vendor_bank_name} onChange={(event) => updateField('vendor_bank_name', event.target.value)} maxLength={120} className={INPUT_CLASS} aria-label="Bank name" />
              </Field>
              <Field label="Account number">
                <input
                  value={form.vendor_bank_account_number}
                  onChange={(event) => updateField('vendor_bank_account_number', event.target.value)}
                  autoComplete="off"
                  maxLength={40}
                  placeholder={form.vendor_bank_account_masked ? `Saved ${form.vendor_bank_account_masked} - leave blank to keep` : ''}
                  className={fieldErrorClass(fieldErrors, 'vendor_bank_account_number', INPUT_CLASS)}
                  aria-label="Account number"
                />
                {fieldErrors.vendor_bank_account_number && <p className="mt-1 text-xs text-danger-600">{fieldErrors.vendor_bank_account_number}</p>}
                {form.vendor_bank_account_masked && (
                  <label className="mt-1 flex items-center gap-2 text-xs text-tertiary-600">
                    <input type="checkbox" checked={form.clear_bank_account_number} onChange={(event) => updateField('clear_bank_account_number', event.target.checked)} /> Remove the saved account number
                  </label>
                )}
              </Field>
              <Field label="IFSC code">
                <input value={form.vendor_bank_ifsc} onChange={(event) => updateField('vendor_bank_ifsc', event.target.value.toUpperCase())} maxLength={11} placeholder="HDFC0001234" className={fieldErrorClass(fieldErrors, 'vendor_bank_ifsc', INPUT_CLASS)} aria-label="IFSC code" />
                {fieldErrors.vendor_bank_ifsc && <p className="mt-1 text-xs text-danger-600">{fieldErrors.vendor_bank_ifsc}</p>}
              </Field>
              <Field label="Branch">
                <input value={form.vendor_bank_branch} onChange={(event) => updateField('vendor_bank_branch', event.target.value)} maxLength={120} className={INPUT_CLASS} aria-label="Branch" />
              </Field>
              <Field label="SWIFT / BIC (for foreign vendors)">
                <input value={form.vendor_bank_swift} onChange={(event) => updateField('vendor_bank_swift', event.target.value.toUpperCase())} maxLength={11} placeholder="HDFCINBB" className={fieldErrorClass(fieldErrors, 'vendor_bank_swift', INPUT_CLASS)} aria-label="SWIFT code" />
                {fieldErrors.vendor_bank_swift && <p className="mt-1 text-xs text-danger-600">{fieldErrors.vendor_bank_swift}</p>}
              </Field>
              <Field label="UPI ID">
                <input value={form.vendor_upi_id} onChange={(event) => updateField('vendor_upi_id', event.target.value)} maxLength={80} placeholder="name@bank" className={fieldErrorClass(fieldErrors, 'vendor_upi_id', INPUT_CLASS)} aria-label="UPI ID" />
                {fieldErrors.vendor_upi_id && <p className="mt-1 text-xs text-danger-600">{fieldErrors.vendor_upi_id}</p>}
              </Field>
            </div>
          )}
        </section>
        ) : null}

        {!asPanel && (
          <div className="flex justify-end gap-2 border-t pt-4">
            <button type="button" className="btn-secondary" onClick={handleCancel}>
              <X className="h-4 w-4" /> Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isEditing ? (
                <Check className="h-4 w-4" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Create account'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
