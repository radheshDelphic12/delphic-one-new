import { useEffect, useState } from 'react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../../lib/alerts/apiErrorMessage.js';
import DataTable from '../../../components/ui/DataTable.jsx';
import { money, shortDay } from './format.js';

export const TYPE = { salary: 'Salary', vendor_payment: 'Vendor payment', reimbursement: 'Reimbursement', fnf: 'Full and final' };

/** What has fallen due and is not in the queue yet, so nothing due is missed. */
export default function DueNow({ reload, onQueued }) {
  const { pushError, pushSuccess } = useAlerts();
  const [rows, setRows] = useState([]);
  const [pick, setPick] = useState([]);
  useEffect(() => {
    let live = true;
    apiClient.get('/payment-queue/due-unqueued').then(({ data }) => { if (live) setRows(data.data.map((r) => ({ ...r, id: `${r.kind}|${r.key}` }))); }).catch((e) => pushError(apiErrorMessage(e, 'Could not load what is due'), 'Something went wrong'));
    return () => { live = false; };
  }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;

  async function add() {
    try {
      const items = pick.map((id) => { const [kind, ...key] = id.split('|'); return { kind, key: key.join('|') }; });
      const { data } = await apiClient.post('/payment-queue/requests', { items });
      setPick([]);
      if (data.data.skipped?.length) pushError(`${data.data.skipped.length} could not be queued: ${data.data.skipped[0].reason}`, 'Some were skipped');
      else pushSuccess('Added to the payment queue');
      onQueued();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not add to the queue'), 'Not saved'); }
  }
  const columns = [
    { key: 'payee', header: 'Pay to', render: (r) => <span><span className="font-medium text-tertiary-900">{r.payee_name}</span><span className="block text-xs text-tertiary-500">{r.narration}{r.figures === 'live' ? ' · payroll not processed yet, amount may change' : ''}</span></span> },
    { key: 'kind', header: 'Type', render: (r) => TYPE[r.kind] || r.kind },
    { key: 'amount', header: 'Amount', render: (r) => <span className="whitespace-nowrap tabular-nums">{money(r.amount, r.currency)}</span> },
    { key: 'due', header: 'Due', render: (r) => <span className="whitespace-nowrap text-xs">{shortDay(r.due_date)}</span> },
  ];
  return (
    <section className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/40 p-3" data-testid="pq-due-now">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">Due, not in the queue yet ({rows.length})</h3>
        <span className="text-xs text-tertiary-500">{money(rows.reduce((t, r) => t + (r.currency === 'INR' ? r.amount : 0), 0))} in INR</span>
        <button type="button" className="btn-primary ml-auto text-xs" disabled={!pick.length} onClick={add}>Add {pick.length || ''} to the queue</button>
      </div>
      <DataTable columns={columns} rows={rows} selectable selectedIds={pick} onSelectionChange={setPick} />
    </section>
  );
}
