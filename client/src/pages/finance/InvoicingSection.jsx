import CreditNotesPanel from './CreditNotesPanel.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Mail, Plus, Printer, RefreshCw } from 'lucide-react';
import usePaymentDialog, { isPaymentCancelled } from '../../components/payments/usePaymentDialog.jsx';
import InvoicePaymentsModal from '../../components/payments/InvoicePaymentsModal.jsx';
import apiClient from '../../lib/apiClient.js';
import { downloadFile, downloadFilePost } from '../../lib/downloadFile.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useProjectOptions } from '../../lib/lookups.js';
import Badge from '../../components/ui/Badge.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { useSearchParams } from 'react-router-dom';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import InvoiceCollectionDrawer from '../../components/payments/InvoiceCollectionDrawer.jsx';
import UndoReasonModal from '../../components/payments/UndoReasonModal.jsx';
import EmailComposeModal from '../../components/EmailComposeModal.jsx';
import EmailInvoicesModal from '../../components/EmailInvoicesModal.jsx';
import { cancelledInvoiceColumns } from '../analytics/ClientInvoices.jsx';

// The customer an invoice is for: the one printed on a combined invoice, else the project's client.
const clientOf = (r) => r.line_items?.project?.client_name || r.project?.client_name || r.line_items?.bill_to?.name || r.client_account?.name || '';
// The project an invoice is for (a combined invoice names one project; an older one only its account).
const projectOf = (r) => r.line_items?.project?.name || r.project?.name || r.client_account?.name || '';
const NO_FILTERS = { year: '', month: '', client: '', project: '', status: '', pay: '', q: '', collect: '', dueBy: '' };

function money(n) {
  return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function nowPeriod() {
  const now = new Date();
  return { period_month: now.getMonth() + 1, period_year: now.getFullYear() };
}

function GenerateInvoiceDrawer({ open, onClose, onSubmit }) {
  const accountOptions = useProjectOptions(open);
  const [fields, setFields] = useState({ client_account_id: '', ...nowPeriod() });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setFields({ client_account_id: '', ...nowPeriod() });
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ ...fields, period_month: Number(fields.period_month), period_year: Number(fields.period_year) });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title="Generate invoice" onClose={onClose} size="sm" tone="create" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="generate-invoice-form" className="btn-primary" disabled={saving || !fields.client_account_id}>{saving ? 'Generating…' : 'Generate'}</button>
      </>
    }>
      <form id="generate-invoice-form" onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Project</label>
          <SearchableSelect value={fields.client_account_id} onChange={(v) => setFields((f) => ({ ...f, client_account_id: v }))} options={accountOptions} placeholder="Select project" searchPlaceholder="Search projects…" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">Month<input required type="number" min="1" max="12" value={fields.period_month} onChange={(e) => setFields((f) => ({ ...f, period_month: e.target.value }))} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">Year<input required type="number" value={fields.period_year} onChange={(e) => setFields((f) => ({ ...f, period_year: e.target.value }))} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        </div>
        <p className="text-xs text-tertiary-500">Sums that period&apos;s computed daily revenue for this project into a draft invoice. Only time from the project&apos;s Agreement Start Date is invoiced. Run &quot;Compute revenue&quot; first if the period has none yet.</p>
      </form>
    </Drawer>
  );
}

function ComputeRevenueDrawer({ open, onClose, onSubmit }) {
  const [from, setFrom] = useState(new Date(new Date().setDate(1)).toISOString().slice(0, 10));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ date_from: from, date_to: to });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title="Compute daily revenue" onClose={onClose} size="sm" tone="edit" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="compute-revenue-form" className="btn-primary" disabled={saving}>{saving ? 'Computing…' : 'Compute'}</button>
      </>
    }>
      <form id="compute-revenue-form" onSubmit={submit} className="space-y-3">
        <p className="text-xs text-tertiary-500">Computes revenue from approved + billable project timesheet hours × billing rate, for every project with a billing rate, from its Agreement Start Date. Hourly = logged hours × rate; monthly = the rate spread over the month&apos;s working days against a 160-hour benchmark. Capped at 31 days per run.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">From<input required type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">To<input required type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        </div>
      </form>
    </Drawer>
  );
}

