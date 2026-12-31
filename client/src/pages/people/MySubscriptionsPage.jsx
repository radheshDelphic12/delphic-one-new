import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { CLAIM_LABEL, CLAIM_TONE, REQUEST_TONE, STATUS_LABEL, STATUS_TONE, day, leftLabel, money, todayYmd } from './subscriptionsShared.js';

const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';

function RequestDrawer({ open, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ category_id: '', tool_name: '', reason: '', needed_from: todayYmd(), needed_until: '', will_claim: '', est_cost: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setForm({ category_id: '', tool_name: '', reason: '', needed_from: todayYmd(), needed_until: '', will_claim: '', est_cost: '' });
    apiClient.get('/subscription-requests/mine/categories').then(({ data }) => setCategories(data.data.categories)).catch(() => setCategories([]));
  }, [open]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const datesBad = form.needed_until && form.needed_from && form.needed_until < form.needed_from;
  const ready = form.category_id && form.tool_name.trim() && form.reason.trim().length >= 3 && form.needed_from && form.needed_until && !datesBad && form.will_claim !== '';
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiClient.post('/subscription-requests/mine', { category_id: form.category_id, tool_name: form.tool_name.trim(), reason: form.reason.trim(), needed_from: form.needed_from, needed_until: form.needed_until, will_claim: form.will_claim === 'yes', est_cost: form.est_cost === '' ? null : Number(form.est_cost) });
      pushSuccess('Request sent for approval'); onSaved(); onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not send the request'), 'Not sent'); } finally { setBusy(false); }
  }
  return (
    <Drawer open={open} onClose={onClose} size="md" tone="create" title="Request a subscription" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="request-form" className="btn-primary" disabled={busy || !ready} data-testid="send-request">{busy ? 'Sending...' : 'Send for approval'}</button>
      </>
    }>
      <form id="request-form" onSubmit={submit} className="space-y-3" data-testid="request-form">
        <label className={label}>Which tool
          <select className={input} aria-label="Category" value={form.category_id} onChange={(e) => set('category_id', e.target.value)} required>
            <option value="">Choose...</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {categories.length === 0 && <span className="mt-0.5 block text-[11px] text-tertiary-500">No tools are set up yet. Ask HR to add the category first.</span>}
        </label>
        <label className={label}>Plan you need<input className={input} aria-label="Plan" placeholder="e.g. Claude Max, Cursor Pro" maxLength={120} value={form.tool_name} onChange={(e) => set('tool_name', e.target.value)} required /></label>
        <label className={label}>Why you need it<textarea rows={3} className={input} aria-label="Reason" maxLength={1000} value={form.reason} onChange={(e) => set('reason', e.target.value)} required /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>From<input type="date" className={input} aria-label="From" value={form.needed_from} onChange={(e) => set('needed_from', e.target.value)} required /></label>
          <label className={label}>Until<input type="date" className={input} aria-label="Until" min={form.needed_from || undefined} value={form.needed_until} onChange={(e) => set('needed_until', e.target.value)} required /></label>
        </div>
        {datesBad && <p className="text-xs text-red-600">The end date is before the start date.</p>}
        <label className={label}>Will you claim the cost back from the company?
          <select className={input} aria-label="Will you claim" value={form.will_claim} onChange={(e) => set('will_claim', e.target.value)} required>
            <option value="">Choose...</option>
            <option value="yes">Yes, I will buy it and claim the cost</option>
            <option value="no">No, the company will pay for it</option>
          </select>
        </label>
        <label className={label}>Approximate cost <span className="font-normal text-tertiary-400">(optional)</span><input type="number" min="0" step="0.01" className={input} aria-label="Approximate cost" value={form.est_cost} onChange={(e) => set('est_cost', e.target.value)} /></label>
        <p className="text-xs text-tertiary-500">HR approves or rejects it. Once approved, it is tracked from the start to the end date.</p>
      </form>
    </Drawer>
  );
}

