import { useCallback, useEffect, useMemo, useState } from 'react';
import MySubscriptionsPage from './MySubscriptionsPage.jsx';
import { Pencil, Plus, Search, Settings2, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useOrgMembershipOptions } from '../../lib/lookups.js';
import { confirmAction, promptAction } from '../../lib/confirmAction.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Modal from '../../components/ui/Modal.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Pill from '../../components/ui/Pill.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import { CLAIM_LABEL, REQUEST_TONE, STATUS_LABEL, STATUS_TONE, day, leftLabel, money, todayYmd } from './subscriptionsShared.js';

const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';
const muted = (t = '-') => <span className="text-tertiary-400">{t}</span>;

/** A number that opens the list behind it. */
function Count({ n, onClick, testid, children, tone = '' }) {
  if (!n) return <span className="tabular-nums text-tertiary-400">0</span>;
  return <button type="button" data-testid={testid} onClick={(e) => { e.stopPropagation(); onClick(); }} className={`tabular-nums font-semibold underline decoration-dotted underline-offset-2 hover:text-primary-700 ${tone}`}>{children ?? n}</button>;
}

// ---------------------------------------------------------------------------------------------------------------------------
function CategoriesModal({ open, categories, onClose, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [name, setName] = useState('');
  const run = async (fn, ok) => { try { await fn(); if (ok) pushSuccess(ok); onChanged(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); } };
  return (
    <Modal open={open} title="Categories" onClose={onClose} wide>
      <div className="space-y-3 p-5" data-testid="subscription-categories">
        <p className="text-xs text-tertiary-500">A category is a tool or a kind of tool, for example Claude, Cursor or ChatGPT. Every subscription sits in one.</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = name.trim(); if (!n) return; run(() => apiClient.post('/subscriptions/categories', { name: n }).then(() => setName('')), 'Category added'); }}>
          <input className={`${input} mt-0`} aria-label="New category" placeholder="New category, e.g. Claude" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn-primary shrink-0" disabled={!name.trim()}>Add</button>
        </form>
        <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span>{c.name} <span className="text-xs text-tertiary-500">({c.subscriptions} subscription{c.subscriptions === 1 ? '' : 's'})</span></span>
              <span className="flex gap-1">
                <button type="button" className="btn-ghost text-xs" onClick={async () => { const n = await promptAction('Category name', c.name, { title: 'Rename category' }); if (n && n.trim() && n.trim() !== c.name) run(() => apiClient.patch(`/subscriptions/categories/${c.id}`, { name: n.trim() }), 'Category renamed'); }}><Pencil className="h-3.5 w-3.5" /> Rename</button>
                <button type="button" className="btn-ghost text-xs text-red-600" onClick={async () => { if (await confirmAction(`Delete the category ${c.name}?`)) run(() => apiClient.delete(`/subscriptions/categories/${c.id}`), 'Category deleted'); }}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
              </span>
            </li>
          ))}
          {categories.length === 0 && <li className="px-3 py-3 text-xs text-tertiary-500">No categories yet. Add the first one above.</li>}
        </ul>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
const blank = (s, categoryId) => ({
  category_id: s?.category_id || categoryId || '', name: s?.name || '', account_ref: s?.account_ref || '', slots: s?.slots || 1, used_by_ids: s?.used_by_ids || [],
  paid_by: s?.paid_by || 'company', purchased_by_id: s?.purchased_by_id || '', start_date: s?.start_date || todayYmd(), end_date: s?.end_date || '',
  cost: s?.cost ?? '', currency: s?.currency || 'INR', reimbursement_status: s?.reimbursement_status && s.reimbursement_status !== 'not_needed' ? s.reimbursement_status : 'pending',
  reimbursed_on: s?.reimbursed_on || '', notes: s?.notes || '',
});

