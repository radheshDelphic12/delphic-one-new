import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Receipt } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import Badge from '../../components/ui/Badge.jsx';
import { CLEARANCE_TONE, clearanceInfo } from '../../lib/expenseClearance.js';
import DashCard, { DashCardHeader } from './DashCard.jsx';

const ORDER = { approved: 0, pending: 1, reimbursed: 2, rejected: 3 };
const day = (v) => new Date(v).toLocaleDateString(undefined, { timeZone: 'UTC', day: '2-digit', month: 'short' });

/** Dashboard > My expenses: your expense claims and, for each approved one, the date it is due to be cleared (paid). */
export default function MyExpensesCard() {
  const [claims, setClaims] = useState(null);
  useEffect(() => {
    let live = true;
    apiClient.get('/expenses/claims/me', { params: { limit: 100 } }).then(({ data }) => { if (live) setClaims(data.data); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!claims || claims.length === 0) return null;

  // approved first (soonest to clear on top), then waiting for approval, then what was paid; rejected claims stay in My claims
  const shown = claims
    .filter((c) => c.status !== 'rejected')
    .sort((a, b) => ORDER[a.status] - ORDER[b.status]
      || (a.status === 'approved' ? String(a.clearance_date || '9999').localeCompare(String(b.clearance_date || '9999')) : new Date(b.created_at) - new Date(a.created_at)))
    .slice(0, 6);
  const approved = claims.filter((c) => c.status === 'approved').length;
  const pending = claims.filter((c) => c.status === 'pending').length;

  return (
    <DashCard testId="my-expenses-card">
      <DashCardHeader tone="teal" icon={Receipt} title="My expenses" hint={`${approved} approved, waiting to be cleared · ${pending} waiting for approval`}>
        <Link to="/finance?section=expenses&view=mine" className="text-xs font-medium text-primary-700 hover:underline">All my claims</Link>
      </DashCardHeader>
      {shown.length === 0 ? (
        <p className="px-4 py-4 text-sm text-tertiary-500 sm:px-5">Nothing waiting. Your rejected claims are listed under My claims.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="border-b border-tertiary-100 text-[11px] uppercase tracking-wide text-tertiary-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold sm:px-5">Expense</th>
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                <th className="px-4 py-2.5 text-left font-semibold sm:px-5">Clearance date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tertiary-100">
              {shown.map((c) => {
                const info = clearanceInfo(c);
                return (
                  <tr key={c.id} data-testid="my-expense-row">
                    <td className="px-4 py-2.5 sm:px-5">
                      <span className="font-medium text-tertiary-900">{c.category_ref?.name || c.category}</span>
                      <span className="block text-xs text-tertiary-500">{c.expense_date ? day(c.expense_date) : day(c.created_at)}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-tertiary-900">{c.currency} {Number(c.amount).toLocaleString()}</td>
                    <td className="px-3 py-2.5"><Badge value={c.status} /></td>
                    <td className="px-4 py-2.5 sm:px-5" title={info.policy || undefined}>
                      <span className={`font-medium tabular-nums ${CLEARANCE_TONE[info.tone]}`}>{info.text}</span>
                      {info.note && <span className={`block text-xs ${info.tone === 'overdue' || info.tone === 'soon' ? CLEARANCE_TONE[info.tone] : 'text-tertiary-500'}`}>{info.note}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </DashCard>
  );
}
