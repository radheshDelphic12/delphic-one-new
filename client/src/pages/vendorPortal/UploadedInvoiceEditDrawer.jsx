import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';

const A = '/vendor-portal-admin';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CURRENCIES = ['INR', 'USD', 'AED', 'EUR', 'GBP'];
const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const labelCls = 'block text-xs font-medium text-tertiary-600';
const amountsText = (amounts) => Object.entries(amounts || {}).map(([c, v]) => `${c} ${Number(v).toLocaleString('en-IN')}`).join(' + ');

/**
 * Finance > Vendor invoices > Uploaded by vendor: the team corrects what the vendor typed (number, date, amount, period, notes), says which invoice of
 * Finance the file belongs to, and decides it. The file itself does not change; the vendor sees the corrected details in its portal.
 */
export default function UploadedInvoiceEditDrawer({ row, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!row) { setForm(null); return; }
    setForm({
      invoice_number: row.invoice_number || '', invoice_date: row.invoice_date || '', amount: row.amount == null ? '' : String(row.amount), currency: row.currency || 'INR',
      period_month: String(row.period_month), period_year: String(row.period_year), notes: row.notes || '', linked_invoice_id: row.linked_invoice_id || '',
      status: row.status, note: '',
    });
    apiClient.get(`${A}/invoices/linkable`, { params: { vendor_account_id: row.vendor_account_id } }).then(({ data }) => setInvoices(data.data || [])).catch(() => setInvoices([]));
  }, [row?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!row || !form) return <Drawer open={false} title="" onClose={onClose} />;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const rejecting = form.status === 'rejected' && row.status !== 'rejected';
  const needsReason = rejecting && !row.review_note && form.note.trim().length < 3;

  async function submit(event) {
    event.preventDefault();
    const body = {
      invoice_number: form.invoice_number.trim() || null, invoice_date: form.invoice_date || null, amount: form.amount === '' ? null : Number(form.amount), currency: form.currency,
      period_month: Number(form.period_month), period_year: Number(form.period_year), notes: form.notes.trim() || null, linked_invoice_id: form.linked_invoice_id || null,
    };
    if (form.status !== row.status) body.status = form.status;
    if (form.note.trim()) body.note = form.note.trim();
    setSaving(true);
    try {
      await apiClient.patch(`${A}/invoices/${row.id}`, body);
      pushSuccess('Uploaded invoice updated');
      onSaved?.();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not update the uploaded invoice'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      title={`Edit uploaded invoice · ${row.vendor_name}`}
      onClose={onClose}
      size="lg"
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="uploaded-invoice-edit-form" className="btn-primary" disabled={saving || needsReason}>{saving ? 'Saving…' : 'Save changes'}</button>
        </>
      )}
    >
      <form id="uploaded-invoice-edit-form" onSubmit={submit} className="space-y-4" data-testid="uploaded-invoice-edit-form">
        <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-xs text-tertiary-600">File: <span className="font-medium text-tertiary-800">{row.file_name}</span>. The file stays as the vendor sent it; the details below are what Finance and the vendor see.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>Invoice number<input maxLength={60} value={form.invoice_number} onChange={(e) => set('invoice_number', e.target.value)} className={input} /></label>
          <label className={labelCls}>Invoice date<input type="date" value={form.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} className={input} /></label>
          <label className={labelCls}>Amount<input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => set('amount', e.target.value)} className={input} /></label>
          <label className={labelCls}>Currency
            <select value={form.currency} onChange={(e) => set('currency', e.target.value)} className={input}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </label>
          <label className={labelCls}>Billing month
            <select value={form.period_month} onChange={(e) => set('period_month', e.target.value)} className={input}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          </label>
          <label className={labelCls}>Billing year<input type="number" min="2020" max="2100" value={form.period_year} onChange={(e) => set('period_year', e.target.value)} className={input} /></label>
        </div>
        <label className={labelCls}>Notes<textarea rows={2} maxLength={1000} value={form.notes} onChange={(e) => set('notes', e.target.value)} className={input} /></label>
        <label className={labelCls} data-testid="uploaded-invoice-link">
          Invoice in Finance this file belongs to
          <select value={form.linked_invoice_id} onChange={(e) => set('linked_invoice_id', e.target.value)} className={input}>
            <option value="">Not linked (matched by invoice number or month)</option>
            {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number || 'No number'} · {MONTHS[i.period_month - 1]} {i.period_year} · {amountsText(i.amounts)}</option>)}
          </select>
          <span className="mt-1 block text-[11px] text-tertiary-400">It then shows beside that invoice in Live Analytics &gt; Vendors.</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>Status
            <select value={form.status} onChange={(e) => set('status', e.target.value)} className={input} data-testid="uploaded-invoice-status">
              <option value="uploaded">Uploaded, not checked</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
          <label className={labelCls}>{rejecting ? 'Reason (required, the vendor sees it)' : 'Note to the vendor (optional)'}
            <input maxLength={500} value={form.note} onChange={(e) => set('note', e.target.value)} className={input} placeholder={row.review_note || ''} />
          </label>
        </div>
      </form>
    </Drawer>
  );
}
