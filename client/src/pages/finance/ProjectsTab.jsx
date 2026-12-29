import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FolderPlus, Search } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { isAdminUser } from '../../lib/access.js';
import { confirmAction } from '../../lib/confirmAction.js';
import DeleteRecordButton from '../../components/DeleteRecordButton.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { PROJECT_CATEGORIES, categoryLabel } from '../../lib/projectCategories.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import FilesPanel from '../../components/FilesPanel.jsx';
import EntityHistory from '../../components/EntityHistory.jsx';
import LeadClientSelect from '../../components/LeadClientSelect.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import ProjectCostingSection from './ProjectCostingSection.jsx';
import ContractChargesSection from '../../components/finance/ContractChargesSection.jsx';
import { AddProjectModal } from '../people/ProjectCalendarPanel.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { AGREEMENT_DATE_MODES, CONTRACT_FILTERS, CONTRACT_STATES, CategoryFilter, FilterPills, matchesAgreementDates, matchesCategory, money as moneyIn, useExchangeRates, ExchangeRatesPanel } from './projectFilters.jsx';

const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];

function money(n) {
  return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function billingLabel(row) {
  if (!row.billing_type) return <span className="text-tertiary-400">Not set</span>;
  const oneTime = row.billing_type === 'one_time';
  const suffix = row.billing_type === 'hourly' ? '/hr' : oneTime ? '' : '/mo';
  return (
    <span>
      <span className="capitalize">{oneTime ? 'One time' : row.billing_type}</span>
      <span className="ml-1.5 text-xs text-tertiary-500">{row.currency} {money(row.rate)}{suffix}</span>
      {row.billing_type === 'hourly' && row.estimated_monthly_hours ? (
        <span className="block text-xs text-tertiary-500">Est. {row.estimated_monthly_hours}h/mo ≈ {row.currency} {money(row.estimated_monthly_hours * row.rate)}</span>
      ) : null}
      <InrLine row={row} suffix={suffix} />
      {row.billing_type === 'hourly' && row.contract_hours ? (
        <span className="block text-xs text-tertiary-500">
          Contract: {row.contract_hours}h/mo ({row.contract_hours_basis === 'minimum' ? 'minimum' : 'benchmark'}) ≈ {row.currency} {money(row.contract_hours * row.rate)}
        </span>
      ) : null}
    </span>
  );
}

// A foreign-currency rate in INR, from the server (same converter and rates as Project P&L).
function InrLine({ row, suffix }) {
  if (!row.billing_type || row.currency === 'INR') return null;
  if (row.exchange_rate === null) return <span className="block text-xs text-warning-700">No {row.currency} exchange rate set</span>;
  return (
    <span className="block text-xs text-tertiary-500" title={`1 ${row.currency} = ₹${row.exchange_rate}`}>
      ≈ ₹{money(row.rate_inr)}{suffix} <span className="text-tertiary-400">@ ₹{row.exchange_rate}</span>
    </span>
  );
}

// Fixed-bid projects: what has been billed (locked months) and what is left of the contract value.
function FixedBidCell({ row, field }) {
  const f = row.fixed_bid;
  if (!f) return <span className="text-xs text-tertiary-300">—</span>;
  return (
    <span className="whitespace-nowrap text-right">
      <span className={`font-medium tabular-nums ${field === 'balance' && f.balance <= 0 ? 'text-success-700' : 'text-tertiary-900'}`}>{f.currency} {money(f[field])}</span>
      {field === 'balance' && <span className="block text-xs text-tertiary-500" title="Invoices raised, locked or not">Invoiced {money(f.invoiced)} of {money(f.total)}</span>}
    </span>
  );
}

// This month's contract amount in INR — the figures the total above adds up —
// with why it differs from the full monthly contract, if it does.
function ThisMonthCell({ row }) {
  const t = row.this_month;
  if (!t || !t.billing_type) return <span className="text-xs text-tertiary-400">No rate</span>;
  if (t.note === 'fixed_bid') return <span className="text-xs text-tertiary-500" title="A fixed-bid project bills only through its invoices">Invoice-based</span>;
  const reason = t.note === 'before_agreement_start' ? 'Agreement not started'
    : t.note === 'after_agreement_end' ? 'Agreement ended'
    : t.prorated_days ? `Prorated: ${t.prorated_days} days in agreement`
    : null;
  return (
    <span className="whitespace-nowrap text-right">
      {t.amount_inr !== null
        ? <span className="font-medium tabular-nums text-tertiary-900">₹{money(t.amount_inr)}</span>
        : <span className="tabular-nums text-warning-700" title={`No ${t.currency} exchange rate — not in the total`}>{t.currency} {money(t.amount)} · no rate</span>}
      {t.billing_type === 'hourly' && t.contract_hours !== null && <span className="block text-xs text-tertiary-500">{t.contract_hours}h × {t.currency} {money(t.rate)}</span>}
      {reason && <span className="block text-xs text-tertiary-500">{reason}</span>}
    </span>
  );
}

const formatDay = (ymd) => new Date(`${ymd}T00:00:00`).toLocaleDateString();

function AgreementDates({ row }) {
  if (!row.agreement_start_date && !row.agreement_end_date) return <span className="text-tertiary-400">Not set</span>;
  return (
    <span className="whitespace-nowrap text-sm">
      {row.agreement_start_date ? formatDay(row.agreement_start_date) : '…'} – {row.agreement_end_date ? formatDay(row.agreement_end_date) : 'open'}
    </span>
  );
}

function ContractPill({ contract }) {
  const state = CONTRACT_STATES.find((s) => s.key === contract?.state);
  if (!state) return null;
  const days = contract.state === 'about_to_end' && contract.days_left !== null ? ` · ${contract.days_left}d left` : '';
  return <Pill tone={state.tone}>{state.label}{days}</Pill>;
}

function emptyForm(profile) {
  return {
    project_name: profile.project_name || '',
    face_resource: profile.face_resource || '',
    hsn_sac: profile.hsn_sac || '',
    client_account_id: profile.client_account_id || '',
    requirement_id: profile.requirement_id || '',
    service_category: profile.service_category || '',
    agreement_start_date: profile.agreement_start_date || '',
    agreement_end_date: profile.agreement_end_date || '',
    contract_status: profile.contract_status || '',
    contract_hold_periods: (profile.contract_hold_periods || []).map((p) => ({ from: p.from || '', resume: p.resume || '' })),
    benchmark_hours: profile.benchmark_hours ?? 160,
    work_start_time: profile.work_start_time || '',
    work_end_time: profile.work_end_time || '',
    overtime_billable: Boolean(profile.overtime_billable),
    public_holidays_billable: profile.public_holidays_billable === true ? 'yes' : profile.public_holidays_billable === false ? 'no' : '',
    exclude_from_capacity: Boolean(profile.exclude_from_capacity),
    overtime_multiplier: profile.overtime_multiplier ?? 1,
    estimated_monthly_hours: profile.estimated_monthly_hours ?? '',
    minimum_monthly_hours: profile.minimum_monthly_hours ?? '',
    client_billing_basis: profile.client_billing_basis || 'contract',
    billing_day_basis: profile.billing_day_basis || 'working',
    vendor_payout_basis: profile.vendor_payout_basis || 'approved_hours',
    billable_day_hours: profile.billable_day_hours ?? 8,
    billing_type: profile.billing_type || '',
    rate: profile.rate ?? '',
    currency: profile.currency || 'INR',
  };
}

// Pick the requirement a project is for: the client's requirements when a client is chosen, otherwise every requirement of the company.
// The linked one is always in the list (it may be closed or belong to another client), so it never disappears from the field.
function RequirementSelect({ value, onChange, clientAccountId, current, disabled }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let cancelled = false;
    apiClient
      .get('/requirements', { params: { limit: 100, sort_by: 'created_at', sort_order: 'desc', ...(clientAccountId ? { account_id: clientAccountId } : {}) } })
      .then(({ data }) => { if (!cancelled) setRows(data.data || []); })
      .catch(() => { if (!cancelled) setRows([]); });
    return () => { cancelled = true; };
  }, [clientAccountId]);
  const options = useMemo(() => {
    const list = rows.map((r) => ({ value: r.id, label: `${r.title}${r.account?.name && !clientAccountId ? ` · ${r.account.name}` : ''}${r.status && r.status !== 'open' ? ` (${String(r.status).replace(/_/g, ' ')})` : ''}` }));
    if (value && !list.some((o) => o.value === value) && current) list.unshift({ value, label: current.title });
    return list;
  }, [rows, value, current, clientAccountId]);
  return (
    <SearchableSelect
      ariaLabel="Requirement"
      value={value}
      onChange={(v) => onChange(v || '')}
      options={options}
      allowClear
      disabled={disabled}
      placeholder={clientAccountId ? "Link one of this client's requirements" : 'Link a requirement'}
      searchPlaceholder="Search requirements…"
    />
  );
}