// Invoices built from a locked Billing & Sales month carry { lines, project, … };
// older ones (from computed daily revenue) are a plain array of requirement lines.
function invoiceLines(row) {
  const items = row.line_items;
  if (Array.isArray(items)) return items.map((li) => ({ label: li.requirement_title || 'Services', hours: li.hours, overtime_hours: 0, amount: li.revenue }));
  return (items?.lines || []).map((li) => ({ label: li.resource, hours: li.hours, overtime_hours: li.overtime_hours, amount: li.revenue }));
}

/**
 * Invoicing — lives under Finance → Projects now that the Accounting tab is
 * switched off. The preferred flow: Live Analytics → Billing & Sales → lock
 * the project month → Generate invoice, which lands here as a draft built from
 * the locked figures ("from locked v#"). Drafts can be reviewed, downloaded
 * (print / save as PDF), marked sent (shared) and paid.
 */
export default function InvoicingSection() {
  const { user } = useAuth();
  const { pushError, pushInfo } = useAlerts();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [computeOpen, setComputeOpen] = useState(false);
  const [cancelled, setCancelled] = useState([]); // cancelled invoices (own tab)
  const [view, setView] = useState('invoices'); // 'invoices' | 'cancelled'
  const [cancelling, setCancelling] = useState(null); // the invoice whose cancel reason is being asked

  function load() {
    setLoading(true);
    apiClient.get('/billing/invoices-cancelled').then(({ data }) => setCancelled(data.data || [])).catch(() => setCancelled([]));
    apiClient.get('/billing/invoices').then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load invoices'), 'Something went wrong')).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function generate(payload) {
    try {
      await apiClient.post('/billing/invoices', payload);
      pushInfo('Invoice generated');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to generate invoice — run "Compute revenue" for this period first'), 'Something went wrong');
      throw err;
    }
  }

  async function computeRevenue(payload) {
    try {
      const { data } = await apiClient.post('/billing/daily-revenue/compute', payload);
      pushInfo(`Computed revenue for ${data.data?.computed_count ?? 0} project-days`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to compute revenue'), 'Something went wrong');
      throw err;
    }
  }

  function downloadInvoice(row) {
    downloadFile(`/billing/invoices/${row.id}/pdf`, undefined, `${row.invoice_number || 'invoice'}.pdf`).catch((err) => pushError(apiErrorMessage(err, 'Could not download the invoice'), 'Something went wrong'));
  }

  const paymentDialog = usePaymentDialog();
  const [paymentsFor, setPaymentsFor] = useState(null);
  const [emailFor, setEmailFor] = useState(null);
  const [remindFor, setRemindFor] = useState(null);
  const [chaseFor, setChaseFor] = useState(null); // the invoice whose due date / follow-ups are open
  async function transition(row, status) {
    try {
      await apiClient.post(`/billing/invoices/${row.id}/status`, { status });
      pushInfo(`Invoice marked ${status}`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update invoice status'), 'Something went wrong');
    }
  }
  async function recordPayment(row) {
    try {
      await paymentDialog.pay(
        { title: `Payment received${row.invoice_number ? ` · ${row.invoice_number}` : ''}`, direction: 'in', currency: row.currency, amount: row.pending_amount ?? row.amount, party: row.line_items?.project?.name || row.client_account?.name || '' },
        (body) => apiClient.post(`/billing/invoices/${row.id}/payments`, body),
      );
      pushInfo('Payment recorded');
      load();
    } catch (err) {
      if (!isPaymentCancelled(err)) pushError(apiErrorMessage(err, 'Failed to record the payment'), 'Something went wrong');
    }
  }

  // Month by month: which invoices are paid, partly paid or unpaid; filters combine, totals follow them (one line per currency).
  const [searchParams] = useSearchParams(); // dashboard links: ?collect=overdue|outstanding  and ?q=<invoice number>
  const [filters, setFilters] = useState(() => ({ ...NO_FILTERS, collect: searchParams.get('collect') || '', q: searchParams.get('q') || '' }));
  const setFilter = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const clients = useMemo(() => [...new Set(rows.map(clientOf).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);
  // projects of the chosen client (all projects when no client is picked)
  const projects = useMemo(() => [...new Set(rows.filter((r) => !filters.client || clientOf(r) === filters.client).map(projectOf).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows, filters.client]);
  const years = useMemo(() => [...new Set(rows.map((r) => r.period_year))].sort((a, b) => b - a), [rows]);
  const shown = useMemo(() => rows.filter((r) => (
    (!filters.year || String(r.period_year) === filters.year)
    && (!filters.month || String(r.period_month) === filters.month)
    && (!filters.client || clientOf(r) === filters.client)
    && (!filters.project || projectOf(r) === filters.project)
    && (!filters.status || r.status === filters.status)
    && (!filters.pay || r.payment_status === filters.pay)
    && (!filters.collect || (filters.collect === 'overdue' && r.overdue) || (filters.collect === 'outstanding' && r.status === 'sent' && r.payment_status !== 'paid') || (filters.collect === 'followup_due' && r.followup_due) || (filters.collect === 'no_due_date' && r.status === 'sent' && r.payment_status !== 'paid' && !r.due_date))
    // "due till a date": sent and not fully paid, with a due date on or before the chosen day (overdue ones included)
    && (!filters.dueBy || (r.status !== 'draft' && r.payment_status !== 'paid' && r.due_date && String(r.due_date).slice(0, 10) <= filters.dueBy))
    && (!filters.q || `${r.invoice_number || ''} ${r.line_items?.project?.name || ''} ${r.client_account?.name || ''} ${clientOf(r)}`.toLowerCase().includes(filters.q.toLowerCase()))
  )), [rows, filters]);
  const totals = useMemo(() => {
    const by = new Map();
    for (const r of shown) {
      if (r.status === 'draft') continue;
      const t = by.get(r.currency) || { invoiced: 0, paid: 0, pending: 0 };
      t.invoiced += Number(r.amount || 0);
      t.paid += Number(r.paid_amount || 0);
      t.pending += Number(r.pending_amount ?? r.amount ?? 0);
      by.set(r.currency, t);
    }
    return [...by];
  }, [shown]);
  const anyFilter = Object.values(filters).some(Boolean);
  const overdueCount = useMemo(() => rows.filter((r) => r.overdue).length, [rows]);
  const followupDueCount = useMemo(() => rows.filter((r) => r.followup_due).length, [rows]);

  const [selected, setSelected] = useState([]);
  const [emailMany, setEmailMany] = useState(null); // the ids going in one email
  function downloadSelected() {
    const ids = shown.filter((r) => selected.includes(r.id)).map((r) => r.id);
    if (!ids.length) return;
    downloadFilePost('/billing/invoices/pdf', { ids }, 'invoices.pdf').catch((err) => pushError(apiErrorMessage(err, 'Could not download the invoices'), 'Something went wrong'));
  }

  const columns = [
    { key: 'number', header: 'Invoice no.', render: (row) => <span className="font-mono text-xs font-medium text-tertiary-900">{row.invoice_number || '—'}</span> },
    { key: 'client', header: 'Project', render: (row) => <span>{row.line_items?.project?.name || row.client_account?.name || '—'}{row.line_items?.project?.code && <span className="block text-xs text-tertiary-500">{row.line_items.project.code}{row.line_items.project.client_name ? ` · ${row.line_items.project.client_name}` : ''}</span>}</span> },
    { key: 'date', header: 'Invoice date', render: (row) => row.invoice_date || '—' },
    { key: 'gst', header: 'Customer GST', render: (row) => (row.line_items?.bill_to?.gstin ? <span className="font-mono text-xs">{row.line_items.bill_to.gstin}</span> : <span className="text-tertiary-400">—</span>) },
    { key: 'period', header: 'Period', render: (row) => `${row.period_month}/${row.period_year}` },
    { key: 'amount', header: 'Amount', render: (row) => `${row.currency} ${money(row.amount)}` },
    { key: 'lines', header: 'Line items', render: (row) => invoiceLines(row).length },
    { key: 'source', header: 'Source', render: (row) => (row.calculation_version_id ? <span className="text-xs text-success-700">Locked billing v{row.line_items?.calculation_version}</span> : <span className="text-xs text-tertiary-500">Computed revenue</span>) },
    { key: 'due', header: 'Due date', render: (row) => <span className="whitespace-nowrap text-xs">{row.due_date || <span className="text-tertiary-400">not set</span>}{row.overdue && <span className="block font-medium text-danger-600">{row.days_overdue} day{row.days_overdue === 1 ? '' : 's'} overdue</span>}</span> },
    { key: 'followup', header: 'Next follow-up', render: (row) => <span className="text-xs">{row.next_followup_date ? <span className={row.followup_due ? 'font-semibold text-warning-700' : ''}>{row.next_followup_date}</span> : '—'}{row.followup_count > 0 && <span className="block max-w-[14rem] truncate text-tertiary-500" title={row.last_followup_note}>{row.last_followup_note}</span>}</span> },
    { key: 'status', header: 'Status', render: (row) => <span><Badge value={row.status} />{row.payment_status === 'partly_paid' && <span className="block text-[11px] text-warning-700">Paid {row.currency} {money(row.paid_amount)} · pending {money(row.pending_amount)}</span>}</span> },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="flex gap-2">
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => downloadInvoice(row)}><Printer className="h-3.5 w-3.5" /> View / download</button>
          {row.status !== 'paid' && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs text-primary-700" data-testid="invoice-email" onClick={() => setEmailFor(row)}><Mail className="h-3.5 w-3.5" /> {row.status === 'sent' ? 'Resend email' : 'Email invoice'}</button>}
          {row.status === 'draft' && <button type="button" className="btn-ghost text-xs" onClick={() => transition(row, 'sent')}>Mark sent (shared)</button>}
          {!(row.payments_count > 0) && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => setCancelling(row)}>Cancel invoice</button>}
          {row.status === 'sent' && <button type="button" className="btn-ghost text-xs" onClick={() => recordPayment(row)}>{row.payment_status === 'partly_paid' ? 'Record payment' : 'Mark paid'}</button>}
          {row.payments_count > 0 && <button type="button" className="btn-ghost text-xs" onClick={() => setPaymentsFor(row)}>Payments</button>}
          {row.status === 'sent' && row.payment_status !== 'paid' && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs text-amber-700" data-testid="invoice-reminder" onClick={() => setRemindFor(row)}><Mail className="h-3.5 w-3.5" /> Send reminder</button>}
          {row.status === 'sent' && row.payment_status !== 'paid' && <button type="button" className="btn-ghost text-xs" data-testid="invoice-followup" onClick={() => setChaseFor(row)}>Follow-up{row.followup_count ? ` (${row.followup_count})` : ''}</button>}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      {paymentDialog.dialog}
      <EmailInvoicesModal ids={emailMany} base="/billing" onClose={() => setEmailMany(null)} onSent={() => { setSelected([]); load(); }} />
      <EmailComposeModal
        open={Boolean(emailFor)}
        onClose={() => setEmailFor(null)}
        title={`Email invoice${emailFor?.invoice_number ? ` ${emailFor.invoice_number}` : ''}`}
        previewUrl={emailFor ? `/billing/invoices/${emailFor.id}/email` : ''}
        sendUrl={emailFor ? `/billing/invoices/${emailFor.id}/email` : ''}
        sendLabel={emailFor?.status === 'sent' ? 'Resend email' : 'Send email'}
        renderTop={(d) => (
          <div className="rounded-lg border border-tertiary-100 bg-tertiary-50/60 px-3 py-2 text-xs text-tertiary-700">
            <p className="font-semibold text-tertiary-900">{d.invoice.number || 'Invoice'}{d.customer ? ` · ${d.customer.name}` : ''}</p>
            <p className="mt-0.5">{d.invoice.currency} {money(d.invoice.total_amount)}{d.invoice.due_date ? ` · due ${d.invoice.due_date}` : ''} · the PDF <b>{d.pdf_name}</b> is attached</p>
          </div>
        )}
        renderOptions={(d, extra, setExtra) => (d.mark_sent_offered ? (
          <label className="flex items-center gap-2 text-tertiary-700"><input type="checkbox" checked={Boolean(extra.mark_sent)} onChange={(e) => setExtra({ ...extra, mark_sent: e.target.checked })} />Also mark this invoice as sent</label>
        ) : null)}
        extraPayload={(extra) => ({ mark_sent: extra.mark_sent })}
        attachment={(d) => (emailFor ? { url: `/billing/invoices/${emailFor.id}/pdf`, name: d.pdf_name || 'invoice.pdf' } : null)}
        onSent={load}
      />
      <EmailComposeModal
        open={Boolean(remindFor)}
        onClose={() => setRemindFor(null)}
        title={`Payment reminder${remindFor?.invoice_number ? ` · ${remindFor.invoice_number}` : ''}`}
        previewUrl={remindFor ? `/billing/invoices/${remindFor.id}/email?mode=reminder` : ''}
        sendUrl={remindFor ? `/billing/invoices/${remindFor.id}/email` : ''}
        sendLabel="Send reminder"
        initialExtra={{ next: '' }}
        renderTop={(d) => (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <p className="font-semibold">{d.invoice.number || 'Invoice'}{d.customer ? ` · ${d.customer.name}` : ''}</p>
            <p className="mt-0.5">Pending {d.invoice.currency} {money(d.invoice.pending_amount ?? d.invoice.total_amount)}{d.invoice.due_date ? ` · due ${d.invoice.due_date}` : ''}{d.invoice.overdue ? ` · ${d.invoice.days_overdue} day${d.invoice.days_overdue === 1 ? '' : 's'} overdue` : ''} · the invoice PDF <b>{d.pdf_name}</b> is attached again</p>
            <p className="mt-0.5 text-amber-800">The reminder is also written into this invoice&apos;s follow-ups.</p>
          </div>
        )}
        renderOptions={(d, extra, setExtra) => (
          <label className="flex flex-wrap items-center gap-2 text-tertiary-700">Next follow-up on <span className="text-xs text-tertiary-400">(optional)</span>
            <input type="date" className="rounded-lg border border-tertiary-200 px-2 py-1 text-sm" value={extra.next || ''} onChange={(e) => setExtra({ ...extra, next: e.target.value })} data-testid="reminder-next" />
          </label>
        )}
        extraPayload={(extra) => ({ mode: 'reminder', ...(extra.next ? { next_followup_date: extra.next } : {}) })}
        attachment={(d) => (remindFor ? { url: `/billing/invoices/${remindFor.id}/pdf`, name: d.pdf_name || 'invoice.pdf' } : null)}
        onSent={load}
      />
      <InvoicePaymentsModal invoice={paymentsFor} canUndo={Boolean(user?.is_group_superadmin)} onClose={() => setPaymentsFor(null)} onChanged={load} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={() => setComputeOpen(true)}><RefreshCw className="h-4 w-4" /> Compute revenue</button>
        <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setGenerateOpen(true)}><Plus className="h-4 w-4" /> Generate invoice</button>
      </div>
      <div className="flex flex-wrap items-end gap-2" data-testid="invoicing-filters">
        <input value={filters.q} onChange={setFilter('q')} placeholder="Search invoice, project or client…" className="w-52 rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" />
        <select value={filters.client} onChange={(e) => setFilters((f) => ({ ...f, client: e.target.value, project: '' }))} aria-label="Client" data-testid="invoicing-client-filter" className="max-w-[14rem] rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">All clients</option>{clients.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <select value={filters.project} onChange={setFilter('project')} aria-label="Project" data-testid="invoicing-project-filter" className="max-w-[14rem] rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">All projects</option>{projects.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <select value={filters.year} onChange={setFilter('year')} aria-label="Year" className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">All years</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        <select value={filters.month} onChange={setFilter('month')} aria-label="Month" className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">All months</option>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
        <select value={filters.status} onChange={setFilter('status')} aria-label="Status" className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">Any status</option><option value="draft">Draft</option><option value="sent">Sent</option><option value="paid">Paid</option></select>
        <select value={filters.pay} onChange={setFilter('pay')} aria-label="Payment" className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">Any payment</option><option value="unpaid">Unpaid</option><option value="partly_paid">Partly paid</option><option value="paid">Paid</option></select>
        <select value={filters.collect} onChange={setFilter('collect')} aria-label="Collection" data-testid="invoicing-collection-filter" className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm"><option value="">All collection</option><option value="outstanding">To be received</option><option value="overdue">Overdue ({overdueCount})</option><option value="followup_due">Follow-up due ({followupDueCount})</option><option value="no_due_date">No due date set</option></select>
        <label className="flex items-center gap-1.5 text-xs text-tertiary-600">Due till
          <input type="date" value={filters.dueBy} onChange={setFilter('dueBy')} aria-label="Due till" data-testid="invoicing-due-by" className="rounded-xl border border-tertiary-200 px-2.5 py-1.5 text-sm" title="Invoices not yet fully paid whose due date is on or before this day" />
        </label>
        {anyFilter && <button type="button" className="btn-ghost text-xs" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
      </div>
      {totals.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="invoicing-totals">
          {totals.map(([cur, t]) => (
            <div key={cur} className="rounded-xl border border-tertiary-100 bg-white p-3 text-sm">
              <p className="text-xs font-medium text-tertiary-500">{cur}: sent and paid invoices</p>
              <p className="mt-1">Invoiced <span className="font-semibold tabular-nums">{money(t.invoiced)}</span></p>
              <p className="text-success-700">Paid <span className="font-semibold tabular-nums">{money(t.paid)}</span></p>
              <p className="text-warning-700">Pending <span className="font-semibold tabular-nums">{money(t.pending)}</span></p>
            </div>
          ))}
        </div>
      )}
      <UndoReasonModal
        open={Boolean(cancelling)}
        title={`Cancel invoice ${cancelling?.invoice_number || ''}`}
        description={cancelling ? `${cancelling.line_items?.project?.name || 'This invoice'} · ${cancelling.period_month}/${cancelling.period_year}. It leaves the invoice list and the totals, and is kept in the Cancelled tab with this reason. You can generate a new invoice for the same month afterwards.` : ''}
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
      <div className="flex gap-1" role="tablist" aria-label="Invoices or cancelled invoices">
        <button type="button" role="tab" aria-selected={view === 'invoices'} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === 'invoices' ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setView('invoices')}>Invoices ({rows.length})</button>
        <button type="button" role="tab" aria-selected={view === 'credit-notes'} data-testid="credit-notes-tab" className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === 'credit-notes' ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setView('credit-notes')}>Credit notes</button>
        <button type="button" role="tab" aria-selected={view === 'cancelled'} data-testid="cancelled-tab" className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === 'cancelled' ? 'bg-danger-50 text-danger-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setView('cancelled')}>Cancelled ({cancelled.length})</button>
      </div>
      {view === 'credit-notes' ? <CreditNotesPanel partyType="client" /> : view === 'cancelled' ? (
        <DataTable columns={cancelledInvoiceColumns} rows={cancelled} loading={loading} emptyLabel="No cancelled invoices." />
      ) : !loading && rows.length === 0 ? (
        <EmptyState title="No invoices yet" description="Compute revenue for a period, then generate an invoice for a project." />
      ) : (
        <DataTable columns={columns} rows={shown} loading={loading} emptyLabel={anyFilter ? 'No invoices match these filters.' : 'No invoices.'} selectable selectedIds={selected} onSelectionChange={setSelected} actions={[{ key: 'pdf', label: `Download ${selected.length} as one PDF`, onClick: downloadSelected }, { key: 'email', label: `Email ${selected.length} in one mail`, onClick: () => setEmailMany(shown.filter((r) => selected.includes(r.id)).map((r) => r.id)) }]} />
      )}
      <InvoiceCollectionDrawer invoice={chaseFor} title={chaseFor ? `Follow-up: ${chaseFor.invoice_number || 'invoice'}` : ''} basePath={chaseFor ? `/billing/invoices/${chaseFor.id}` : ''} onClose={() => setChaseFor(null)} onChanged={load} />
      <GenerateInvoiceDrawer open={generateOpen} onClose={() => setGenerateOpen(false)} onSubmit={generate} />
      <ComputeRevenueDrawer open={computeOpen} onClose={() => setComputeOpen(false)} onSubmit={computeRevenue} />
    </div>
  );
}