/** People > My subscriptions: the tools you use with their dates and your reimbursement, and the requests you made. */
export default function MySubscriptionsPage() {
  const { pushError, pushSuccess } = useAlerts();
  const [subs, setSubs] = useState(null);
  const [requests, setRequests] = useState(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    apiClient.get('/subscription-requests/mine/subscriptions').then(({ data }) => setSubs(data.data.subscriptions)).catch((err) => { setSubs([]); pushError(apiErrorMessage(err, 'Could not load your subscriptions'), 'Something went wrong'); });
    apiClient.get('/subscription-requests/mine').then(({ data }) => setRequests(data.data.requests)).catch(() => setRequests([]));
  }, [pushError]);
  useEffect(() => { load(); }, [load]);
  async function cancel(r) {
    if (!(await confirmAction(`Cancel your request for ${r.tool_name}?`))) return;
    try { await apiClient.post(`/subscription-requests/mine/${r.id}/cancel`); pushSuccess('Request cancelled'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not cancel'), 'Not cancelled'); }
  }
  const subColumns = [
    { key: 'name', header: 'Subscription', render: (s) => <span><b>{s.name}</b><span className="block text-xs text-tertiary-500">{s.category}</span></span> },
    { key: 'runs', header: 'Runs', render: (s) => `${day(s.start_date)} to ${day(s.end_date)}` },
    { key: 'status', header: 'Status', render: (s) => <span><Pill tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Pill> <span className="text-xs text-tertiary-500">{leftLabel(s)}</span></span> },
    { key: 'claim', header: 'Your reimbursement', render: (s) => (s.i_paid ? <span><Pill tone={CLAIM_TONE[s.reimbursement_status]}>{CLAIM_LABEL[s.reimbursement_status]}</Pill>{s.reimbursed_on && <span className="ml-1 text-xs text-tertiary-500">{day(s.reimbursed_on)}</span>}</span> : <span className="text-tertiary-400">-</span>) },
  ];
  const reqColumns = [
    { key: 'tool', header: 'Request', render: (r) => <span><b>{r.tool_name}</b><span className="block text-xs text-tertiary-500">{r.category}</span></span> },
    { key: 'dates', header: 'Needed', render: (r) => `${day(r.needed_from)} to ${day(r.needed_until)}` },
    { key: 'claim', header: 'Claim it back', render: (r) => (r.will_claim ? 'Yes' : 'No') },
    { key: 'cost', header: 'Cost', render: (r) => money(r.est_cost, r.currency) || '-' },
    { key: 'status', header: 'Status', render: (r) => <span><Pill tone={REQUEST_TONE[r.status]}>{r.status[0].toUpperCase() + r.status.slice(1)}</Pill>{r.decision_note && <span className="block max-w-[16rem] text-xs text-tertiary-500">{r.decision_note}</span>}</span> },
    { key: 'act', header: '', render: (r) => (r.status === 'pending' ? <button type="button" className="btn-ghost text-xs text-red-600" onClick={() => cancel(r)}>Cancel request</button> : null) },
  ];
  return (
    <div className="space-y-5" data-testid="my-subscriptions">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-sm font-semibold text-tertiary-900">Tools you use</h2>
        <button type="button" className="btn-primary inline-flex items-center gap-2" data-testid="request-subscription" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Request a subscription</button>
      </div>
      <DataTable columns={subColumns} rows={subs || []} loading={subs === null} emptyLabel="No subscription is assigned to you. Request one if you need an AI or other tool." />
      {(requests || []).length > 0 && (
        <div className="space-y-2">
          <h2 className="font-heading text-sm font-semibold text-tertiary-900">Your requests</h2>
          <DataTable columns={reqColumns} rows={requests} />
        </div>
      )}
      <RequestDrawer open={open} onClose={() => setOpen(false)} onSaved={load} />
    </div>
  );
}