/**
 * One project's profile: identity, billing terms, agreement date + attachments,
 * and — kept in its own section, not merged with the calendar — who is assigned
 * to it (Employee ↔ Project). Its calendar (Project ↔ Calendar) is set under
 * People → HR Settings → Calendars.
 */
function ProjectProfileDrawer({ project, rates = [], onClose, onSaved }) {
  const { pushError, pushInfo } = useAlerts();
  const { user, isSuperadmin } = useAuth();
  const isAdmin = isAdminUser(user);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setForm(project ? emptyForm(project) : null); }, [project]);
  if (!project || !form) return <Drawer open={false} onClose={onClose} title="" />;

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const fixedBidProject = form.service_category === 'project';
  const monthly = form.billing_type === 'monthly';
  const hourly = form.billing_type === 'hourly';
  const estimatedAmount = hourly && Number(form.estimated_monthly_hours) > 0 && form.rate !== '' ? Number(form.estimated_monthly_hours) * Number(form.rate) : null;

  async function submit(event) {
    event.preventDefault();
    const patch = {
      project_name: form.project_name.trim(),
      face_resource: form.face_resource.trim() || null,
      hsn_sac: form.hsn_sac.trim() || null,
      agreement_start_date: form.agreement_start_date || null,
      agreement_end_date: form.agreement_end_date || null,
      contract_status: form.contract_status || null,
      benchmark_hours: Number(form.benchmark_hours) || 160,
      work_start_time: form.work_start_time || null,
      work_end_time: form.work_end_time || null,
      overtime_billable: form.overtime_billable,
      public_holidays_billable: form.public_holidays_billable === 'yes' ? true : form.public_holidays_billable === 'no' ? false : null,
      exclude_from_capacity: form.exclude_from_capacity,
      overtime_multiplier: Number(form.overtime_multiplier) || 1,
      client_billing_basis: form.client_billing_basis,
      billing_day_basis: form.billing_day_basis,
      vendor_payout_basis: form.vendor_payout_basis,
      billable_day_hours: Number(form.billable_day_hours) || 8,
    };
    // Hold periods only apply to a monthly rate (an hourly project bills approved hours); rows without a start date are dropped.
    if (monthly) patch.contract_hold_periods = form.contract_hold_periods.filter((p) => p.from).map((p) => ({ from: p.from, resume: p.resume || null }));
    // The client's hour estimate only applies to hourly billing; leave it alone otherwise.
    if (hourly) patch.estimated_monthly_hours = Number(form.estimated_monthly_hours) > 0 ? Number(form.estimated_monthly_hours) : null;
    if (hourly) patch.minimum_monthly_hours = Number(form.minimum_monthly_hours) > 0 ? Number(form.minimum_monthly_hours) : null;
    // Only send the client when it changed, so a legacy free-text client isn't wiped by an unrelated edit.
    if (form.client_account_id !== (project.client_account_id || '')) patch.client_account_id = form.client_account_id || null;
    // Only send the requirement when it changed (an empty value unlinks it).
    if (form.requirement_id !== (project.requirement_id || '')) patch.requirement_id = form.requirement_id || null;
    if (form.service_category) patch.service_category = form.service_category;
    const billingChanged =
      form.billing_type && form.rate !== '' &&
      (form.billing_type !== project.billing_type || Number(form.rate) !== project.rate || form.currency !== project.currency);
    if (billingChanged) patch.billing = { rate_type: form.billing_type, rate: Number(form.rate), currency: form.currency };

    setSaving(true);
    try {
      await apiClient.patch(`/billing/projects/${project.id}`, patch);
      pushInfo('Project updated');
      onSaved();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the project'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      title={project.project_code ? `${project.project_name} · ${project.project_code}` : project.project_name}
      onClose={onClose}
      size="xl"
      tone="edit"
      footer={
        <>
          {/* soft delete: hidden everywhere, restorable from Settings > Deleted records */}
          {isSuperadmin && project.is_project && (
            <span className="mr-auto" data-testid="project-delete">
              <DeleteRecordButton entityType="project" entityId={project.id} entityLabel={project.project_name || project.name} label="Delete project" onDeleted={() => { onClose(); onSaved(); }} />
            </span>
          )}
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          {project.editable && <button type="submit" form="project-profile-form" className="btn-primary" disabled={saving || !form.project_name.trim()}>{saving ? 'Saving…' : 'Save project'}</button>}
        </>
      }
    >
      <div className="space-y-6">
        {!project.editable && (
          <div className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
            <p className="font-medium">Read-only — this is a client account from the Accounts catalogue, not a project.</p>
            <p className="mt-1 text-xs">Finance can&apos;t change catalogue accounts. To bill work for this client, add a project for it under <Link to="/people?section=hr-settings&amp;tab=calendars" className="underline">People → Calendars → Add Project</Link> and set its billing there. Its team, budget and invoices below still work.</p>
          </div>
        )}
        <form id="project-profile-form" onSubmit={submit} className="space-y-4">
          <fieldset disabled={!project.editable} className="space-y-4 disabled:opacity-70">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-tertiary-600">
              Project name
              <input required value={form.project_name} onChange={(e) => set('project_name', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              <span className="mt-1 block font-normal text-tertiary-400">
                A label only — another contract may share it. This project is <span className="font-medium text-tertiary-600">{project.project_code || 'identified by its id'}</span>, with its own resources, dates, rates, billing and P&amp;L.
              </span>
            </label>
            <label className="block text-xs font-medium text-tertiary-600">
              Resource
              <input value={form.face_resource} maxLength={200} onChange={(e) => set('face_resource', e.target.value)} placeholder="Name of the resource the invoice is billed for" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              <span className="mt-1 block font-normal text-tertiary-400">Optional text. Printed on this project&apos;s client invoice with the other details.</span>
            </label>
            <label className="block text-xs font-medium text-tertiary-600">
              HSN / SAC code
              <input value={form.hsn_sac} inputMode="numeric" maxLength={8} onChange={(e) => set('hsn_sac', e.target.value.replace(/\D/g, ''))} placeholder="998519" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" aria-label="HSN / SAC code" />
              <span className="mt-1 block font-normal text-tertiary-400">Printed on the GST invoice of this project. Blank = 998519 (manpower services).</span>
            </label>
            <div className="block text-xs font-medium text-tertiary-600">
              Client name
              <LeadClientSelect value={form.client_account_id} onChange={(v) => set('client_account_id', v)} current={project.client_account} />
              {!project.client_account_id && project.client_name && (
                <span className="mt-1 block font-normal text-tertiary-500">Saved as text: &ldquo;{project.client_name}&rdquo;. Pick the matching client to link it.</span>
              )}
            </div>
            <div className="block text-xs font-medium text-tertiary-600" data-testid="project-requirement">
              Requirement
              <div className="mt-1 font-normal">
                <RequirementSelect value={form.requirement_id} onChange={(v) => set('requirement_id', v)} clientAccountId={form.client_account_id} current={project.requirement_link} disabled={!project.editable} />
              </div>
              {form.requirement_id ? (
                <Link to={`/requirements/${form.requirement_id}`} className="mt-1 inline-block font-normal text-primary-700 hover:underline">Open this requirement</Link>
              ) : (
                <span className="mt-1 block font-normal text-tertiary-400">Optional. Link the requirement this project is for.</span>
              )}
            </div>
            <label className="block text-xs font-medium text-tertiary-600">
              Category
              <select value={form.service_category} onChange={(e) => { set('service_category', e.target.value); if (e.target.value === 'project') set('billing_type', 'one_time'); else if (form.billing_type === 'one_time') set('billing_type', ''); }} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
                <option value="">Not set</option>
                {PROJECT_CATEGORIES.map((c) => <option key={c.value} value={c.value} disabled={c.disabled}>{c.label}</option>)}
              </select>
            </label>
          </div>

          <div className="rounded-2xl border border-tertiary-100 p-4">
            <h3 className="font-heading text-sm font-semibold text-tertiary-900">Billing</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium text-tertiary-600">
                Billing type
                <select value={form.billing_type} onChange={(e) => set('billing_type', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
                  <option value="">Not set</option>
                  {!fixedBidProject && <option value="hourly">Hourly</option>}
                  {!fixedBidProject && <option value="monthly">Monthly</option>}
                  {fixedBidProject && <option value="one_time">One time (fixed bid)</option>}
                </select>
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                {fixedBidProject ? 'Total contract value' : monthly ? 'Monthly rate' : 'Hourly rate'}
                <input type="number" min="0" step="0.01" value={form.rate} onChange={(e) => set('rate', e.target.value)} disabled={!form.billing_type} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50" />
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Currency
                <select value={form.currency} onChange={(e) => set('currency', e.target.value)} disabled={!form.billing_type} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50">
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {form.billing_type && form.currency !== 'INR' && (() => {
                  const fx = rates.find((r) => r.currency === form.currency)?.rate_to_inr ?? null;
                  return (
                    <span className={`mt-0.5 block font-normal ${fx === null ? 'text-warning-700' : 'text-tertiary-400'}`}>
                      {fx === null ? `No ${form.currency} exchange rate — set it under Exchange rates (INR)` : `1 ${form.currency} = ₹${fx} (Finance exchange rate)`}
                    </span>
                  );
                })()}
              </label>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium text-tertiary-600">
                Agreement start date
                <input type="date" value={form.agreement_start_date} onChange={(e) => set('agreement_start_date', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Agreement end date
                <input type="date" min={form.agreement_start_date || undefined} value={form.agreement_end_date} onChange={(e) => set('agreement_end_date', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Work start time
                <input type="time" value={form.work_start_time} onChange={(e) => set('work_start_time', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" data-testid="work-start-time" />
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Work end time
                <input type="time" value={form.work_end_time} onChange={(e) => set('work_end_time', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" data-testid="work-end-time" />
                <span className="mt-0.5 block font-normal text-tertiary-400">For reporting and the 24-hour day schedule only. An end before the start means the day runs past midnight.</span>
              </label>
              {(monthly || hourly) && (
                <label className="block text-xs font-medium text-tertiary-600">
                  Monthly benchmark (hours)
                  <input type="number" min="1" max="744" value={form.benchmark_hours} onChange={(e) => set('benchmark_hours', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                  {hourly && <span className="mt-0.5 block font-normal text-tertiary-400">Contract hours when no minimum is set: benchmark × hourly rate per month.</span>}
                </label>
              )}
              {hourly && (
                <label className="block text-xs font-medium text-tertiary-600">
                  Estimated hours / month <span className="font-normal text-tertiary-400">(from client, optional)</span>
                  <input type="number" min="0" max="10000" step="0.5" value={form.estimated_monthly_hours} onChange={(e) => set('estimated_monthly_hours', e.target.value)} placeholder="e.g. 120" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                  <span className="mt-0.5 block font-normal text-tertiary-400">
                    {estimatedAmount !== null ? `≈ ${form.currency} ${money(estimatedAmount)} estimated revenue / month` : 'Shows estimated revenue in Billing & Sales'}
                  </span>
                </label>
              )}
              {hourly && (
                <label className="block text-xs font-medium text-tertiary-600">
                  Minimum hours / month <span className="font-normal text-tertiary-400">(committed, optional)</span>
                  <input type="number" min="0" max="10000" step="0.5" value={form.minimum_monthly_hours} onChange={(e) => set('minimum_monthly_hours', e.target.value)} placeholder="e.g. 100" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                  <span className="mt-0.5 block font-normal text-tertiary-400">The contract hours: Projects shows minimum × rate per month (else the benchmark). Project P&amp;L and invoices use actual approved hours × rate, and flag months below the minimum.</span>
                </label>
              )}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-medium text-tertiary-600">
                Contract status
                <select value={form.contract_status} onChange={(e) => set('contract_status', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
                  <option value="">Automatic (from the dates)</option>
                  <option value="on_hold">On hold</option>
                  <option value="completed">Completed</option>
                  {(form.contract_status === 'handover_completed' || (isAdmin && project.contract?.state === 'completed')) && <option value="handover_completed">Handover Completed</option>}
                </select>
              </label>
              <p className="self-end pb-2 text-xs text-tertiary-500 sm:col-span-2">
                Automatic: not started before the start date, about to end in its last 30 days, completed after the end date. An admin moves a completed project to Handover Completed.
              </p>
            </div>
            {monthly && (
              <div className="mt-3 rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-tertiary-700">
                    Hold periods <span className="font-normal text-tertiary-500">— the monthly fee is not billed for these days (prorated by days). Add one row each time the contract is put on hold.</span>
                  </p>
                  <button type="button" className="btn-secondary shrink-0 !px-2 !py-1 text-xs" onClick={() => set('contract_hold_periods', [...form.contract_hold_periods, { from: '', resume: '' }])}>Add hold</button>
                </div>
                {form.contract_hold_periods.map((p, i) => {
                  const change = (key, value) => set('contract_hold_periods', form.contract_hold_periods.map((row, j) => (j === i ? { ...row, [key]: value } : row)));
                  return (
                    <div key={i} className="mt-2 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                      <label className="block text-xs font-medium text-tertiary-600">
                        On hold from
                        <input type="date" value={p.from} onChange={(e) => change('from', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                      </label>
                      <label className="block text-xs font-medium text-tertiary-600">
                        Resumed on <span className="font-normal text-tertiary-400">(empty = still on hold)</span>
                        <input type="date" min={p.from || undefined} value={p.resume} onChange={(e) => change('resume', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                      </label>
                      <button type="button" className="btn-secondary !px-2 !py-2 text-xs" aria-label="Remove hold period" onClick={() => set('contract_hold_periods', form.contract_hold_periods.filter((_, j) => j !== i))}>Remove</button>
                    </div>
                  );
                })}
                {!form.contract_hold_periods.length && <p className="mt-2 text-xs text-tertiary-400">No hold periods.</p>}
              </div>
            )}
            <label className="mt-3 flex items-start gap-2 rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3 text-xs font-medium text-tertiary-700" data-testid="project-exclude-capacity">
              <input type="checkbox" checked={form.exclude_from_capacity} onChange={(e) => set('exclude_from_capacity', e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-tertiary-300" />
              <span>Not counted in capacity
                <span className="block font-normal text-tertiary-500">Leave this project out of the allocation counts on People &gt; Capacity &amp; Allocation &gt; Team Capacity (for example an internal or support project). Its people stay on it; billing is not affected.</span>
              </span>
            </label>
            <label className="mt-3 block rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3 text-xs font-medium text-tertiary-700" data-testid="project-holiday-billing">
              Public holidays
              <select aria-label="Public holidays billing" value={form.public_holidays_billable} onChange={(e) => set('public_holidays_billable', e.target.value)} className="mt-1 block w-full rounded-xl border bg-white px-3 py-2 text-sm sm:w-80">
                <option value="">Not set (not a working day)</option>
                <option value="yes">Billable to the client</option>
                <option value="no">Not billable to the client</option>
              </select>
              <span className="mt-1 block font-normal text-tertiary-500">
                {form.public_holidays_billable === 'yes'
                  ? (hourly ? "Each person on the project is billed a day's hours for a holiday they logged nothing on." : 'A holiday counts as a billed day of the month, with or without a timesheet.')
                  : form.public_holidays_billable === 'no'
                    ? (hourly ? 'Only logged hours are billed; a holiday adds nothing.' : "A holiday is taken off the month's rate (rate ÷ working days including holidays).")
                    : (hourly ? 'Only logged hours are billed.' : 'A monthly rate is spread over the working days, so a holiday does not change the month.')}
                {' '}Mark a project&apos;s own holidays under Time &amp; Attendance &gt; Project Timesheets.
              </span>
            </label>
            <div className="mt-3 grid gap-3 rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3 sm:grid-cols-3">
              <label className="flex items-center gap-2 text-xs font-medium text-tertiary-700 sm:col-span-2">
                <input type="checkbox" checked={form.overtime_billable} onChange={(e) => set('overtime_billable', e.target.checked)} className="h-4 w-4 rounded border-tertiary-300" />
                Client pays overtime on this contract
                <span className="font-normal text-tertiary-500">— approved overtime hours{monthly ? ' (and weekend / holiday work)' : ''} are billed; off = never billed, whatever Billing &amp; Sales shows.</span>
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Overtime rate multiplier
                <input type="number" min="1" max="5" step="0.25" value={form.overtime_multiplier} onChange={(e) => set('overtime_multiplier', e.target.value)} disabled={!form.overtime_billable} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50" />
                <span className="mt-0.5 block font-normal text-tertiary-400">× the {monthly ? 'monthly rate ÷ benchmark hours' : 'hourly rate'}</span>
              </label>
            </div>
            <div className="mt-3 grid gap-3 rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-tertiary-600">
                Client billing basis
                <select value={form.client_billing_basis} onChange={(e) => set('client_billing_basis', e.target.value)} disabled={!monthly} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50">
                  <option value="contract">Contract (full retainer)</option>
                  <option value="approved_hours">Approved hours (per day)</option>
                </select>
                <span className="mt-0.5 block font-normal text-tertiary-400">Monthly rate only. Hourly always bills approved hours.</span>
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Billing days
                <select value={form.billing_day_basis} onChange={(e) => set('billing_day_basis', e.target.value)} disabled={!monthly} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50">
                  <option value="working">Working days (Mon–Fri)</option>
                  <option value="calendar">Calendar days (every day)</option>
                </select>
                <span className="mt-0.5 block font-normal text-tertiary-400">Monthly rate only. Calendar days spread the rate over 28/30/31 days; holidays marked on this project are still left out.</span>
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Vendor payout basis
                <select value={form.vendor_payout_basis} onChange={(e) => set('vendor_payout_basis', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
                  <option value="approved_hours">Approved hours (locked days worked)</option>
                  <option value="contract">Contract (all billing days)</option>
                </select>
                <span className="mt-0.5 block font-normal text-tertiary-400">How contractors on this project are paid.</span>
              </label>
              <label className="block text-xs font-medium text-tertiary-600">
                Hours in a full day
                <input type="number" min="1" max="24" step="0.5" value={form.billable_day_hours} onChange={(e) => set('billable_day_hours', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
                <span className="mt-0.5 block font-normal text-tertiary-400">Fewer approved hours count as a part-day (client billing). A vendor resource&apos;s payout uses their own Billable hrs/day.</span>
              </label>
            </div>
            <p className="mt-3 text-xs text-tertiary-500">
              {monthly
                ? `Monthly: the rate covers a ${form.benchmark_hours || 160}-hour benchmark spread over ${form.billing_day_basis === 'calendar' ? 'every calendar day of the month (only holidays marked on this project are left out). Each of those days' : "the month's actual working days (Mon–Fri less the project calendar's holidays). Each working day"} earns its share in proportion to hours logged.`
                : 'Hourly: logged (approved, billable) hours × the hourly rate. The estimated hours are a forecast only — billing and invoices always use approved hours.'}
              {' '}Nothing is billed or invoiced before the agreement start date. Changing the type or rate adds a new rate from the agreement start date (or today if none is set) — earlier billing is never rewritten.
            </p>
          </div>
          </fieldset>
        </form>

        <div className="rounded-2xl border border-tertiary-100 p-4">
          <ContractChargesSection accountId={project.id} currency={form.currency || project.currency || 'INR'} />
        </div>

        <FilesPanel entityType="account" entityId={project.id} title="Client agreements" defaultLabel="Client Agreement" multiple />

        <div className="rounded-2xl border border-tertiary-100 p-4"><ProjectCostingSection accountId={project.id} /></div>

        <EntityHistory entityType="account" entityId={project.id} title="Project history" />
      </div>
    </Drawer>
  );
}

/**
 * Finance → Projects (was "Billing Rates"): the hub for running projects and
 * contracts — Manage Services and Projects alike — with billing terms, client
 * agreements, the project team, and invoicing.
 */
export default function ProjectsTab() {
  const { pushError } = useAlerts();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [category, setCategory] = useState('all');
  const [searchParams] = useSearchParams(); // dashboard links: ?contract=running,about_to_end  and ?project=<id> to open one
  const [contract, setContract] = useState(() => searchParams.get('contract') || 'all');
  const [search, setSearch] = useState('');
  // Agreement dates: a range matched against the projects' start date, end date, or the time they are running (see matchesAgreementDates).
  const [dateMode, setDateMode] = useState('running');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { rates, reload: reloadRates } = useExchangeRates();

  const matchesContract = (row, key) => key === 'all' || key.split(',').includes(row.contract?.state);
  // the pill counts follow the date filter, so a count always matches the rows it opens
  const dated = useMemo(() => rows.filter((row) => matchesAgreementDates(row, { mode: dateMode, from, to })), [rows, dateMode, from, to]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    // Search by project name, project ID, client name or requirement.
    const matchesSearch = (row) => !q || [row.project_name, row.project_code, row.client_name, row.requirement].some((v) => String(v || '').toLowerCase().includes(q));
    const inPeriod = (row) => matchesAgreementDates(row, { mode: dateMode, from, to });
    return rows.filter((row) => matchesCategory(row.service_category, category) && matchesContract(row, contract) && matchesSearch(row) && inPeriod(row));
  }, [rows, category, contract, search, dateMode, from, to]);

  // This month's CONTRACT billing of the filtered projects, in INR, from the
  // server: the fixed monthly fee, or contract hours (minimum, else benchmark)
  // x the hourly rate, prorated in the agreement's first / last month. The
  // total is exactly the sum of the "This month" column. Actual approved
  // hours are shown in Project P&L, not here.
  const billed = visible.filter((row) => row.this_month?.amount !== null && row.this_month?.amount !== undefined);
  const monthTotal = billed.reduce((sum, row) => sum + (row.this_month.amount_inr ?? 0), 0);
  const unconverted = [...new Set(billed.filter((row) => row.this_month.amount_inr === null).map((row) => row.this_month.currency))];
  const monthlyCount = billed.filter((row) => row.this_month.billing_type === 'monthly' && row.this_month.amount > 0).length;
  const hourlyRows = billed.filter((row) => row.this_month.billing_type === 'hourly' && row.this_month.amount > 0);
  const contractHours = hourlyRows.reduce((sum, row) => sum + (row.this_month.contract_hours || 0), 0);
  const noRate = visible.filter((row) => !row.this_month?.billing_type).length;
  const notRunning = billed.filter((row) => row.this_month.note === 'before_agreement_start' || row.this_month.note === 'after_agreement_end').length;
  const prorated = billed.filter((row) => row.this_month.prorated_days).length;
  const monthName = new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get('/billing/projects')
      .then(({ data }) => setRows(data.data || []))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load projects'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }, [pushError]);

  useEffect(() => { load(); }, [load]);
  const linked = searchParams.get('project');
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened || !linked) return;
    const row = rows.find((r) => String(r.id) === linked);
    if (row) { setSelected(row); setOpened(true); }
  }, [rows, linked, opened]);

  const { user } = useAuth();
  const isAdmin = isAdminUser(user);
  const { pushSuccess } = useAlerts();
  // the manual last step of a project: completed (automatic once it ends) -> Handover Completed, by an admin
  async function markHandover(row) {
    if (!await confirmAction(`Mark "${row.project_name}" as Handover Completed?`)) return;
    try {
      await apiClient.patch(`/billing/projects/${row.id}`, { contract_status: 'handover_completed' });
      pushSuccess(`${row.project_name}: Handover Completed`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not mark the handover'), 'Not changed');
    }
  }

  const columns = [
    { key: 'code', header: 'Project ID', render: (row) => <span className="font-mono text-xs text-tertiary-600">{row.project_code || '—'}</span> },
    { key: 'project', header: 'Project name', render: (row) => (
      <span>
        <span className="font-medium text-tertiary-900">{row.project_name}</span>
        {!row.editable && <span className="ml-2" title="A client account from the Accounts catalogue — read-only in Finance"><Pill tone="gray">Client account · read-only</Pill></span>}
      </span>
    ) },
    { key: 'client', header: 'Client name', render: (row) => row.client_name || <span className="text-tertiary-400">—</span> },
    { key: 'requirement', header: 'Requirement', render: (row) => row.requirement || '' },
    { key: 'billing', header: 'Billing type', render: billingLabel },
    { key: 'overtime', header: 'Overtime', render: (row) => (row.overtime_billable ? <Pill tone="green">Billed {row.overtime_multiplier}×</Pill> : <span className="text-xs text-tertiary-400">Not billed</span>) },
    { key: 'category', header: 'Category', render: (row) => categoryLabel(row.service_category) },
    { key: 'start', header: 'Agreement', render: (row) => <AgreementDates row={row} /> },
    { key: 'contract', header: 'Contract', render: (row) => (
      <span className="flex flex-col items-start gap-1">
        <ContractPill contract={row.contract} />
        {isAdmin && row.editable && row.contract?.state === 'completed' && <button type="button" className="btn-secondary whitespace-nowrap !px-2 !py-1 text-xs" data-testid="mark-handover" onClick={() => markHandover(row)}>Mark handover done</button>}
      </span>
    ) },
    { key: 'this_month', header: 'This month (INR)', render: (row) => <ThisMonthCell row={row} /> },
    { key: 'fixed_billed', header: 'Billed', render: (row) => <FixedBidCell row={row} field="billed" /> },
    { key: 'fixed_balance', header: 'Balance', render: (row) => <FixedBidCell row={row} field="balance" /> },
    { key: 'open', header: '', render: (row) => (
      <span className="flex items-center justify-end gap-1">
        <button type="button" className="btn-ghost text-xs" onClick={() => setSelected(row)}>Open</button>
      </span>
    ) },
  ];

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-tertiary-500">
            Running projects and contracts. <b>Add project</b> creates one (name, client, type, holiday calendar); open a project to update its billing, dates and contract status. Its calendar can also be changed under <Link to="/people?section=hr-settings&tab=calendars" className="text-primary-700 hover:underline">People → HR Settings → Calendars</Link>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search project, ID or client" aria-label="Search projects" className="w-64 max-w-full rounded-xl border py-2 pl-9 pr-3 text-sm" />
            </div>
            <select value={dateMode} onChange={(e) => setDateMode(e.target.value)} aria-label="Match the dates against" data-testid="project-date-mode" className="rounded-xl border px-2 py-1.5 text-sm">
              {AGREEMENT_DATE_MODES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs text-tertiary-600">from
              <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="Agreement dates from" data-testid="project-date-from" className="rounded-xl border px-2 py-1.5 text-sm" />
            </label>
            <label className="flex items-center gap-1 text-xs text-tertiary-600">to
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="Agreement dates to" data-testid="project-date-to" className="rounded-xl border px-2 py-1.5 text-sm" />
            </label>
            {(from || to) && <button type="button" className="btn-ghost text-xs" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</button>}
            <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setAddOpen(true)}>
              <FolderPlus className="h-4 w-4" /> Add project
            </button>
          </div>
        </div>
        {!loading && rows.length === 0 ? (
          <EmptyState title="No projects yet" description="Use Add project to create the first one, then set its billing here." />
        ) : (
          <>
            <CategoryFilter rows={dated} getCategory={(row) => row.service_category} value={category} onChange={setCategory} loading={loading} />
            <FilterPills
              label="Contract"
              options={CONTRACT_FILTERS}
              rows={dated.filter((row) => matchesCategory(row.service_category, category))}
              matches={matchesContract}
              value={contract}
              onChange={setContract}
              loading={loading}
            />
            {contract.includes(',') && (
              <p className="flex items-center gap-2 text-xs text-tertiary-600">
                Showing: {contract.split(',').map((k) => CONTRACT_FILTERS.find((o) => o.key === k)?.label || k).join(' and ')}
                <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setContract('all')}>Show all</button>
              </p>
            )}
            {!loading && (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-tertiary-100 bg-white px-4 py-2.5 text-sm">
                <span className="text-tertiary-500">Contract billing · {monthName}</span>
                <span className="font-heading text-base font-semibold tabular-nums text-tertiary-900">{moneyIn(monthTotal, 'INR')}</span>
                <span className="text-xs text-tertiary-500">
                  {monthlyCount} monthly project{monthlyCount === 1 ? '' : 's'} (fixed fee)
                  {hourlyRows.length > 0 && ` · ${hourlyRows.length} hourly: ${Math.round(contractHours * 100) / 100}h contract hours × rate`}
                  {unconverted.length > 0 && ` · ${unconverted.join(', ')} not included — set the exchange rate below`}
                </span>
                <span className="w-full text-xs text-tertiary-500">
                  Sum of the &ldquo;This month&rdquo; column — based on the contracts, not hours worked (see Project P&amp;L for actual approved hours).
                  {prorated > 0 && ` ${prorated} prorated for a partial month.`}
                  {notRunning > 0 && ` ${notRunning} not running this month (₹0).`}
                  {noRate > 0 && ` ${noRate} with no billing rate.`}
                </span>
              </div>
            )}
            <ExchangeRatesPanel rates={rates} onSaved={() => { reloadRates(); load(); }} />
            <DataTable columns={columns} rows={visible} loading={loading} emptyLabel={search.trim() ? 'No project matches your search.' : (from || to) ? 'No project matches these dates.' : 'No projects in this category.'} onRowClick={setSelected} />
          </>
        )}
      </section>

      <p className="border-t border-tertiary-100 pt-4 text-xs text-tertiary-500">
        Invoices are generated per project in <Link to="/analytics?section=sales" className="text-primary-700 hover:underline">Live Analytics → Billing &amp; sales</Link> (vendor invoices under Vendors).
      </p>

      <AddProjectModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={() => load()} />
      <ProjectProfileDrawer project={selected} rates={rates} onClose={() => setSelected(null)} onSaved={load} />
    </div>
  );
}
