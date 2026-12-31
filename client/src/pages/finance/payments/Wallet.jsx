import { useCallback, useEffect, useState } from 'react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../../lib/alerts/apiErrorMessage.js';
import { promptAction, confirmAction } from '../../../lib/confirmAction.js';
import DataTable from '../../../components/ui/DataTable.jsx';
import Pill from '../../../components/ui/Pill.jsx';
import { FIELD_INPUT } from '../../../components/ui/formLayout.jsx';
import { money, shortDay, today } from './format.js';

// the receipt is fetched with the login, then opened from memory
async function openReceipt(url, onFail) {
  try {
    const res = await apiClient.get(url, { responseType: 'blob' });
    const link = URL.createObjectURL(res.data);
    window.open(link, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(link), 60000);
  } catch (err) { onFail(apiErrorMessage(err, 'Could not open the receipt')); }
}

const STATE = { pending: ['amber', 'Waiting for confirmation'], confirmed: ['green', 'Confirmed'], rejected: ['red', 'Rejected'] };
const card = 'rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card';

export function Balances({ wallet }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {[['Wallet balance', wallet.balance, 'Money confirmed, less what has been paid'], ['Held for approved payments', wallet.held, 'Approved and not yet paid'], ['Available to approve', wallet.available, 'Balance less what is held']].map(([label, value, hint]) => (
        <div key={label} className={card}>
          <p className="text-xs text-tertiary-500">{label}</p>
          <p className={`font-heading text-2xl font-semibold tabular-nums ${value < 0 ? 'text-danger-600' : 'text-tertiary-900'}`}>{money(value)}</p>
          <p className="text-[11px] text-tertiary-500">{hint}</p>
        </div>
      ))}
    </div>
  );
}

