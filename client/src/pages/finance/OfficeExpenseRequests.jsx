import { useCallback, useEffect, useState } from 'react';
import { Paperclip, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction, promptAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';

// Office (group) expense requests: electricity, internet, office supplies and the like. Listed people file them with the bill here
// (Finance > Expenses > Group expense); the group superadmin approves them in Group Dashboard > Group Expenses > Requests,
// and an approved request becomes a Group Charge of the requester's company (Finance > Group Charges). Not for an employee's own reimbursement.

const BASE = '/group-expenses/requests';
const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];
const PAY_MODES = [['neft', 'NEFT'], ['upi', 'UPI'], ['imps', 'IMPS'], ['rtgs', 'RTGS'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['swift', 'SWIFT'], ['other', 'Other']];
const STATUS = { pending: ['amber', 'Waiting for approval'], approved: ['green', 'Approved'], rejected: ['red', 'Rejected'], cancelled: ['gray', 'Cancelled'] };
const money = (r) => `${r.currency === 'INR' ? '₹' : `${r.currency} `}${Number(r.amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const label = 'block text-xs font-medium text-tertiary-600';
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';

export async function downloadRequestFile(requestId, file) {
  const res = await apiClient.get(`${BASE}/${requestId}/files/${file.index}`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = file.name; a.click();
  URL.revokeObjectURL(url);
}

export function RequestFiles({ requestId, files }) {
  const { pushError } = useAlerts();
  return (
    <span className="flex flex-col items-start gap-0.5">
      {files.map((f) => <button key={f.index} type="button" className="inline-flex max-w-[14rem] items-center gap-1 text-xs font-medium text-primary-700 hover:underline" onClick={() => downloadRequestFile(requestId, f).catch(() => pushError('Could not open the file', 'Something went wrong'))} data-testid="ge-request-file" title={f.name}><Paperclip className="h-3 w-3 shrink-0" /><span className="truncate">{f.name}</span></button>)}
    </span>
  );
}

function NewRequest({ open, request, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [options, setOptions] = useState({ categories: [], companies: [] });
  const [v, setV] = useState(null);
  const [files, setFiles] = useState([]);
  // documents of the request being changed that are to be taken off
  const [dropped, setDropped] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setFiles([]);
    setDropped([]);
    setV(request
      ? { category_id: request.category.id, company_id: request.company?.id || '', expense_date: request.expense_date, title: request.title, amount: request.amount, currency: request.currency, vendor_name: request.vendor_name || '', notes: request.notes || '' }
      : { category_id: '', company_id: '', expense_date: new Date().toLocaleDateString('en-CA'), title: '', amount: '', currency: 'INR', vendor_name: '', notes: '' });
    apiClient.get(`${BASE}/options`).then(({ data }) => setOptions(data.data)).catch((err) => pushError(apiErrorMessage(err), 'Something went wrong'));
  }, [open, request]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const kept = request ? request.files.filter((f) => !dropped.includes(f.index)).length : 0;
    if (!files.length && !kept) { pushError('Attach the bill or another document', 'Document needed'); return; }
    const body = new FormData();
    for (const [k, x] of Object.entries(v)) body.append(k, x);
    if (dropped.length) body.append('remove_files', dropped.join(','));
    files.forEach((f) => body.append('files', f));
    setBusy(true);
    try {
      if (request) await apiClient.patch(`${BASE}/${request.id}`, body);
      else await apiClient.post(BASE, body);
      pushSuccess(request ? 'Request updated and sent for approval.' : 'Request sent for approval.', request ? 'Updated' : 'Sent');
      onSaved(); onClose();
    } catch (err) { pushError(apiErrorMessage(err), request ? 'Could not save' : 'Could not send'); } finally { setBusy(false); }
  }
  return (
    <Drawer open={open} title={request ? 'Change the request' : 'Request an office expense'} onClose={onClose} size="md">
      {v && (
        <form onSubmit={save} className="space-y-3" data-testid="ge-request-form">
          <label className={label}>What was it for<input required maxLength={150} className={input} value={v.title} onChange={set('title')} placeholder="Electricity bill, November" data-testid="ge-request-title" /></label>
          <label className={label}>Category<select required className={input} value={v.category_id} onChange={set('category_id')} data-testid="ge-request-category"><option value="">Choose a category</option>{options.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <div className="grid grid-cols-2 gap-3">
            <label className={label}>Amount<input required type="number" min="0.01" step="0.01" className={input} value={v.amount} onChange={set('amount')} data-testid="ge-request-amount" /></label>
            <label className={label}>Currency<select className={input} value={v.currency} onChange={set('currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          </div>
          <label className={label}>Date of the expense<input required type="date" className={input} value={v.expense_date} onChange={set('expense_date')} /></label>
          <label className={label}>Company it belongs to<select className={input} value={v.company_id} onChange={set('company_id')}><option value="">The group (no single company)</option>{options.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className={label}>Paid / payable to<input maxLength={120} className={input} value={v.vendor_name} onChange={set('vendor_name')} placeholder="Torrent Power" /></label>
          <label className={label}>Notes<textarea rows={2} maxLength={2000} className={input} value={v.notes} onChange={set('notes')} /></label>
          {request && request.files.length > 0 && (
            <div className={label}>Documents on the request
              <ul className="mt-1 space-y-1">{request.files.map((f) => (
                <li key={f.index} className="flex items-center justify-between gap-2 text-sm font-normal text-tertiary-800"><span className={dropped.includes(f.index) ? 'line-through text-tertiary-400' : ''}>{f.name}</span><button type="button" className="text-xs font-medium text-danger-600 hover:underline" onClick={() => setDropped((d) => (d.includes(f.index) ? d.filter((i) => i !== f.index) : [...d, f.index]))} data-testid="ge-request-file-remove">{dropped.includes(f.index) ? 'Keep' : 'Remove'}</button></li>
              ))}</ul>
            </div>
          )}
          <label className={label}>{request ? 'Add more documents' : 'Bill or document'} (up to 5 files)<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.doc,.docx" className={input} onChange={(e) => setFiles([...e.target.files].slice(0, 5))} data-testid="ge-request-files" /></label>
          <button type="submit" className="btn-primary" disabled={busy} data-testid="ge-request-send">{busy ? (request ? 'Saving…' : 'Sending…') : (request ? 'Save changes' : 'Send for approval')}</button>
        </form>
      )}
    </Drawer>
  );
}

function ApproveDrawer({ request, onClose, onDone }) {
  const { pushError, pushSuccess } = useAlerts();
  const [wallets, setWallets] = useState([]);
  const [walletId, setWalletId] = useState('');
  const [mode, setMode] = useState('neft');
  const [busy, setBusy] = useState(false);
  const [paidOn, setPaidOn] = useState('');
  const paying = request?.status === 'approved'; // already approved: this only records the payment
  useEffect(() => {
    if (!request) return;
    setWalletId('');
    setPaidOn(new Date().toLocaleDateString('en-CA'));
    apiClient.get('/group-expenses/wallets', { params: { currency: request.currency } }).then(({ data }) => setWallets(data.data)).catch(() => setWallets([]));
  }, [request]);
  async function approve(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const payment = walletId ? { wallet_payment: { wallet_id: walletId, mode, date: paidOn } } : {};
      if (paying) await apiClient.post(`${BASE}/${request.id}/pay`, payment);
      else await apiClient.post(`${BASE}/${request.id}/decide`, { status: 'approved', ...payment });
      pushSuccess(paying ? 'Marked paid. The amount has left the wallet.' : walletId ? 'Approved, and the amount has left the wallet.' : 'Approved. Not paid yet: use Mark paid when it is.', paying ? 'Paid' : 'Approved'); onDone(); onClose();
    } catch (err) { pushError(apiErrorMessage(err), paying ? 'Could not mark paid' : 'Could not approve'); } finally { setBusy(false); }
  }
  return (
    <Drawer open={Boolean(request)} title={paying ? 'Mark paid from a wallet' : 'Approve office expense'} onClose={onClose} size="md">
      {request && (
        <form onSubmit={approve} className="space-y-3" data-testid="ge-approve-form">
          <p className="text-sm text-tertiary-800"><span className="font-semibold">{request.title}</span> · {money(request)} · {request.category.name}<br />Asked by {request.requested_by.name}, dated {request.expense_date}</p>
          {request.notes && <p className="text-sm text-tertiary-600">{request.notes}</p>}
          <RequestFiles requestId={request.id} files={request.files} />
          <label className={label}>{paying ? 'Pay from wallet' : 'Pay from wallet (leave empty to approve without paying)'}<select required={paying} className={input} value={walletId} onChange={(e) => setWalletId(e.target.value)} data-testid="ge-approve-wallet"><option value="">{paying ? 'Choose a wallet' : 'Not paid yet'}</option>{wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          {walletId && <label className={label}>How it was paid<select className={input} value={mode} onChange={(e) => setMode(e.target.value)}>{PAY_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
          {walletId && <label className={label}>Paid on<input required type="date" className={input} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>}
          {!wallets.length && <p className="text-xs text-amber-700">No active {request.currency} wallet in Book Keeping.</p>}
          <button type="submit" className="btn-primary" disabled={busy || (paying && !walletId)} data-testid="ge-approve-confirm">{paying ? 'Mark paid' : walletId ? 'Approve and mark paid' : 'Approve only'}</button>
        </form>
      )}
    </Drawer>
  );
}

/** Who may file requests: every employee, or only the people listed by email. Approvers only. */
function Requesters() {
  const { pushError, pushSuccess } = useAlerts();
  const [people, setPeople] = useState([]);
  const [open, setOpen] = useState(true);
  const [email, setEmail] = useState('');
  const fail = (err) => pushError(apiErrorMessage(err), 'Something went wrong');
  useEffect(() => { apiClient.get(`${BASE}/people`).then(({ data }) => { setPeople(data.data.people); setOpen(data.data.open); }).catch(fail); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function add(e) {
    e.preventDefault();
    try { const { data } = await apiClient.post(`${BASE}/people`, { email }); setPeople(data.data.people); setEmail(''); pushSuccess('They can now request office expenses.', 'Added'); } catch (err) { fail(err); }
  }
  async function toggle(next) {
    try { const { data } = await apiClient.put(`${BASE}/open`, { open: next }); setOpen(data.data.open); pushSuccess(next ? 'Every employee can now request office expenses.' : 'Only the people listed below can request office expenses.', 'Saved'); } catch (err) { fail(err); }
  }
  async function remove(p) {
    if (!await confirmAction(`Stop ${p.name || p.email} from requesting office expenses?`)) return;
    try { const { data } = await apiClient.delete(`${BASE}/people/${p.id}`); setPeople(data.data.people); } catch (err) { fail(err); }
  }
  return (
    <div className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="ge-requesters">
      <p className="text-sm font-semibold text-tertiary-900">Who can request office expenses</p>
      <label className="mt-2 flex items-center gap-2 text-sm text-tertiary-800"><input type="checkbox" checked={open} onChange={(e) => toggle(e.target.checked)} data-testid="ge-requests-open" />Every employee can request (under Finance &gt; Expenses &gt; Group expense)</label>
      <p className="mt-2 text-xs text-tertiary-500">{open ? 'Untick it to let only the people listed below request. The list is kept.' : 'Only these people can request. Add the login email of each person.'}</p>
      <form onSubmit={add} className={`mt-2 flex flex-wrap gap-2 ${open ? 'opacity-60' : ''}`}>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" aria-label="Email" className="w-72 max-w-full rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" data-testid="ge-requester-email" />
        <button type="submit" className="btn-secondary" data-testid="ge-requester-add">Add</button>
      </form>
      <ul className="mt-2 flex flex-wrap gap-2">
        {people.map((p) => <li key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-tertiary-200 px-3 py-1 text-xs" data-testid="ge-requester">{p.name ? `${p.name} · ${p.email}` : p.email}<button type="button" onClick={() => remove(p)} aria-label={`Remove ${p.email}`} className="text-tertiary-400 hover:text-danger-600"><Trash2 className="h-3 w-3" /></button></li>)}
        {!people.length && <li className="text-xs text-tertiary-500">Nobody added yet.</li>}
      </ul>
    </div>
  );
}

/** approver: the group superadmin's view (every request, approve / reject, who may ask). Otherwise the person's own requests. */
export default function OfficeExpenseRequests({ approver = false, onChanged }) {
  const { pushError } = useAlerts();
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [approving, setApproving] = useState(null);
  const [filter, setFilter] = useState(approver ? 'pending' : 'all');
  const fail = (err) => pushError(apiErrorMessage(err), 'Something went wrong');
  const load = useCallback(() => apiClient.get(BASE, { params: approver ? { scope: 'all' } : {} }).then(({ data }) => setRows(data.data.requests)).catch((err) => { setRows([]); pushError(apiErrorMessage(err), 'Something went wrong'); }), [approver, pushError]);
  useEffect(() => { load(); }, [load]);
  const changed = () => { load(); onChanged?.(); };
  async function reject(r) {
    const reason = await promptAction(`Why is “${r.title}” rejected?`);
    if (!reason) return;
    try { await apiClient.post(`${BASE}/${r.id}/decide`, { status: 'rejected', reason }); changed(); } catch (err) { fail(err); }
  }
  async function cancel(r) {
    if (!await confirmAction(`Cancel the request “${r.title}”?`)) return;
    try { await apiClient.post(`${BASE}/${r.id}/cancel`, {}); changed(); } catch (err) { fail(err); }
  }
  async function remove(r) {
    const note = r.status === 'approved' ? ' It is approved, so its Group Charge in Finance (and any wallet entry) is removed too.' : '';
    if (!await confirmAction(`Delete the request “${r.title}”?${note} This cannot be undone.`)) return;
    try { await apiClient.delete(`${BASE}/${r.id}`); changed(); } catch (err) { fail(err); }
  }
  if (!rows) return <p className="text-sm text-tertiary-500">Loading...</p>;
  const count = (k) => (k === 'all' ? rows.length : rows.filter((r) => r.status === k).length);
  const shown = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  return (
    <div className="space-y-4" data-testid="ge-requests">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Request status">
          {[['all', 'All'], ['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} data-testid={`ge-request-filter-${k}`} className={`rounded-full border px-3 py-1 text-xs font-medium ${filter === k ? 'border-primary-300 bg-primary-50 text-primary-800' : 'border-tertiary-200 text-tertiary-600'}`}>{l} ({count(k)})</button>)}
        </div>
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setAdding(true)} data-testid="ge-request-new"><Plus className="h-4 w-4" />New request</button>
      </div>
      {!approver && <p className="text-sm text-tertiary-600">For office and company costs such as electricity, internet or office supplies. Money you spent for your own work (your laptop, for example) still goes under My claims.</p>}
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">For</th>{approver && <th className="px-3 py-2">Asked by</th>}<th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Documents</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-t border-tertiary-100 align-top" data-testid="ge-request-row">
                <td className="whitespace-nowrap px-3 py-2">{r.expense_date}</td>
                <td className="min-w-[12rem] px-3 py-2"><span className="font-medium">{r.title}</span><span className="block text-xs text-tertiary-500">{[r.category.name, r.company?.name, r.vendor_name].filter(Boolean).join(' · ')}</span></td>
                {approver && <td className="px-3 py-2">{r.requested_by.name}</td>}
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(r)}</td>
                <td className="px-3 py-2"><RequestFiles requestId={r.id} files={r.files} /></td>
                <td className="px-3 py-2"><Pill tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Pill>{r.decision_reason && <span className="mt-0.5 block max-w-[14rem] text-xs text-danger-600">{r.decision_reason}</span>}{r.decided_by_name && <span className="block text-xs text-tertiary-500">by {r.decided_by_name}</span>}{r.paid_from && <span className="block text-xs font-medium text-success-700" data-testid="ge-request-paid">Paid from {r.paid_from.wallet} · {r.paid_from.mode.toUpperCase()}</span>}{r.can_pay && <span className="block text-xs text-amber-700">Not paid from a wallet</span>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  {r.status === 'pending' && approver && <span className="inline-flex gap-2"><button type="button" className="btn-primary !px-3 !py-1 text-xs" onClick={() => setApproving(r)} data-testid="ge-request-approve">Approve</button><button type="button" className="btn-secondary !px-3 !py-1 text-xs" onClick={() => reject(r)} data-testid="ge-request-reject">Reject</button></span>}
                  {r.can_pay && approver && <button type="button" className="btn-primary !px-3 !py-1 text-xs" onClick={() => setApproving(r)} data-testid="ge-request-pay">Mark paid</button>}
                  {!approver && ['pending', 'rejected'].includes(r.status) && <button type="button" className="mr-3 inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline" onClick={() => setEditing(r)} data-testid="ge-request-edit"><Pencil className="h-3 w-3" aria-hidden="true" />Edit</button>}
                  {r.status === 'pending' && !approver && <button type="button" className="text-xs font-medium text-danger-600 hover:underline" onClick={() => cancel(r)} data-testid="ge-request-cancel">Cancel</button>}
                  {(approver || r.status !== 'approved') && <button type="button" className="ml-3 inline-flex items-center gap-1 text-xs font-medium text-danger-600 hover:underline" onClick={() => remove(r)} data-testid="ge-request-delete"><Trash2 className="h-3 w-3" aria-hidden="true" />Delete</button>}
                </td>
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={approver ? 7 : 6} className="px-3 py-6 text-center text-sm text-tertiary-500">No request here.</td></tr>}
          </tbody>
        </table>
      </div>
      {approver && <Requesters />}
      <NewRequest open={adding || Boolean(editing)} request={editing} onClose={() => { setAdding(false); setEditing(null); }} onSaved={changed} />
      <ApproveDrawer request={approving} onClose={() => setApproving(null)} onDone={changed} />
    </div>
  );
}
