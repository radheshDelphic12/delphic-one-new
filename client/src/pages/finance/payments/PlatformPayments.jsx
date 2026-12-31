import { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../../lib/alerts/apiErrorMessage.js';
import { promptAction } from '../../../lib/confirmAction.js';
import DataTable from '../../../components/ui/DataTable.jsx';
import Pill from '../../../components/ui/Pill.jsx';
import { money, shortDay, STATUS } from './format.js';

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

/** A failed download comes back as a blob: read the reason out of it. */
async function reasonOf(err, fallback) {
  const blob = err?.response?.data;
  if (!(blob instanceof Blob)) return apiErrorMessage(err, fallback);
  try {
    const body = JSON.parse(await blob.text());
    const problems = body?.error?.problems;
    return problems?.length ? `${body.error.message}: ${problems.join('; ')}` : body?.error?.message || fallback;
  } catch { return fallback; }
}

/** Platform administrators: the approved payments of every company with a wallet, paid from our own account. */
export default function PlatformPayments() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [account, setAccount] = useState('');
  const [pick, setPick] = useState([]);
  const load = useCallback(() => apiClient.get('/platform-wallets/payments').then(({ data: r }) => { setData(r.data); setAccount(r.data.account_number); }).catch((e) => pushError(apiErrorMessage(e, 'Could not load the payments'), 'Something went wrong')), [pushError]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;

  async function saveAccount() {
    try { await apiClient.put('/platform-wallets/pay-account', { account_number: account.trim() }); pushSuccess('Account saved'); await load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save the account'), 'Not saved'); }
  }
  async function download(call, name) {
    try {
      const res = await call();
      saveBlob(res.data, /filename="?([^";]+)"?/.exec(res.headers['content-disposition'] || '')?.[1] || name);
      setPick([]); await load();
    } catch (err) { pushError(await reasonOf(err, 'Could not make the bank file'), 'Bank file not made'); }
  }
  async function paid(r) {
    const utr = await promptAction(`Bank reference (UTR) of ${money(r.amount)} to ${r.payee_name} for ${r.company}`, '');
    if (!utr || utr.trim().length < 4) return;
    try { await apiClient.post(`/platform-wallets/payments/${r.id}/paid`, { utr: utr.trim() }); pushSuccess('Marked paid'); await load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not mark it paid'), 'Not saved'); }
  }
  const columns = [
    { key: 'company', header: 'Company', render: (r) => <span className="font-medium text-tertiary-900">{r.company}</span> },
    { key: 'payee', header: 'Pay to', render: (r) => <span>{r.payee_name}<span className="block text-xs text-tertiary-500">{r.kind_label}{r.period_label ? ` · ${r.period_label}` : ''}</span>{r.bank_missing && <span className="block text-[11px] text-warning-700">Bank details missing</span>}</span> },
    { key: 'amount', header: 'Amount', render: (r) => <span className="whitespace-nowrap tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'due', header: 'Due', render: (r) => <span className="whitespace-nowrap text-xs">{r.due_date ? shortDay(r.due_date) : '-'}</span> },
    { key: 'status', header: 'Status', render: (r) => <Pill tone={STATUS[r.status]?.[0]}>{STATUS[r.status]?.[1] || r.status}</Pill> },
    { key: 'ref', header: 'Bank', render: (r) => <span className="text-xs">{r.batch_ref?.startsWith('PW-') ? <button type="button" className="text-primary-700 underline" onClick={() => download(() => apiClient.get(`/platform-wallets/payments/batches/${r.batch_ref}/file`, { responseType: 'blob' }), `${r.batch_ref}.csv`)}>{r.batch_ref}</button> : r.batch_ref || '-'}{r.utr && <span className="block">UTR {r.utr}</span>}</span> },
    { key: 'act', header: '', render: (r) => (['approved', 'exported'].includes(r.status) ? <button type="button" className="btn-secondary text-xs" onClick={() => paid(r)}>Enter UTR</button> : null) },
  ];
  return (
    <section className="space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="pq-platform-payments">
      <h3 className="font-heading text-sm font-semibold text-tertiary-900">Payments to make for companies</h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-tertiary-600">Account we pay from
          <input className="mt-1 block rounded-xl border px-3 py-2 text-sm" inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value.replace(/\D/g, ''))} />
        </label>
        <button type="button" className="btn-secondary text-xs" onClick={saveAccount} disabled={account === data.account_number}>Save account</button>
        <button type="button" className="btn-primary ml-auto text-sm" disabled={!pick.length} onClick={() => download(() => apiClient.post('/platform-wallets/payments/export', { ids: pick }, { responseType: 'blob' }), 'payments.csv')}>
          <Download className="mr-1 inline h-4 w-4" aria-hidden />Axis file for {pick.length || 'selected'}
        </button>
      </div>
      <DataTable columns={columns} rows={data.items} emptyLabel="No company has an approved payment." selectable selectedIds={pick} onSelectionChange={setPick} rowSelectable={(r) => r.status === 'approved'} />
    </section>
  );
}