/** The company's own wallet: what is in it, telling Delphic about a transfer, and every entry. */
export function CompanyWallet({ wallet, canReport, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState({ amount: '', reference: '', paid_on: today() });
  const [file, setFile] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function report(e) {
    e.preventDefault();
    const target = e.currentTarget;
    const body = new FormData();
    body.append('amount', form.amount);
    body.append('reference', form.reference.trim());
    body.append('paid_on', form.paid_on);
    if (file) body.append('receipt', file);
    try {
      await apiClient.post('/payment-queue/wallet/reloads', body);
      setFile(null);
      target.reset();
      setForm({ amount: '', reference: '', paid_on: today() });
      pushSuccess('Sent for confirmation. It is added to the wallet once it is seen in the bank');
      onChanged();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not send it'), 'Not saved'); }
  }
  const columns = [
    { key: 'date', header: 'Date', render: (e) => <span className="whitespace-nowrap text-xs">{shortDay(e.paid_on || e.created_at)}</span> },
    { key: 'what', header: 'Entry', render: (e) => <span className="text-sm">{e.type === 'reload' ? 'Money added' : e.note}<span className="block text-xs text-tertiary-500">{e.reference ? `UTR ${e.reference}` : ''}{e.created_by_name ? ` · ${e.created_by_name}` : ''}</span>{e.receipt_name && canReport && <button type="button" className="text-xs text-primary-700 underline" onClick={() => openReceipt(`/payment-queue/wallet/reloads/${e.id}/receipt`, (m) => pushError(m, 'Not opened'))}>Receipt</button>}</span> },
    { key: 'amount', header: 'Amount', render: (e) => <span className={`whitespace-nowrap tabular-nums font-medium ${e.amount > 0 ? 'text-emerald-700' : 'text-tertiary-900'}`}>{e.amount > 0 ? '+' : '-'}{money(Math.abs(e.amount))}</span> },
    { key: 'state', header: 'Status', render: (e) => <span><Pill tone={STATE[e.status][0]}>{STATE[e.status][1]}</Pill>{e.decision_reason && <span className="block text-[11px] text-tertiary-500">{e.decision_reason}</span>}</span> },
  ];
  return (
    <div className="space-y-4" data-testid="pq-wallet">
      <Balances wallet={wallet} />
      {canReport && (
        <form onSubmit={report} className={card}>
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">Add money</h3>
          <p className="mt-1 whitespace-pre-line text-xs text-tertiary-500">{wallet.note || 'Make the bank transfer, then enter its amount and reference here.'}</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-xs text-tertiary-600">Amount (₹)<input required inputMode="decimal" className={`${FIELD_INPUT} w-40`} value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') }))} /></label>
            <label className="text-xs text-tertiary-600">Bank reference (UTR)<input required minLength={4} className={`${FIELD_INPUT} w-56`} value={form.reference} onChange={set('reference')} /></label>
            <label className="text-xs text-tertiary-600">Transferred on<input type="date" max={today()} className={`${FIELD_INPUT} w-44`} value={form.paid_on} onChange={set('paid_on')} /></label>
            <label className="text-xs text-tertiary-600">Receipt or screenshot (PDF, PNG, JPG)<input required type="file" accept=".pdf,.png,.jpg,.jpeg" className="mt-1 block text-xs" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
            <button type="submit" className="btn-primary text-sm" disabled={!(Number(form.amount) > 0)}>Send for confirmation</button>
          </div>
        </form>
      )}
      <DataTable columns={columns} rows={wallet.entries} emptyLabel="No money has been added yet." />
    </div>
  );
}

/** The monthly subscription of one company: the price is chosen here, and this month's amount can be taken from the wallet. */
function Price({ company: c, run }) {
  const sub = c.subscription;
  const [basis, setBasis] = useState(sub?.basis || 'per_employee');
  const [rate, setRate] = useState(sub ? String(sub.rate) : '');
  const changed = rate !== (sub ? String(sub.rate) : '') || (sub && basis !== sub.basis);
  const save = () => run(() => apiClient.put(`/platform-wallets/companies/${c.id}/subscription`, { basis, rate: rate === '' ? null : Number(rate) }), 'Price saved');
  const charge = async () => {
    if (await confirmAction(`Take ${money(sub.amount)} for ${sub.month} from ${c.name}'s wallet?`)) await run(() => apiClient.post(`/platform-wallets/companies/${c.id}/charge`), 'Subscription charged');
  };
  return (
    <span className="flex w-full flex-wrap items-center gap-2 text-xs text-tertiary-500">
      Subscription ₹
      <input aria-label={`Subscription price of ${c.name}`} inputMode="decimal" placeholder="Not set" className="w-24 rounded-lg border px-2 py-1" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
      <select aria-label={`Charged how, ${c.name}`} className="rounded-lg border px-2 py-1" value={basis} onChange={(e) => setBasis(e.target.value)}>
        <option value="per_employee">per employee per month</option>
        <option value="fixed">fixed per month</option>
      </select>
      {changed && <button type="button" className="btn-primary !py-1 text-xs" onClick={save}>Save price</button>}
      {sub && !changed && <span>{sub.basis === 'fixed' ? '' : `${sub.employees} employees · `}{money(sub.amount)} for {sub.month}{sub.charged ? ' · charged' : ''}</span>}
      {sub && !changed && c.enabled && !sub.charged && sub.amount > 0 && <button type="button" className="btn-secondary !py-1 text-xs" onClick={charge}>Charge from wallet</button>}
    </span>
  );
}

/** Platform administrators: switch wallets on and confirm the transfers companies report. */
export function AllWallets() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const load = useCallback(() => apiClient.get('/platform-wallets').then(({ data: r }) => setData(r.data)).catch((e) => pushError(apiErrorMessage(e, 'Could not load the wallets'), 'Something went wrong')), [pushError]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  async function run(call, done) {
    try { await call(); pushSuccess(done); await load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not do that'), 'Not saved'); }
  }
  const confirm = async (p) => {
    if (await confirmAction(`Have you seen ${money(p.amount)} with reference ${p.reference} in the bank? It will be added to ${p.company}'s wallet.`)) await run(() => apiClient.post(`/platform-wallets/reloads/${p.id}/confirm`), 'Added to the wallet');
  };
  const reject = async (p) => {
    const reason = await promptAction(`Why is the transfer ${p.reference} of ${p.company} rejected?`, '');
    if (reason && reason.trim().length >= 3) await run(() => apiClient.post(`/platform-wallets/reloads/${p.id}/reject`, { reason: reason.trim() }), 'Rejected');
  };
  const toggle = async (c) => {
    if (c.enabled) {
      if (await confirmAction(`Switch off the wallet of ${c.name}? Its entries are kept.`)) await run(() => apiClient.put(`/platform-wallets/companies/${c.id}`, { enabled: false, note: c.note }), 'Wallet switched off');
      return;
    }
    const note = await promptAction(`Switch on the wallet of ${c.name}. Holding a customer's money needs legal and bank approval. Where should they transfer the money?`, c.note);
    if (note !== null) await run(() => apiClient.put(`/platform-wallets/companies/${c.id}`, { enabled: true, note: note.trim() }), 'Wallet switched on');
  };
  return (
    <div className="space-y-4" data-testid="pq-all-wallets">
      <section className={card}>
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">Transfers to confirm ({data.pending.length})</h3>
        <ul className="mt-2 divide-y divide-tertiary-100">
          {data.pending.length === 0 && <li className="py-2 text-sm text-tertiary-500">Nothing is waiting.</li>}
          {data.pending.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{p.company}</span><span className="block text-xs text-tertiary-500">UTR {p.reference} · {shortDay(p.paid_on || p.created_at)} · {p.created_by_name}</span></span>
              <span className="font-medium tabular-nums">{money(p.amount)}</span>
              {p.receipt_name ? <button type="button" className="btn-secondary text-xs" onClick={() => openReceipt(`/platform-wallets/reloads/${p.id}/receipt`, (m) => pushError(m, 'Not opened'))}>Receipt</button> : <span className="text-xs text-warning-700">No receipt</span>}
              <button type="button" className="btn-ghost text-xs" onClick={() => reject(p)}>Reject</button>
              <button type="button" className="btn-primary text-xs" onClick={() => confirm(p)}>Confirm</button>
            </li>
          ))}
        </ul>
      </section>
      <section className={card}>
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">Companies</h3>
        <ul className="mt-2 divide-y divide-tertiary-100">
          {data.companies.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 font-medium text-tertiary-900">{c.name}</span>
              {c.enabled && <span className="text-xs text-tertiary-500">Balance {money(c.balance)} · held {money(c.held)} · available {money(c.available)}</span>}
              <Pill tone={c.enabled ? 'green' : 'gray'}>{c.enabled ? 'On' : 'Off'}</Pill>
              <button type="button" className="btn-secondary text-xs" onClick={() => toggle(c)}>{c.enabled ? 'Switch off' : 'Switch on'}</button>
              <Price company={c} run={run} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
