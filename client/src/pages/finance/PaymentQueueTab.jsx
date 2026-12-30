import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Hourglass, ListPlus, Settings2, Wallet } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { promptAction } from '../../lib/confirmAction.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Modal from '../../components/ui/Modal.jsx';
import { FIELD_INPUT } from '../../components/ui/formLayout.jsx';

const money = (n, c = 'INR') => `${c} ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
const STATUS = {
  pending_approval: ['amber', 'Waiting for approval'], approved: ['blue', 'Approved'], exported: ['purple', 'In bank file'],
  paid: ['green', 'Paid'], rejected: ['red', 'Rejected'], cancelled: ['gray', 'Cancelled'],
};
const FILTERS = [['open', 'Open'], ['pending_approval', 'Waiting for approval'], ['approved', 'Approved'], ['exported', 'In bank file'], ['paid', 'Paid'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['all', 'All']];
const VIEWS = [['queue', 'Queue', Hourglass], ['ready', 'Ready to queue', ListPlus], ['settings', 'Levels and account', Settings2]];

/** A failed file download comes back as a blob: read the reason out of it. */
async function downloadError(err, fallback) {
  const blob = err?.response?.data;
  if (blob instanceof Blob) {
    try {
      const body = JSON.parse(await blob.text());
      const problems = body?.error?.problems;
      return problems?.length ? `${body.error.message}: ${problems.join('; ')}` : body?.error?.message || fallback;
    } catch { return fallback; }
  }
  return apiErrorMessage(err, fallback);
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
const fileName = (res, fallback) => /filename="?([^";]+)"?/.exec(res.headers['content-disposition'] || '')?.[1] || fallback;

function PaidDialog({ request, onClose, onPaid }) {
  const { pushError } = useAlerts();
  const [utr, setUtr] = useState('');
  const [date, setDate] = useState(today());
  const [track, setTrack] = useState(false);
  const [wallets, setWallets] = useState([]);
  const [walletId, setWalletId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!track || wallets.length) return;
    apiClient.get('/payments/track/wallets').then(({ data }) => setWallets(data.data || [])).catch(() => setWallets([]));
  }, [track]); // eslint-disable-line react-hooks/exhaustive-deps
  const problem = utr.trim().length < 4 ? 'Enter the bank reference (UTR).' : track && !walletId ? 'Choose the wallet.' : '';
  async function save() {
    setBusy(true);
    try {
      await apiClient.post(`/payment-queue/requests/${request.id}/paid`, { utr: utr.trim(), paid_on: date, ...(track ? { wallet_payment: { wallet_id: walletId, mode: request.amount >= 200000 ? 'rtgs' : 'neft', date } } : {}) });
      onPaid();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not mark it paid'), 'Not saved'); } finally { setBusy(false); }
  }
  return (
    <Modal open title={`Mark paid: ${request.payee_name}`} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" disabled={busy || Boolean(problem)} title={problem} onClick={save}>Mark paid</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-tertiary-600">{request.kind_label} of <strong>{money(request.amount, request.currency)}</strong>{request.period_label ? ` (${request.period_label})` : ''}. The payment is recorded on the {request.kind_label.toLowerCase()} itself, so accounts update as usual.</p>
        <label className="block text-xs font-medium text-tertiary-600">Bank reference (UTR)
          <input className={FIELD_INPUT} value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="From the bank statement or confirmation" data-testid="pq-utr" />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">Paid on
          <input type="date" className={FIELD_INPUT} value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} />Track in a wallet</label>
        {track && (
          <select className={FIELD_INPUT} value={walletId} onChange={(e) => setWalletId(e.target.value)} aria-label="Wallet">
            <option value="">Choose the wallet</option>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        {problem && <p className="text-xs text-danger-600">{problem}</p>}
      </div>
    </Modal>
  );
}

function Settings({ onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [tiers, setTiers] = useState(null);
  const [custom, setCustom] = useState(false);
  const [account, setAccount] = useState(null);
  useEffect(() => {
    apiClient.get('/payment-queue/tiers').then(({ data }) => { setCustom(data.data.custom); setTiers(data.data.tiers.map((t) => ({ ...t, up_to: t.up_to === null ? '' : String(t.up_to) }))); }).catch((e) => pushError(apiErrorMessage(e, 'Could not load the levels'), 'Something went wrong'));
    apiClient.get('/payment-queue/settings').then(({ data }) => setAccount(data.data)).catch(() => setAccount({ bank_name: 'Axis Bank', account_name: '', account_number: '', ifsc: '' }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!tiers || !account) return <p className="text-sm text-tertiary-500">Loading...</p>;
  const setTier = (i, k, v) => setTiers((t) => t.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  async function saveTiers() {
    try {
      const body = tiers.map((t) => ({ up_to: t.up_to === '' ? null : Number(t.up_to), approvals_required: Number(t.approvals_required) }));
      const { data } = await apiClient.put('/payment-queue/tiers', { tiers: body });
      setCustom(data.data.custom); pushSuccess('Approval levels saved'); onSaved();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save the levels'), 'Not saved'); }
  }
  async function saveAccount() {
    try { await apiClient.put('/payment-queue/settings', account); pushSuccess('Paying account saved'); } catch (err) { pushError(apiErrorMessage(err, 'Could not save the account'), 'Not saved'); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="pq-tiers">
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">Approval levels</h3>
        <p className="mt-1 text-xs text-tertiary-500">How many different admins must approve a payment, by its amount in INR. The person who queued a payment can never approve it. A payment in another currency takes the highest level.{!custom && ' These are the default levels; save to make them your own.'}</p>
        <div className="mt-3 space-y-2">
          {tiers.map((t, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-tertiary-600">Up to (INR)
                <input className={`${FIELD_INPUT} w-40`} inputMode="numeric" value={t.up_to} placeholder="No limit" onChange={(e) => setTier(i, 'up_to', e.target.value.replace(/[^\d.]/g, ''))} />
              </label>
              <label className="text-xs text-tertiary-600">Approvers needed
                <select className={`${FIELD_INPUT} w-28`} value={t.approvals_required} onChange={(e) => setTier(i, 'approvals_required', e.target.value)}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
              </label>
              {tiers.length > 1 && <button type="button" className="btn-ghost text-xs" onClick={() => setTiers((x) => x.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          {tiers.length < 6 && <button type="button" className="btn-secondary text-xs" onClick={() => setTiers((x) => [...x, { up_to: '', approvals_required: 1 }])}>Add a level</button>}
          <button type="button" className="btn-primary text-xs" onClick={saveTiers}>Save levels</button>
        </div>
        <p className="mt-2 text-[11px] text-tertiary-500">Leave the Up to box empty on exactly one level: it covers everything above the other limits.</p>
      </section>
      <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="pq-account">
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">Paying account</h3>
        <p className="mt-1 text-xs text-tertiary-500">The bank account the money goes out of. It is written on every bank file as the debit account.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {[['bank_name', 'Bank'], ['account_name', 'Account name'], ['account_number', 'Account number'], ['ifsc', 'IFSC']].map(([k, label]) => (
            <label key={k} className="text-xs text-tertiary-600">{label}
              <input className={FIELD_INPUT} value={account[k] || ''} onChange={(e) => setAccount((a) => ({ ...a, [k]: e.target.value }))} />
            </label>
          ))}
        </div>
        <button type="button" className="btn-primary mt-3 text-xs" onClick={saveAccount}>Save account</button>
      </section>
    </div>
  );
}

/**
 * Finance > Payments: one queue for everything due to be paid (reimbursements, vendor payments, salaries). Approved payments go into a bank
 * upload file; when the bank has paid, the bank reference (UTR) is entered and the payment is recorded on the item itself.
 */
export default function PaymentQueueTab() {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [view, setView] = useState('queue');
  const [filter, setFilter] = useState('open');
  const [data, setData] = useState(null);
  const [ready, setReady] = useState(null);
  const [month, setMonth] = useState(thisMonth());
  const [pick, setPick] = useState([]);
  const [fileIds, setFileIds] = useState([]);
  const [paying, setPaying] = useState(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    apiClient.get('/payment-queue/requests', { params: { status: filter } }).then(({ data: r }) => { if (live) setData(r.data); }).catch((e) => { if (live) { setData({ items: [], counts: {} }); pushError(apiErrorMessage(e, 'Could not load the payment queue'), 'Something went wrong'); } });
    return () => { live = false; };
  }, [filter, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (view !== 'ready') return undefined;
    let live = true;
    setReady(null);
    apiClient.get('/payment-queue/eligible', { params: { month } }).then(({ data: r }) => { if (live) setReady(r.data); }).catch((e) => { if (live) { setReady({ reimbursements: [], vendor_payments: [], salaries: [] }); pushError(apiErrorMessage(e, 'Could not load what is ready to pay'), 'Something went wrong'); } });
    return () => { live = false; };
  }, [view, month, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const readyRows = useMemo(() => (ready ? [...ready.reimbursements, ...ready.vendor_payments, ...ready.salaries].map((r) => ({ ...r, id: `${r.kind}|${r.key}` })) : []), [ready]);
  const counts = data?.counts || {};
  const sumOf = (...s) => s.reduce((t, k) => t + (counts[k]?.amount || 0), 0);
  const countOf = (...s) => s.reduce((t, k) => t + (counts[k]?.count || 0), 0);

  async function run(fn, ok, fail) {
    try { await fn(); if (ok) pushSuccess(ok); refresh(); } catch (err) { pushError(apiErrorMessage(err, fail), 'Not saved'); }
  }
  const queueSelected = () => run(async () => {
    const items = pick.map((id) => { const [kind, ...key] = id.split('|'); return { kind, key: key.join('|') }; });
    const { data: r } = await apiClient.post('/payment-queue/requests', { items });
    setPick([]);
    if (r.data.skipped?.length) pushError(`${r.data.skipped.length} could not be queued: ${r.data.skipped[0].reason}`, 'Some were skipped');
  }, 'Added to the payment queue', 'Could not add to the queue');
  const approve = (r) => run(() => apiClient.post(`/payment-queue/requests/${r.id}/approve`, {}), 'Approved', 'Could not approve');
  async function reject(r) {
    const reason = await promptAction(`Why is the payment to ${r.payee_name} rejected?`, '');
    if (reason && reason.trim().length >= 3) await run(() => apiClient.post(`/payment-queue/requests/${r.id}/reject`, { reason: reason.trim() }), 'Rejected', 'Could not reject');
  }
  async function cancel(r) {
    const reason = await promptAction(`Why is the payment to ${r.payee_name} cancelled?`, '');
    if (reason && reason.trim().length >= 3) await run(() => apiClient.post(`/payment-queue/requests/${r.id}/cancel`, { reason: reason.trim() }), 'Cancelled', 'Could not cancel');
  }
  async function exportFile() {
    try {
      const res = await apiClient.post('/payment-queue/export', { ids: fileIds }, { responseType: 'blob' });
      saveBlob(res.data, fileName(res, 'payments.xlsx'));
      setFileIds([]); pushSuccess('Bank file downloaded. These payments are now "In bank file"'); refresh();
    } catch (err) { pushError(await downloadError(err, 'Could not make the bank file'), 'Bank file not made'); }
  }
  async function again(ref) {
    try { const res = await apiClient.get(`/payment-queue/batches/${ref}/file`, { responseType: 'blob' }); saveBlob(res.data, fileName(res, `${ref}.xlsx`)); } catch (err) { pushError(await downloadError(err, 'Could not download the file'), 'Not downloaded'); }
  }

  const queueColumns = [
    { key: 'payee', header: 'Pay to', render: (r) => <span><span className="font-medium text-tertiary-900">{r.payee_name}</span><span className="block text-xs text-tertiary-500">{r.kind_label}{r.period_label ? ` · ${r.period_label}` : ''}</span>{r.bank_missing && <span className="block text-[11px] text-warning-700">Bank details missing</span>}</span> },
    { key: 'amount', header: 'Amount', render: (r) => <span className="whitespace-nowrap tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'status', header: 'Status', render: (r) => <span><Pill tone={STATUS[r.status]?.[0]}>{STATUS[r.status]?.[1] || r.status}</Pill>{r.status === 'pending_approval' && <span className="block text-[11px] text-tertiary-500">{r.approvals_given} of {r.approvals_required} approvals</span>}{r.closed_reason && <span className="block max-w-[14rem] text-[11px] text-tertiary-500">{r.closed_reason}</span>}</span> },
    { key: 'who', header: 'Approvals', render: (r) => <span className="text-xs text-tertiary-600">Queued by {r.created_by_name || 'an admin'}{r.approvals.map((a) => <span key={a.user_id} className="block">{a.decision === 'approve' ? 'Approved' : 'Rejected'} by {a.user_name || 'an admin'}</span>)}</span> },
    { key: 'ref', header: 'Bank', render: (r) => <span className="text-xs text-tertiary-600">{r.batch_ref ? <button type="button" className="text-primary-700 underline" onClick={() => again(r.batch_ref)}>{r.batch_ref}</button> : '—'}{r.utr && <span className="block">UTR {r.utr}</span>}{r.paid_on && <span className="block">Paid {r.paid_on}</span>}</span> },
    {
      key: 'act', header: '',
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1">
          {r.status === 'pending_approval' && r.created_by !== user?.id && !r.approvals.some((a) => a.user_id === user?.id) && (
            <><button type="button" className="btn-primary text-xs" onClick={() => approve(r)} data-testid="pq-approve">Approve</button><button type="button" className="btn-ghost text-xs" onClick={() => reject(r)}>Reject</button></>
          )}
          {r.status === 'pending_approval' && r.created_by === user?.id && <span className="text-[11px] text-tertiary-500">Another admin approves</span>}
          {['approved', 'exported'].includes(r.status) && <button type="button" className="btn-primary text-xs" onClick={() => setPaying(r)} data-testid="pq-paid">Mark paid</button>}
          {['pending_approval', 'approved', 'exported'].includes(r.status) && <button type="button" className="btn-ghost text-xs" onClick={() => cancel(r)}>Cancel</button>}
        </span>
      ),
    },
  ];
  const readyColumns = [
    { key: 'payee', header: 'Pay to', render: (r) => <span><span className="font-medium text-tertiary-900">{r.payee_name}</span><span className="block text-xs text-tertiary-500">{r.narration}</span></span> },
    { key: 'kind', header: 'Type', render: (r) => (r.kind === 'salary' ? 'Salary' : r.kind === 'vendor_payment' ? 'Vendor payment' : 'Reimbursement') },
    { key: 'amount', header: 'Amount', render: (r) => <span className="whitespace-nowrap tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'bank', header: 'Bank account', render: (r) => (r.payee_account_number ? <span className="text-xs">{r.payee_account_number}<span className="block text-tertiary-500">{r.payee_ifsc}</span></span> : <span className="text-xs text-warning-700">Missing</span>) },
  ];
  const approvedRows = (data?.items || []).filter((r) => r.status === 'approved');

  return (
    <div className="space-y-4" data-testid="payment-queue">
      <div className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">Finance</p>
        <h2 className="mt-1 font-heading text-xl font-semibold text-tertiary-900">Payments</h2>
        <p className="mt-1 text-sm text-tertiary-500">Reimbursements, vendor payments and salaries in one queue: approved by the right number of admins, sent to the bank in one file, then marked paid with the bank reference (UTR).</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {VIEWS.map(([key, label, Icon]) => (
            <button key={key} type="button" onClick={() => setView(key)} className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm ${view === key ? 'border-primary-300 bg-primary-50 text-primary-800' : 'border-tertiary-200 text-tertiary-600 hover:bg-tertiary-50'}`}><Icon className="h-4 w-4" aria-hidden />{label}</button>
          ))}
        </div>
      </div>

      {view === 'queue' && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {[[Hourglass, 'Waiting for approval', countOf('pending_approval'), sumOf('pending_approval')], [CheckCircle2, 'Approved, not paid', countOf('approved', 'exported'), sumOf('approved', 'exported')], [Download, 'In a bank file', countOf('exported'), sumOf('exported')], [Wallet, 'Paid', countOf('paid'), sumOf('paid')]].map(([Icon, label, n, amt]) => (
              <div key={label} className="rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card">
                <p className="flex items-center gap-1.5 text-xs text-tertiary-500"><Icon className="h-3.5 w-3.5" aria-hidden />{label}</p>
                <p className="font-heading text-xl font-semibold tabular-nums">{n}</p>
                <p className="text-[11px] text-tertiary-500">{money(amt)}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select className="rounded-xl border px-3 py-2 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Status">{FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button type="button" className="btn-primary text-sm" disabled={!fileIds.length} onClick={exportFile} data-testid="pq-export"><Download className="mr-1 inline h-4 w-4" aria-hidden />Bank file for {fileIds.length || 'selected'} payment{fileIds.length === 1 ? '' : 's'}</button>
            <span className="text-xs text-tertiary-500">Tick approved payments to put them in a bank file (INR, with bank details).</span>
          </div>
          <DataTable columns={queueColumns} rows={data?.items || []} loading={!data} emptyLabel="Nothing in the payment queue. Use Ready to queue to add what is due."
            selectable selectedIds={fileIds} onSelectionChange={setFileIds} rowSelectable={(r) => r.status === 'approved'} />
          {approvedRows.length > 0 && !fileIds.length && <p className="text-xs text-tertiary-500">{approvedRows.length} approved payment{approvedRows.length === 1 ? ' is' : 's are'} waiting to go into a bank file.</p>}
        </>
      )}

      {view === 'ready' && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-tertiary-600">Salary month
              <input type="month" className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} />
            </label>
            <button type="button" className="btn-primary text-sm" disabled={!pick.length} onClick={queueSelected} data-testid="pq-add">Add {pick.length || ''} to the payment queue</button>
            <span className="text-xs text-tertiary-500">Approved reimbursements, approved vendor payments and unpaid salaries of the chosen month.</span>
          </div>
          <DataTable columns={readyColumns} rows={readyRows} loading={!ready} emptyLabel="Nothing is waiting to be paid."
            selectable selectedIds={pick} onSelectionChange={setPick} />
        </>
      )}

      {view === 'settings' && <Settings onSaved={refresh} />}
      {paying && <PaidDialog request={paying} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); pushSuccess('Marked paid'); refresh(); }} />}
    </div>
  );
}
