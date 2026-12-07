import { useEffect, useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import usePaymentDialog, { isPaymentCancelled } from '../../components/payments/usePaymentDialog.jsx';
import InvoicePaymentsModal from '../../components/payments/InvoicePaymentsModal.jsx';
import UndoReasonModal from '../../components/payments/UndoReasonModal.jsx';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useProjectOptions } from '../../lib/lookups.js';
import Badge from '../../components/ui/Badge.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import PeriodPicker, { periodLabel } from '../../components/finance/PeriodPicker.jsx';
import { amountText, billingCalculationLines, dateText } from '../../components/finance/financePrint.js';
import { downloadFile, downloadFilePost } from '../../lib/downloadFile.js';
import { promptAction } from '../../lib/confirmAction.js';

const today = () => new Date().toISOString().slice(0, 10);
const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];
const shortDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', timeZone: 'UTC' });
const dayRange = (r) => (r.from === r.to ? shortDay(r.from) : `${shortDay(r.from)} – ${shortDay(r.to)}`);
const monthEdges = (p) => ({ from: `${p.period_year}-${String(p.period_month).padStart(2, '0')}-01`, to: new Date(Date.UTC(p.period_year, p.period_month, 0)).toISOString().slice(0, 10) });

/** Bill-to details printed on an invoice: GST number + billing address of the customer / vendor, editable and optionally saved back to the account. */
export function BillToFields({ value, onChange, partyLabel = 'customer' }) {
  const v = value || { gstin: '', address: '', save: true };
  const set = (patch) => onChange({ ...v, ...patch });
  return (
    <fieldset className="space-y-2 rounded-xl border border-tertiary-100 p-3 sm:col-span-2">
      <legend className="px-1 text-xs font-semibold text-tertiary-700">Bill to · {v.name || partyLabel}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-tertiary-600">
          GST number
          <input maxLength={20} value={v.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} placeholder="e.g. 27ABCDE1234F1Z5" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">
          Billing address
          <textarea rows={2} maxLength={500} value={v.address} onChange={(e) => set({ address: e.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
        </label>
      </div>
      <label className="flex items-center gap-2 text-xs text-tertiary-600">
        <input type="checkbox" checked={v.save !== false} onChange={(e) => set({ save: e.target.checked })} />
        Update the {partyLabel} account with these details
      </label>
    </fieldset>
  );
}

/** Request fields for the server from the BillToFields value. */
export function billToPayload(value) {
  if (!value) return {};
  return { bill_to: { gstin: value.gstin || '', address: value.address || '' }, save_to_account: value.save !== false };
}

/** Invoice fields + the live preview of how the amount is worked out. */
function InvoicePreview({ preview, fixedAmount }) {
  if (!preview) return null;
  const d = preview.details;
  const p = preview.project;
  return (
    <div className="space-y-2 rounded-xl border border-tertiary-100 bg-tertiary-50/60 p-3 text-sm">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-tertiary-500">Project</dt><dd className="font-medium text-tertiary-900">{p.name}{p.code ? ` · ${p.code}` : ''}</dd>
        <dt className="text-tertiary-500">Client</dt><dd className="font-medium text-tertiary-900">{p.client_name || '—'}</dd>
        <dt className="text-tertiary-500">Billing type</dt><dd>{d.billing_type === 'one_time' ? 'One time (fixed bid)' : d.billing_type === 'monthly' ? 'Monthly' : 'Hourly'}</dd>
        <dt className="text-tertiary-500">Currency</dt><dd>{preview.currency}{d.conversion ? ` (converted from ${d.conversion.from_currency} @ ${d.conversion.exchange_rate})` : ''}</dd>
        <dt className="text-tertiary-500">Rate</dt><dd>{amountText(d.rate, d.currency)}{d.billing_type === 'hourly' ? ' / hour' : d.billing_type === 'one_time' ? ' (contract value)' : ' / month'}</dd>
        <dt className="text-tertiary-500">Billing period</dt><dd>{d.period_from ? `${dateText(d.period_from)} – ${dateText(d.period_to)}` : periodLabel(preview)}</dd>
        <dt className="text-tertiary-500">Source</dt><dd>{preview.source === 'locked' ? `Locked billing v${preview.calculation_version}` : 'Live (not locked yet)'}</dd>
      </dl>
      {preview.fixed_bid ? (
        <p className="border-t border-tertiary-200 pt-2 text-xs text-tertiary-700">Fixed-bid contract {amountText(preview.fixed_bid.total, preview.currency)}: this invoice bills only the amount entered above; GST / TDS charges on the contract are added when it is generated.{Number(fixedAmount) > 0 ? ` Invoice amount ${amountText(Number(fixedAmount), preview.currency)}.` : ''}</p>
      ) : (
      <ul className="space-y-0.5 border-t border-tertiary-200 pt-2 text-xs text-tertiary-700">
        {billingCalculationLines(d).map((line) => <li key={line}>{line}</li>)}
      </ul>
      )}
      {(preview.arrears || []).length > 0 && (
        <ul className="space-y-0.5 border-t border-tertiary-200 pt-2 text-xs text-tertiary-700" data-testid="preview-arrears">
          <li className="flex justify-between"><span>{periodLabel(preview)}</span><span className="tabular-nums">{amountText(preview.amount - preview.arrears.reduce((s, a) => s + a.amount, 0), preview.currency)}</span></li>
          {preview.arrears.map((a) => (
            <li key={a.from} className="flex justify-between"><span>Earlier days {dateText(a.from)} – {dateText(a.to)}</span><span className="tabular-nums">+ {amountText(a.amount, preview.currency)}</span></li>
          ))}
          {(d.charges || []).length === 0 && <li className="flex justify-between font-medium"><span>Total</span><span className="tabular-nums">{amountText(preview.amount, preview.currency)}</span></li>}
        </ul>
      )}
      {!preview.fixed_bid && (d.charges || []).length > 0 && (
        <ul className="space-y-0.5 border-t border-tertiary-200 pt-2 text-xs text-tertiary-700">
          <li className="flex justify-between"><span>Final approved amount</span><span className="tabular-nums">{amountText(preview.amount, preview.currency)}</span></li>
          {d.charges.map((c) => (
            <li key={`${c.label}-${c.mode}-${c.value}`} className="flex justify-between">
              <span>{c.label} ({c.mode === 'percent' ? `${c.value}%` : amountText(c.value, preview.currency)}{c.effect === 'deduct' ? ', deducted' : ''})</span>
              <span className="tabular-nums">{c.amount < 0 ? '− ' : '+ '}{amountText(Math.abs(c.amount), preview.currency)}</span>
            </li>
          ))}
        </ul>
      )}
      {!preview.fixed_bid && <p className="text-right text-base font-semibold text-tertiary-900">{(d.charges || []).length > 0 ? 'Total payable ' : ''}{amountText(preview.total_amount ?? preview.amount, preview.currency)}</p>}
    </div>
  );
}

/**
 * Generate (or refresh, while a draft) one project's invoice for a month; with
 * `initial.invoice` it edits that draft (number, date, notes, currency).
 * The invoice number is the company's own — prefilled with a suggestion, and
 * editable. The amount follows the project's contract (monthly: working-day
 * share of the rate; hourly: approved hours × rate), never re-typed by hand.
 */
export function ClientInvoiceDrawer({ open, initial, onClose, onGenerated }) {
  const { pushError, pushSuccess } = useAlerts();
  const projectOptions = useProjectOptions(open);
  const [form, setForm] = useState(null);
  const [numberEdited, setNumberEdited] = useState(false);
  const [preview, setPreview] = useState(null);
  const [billTo, setBillTo] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [saving, setSaving] = useState(false);
  const editing = initial?.invoice || null;
  // Combined invoice: one invoice for several contracts of the same customer (account_ids), or the edit of one.
  const accountIds = initial?.account_ids || null;
  const consolidatedCreate = Boolean(accountIds);
  const consolidatedEdit = Boolean(editing?.line_items?.consolidated);

  useEffect(() => {
    if (!open) return;
    setForm({
      account_id: accountIds?.[0] || initial?.account_id || '',
      period: { period_month: initial.period_month, period_year: initial.period_year },
      invoice_number: editing?.invoice_number || '',
      invoice_date: editing?.invoice_date || today(),
      // the days this invoice bills (empty = the whole month)
      billable_from: editing?.billable_from || initial?.billable_from || '',
      billable_to: editing?.billable_to || initial?.billable_to || '',
      // days of earlier months on this invoice (null = not touched: an existing draft keeps its own)
      arrears: null,
      // benchmark hours of the billing month: null = as the month has it; '' = the box was cleared and is being typed in
      benchmark: null,
      notes: editing?.notes || '',
      lineNotes: { ...(editing?.line_notes || {}) },
      currency: editing?.currency || '',
      amount: '',
      fixedAmount: '',
      reason: '',
    });
    setNumberEdited(Boolean(editing));
    setPreview(null);
    setBillTo(null);
  }, [open, initial?.account_id, accountIds?.join(','), initial?.period_month, initial?.period_year, initial?.billable_from, initial?.billable_to, editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const benchmarkValue = Number.isInteger(Number(form?.benchmark)) && Number(form?.benchmark) >= 1 && Number(form?.benchmark) <= 744 ? Number(form.benchmark) : null;

  useEffect(() => {
    if (!open || !form?.account_id) { setPreview(null); return undefined; }
    let alive = true;
    setPreviewError('');
    apiClient.get('/billing/invoices/preview', { params: { account_id: form.account_id, ...form.period, ...(form.currency ? { currency: form.currency } : {}), ...(!consolidatedCreate && form.billable_from ? { billable_from: form.billable_from } : {}), ...(!consolidatedCreate && form.billable_to ? { billable_to: form.billable_to } : {}), ...(!consolidatedCreate && form.arrears ? { arrears: form.arrears.map((a) => `${a.from}:${a.to}`).join(',') } : {}), ...(!consolidatedCreate && !consolidatedEdit && benchmarkValue ? { benchmark_hours: benchmarkValue } : {}) } })
      .then(({ data }) => {
        if (!alive) return;
        setPreview(data.data);
        setBillTo((b) => b || { ...data.data.bill_to, save: true });
        if (!numberEdited) setForm((f) => ({ ...f, invoice_number: data.data.suggested_number || '', invoice_date: data.data.existing?.invoice_date || f.invoice_date }));
        if (editing) setForm((f) => ({ ...f, amount: f.amount === '' ? String(editing.amount) : f.amount }));
      })
      .catch((err) => { if (alive) { setPreview(null); setPreviewError(apiErrorMessage(err, 'Nothing to invoice for that selection')); } });
    return () => { alive = false; };
  }, [open, form?.account_id, form?.period.period_month, form?.period.period_year, form?.currency, form?.billable_from, form?.billable_to, form?.arrears, benchmarkValue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Billable days of the 12 months before the billing month that no invoice covers: they can be added to this invoice.
  const [earlier, setEarlier] = useState([]);
  useEffect(() => {
    setEarlier([]);
    if (!open || !form?.account_id || editing || consolidatedCreate) return undefined;
    let alive = true;
    const before = new Date(Date.UTC(form.period.period_year, form.period.period_month - 2, 1));
    apiClient.get('/analytics/invoice-coverage', { params: { account_id: form.account_id, period_month: before.getUTCMonth() + 1, period_year: before.getUTCFullYear(), months: 12 } })
      .then(({ data }) => { if (alive) setEarlier((data.data.projects[0]?.cells || []).filter(Boolean).flatMap((c) => c.uninvoiced_ranges)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [open, form?.account_id, form?.period.period_month, form?.period.period_year]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !form) return <Drawer open={false} title="" onClose={onClose} />;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const sentStatus = editing ? editing.status !== 'draft' : !consolidatedCreate && preview?.existing && preview.existing.status !== 'draft';
  const locked = !editing && sentStatus;
  const reasonMissing = Boolean(editing) && sentStatus && !form.reason.trim();
  // Fixed bid: the contract value is split into several invoices, each for an amount entered here.
  const fixedBidPreview = consolidatedCreate ? null : preview?.fixed_bid;
  const fixed = fixedBidPreview || (editing?.details?.billing_type === 'one_time' ? editing.details.fixed_bid : null);
  const conflict = !editing && !consolidatedCreate ? preview?.conflict : null;
  const month = monthEdges(form.period);
  const partMonth = Boolean(form.billable_from || form.billable_to);
  const chosen = form.arrears ?? (preview?.arrears || []).map(({ from, to }) => ({ from, to }));
  const sameDays = (a, b) => a.from === b.from && a.to === b.to;
  const earlierOptions = [...earlier, ...chosen.filter((c) => !earlier.some((e) => sameDays(e, c)))].sort((a, b) => a.from.localeCompare(b.from));
  const toggleEarlier = (r) => set('arrears', chosen.some((c) => sameDays(c, r)) ? chosen.filter((c) => !sameDays(c, r)) : [...chosen, { from: r.from, to: r.to }]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const fields = { invoice_number: form.invoice_number.trim(), invoice_date: form.invoice_date, notes: form.notes.trim() || null, ...(form.currency ? { currency: form.currency } : {}), ...billToPayload(billTo) };
      if (!editing && fixedBidPreview) fields.amount = Number(form.fixedAmount || preview.amount);
      if (!editing && !consolidatedCreate && !fixedBidPreview && partMonth) { fields.billable_from = form.billable_from || month.from; fields.billable_to = form.billable_to || month.to; }
      if (!editing && !consolidatedCreate && !fixedBidPreview && form.arrears) fields.arrears = form.arrears;
      if (!editing && !consolidatedCreate && !fixedBidPreview && benchmarkValue && preview?.benchmark) fields.benchmark_hours = benchmarkValue;
      if (editing) {
        if (form.amount !== '' && Number(form.amount) !== Number(editing.amount)) fields.amount = Number(form.amount);
        if (form.reason.trim()) fields.reason = form.reason.trim();
        if (benchmarkValue && preview?.benchmark && benchmarkValue !== editing.details?.benchmark_hours) fields.benchmark_hours = benchmarkValue;
        // descriptions under each entry (an emptied box removes that description)
        fields.line_notes = Object.fromEntries((editing.print_rows || []).map((r) => [r.key, (form.lineNotes[r.key] || '').trim()]));
      }
      const { data } = editing
        ? await apiClient.patch(`/billing/invoices/${editing.id}`, fields)
        : consolidatedCreate
          ? await apiClient.post('/billing/invoices/consolidated', { account_ids: accountIds, ...form.period, ...fields })
          : await apiClient.post('/billing/invoices', { client_account_id: form.account_id, ...form.period, ...fields });
      pushSuccess?.(`Invoice ${data.data.invoice_number} ${editing || preview?.existing ? 'updated' : 'generated'}`);
      onGenerated?.(data.data);
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to generate the invoice'), 'Could not generate');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      title={editing ? 'Edit invoice' : consolidatedCreate ? `Generate combined invoice (${accountIds.length} contracts)` : preview?.existing ? 'Update invoice' : 'Generate invoice'}
      onClose={onClose}
      size="lg"
      tone="create"
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="client-invoice-form" className="btn-primary" disabled={saving || !preview || locked || Boolean(conflict) || reasonMissing || !form.invoice_number.trim() || (!editing && Boolean(fixedBidPreview) && !(Number(form.fixedAmount) > 0))}>{saving ? 'Saving…' : editing ? 'Save changes' : preview?.existing ? 'Update invoice' : 'Generate invoice'}</button>
        </>
      )}
    >
      <form id="client-invoice-form" onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-tertiary-600 sm:col-span-2">
            {consolidatedCreate ? 'Contracts on this invoice (one customer, one line each)' : 'Project'}
            {consolidatedCreate ? (
              <ul className="mt-1 space-y-0.5 rounded-xl border border-tertiary-100 bg-tertiary-50/60 px-3 py-2 text-sm font-normal text-tertiary-800">
                {accountIds.map((id) => <li key={id}>{projectOptions.find((o) => o.value === id)?.label || 'Contract'}</li>)}
              </ul>
            ) : <div className="mt-1"><SearchableSelect value={form.account_id} onChange={(v) => setForm((f) => ({ ...f, account_id: v, arrears: null, benchmark: null }))} options={projectOptions} placeholder="Select project" searchPlaceholder="Search projects…" disabled={Boolean(editing)} /></div>}
          </label>
          <label className="block text-xs font-medium text-tertiary-600 sm:col-span-2">
            Invoice currency
            <select value={form.currency} onChange={(e) => set('currency', e.target.value)} disabled={(Boolean(editing) && sentStatus) || Boolean(fixed) || consolidatedEdit} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50">
              <option value="">Project billing currency{preview && !form.currency ? ` (${preview.currency})` : ''}</option>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <span className="mt-0.5 block font-normal text-tertiary-400">Another currency is converted with the exchange rates set in Finance.</span>
          </label>
          <div className="sm:col-span-2"><PeriodPicker value={form.period} onChange={(p) => setForm((f) => ({ ...f, period: { period_month: p.period_month, period_year: p.period_year }, billable_from: '', billable_to: '', arrears: null, benchmark: null }))} label="Billing month" /></div>
          {!consolidatedCreate && !fixed && !editing && (
            <fieldset className="space-y-2 rounded-xl border border-tertiary-100 p-3 sm:col-span-2" data-testid="billable-days">
              <legend className="px-1 text-xs font-semibold text-tertiary-700">Billable days <span className="font-normal text-tertiary-400">(optional: leave empty to bill the whole month)</span></legend>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="block text-xs font-medium text-tertiary-600">From
                  <input type="date" min={month.from} max={month.to} value={form.billable_from} onChange={(e) => set('billable_from', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" data-testid="billable-from" />
                </label>
                <label className="block text-xs font-medium text-tertiary-600">To
                  <input type="date" min={form.billable_from || month.from} max={month.to} value={form.billable_to} onChange={(e) => set('billable_to', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" data-testid="billable-to" />
                </label>
                <button type="button" className="btn-ghost text-xs" disabled={!partMonth} onClick={() => setForm((f) => ({ ...f, billable_from: '', billable_to: '' }))}>Whole month</button>
              </div>
              {preview?.coverage && (preview.coverage.invoiced.length > 0 || preview.coverage.uncovered.length > 0) && (
                <div className="space-y-1 text-xs text-tertiary-600" data-testid="billable-coverage">
                  {preview.coverage.invoiced.length > 0 && <p>Already invoiced: {preview.coverage.invoiced.map((i) => `${i.number || 'invoice'} (${dayRange(i)})`).join('; ')}.</p>}
                  {preview.coverage.uncovered.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1.5">Not invoiced yet:
                      {preview.coverage.uncovered.map((r) => <button key={r.from} type="button" className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100" onClick={() => setForm((f) => ({ ...f, billable_from: r.from, billable_to: r.to }))}>{dayRange(r)} ({r.days} {r.days === 1 ? 'day' : 'days'})</button>)}
                    </p>
                  )}
                </div>
              )}
              {conflict && <p className="text-xs font-medium text-danger-700" data-testid="billable-conflict">These days are already on invoice {conflict.number || ''} ({dayRange(conflict)}). Pick days no other invoice covers.</p>}
            </fieldset>
          )}
          {!consolidatedCreate && !consolidatedEdit && !fixed && preview?.benchmark && (
            <fieldset className="space-y-2 rounded-xl border border-tertiary-100 p-3 sm:col-span-2" data-testid="benchmark-hours">
              <legend className="px-1 text-xs font-semibold text-tertiary-700">Benchmark hours <span className="font-normal text-tertiary-400">(overtime rate = monthly rate / these hours)</span></legend>
              <div className="flex flex-wrap items-center gap-2">
                <input type="number" min="1" max="744" step="1" aria-label="Benchmark hours" value={form.benchmark ?? editing?.details?.benchmark_hours ?? preview.benchmark.hours} placeholder={String(preview.benchmark.project_hours)} onChange={(e) => set('benchmark', e.target.value)} disabled={preview.benchmark.locked} className="w-28 rounded-xl border px-3 py-2 text-sm disabled:bg-tertiary-50" />
                {!preview.benchmark.locked && <button type="button" className="btn-secondary text-xs" onClick={() => set('benchmark', String(preview.benchmark.suggested_hours))}>This month: {preview.benchmark.working_days} days × {preview.benchmark.day_hours}h = {preview.benchmark.suggested_hours}</button>}
                {!preview.benchmark.locked && <button type="button" className="btn-secondary text-xs" onClick={() => set('benchmark', String(preview.benchmark.project_hours))}>Project default: {preview.benchmark.project_hours}</button>}
              </div>
              <p className="text-xs text-tertiary-500">{preview.benchmark.locked ? "This month's billing is locked; unlock it to change the benchmark." : editing ? `Changing it recalculates this invoice${benchmarkValue ? ` to ${amountText(preview.amount, preview.currency)}` : ''} on save, and keeps the value for this project and month.` : 'Saved for this project and month when the invoice is generated, so Billing & sales shows the same amount.'}</p>
              {conflict && !preview.benchmark.locked && <p className="text-xs font-medium text-danger-600">These days are already invoiced. To change the benchmark, use Edit on that invoice.</p>}
            </fieldset>
          )}
          {!consolidatedCreate && !fixed && !editing && earlierOptions.length > 0 && (
            <fieldset className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/50 p-3 sm:col-span-2" data-testid="earlier-days">
              <legend className="px-1 text-xs font-semibold text-tertiary-700">Not invoiced from earlier months <span className="font-normal text-tertiary-400">(tick to add them to this invoice)</span></legend>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {earlierOptions.map((r) => (
                  <label key={`${r.from}:${r.to}`} className="flex items-center gap-2 text-xs text-tertiary-800">
                    <input type="checkbox" checked={chosen.some((c) => sameDays(c, r))} onChange={() => toggleEarlier(r)} />
                    <span>{dayRange(r)}{r.days ? ` (${r.days} ${r.days === 1 ? 'day' : 'days'})` : ''}</span>
                  </label>
                ))}
              </div>
              {earlierOptions.length > 1 && <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => set('arrears', earlierOptions.map(({ from, to }) => ({ from, to })))}>Tick all</button>}
            </fieldset>
          )}
          {editing && (editing.arrears || []).length > 0 && <p className="text-xs text-tertiary-600 sm:col-span-2">Also bills earlier days: <span className="font-medium">{editing.arrears.map(dayRange).join('; ')}</span></p>}
          {editing && (editing.billable_from || editing.billable_to) && <p className="text-xs text-tertiary-600 sm:col-span-2">Billable days of this invoice: <span className="font-medium">{dayRange({ from: editing.billable_from || month.from, to: editing.billable_to || month.to })}</span></p>}
          <label className="block text-xs font-medium text-tertiary-600">
            Invoice number
            <input required maxLength={50} value={form.invoice_number} onChange={(e) => { setNumberEdited(true); set('invoice_number', e.target.value); }} placeholder="INV-2026-001" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
            <span className="mt-0.5 block font-normal text-tertiary-400">Suggested — change it to your own numbering.</span>
          </label>
          <label className="block text-xs font-medium text-tertiary-600">
            Invoice date
            <input required type="date" value={form.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
          </label>
          {!editing && fixedBidPreview && (
            <label className="block text-xs font-medium text-tertiary-600 sm:col-span-2">
              Invoice amount ({preview.currency})
              <input required type="number" step="0.01" min="0.01" max={preview.fixed_bid.remaining_to_invoice} value={form.fixedAmount} onChange={(e) => set('fixedAmount', e.target.value)} placeholder={String(preview.fixed_bid.remaining_to_invoice)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              <span className="mt-0.5 block font-normal text-tertiary-400">Fixed-bid contract {amountText(preview.fixed_bid.total, preview.currency)} · already invoiced {amountText(preview.fixed_bid.invoiced, preview.currency)} · at most {amountText(preview.fixed_bid.remaining_to_invoice, preview.currency)} can still be invoiced.</span>
            </label>
          )}
          {editing && (
            <label className="block text-xs font-medium text-tertiary-600">
              Amount ({form.currency || editing.currency})
              <input type="number" step="0.01" min="0" value={form.amount} onChange={(e) => set('amount', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
              <span className="mt-0.5 block font-normal text-tertiary-400">Calculated: {amountText(preview?.amount ?? editing.amount, preview?.currency || editing.currency)}. Changing it records an override.</span>
            </label>
          )}
          {editing && (
            <label className="block text-xs font-medium text-tertiary-600">
              Reason {sentStatus ? <span className="text-danger-600">(required — invoice already {editing.status})</span> : <span className="font-normal text-tertiary-400">(optional)</span>}
              <input maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
            </label>
          )}
          {billTo && <BillToFields value={billTo} onChange={setBillTo} partyLabel="client" />}
          <label className="block text-xs font-medium text-tertiary-600 sm:col-span-2">
            Notes <span className="font-normal text-tertiary-400">(optional, printed on the invoice)</span>
            <textarea rows={2} maxLength={1000} value={form.notes} onChange={(e) => set('notes', e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
          </label>
        </div>
        {editing && (editing.print_rows || []).length > 0 && (
          <fieldset className="space-y-2 rounded-xl border border-tertiary-100 p-3" data-testid="invoice-line-notes">
            <legend className="px-1 text-xs font-semibold text-tertiary-700">Description for each entry <span className="font-normal text-tertiary-400">(optional, printed under that entry on the invoice)</span></legend>
            {editing.print_rows.map((r) => (
              <label key={r.key} className="block text-xs font-medium text-tertiary-600">
                <span className="block truncate" title={r.title}>{r.title}</span>
                <textarea rows={2} maxLength={1000} value={form.lineNotes[r.key] || ''} onChange={(e) => setForm((f) => ({ ...f, lineNotes: { ...f.lineNotes, [r.key]: e.target.value } }))} placeholder="Add a description for this entry" className="mt-1 w-full rounded-xl border px-3 py-2 text-sm font-normal" />
              </label>
            ))}
          </fieldset>
        )}
        {previewError && <p className="rounded-xl bg-warning-50 px-3 py-2 text-xs text-warning-800">{previewError}</p>}
        {locked && <p className="rounded-xl bg-warning-50 px-3 py-2 text-xs text-warning-800">Invoice {preview.existing.invoice_number} for this project and month is already {preview.existing.status} — it can no longer be changed.</p>}
        {consolidatedCreate && <p className="text-xs text-tertiary-500">Each contract is worked out from its own billing (locked version where it is locked) and printed as its own line; the total is their sum. Contracts that bill in different currencies need one invoice currency chosen above.</p>}
        {consolidatedEdit && <p className="text-xs text-tertiary-500">This is a combined invoice of {editing.line_items.items?.length || 0} contracts. Its number, date, notes and bill-to details can be edited; to change the contracts, delete it and generate it again.</p>}
        {!consolidatedCreate && preview?.existing && !locked && <p className="text-xs text-tertiary-500">A draft invoice ({preview.existing.invoice_number}) exists for this project and month — saving refreshes it.</p>}
        {!consolidatedCreate && !consolidatedEdit && <InvoicePreview preview={preview} fixedAmount={form.fixedAmount} />}
      </form>
    </Drawer>
  );
}

/** Columns of the Cancelled invoices list: which invoice, the billing month and contract(s) it covered, and who cancelled it and why. */
export const cancelledInvoiceColumns = [
  { key: 'number', header: 'Invoice no.', render: (r) => <span className="font-mono text-xs font-semibold text-danger-700 line-through">{r.invoice_number || '—'}</span> },
  { key: 'month', header: 'Billing month', render: (r) => <span className="font-medium text-tertiary-900">{periodLabel({ period_month: r.period_month, period_year: r.period_year })}</span> },
  { key: 'client', header: 'Client', render: (r) => r.client_name || '—' },
  { key: 'contracts', header: 'Contract(s) cancelled', render: (r) => <span>{(r.contracts || []).map((c) => <span key={c} className="block">{c}</span>)}{!(r.contracts || []).length && '—'}</span> },
  { key: 'amount', header: 'Amount', render: (r) => <span className="tabular-nums">{amountText(r.amount, r.currency)}</span> },
  { key: 'was', header: 'Was', render: (r) => <Badge value={r.status_when_cancelled} /> },
  { key: 'by', header: 'Cancelled', render: (r) => <span className="text-xs text-tertiary-600">{r.cancelled_at ? dateText(String(r.cancelled_at).slice(0, 10)) : ''}{r.cancelled_by_name ? <span className="block">by {r.cancelled_by_name}</span> : null}</span> },
  { key: 'reason', header: 'Reason', render: (r) => <span className="text-sm text-danger-700">{r.cancel_reason}</span> },
];

/** Generated client invoices for a month, with download and status steps. */
export function ClientInvoicesTable({ period, refreshKey = 0, onEdit }) {
  const { user } = useAuth();
  const { pushError, pushInfo } = useAlerts();
  const [rows, setRows] = useState([]);
  const [cancelled, setCancelled] = useState([]);
  const [view, setView] = useState('invoices'); // 'invoices' | 'cancelled'
  const [cancelling, setCancelling] = useState(null); // the invoice whose cancel reason is being asked
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    const params = { period_month: period.period_month, period_year: period.period_year };
    apiClient.get('/billing/invoices-cancelled', { params }).then(({ data }) => setCancelled(data.data || [])).catch(() => setCancelled([]));
    apiClient.get('/billing/invoices', { params })
      .then(({ data }) => setRows(data.data || []))
      .catch((err) => pushError(apiErrorMessage(err, 'Failed to load invoices'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [period.period_month, period.period_year, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Admin delete, any status. A sent / paid invoice needs a reason (audited).
  async function remove(row) {
    const needsReason = row.status !== 'draft';
    const reason = await promptAction(needsReason
      ? `Invoice ${row.invoice_number || ''} is already ${row.status}. Give a reason to delete it (required):`
      : `Delete draft invoice ${row.invoice_number || ''}? Reason (optional):`);
    if (reason === null) return;
    if (needsReason && reason.trim().length < 3) { pushError('A reason of at least 3 characters is required', 'Not deleted'); return; }
    try {
      await apiClient.delete(`/billing/invoices/${row.id}`, { data: { reason: reason.trim() || undefined } });
      pushInfo(`Invoice ${row.invoice_number || ''} deleted`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete the invoice'), 'Something went wrong');
    }
  }

  const [selected, setSelected] = useState([]);
  const paymentDialog = usePaymentDialog();
  const [paymentsFor, setPaymentsFor] = useState(null);
  async function transition(row, status) {
    try {
      await apiClient.post(`/billing/invoices/${row.id}/status`, { status });
      pushInfo(`Invoice ${row.invoice_number || ''} marked ${status}`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the invoice'), 'Something went wrong');
    }
  }
  // Marking paid is a payment: how much arrived (part payments leave the rest pending), the rate, bank charges, and the wallet (optional).
  async function recordPayment(row) {
    try {
      await paymentDialog.pay(
        { title: `Payment received · ${row.invoice_number || ''}`, direction: 'in', currency: row.currency, amount: row.pending_amount ?? row.amount, party: row.project?.name || row.project?.client_name || '' },
        (body) => apiClient.post(`/billing/invoices/${row.id}/payments`, body),
      );
      pushInfo(`Payment recorded for invoice ${row.invoice_number || ''}`);
      load();
    } catch (err) {
      if (!isPaymentCancelled(err)) pushError(apiErrorMessage(err, 'Failed to record the payment'), 'Something went wrong');
    }
  }

  const columns = [
    { key: 'number', header: 'Invoice no.', render: (r) => <span className="font-mono text-xs font-medium text-tertiary-900">{r.invoice_number || '—'}</span> },
    { key: 'project', header: 'Project', render: (r) => <span>{r.project?.name || '—'}{r.project?.code && <span className="block text-xs text-tertiary-500">{r.project.code}</span>}</span> },
    { key: 'client', header: 'Client', render: (r) => <span>{r.project?.client_name || '—'}{r.line_items?.bill_to?.gstin && <span className="block font-mono text-[11px] text-tertiary-500">GST {r.line_items.bill_to.gstin}</span>}</span> },
    { key: 'date', header: 'Invoice date', render: (r) => (r.invoice_date ? dateText(r.invoice_date) : '—') },
    { key: 'period', header: 'Period', render: (r) => (<>{r.details?.period_from ? `${dateText(r.details.period_from)} – ${dateText(r.details.period_to)}` : periodLabel(r)}{(r.arrears || []).map((a) => <span key={a.from} className="block text-xs text-tertiary-500">+ {dateText(a.from)} – {dateText(a.to)}</span>)}</>) },
    { key: 'type', header: 'Billing', render: (r) => (r.details ? `${r.details.billing_type === 'consolidated' ? `Combined (${r.details.contracts} contracts)` : r.details.billing_type === 'one_time' ? 'One time' : r.details.billing_type === 'monthly' ? 'Monthly' : 'Hourly'} · ${amountText(r.details.rate, r.currency)}` : '—') },
    { key: 'amount', header: 'Amount', render: (r) => (
      <span className="tabular-nums">
        <span className="font-medium">{amountText(r.total_amount ?? r.amount, r.currency)}</span>
        {r.details?.charges?.length > 0 && <span className="block text-xs text-tertiary-500">{amountText(r.amount, r.currency)} + charges</span>}
      </span>
    ) },
    { key: 'currency', header: 'Currency', render: (r) => r.currency },
    { key: 'status', header: 'Status', render: (r) => <span><Badge value={r.status} />{r.payment_status === 'partly_paid' && <span className="block text-[11px] text-warning-700">Paid {amountText(r.paid_amount, r.currency)} · pending {amountText(r.pending_amount, r.currency)}</span>}{r.line_items?.source === 'locked' && <span className="block text-[11px] text-success-700">from locked v{r.line_items.calculation_version}</span>}</span> },
    {
      key: 'actions',
      header: 'Action',
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => printInvoice(r)}><Printer className="h-3.5 w-3.5" /> Download</button>
          {onEdit && <button type="button" className="btn-ghost text-xs" onClick={() => onEdit(r)}>Edit</button>}
          {!(r.payments_count > 0) && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => setCancelling(r)}>Cancel invoice</button>}
          <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => remove(r)}>Delete</button>
          {r.status === 'draft' && <button type="button" className="btn-ghost text-xs" onClick={() => transition(r, 'sent')}>Mark sent</button>}
          {r.status === 'sent' && <button type="button" className="btn-ghost text-xs" onClick={() => recordPayment(r)}>{r.payment_status === 'partly_paid' ? 'Record payment' : 'Mark paid'}</button>}
          {r.payments_count > 0 && <button type="button" className="btn-ghost text-xs" onClick={() => setPaymentsFor(r)}>Payments</button>}
        </div>
      ),
    },
  ];

  // Every ticked invoice, in the order of the list, as one PDF.
  function downloadSelected() {
    const ids = rows.filter((r) => selected.includes(r.id)).map((r) => r.id);
    if (!ids.length) return;
    downloadFilePost('/billing/invoices/pdf', { ids }, 'invoices.pdf').catch((err) => pushError(apiErrorMessage(err, 'Could not download the invoices'), 'Something went wrong'));
  }

  function printInvoice(r) {
    downloadFile(`/billing/invoices/${r.id}/pdf`, undefined, `${r.invoice_number || 'invoice'}.pdf`).catch((err) => pushError(apiErrorMessage(err, 'Could not download the invoice'), 'Something went wrong'));
  }

  return (
    <>
      {paymentDialog.dialog}
      <InvoicePaymentsModal invoice={paymentsFor} canUndo={Boolean(user?.is_group_superadmin)} onClose={() => setPaymentsFor(null)} onChanged={load} />
      <UndoReasonModal
        open={Boolean(cancelling)}
        title={`Cancel invoice ${cancelling?.invoice_number || ''}`}
        description={cancelling ? `${cancelling.project?.name || 'This invoice'} · ${periodLabel(period)}. It leaves the invoice list and the totals, and is kept in the Cancelled tab with this reason. You can generate a new invoice for the same month afterwards.` : ''}
        fieldLabel="Why is this invoice cancelled? (shown in the Cancelled tab)"
        confirmLabel="Cancel invoice"
        closeLabel="Keep invoice"
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await apiClient.post(`/billing/invoices/${cancelling.id}/cancel`, { reason });
          pushInfo(`Invoice ${cancelling.invoice_number || ''} cancelled`);
          setCancelling(null);
          load();
        }}
      />
      <div className="mb-2 flex gap-1" role="tablist" aria-label="Invoices or cancelled invoices">
        <button type="button" role="tab" aria-selected={view === 'invoices'} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === 'invoices' ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setView('invoices')}>Invoices ({rows.length})</button>
        <button type="button" role="tab" aria-selected={view === 'cancelled'} data-testid="cancelled-tab" className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === 'cancelled' ? 'bg-danger-50 text-danger-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setView('cancelled')}>Cancelled ({cancelled.length})</button>
      </div>
      {view === 'cancelled'
        ? <DataTable columns={cancelledInvoiceColumns} rows={cancelled} loading={loading} emptyLabel={`No cancelled invoices for ${periodLabel(period)}`} />
        : <DataTable columns={columns} rows={rows} loading={loading} emptyLabel={`No invoices generated for ${periodLabel(period)} yet`} selectable selectedIds={selected} onSelectionChange={setSelected} actions={[{ key: 'pdf', label: `Download ${selected.length} as one PDF`, onClick: downloadSelected }]} />}
    </>
  );
}

export function GenerateInvoiceButton({ onClick, label = 'Generate invoice', compact = false }) {
  return (
    <button type="button" className={`${compact ? 'btn-ghost px-2 py-1 text-xs' : 'btn-primary'} inline-flex items-center gap-1.5`} onClick={onClick}>
      <FileText className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} /> {label}
    </button>
  );
}