function SubscriptionDrawer({ open, subscription, categories, defaultCategory, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState(blank(null));
  const [saving, setSaving] = useState(false);
  const everyone = useOrgMembershipOptions(open, { includeExited: false });
  const userOptions = useMemo(() => everyone.map((o) => ({ id: o.value, label: o.label, hint: o.hint })), [everyone]);
  useEffect(() => { if (open) setForm(blank(subscription, defaultCategory)); }, [open, subscription, defaultCategory]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const tooMany = form.used_by_ids.length > Number(form.slots || 0);
  const noPayer = form.paid_by === 'employee' && !form.purchased_by_id;
  const datesBad = form.end_date && form.start_date && form.end_date < form.start_date;
  const ready = form.category_id && form.name.trim() && form.start_date && form.end_date && Number(form.slots) >= 1 && !tooMany && !noPayer && !datesBad;

  async function save(e) {
    e.preventDefault();
    const body = {
      category_id: form.category_id, name: form.name.trim(), account_ref: form.account_ref.trim() || null, slots: Number(form.slots), used_by_ids: form.used_by_ids,
      paid_by: form.paid_by, purchased_by_id: form.paid_by === 'employee' ? form.purchased_by_id : null, start_date: form.start_date, end_date: form.end_date,
      cost: form.cost === '' ? null : Number(form.cost), currency: form.currency.trim().toUpperCase() || 'INR', notes: form.notes.trim() || null,
      ...(form.paid_by === 'employee' ? { reimbursement_status: form.reimbursement_status, ...(form.reimbursement_status === 'reimbursed' && form.reimbursed_on ? { reimbursed_on: form.reimbursed_on } : {}) } : {}),
    };
    setSaving(true);
    try {
      if (subscription) await apiClient.patch(`/subscriptions/${subscription.id}`, body); else await apiClient.post('/subscriptions', body);
      pushSuccess(subscription ? 'Subscription updated' : 'Subscription added');
      onSaved(); onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save the subscription'), 'Not saved'); } finally { setSaving(false); }
  }
  async function remove() {
    if (!(await confirmAction(`Delete ${subscription.name} from the register? This cannot be undone.`))) return;
    try { await apiClient.delete(`/subscriptions/${subscription.id}`); pushSuccess('Subscription deleted'); onSaved(); onClose(); } catch (err) { pushError(apiErrorMessage(err, 'Could not delete'), 'Not deleted'); }
  }
  return (
    <Drawer open={open} onClose={onClose} size="lg" tone={subscription ? 'edit' : 'create'} title={subscription ? subscription.name : 'Add subscription'} footer={
      <>
        {subscription && <button type="button" className="btn-ghost mr-auto text-red-600" onClick={remove} disabled={saving}>Delete</button>}
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="subscription-form" className="btn-primary" disabled={saving || !ready} data-testid="save-subscription">{saving ? 'Saving...' : subscription ? 'Save' : 'Add subscription'}</button>
      </>
    }>
      <form id="subscription-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2" data-testid="subscription-form">
        <label className={label}>Category
          <select className={input} aria-label="Category" value={form.category_id} onChange={(e) => set('category_id', e.target.value)} required>
            <option value="">Choose a category...</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={label}>Plan or name
          <input className={input} aria-label="Plan or name" placeholder="e.g. Claude Max, Cursor Pro" maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} required />
        </label>
        <label className={label}>Account / login it is under <span className="font-normal text-tertiary-400">(optional, never a password)</span>
          <input className={input} aria-label="Account" maxLength={200} value={form.account_ref} onChange={(e) => set('account_ref', e.target.value)} />
        </label>
        <label className={label}>Slots (people it can serve)
          <input type="number" min="1" max="10000" className={input} aria-label="Slots" value={form.slots} onChange={(e) => set('slots', e.target.value)} />
        </label>
        <div className={`${label} sm:col-span-2`}>Used by
          <div className="mt-1"><MultiSelectDropdown value={form.used_by_ids} onChange={(ids) => set('used_by_ids', ids)} options={userOptions} placeholder="Select the people using it" searchPlaceholder="Search employees..." emptyMessage="No employees found." /></div>
          <span className={`mt-0.5 block text-[11px] ${tooMany ? 'text-red-600' : 'text-tertiary-500'}`}>{form.used_by_ids.length} of {form.slots || 0} slots used{tooMany ? ': add slots or take someone off' : `, ${Math.max(0, Number(form.slots || 0) - form.used_by_ids.length)} free`}.</span>
        </div>
        <label className={label}>Start date
          <input type="date" className={input} aria-label="Start date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} required />
        </label>
        <label className={label}>End date <span className="text-red-600">*</span>
          <input type="date" className={input} aria-label="End date" value={form.end_date} min={form.start_date || undefined} onChange={(e) => set('end_date', e.target.value)} required />
          <span className={`mt-0.5 block text-[11px] ${datesBad ? 'text-red-600' : 'text-tertiary-500'}`}>{datesBad ? 'The end date is before the start date.' : 'The date it runs out, so it can be followed to its end.'}</span>
        </label>
        <label className={label}>Cost <span className="font-normal text-tertiary-400">(for the whole period)</span>
          <span className="mt-1 flex gap-2">
            <input type="number" min="0" step="0.01" className={`${input} mt-0`} aria-label="Cost" value={form.cost} onChange={(e) => set('cost', e.target.value)} />
            <input className={`${input} mt-0 w-20`} aria-label="Currency" maxLength={3} value={form.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
          </span>
        </label>
        <label className={label}>Who paid
          <select className={input} aria-label="Who paid" value={form.paid_by} onChange={(e) => set('paid_by', e.target.value)}>
            <option value="company">The company paid</option>
            <option value="employee">An employee paid and will claim it back</option>
          </select>
        </label>
        {form.paid_by === 'employee' && (
          <>
            <div className={label}>Paid by (will claim)
              <SearchableSelect value={form.purchased_by_id} onChange={(v) => set('purchased_by_id', v)} options={everyone} allowClear className="mt-1" placeholder="Choose the employee" searchPlaceholder="Search people..." ariaLabel="Paid by" />
            </div>
            <label className={label}>Reimbursement
              <select className={input} aria-label="Reimbursement" value={form.reimbursement_status} onChange={(e) => set('reimbursement_status', e.target.value)}>
                <option value="pending">Not claimed yet</option>
                <option value="claimed">Claimed, waiting</option>
                <option value="reimbursed">Reimbursed</option>
              </select>
            </label>
            {form.reimbursement_status === 'reimbursed' && (
              <label className={label}>Reimbursed on
                <input type="date" className={input} aria-label="Reimbursed on" value={form.reimbursed_on} onChange={(e) => set('reimbursed_on', e.target.value)} />
                <span className="mt-0.5 block text-[11px] text-tertiary-500">Left empty, today is used.</span>
              </label>
            )}
          </>
        )}
        <label className={`${label} sm:col-span-2`}>Notes
          <textarea rows={3} className={input} maxLength={2000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
      </form>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
function UsersDrawer({ subscription, onClose }) {
  return (
    <Drawer open={Boolean(subscription)} onClose={onClose} size="md" title={subscription ? `${subscription.name}: who uses it` : ''}>
      {subscription && (
        <div className="space-y-3" data-testid="subscription-users">
          <p className="text-sm text-tertiary-600">{subscription.used} of {subscription.slots} slots used, {subscription.free} free. {day(subscription.start_date)} to {day(subscription.end_date)}.</p>
          <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
            {subscription.used_by.map((u) => <li key={u.id} className="px-3 py-2 text-sm">{u.name}{u.employee_code && <span className="ml-1 text-xs text-tertiary-500">{u.employee_code}</span>}</li>)}
            {subscription.used_by.length === 0 && <li className="px-3 py-3 text-xs text-tertiary-500">Nobody is using it yet.</li>}
          </ul>
        </div>
      )}
    </Drawer>
  );
}

function ApproveDrawer({ request, subscriptions, onClose, onDone }) {
  const { pushError, pushSuccess } = useAlerts();
  const [mode, setMode] = useState('new');
  const [slots, setSlots] = useState(1);
  const [existing, setExisting] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const room = useMemo(() => (request ? subscriptions.filter((s) => s.category_id === request.category_id && s.status !== 'expired' && s.free > 0) : []), [request, subscriptions]);
  useEffect(() => { if (request) { setMode(room.length ? 'existing' : 'new'); setSlots(1); setExisting(room[0]?.id || ''); setNote(''); } }, [request]); // eslint-disable-line react-hooks/exhaustive-deps
  async function approve() {
    setBusy(true);
    try {
      await apiClient.post(`/subscription-requests/${request.id}/approve`, mode === 'existing' ? { subscription_id: existing, ...(note ? { note } : {}) } : { slots: Number(slots), ...(note ? { note } : {}) });
      pushSuccess('Request approved'); onDone(); onClose();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not approve'), 'Not approved'); } finally { setBusy(false); }
  }
  return (
    <Drawer open={Boolean(request)} onClose={onClose} size="md" title="Approve the request" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn-primary" data-testid="confirm-approve" onClick={approve} disabled={busy || (mode === 'existing' && !existing)}>{busy ? 'Approving...' : 'Approve'}</button>
      </>
    }>
      {request && (
        <div className="space-y-3 text-sm">
          <div className="rounded-xl border border-tertiary-100 bg-tertiary-50/60 px-3 py-2">
            <p className="font-medium text-tertiary-900">{request.requester} asks for {request.tool_name} ({request.category})</p>
            <p className="text-xs text-tertiary-500">{day(request.needed_from)} to {day(request.needed_until)} - {request.will_claim ? 'will claim the cost back' : 'will not claim'}{request.est_cost !== null ? ` - about ${money(request.est_cost, request.currency)}` : ''}</p>
            <p className="mt-1 text-tertiary-700">{request.reason}</p>
          </div>
          <div className="space-y-2" role="radiogroup" aria-label="How to approve">
            <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={mode === 'new'} onChange={() => setMode('new')} /><span><b>A new subscription</b><span className="block text-xs text-tertiary-500">Added to the register with these dates{request.will_claim ? ' and the reimbursement to follow' : ''}.</span></span></label>
            {mode === 'new' && <label className={`${label} ml-6`}>Slots<input type="number" min="1" className={`${input} w-28`} value={slots} onChange={(e) => setSlots(e.target.value)} /></label>}
            <label className={`flex items-start gap-2 ${room.length ? '' : 'opacity-50'}`}><input type="radio" className="mt-1" disabled={!room.length} checked={mode === 'existing'} onChange={() => setMode('existing')} /><span><b>A free slot on one we already have</b><span className="block text-xs text-tertiary-500">{room.length ? 'The person is added as a user of it.' : 'No subscription in this category has a free slot.'}</span></span></label>
            {mode === 'existing' && (
              <select className={`${input} ml-6 w-auto`} aria-label="Subscription" value={existing} onChange={(e) => setExisting(e.target.value)}>
                {room.map((s) => <option key={s.id} value={s.id}>{s.name} - {s.free} free until {day(s.end_date)}</option>)}
              </select>
            )}
          </div>
          <label className={label}>Note for the requester <span className="font-normal text-tertiary-400">(optional)</span><textarea rows={2} className={input} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
function Requests({ subscriptions, onDecided }) {
  const { pushError, pushSuccess } = useAlerts();
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState(null);
  const [approving, setApproving] = useState(null);
  const load = useCallback(() => {
    apiClient.get('/subscription-requests', { params: { status } }).then(({ data }) => setRows(data.data.requests)).catch((err) => { setRows([]); pushError(apiErrorMessage(err, 'Could not load the requests'), 'Something went wrong'); });
  }, [status, pushError]);
  useEffect(() => { load(); }, [load]);
  async function reject(r) {
    const why = await promptAction('Why is it rejected? (required)', '', { title: `Reject ${r.requester}'s request`, confirmLabel: 'Reject', danger: true });
    if (!why) return;
    try { await apiClient.post(`/subscription-requests/${r.id}/reject`, { note: why.trim() }); pushSuccess('Request rejected'); load(); onDecided(); } catch (err) { pushError(apiErrorMessage(err, 'Could not reject'), 'Not rejected'); }
  }
  const columns = [
    { key: 'who', header: 'Requested by', render: (r) => <span>{r.requester}{r.employee_code && <span className="ml-1 text-xs text-tertiary-500">{r.employee_code}</span>}</span> },
    { key: 'tool', header: 'Subscription', render: (r) => <span><b>{r.tool_name}</b><span className="block text-xs text-tertiary-500">{r.category}</span></span> },
    { key: 'dates', header: 'Needed', render: (r) => `${day(r.needed_from)} to ${day(r.needed_until)}` },
    { key: 'claim', header: 'Claim it back?', render: (r) => <Pill tone={r.will_claim ? 'amber' : 'gray'}>{r.will_claim ? 'Yes, will claim' : 'No'}</Pill> },
    { key: 'cost', header: 'Estimated cost', render: (r) => money(r.est_cost, r.currency) || muted() },
    { key: 'reason', header: 'Why', render: (r) => <span className="line-clamp-2 max-w-[18rem]" title={r.reason}>{r.reason}</span> },
    { key: 'status', header: 'Status', render: (r) => <span><Pill tone={REQUEST_TONE[r.status]}>{r.status[0].toUpperCase() + r.status.slice(1)}</Pill>{r.decision_note && <span className="mt-0.5 block max-w-[14rem] text-xs text-tertiary-500" title={r.decision_note}>{r.decision_note}</span>}</span> },
    { key: 'act', header: '', render: (r) => (r.status === 'pending' ? (
      <span className="flex gap-1">
        <button type="button" className="btn-primary px-3 py-1 text-xs" data-testid="approve-request" onClick={() => setApproving(r)}>Approve</button>
        <button type="button" className="btn-secondary px-3 py-1 text-xs" data-testid="reject-request" onClick={() => reject(r)}>Reject</button>
      </span>
    ) : null) },
  ];
  return (
    <div className="space-y-3" data-testid="subscription-requests">
      <div className="flex gap-2" role="group" aria-label="Filter requests">
        {[['pending', 'Waiting for a decision'], ['all', 'All requests']].map(([k, l]) => (
          <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${status === k ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-600'}`}>{l}</button>
        ))}
      </div>
      <DataTable columns={columns} rows={rows || []} loading={rows === null} emptyLabel={status === 'pending' ? 'No request is waiting for a decision.' : 'No requests yet.'} />
      <ApproveDrawer request={approving} subscriptions={subscriptions} onClose={() => setApproving(null)} onDone={() => { load(); onDecided(); }} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
function ByPerson({ onPick }) {
  const { pushError } = useAlerts();
  const [expired, setExpired] = useState(false);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    apiClient.get('/subscriptions/people', { params: expired ? { include_expired: '1' } : {} }).then(({ data }) => setRows(data.data.people)).catch((err) => { setRows([]); pushError(apiErrorMessage(err, 'Could not load'), 'Something went wrong'); });
  }, [expired, pushError]);
  const shown = (rows || []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const columns = [
    { key: 'name', header: 'Person', render: (p) => <span className="font-medium text-tertiary-900">{p.name}{p.employee_code && <span className="ml-1 text-xs font-normal text-tertiary-500">{p.employee_code}</span>}</span> },
    { key: 'count', header: 'Subscriptions', render: (p) => <Count n={p.count} testid="person-count" onClick={() => onPick(p.id)} /> },
    { key: 'tools', header: 'Which', render: (p) => <span className="flex flex-wrap gap-1">{p.subscriptions.map((s) => <Pill key={s.id} tone={STATUS_TONE[s.status]}>{s.name}</Pill>)}</span> },
  ];
  return (
    <div className="space-y-3" data-testid="subscriptions-by-person">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a person" aria-label="Search a person" className="w-64 rounded-xl border py-2 pl-9 pr-3 text-sm" /></label>
        <label className="flex items-center gap-2 text-xs text-tertiary-600"><input type="checkbox" checked={expired} onChange={(e) => setExpired(e.target.checked)} /> Include expired ones</label>
      </div>
      <DataTable columns={columns} rows={shown} loading={rows === null} emptyLabel="Nobody is using a subscription yet." />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
/**
 * People > Subscriptions: the AI / tool subscriptions the company holds. Categories with their slots, who uses each, the dates (active or
 * expiring), who paid and whether a reimbursement is done, a by-person view, and the requests waiting for approval.
 */
export default function SubscriptionsPage() {
  const { pushError, pushSuccess } = useAlerts();
  const [view, setView] = useState('register');
  const [data, setData] = useState(null);
  const [pending, setPending] = useState(0);
  const [filters, setFilters] = useState({ category_id: '', status: '', reimbursement: '', person_id: '', q: '' });
  const [debounced, setDebounced] = useState('');
  const [drawer, setDrawer] = useState({ open: false, subscription: null });
  const [usersOf, setUsersOf] = useState(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const everyone = useOrgMembershipOptions(true, { includeExited: true });

  useEffect(() => { const t = setTimeout(() => setDebounced(filters.q), 300); return () => clearTimeout(t); }, [filters.q]);
  const params = useMemo(() => Object.fromEntries(Object.entries({ ...filters, q: debounced }).filter(([, v]) => v)), [filters, debounced]);
  const load = useCallback(() => {
    apiClient.get('/subscriptions', { params }).then(({ data: res }) => setData(res.data)).catch((err) => { setData({ categories: [], rows: [], totals: {} }); pushError(apiErrorMessage(err, 'Could not load the subscriptions'), 'Something went wrong'); });
  }, [params, pushError]);
  useEffect(() => { load(); }, [load]);
  const loadPending = useCallback(() => { apiClient.get('/subscription-requests/count').then(({ data: res }) => setPending(res.data.pending)).catch(() => setPending(0)); }, []);
  useEffect(() => { loadPending(); }, [loadPending]);
  // the free-slot picker needs every subscription, not the filtered rows
  const [allRows, setAllRows] = useState([]);
  useEffect(() => { apiClient.get('/subscriptions').then(({ data: res }) => setAllRows(res.data.rows)).catch(() => setAllRows([])); }, [data]);

  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  const show = (patch) => { setFilters((f) => ({ ...f, ...patch })); setView('register'); };
  const filtered = Object.values({ ...filters }).some(Boolean);
  const totals = data?.totals || {};
  const categories = data?.categories || [];

  async function setClaim(row, status) {
    try { await apiClient.patch(`/subscriptions/${row.id}`, { reimbursement_status: status }); pushSuccess(status === 'reimbursed' ? 'Marked as reimbursed' : 'Reimbursement updated'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not update'), 'Not saved'); }
  }

  const columns = [
    { key: 'name', header: 'Subscription', render: (r) => <span><b className="text-tertiary-900">{r.name}</b>{r.account_ref && <span className="block text-xs text-tertiary-500">{r.account_ref}</span>}</span> },
    { key: 'category', header: 'Category', render: (r) => r.category },
    { key: 'users', header: 'Users / slots', render: (r) => <span data-testid="slots-cell"><Count n={r.used} testid="users-count" onClick={() => setUsersOf(r)}>{r.used}</Count><span className="text-tertiary-500"> / {r.slots}</span>{r.free > 0 && <span className="ml-1 text-xs text-green-700">{r.free} free</span>}</span> },
    { key: 'period', header: 'Runs', render: (r) => <span>{day(r.start_date)} to {day(r.end_date)}<span className="block"><Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill> <span className="text-xs text-tertiary-500">{leftLabel(r)}</span></span></span> },
    { key: 'paid', header: 'Paid by', render: (r) => (r.paid_by === 'employee' ? (r.purchased_by?.name || 'Employee') : 'Company') },
    { key: 'cost', header: 'Cost', render: (r) => money(r.cost, r.currency) || muted() },
    { key: 'claim', header: 'Reimbursement', render: (r) => (r.paid_by === 'employee' ? (
      <span onClick={(e) => e.stopPropagation()}>
        <select aria-label={`Reimbursement for ${r.name}`} data-testid="claim-select" className="rounded-lg border px-2 py-1 text-xs" value={r.reimbursement_status} onChange={(e) => setClaim(r, e.target.value)}>
          {['pending', 'claimed', 'reimbursed'].map((k) => <option key={k} value={k}>{CLAIM_LABEL[k]}</option>)}
        </select>
        {r.reimbursement_status === 'reimbursed' && r.reimbursed_on && <span className="mt-0.5 block text-[11px] text-tertiary-500">on {day(r.reimbursed_on)}</span>}
      </span>
    ) : <Pill tone="gray">{CLAIM_LABEL.not_needed}</Pill>) },
    { key: 'open', header: '', render: (r) => <button type="button" className="btn-ghost text-xs" onClick={(e) => { e.stopPropagation(); setDrawer({ open: true, subscription: r }); }}>Open</button> },
  ];

  const stat = (text, n, patch, testid, tone) => (
    <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3"><p className="text-xs text-tertiary-500">{text}</p><p className="mt-0.5 text-xl font-semibold">{patch ? <Count n={n} onClick={() => show(patch)} testid={testid} tone={tone} /> : <span className="tabular-nums">{n ?? 0}</span>}</p></div>
  );

  return (
    <div className="space-y-4" data-testid="subscriptions-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Subscriptions view">
          {[['register', 'Subscriptions'], ['people', 'By person'], ['requests', 'Requests'], ['mine', 'My subscriptions']].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} data-testid={`view-${k}`} onClick={() => setView(k)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${view === k ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-200 bg-white text-tertiary-700 hover:bg-primary-50'}`}>
              {l}{k === 'requests' && pending > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[10px] text-white" data-testid="pending-count">{pending}</span>}
            </button>
          ))}
        </div>
        {view !== 'mine' && <div className="flex gap-2">
          <button type="button" className="btn-secondary inline-flex items-center gap-2" data-testid="manage-categories" onClick={() => setCategoriesOpen(true)}><Settings2 className="h-4 w-4" /> Categories</button>
          <button type="button" className="btn-primary inline-flex items-center gap-2" data-testid="add-subscription" onClick={() => setDrawer({ open: true, subscription: null })} disabled={categories.length === 0} title={categories.length === 0 ? 'Add a category first' : undefined}><Plus className="h-4 w-4" /> Add subscription</button>
        </div>}
      </div>

      {view === 'register' && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="subscription-totals">
            {stat('Running subscriptions', totals.running, { status: 'all', category_id: '' }, 'total-running')}
            <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-3"><p className="text-xs text-tertiary-500">Slots used / held</p><p className="mt-0.5 text-xl font-semibold tabular-nums">{totals.used ?? 0} / {totals.slots ?? 0}</p></div>
            {stat('Expiring within 30 days', totals.expiring, { status: 'expiring' }, 'total-expiring', 'text-amber-700')}
            {stat('Expired', totals.expired, { status: 'expired' }, 'total-expired', 'text-red-700')}
            {stat('To reimburse', totals.to_reimburse, { reimbursement: 'open' }, 'total-reimburse', 'text-amber-700')}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="subscription-categories-cards">
            {categories.map((c) => (
              <div key={c.id} className={`rounded-2xl border bg-white p-4 ${filters.category_id === c.id ? 'border-primary-600 ring-1 ring-primary-200' : 'border-tertiary-100'}`} data-testid="category-card">
                <div className="flex items-center justify-between gap-2">
                  <button type="button" className="text-left font-semibold text-tertiary-900 hover:text-primary-700" onClick={() => set('category_id', filters.category_id === c.id ? '' : c.id)} aria-pressed={filters.category_id === c.id}>{c.name}</button>
                  <span className="text-xs text-tertiary-500">{c.running} running</span>
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-xs text-tertiary-500">
                  <div><dt>Subscriptions</dt><dd className="text-base font-semibold text-tertiary-900"><Count n={c.subscriptions} testid="card-subscriptions" onClick={() => show({ category_id: c.id, status: '' })} /></dd></div>
                  <div><dt>Slots used</dt><dd className="text-base font-semibold text-tertiary-900 tabular-nums">{c.used} / {c.slots}</dd></div>
                  <div><dt>People</dt><dd className="text-base font-semibold text-tertiary-900"><Count n={c.people} testid="card-people" onClick={() => show({ category_id: c.id, status: 'active' })} /></dd></div>
                  <div><dt>Expiring</dt><dd className="text-base font-semibold"><Count n={c.expiring} testid="card-expiring" tone="text-amber-700" onClick={() => show({ category_id: c.id, status: 'expiring' })} /></dd></div>
                  <div><dt>Expired</dt><dd className="text-base font-semibold"><Count n={c.expired} testid="card-expired" tone="text-red-700" onClick={() => show({ category_id: c.id, status: 'expired' })} /></dd></div>
                  <div><dt>To reimburse</dt><dd className="text-base font-semibold"><Count n={c.to_reimburse} testid="card-reimburse" tone="text-amber-700" onClick={() => show({ category_id: c.id, reimbursement: 'open' })} /></dd></div>
                </dl>
              </div>
            ))}
            {data && categories.length === 0 && <p className="rounded-2xl border border-dashed border-tertiary-200 p-4 text-sm text-tertiary-500 sm:col-span-2 xl:col-span-3">No categories yet. Use Categories to add the tools you subscribe to (for example Claude, Cursor), then add the subscriptions.</p>}
          </div>

          <div className="flex flex-wrap items-end gap-3" data-testid="subscription-filters">
            <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" /><input value={filters.q} onChange={(e) => set('q', e.target.value)} placeholder="Search tool, person, account" aria-label="Search subscriptions" className="w-64 rounded-xl border py-2 pl-9 pr-3 text-sm" /></label>
            <label className={label}>Status
              <select className={`${input} w-40`} aria-label="Status" value={filters.status} onChange={(e) => set('status', e.target.value)}>
                <option value="">All</option><option value="active">Active</option><option value="expiring">Expiring soon</option><option value="expired">Expired</option><option value="upcoming">Starts later</option>
              </select>
            </label>
            <label className={label}>Reimbursement
              <select className={`${input} w-44`} aria-label="Reimbursement filter" value={filters.reimbursement} onChange={(e) => set('reimbursement', e.target.value)}>
                <option value="">All</option><option value="open">Still to reimburse</option><option value="pending">Not claimed yet</option><option value="claimed">Claimed, waiting</option><option value="reimbursed">Reimbursed</option>
              </select>
            </label>
            <div className="w-56 text-xs font-medium text-tertiary-600">Person
              <SearchableSelect value={filters.person_id} onChange={(v) => set('person_id', v)} options={everyone} allowClear className="mt-1" placeholder="Anyone" searchPlaceholder="Search people..." ariaLabel="Filter by person" />
            </div>
            {filtered && <button type="button" className="btn-ghost text-xs" onClick={() => setFilters({ category_id: '', status: '', reimbursement: '', person_id: '', q: '' })}>Clear filters</button>}
          </div>

          <DataTable columns={columns} rows={data?.rows || []} loading={data === null} emptyLabel={filtered ? 'No subscription matches these filters.' : 'No subscriptions yet. Add the first one.'} onRowClick={(r) => setDrawer({ open: true, subscription: r })} />
        </>
      )}
      {view === 'people' && <ByPerson onPick={(id) => show({ person_id: id, status: '' })} />}
      {view === 'mine' && <MySubscriptionsPage />}
      {view === 'requests' && <Requests subscriptions={allRows} onDecided={() => { loadPending(); load(); }} />}

      <SubscriptionDrawer open={drawer.open} subscription={drawer.subscription} categories={categories} defaultCategory={filters.category_id} onClose={() => setDrawer({ open: false, subscription: null })} onSaved={load} />
      <UsersDrawer subscription={usersOf} onClose={() => setUsersOf(null)} />
      <CategoriesModal open={categoriesOpen} categories={categories} onClose={() => setCategoriesOpen(false)} onChanged={load} />
    </div>
  );
}
