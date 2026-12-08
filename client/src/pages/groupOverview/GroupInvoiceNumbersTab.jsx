import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileText } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

// Group Dashboard > Invoice numbers: one row per company with the latest invoice number by invoice date. Opening a company shows the latest
// number of every series (Finance, and each Book Keeping series) and its ten newest invoices.

const dateText = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : 'No date');
const money = (r) => `${r.currency} ${Number(r.amount || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const sourceText = (r) => (r.source === 'finance' ? 'Finance' : `Book Keeping · ${r.series}${r.entity ? ` · ${r.entity}` : ''}`);

// who was billed, with the project underneath when it is a different name
function Party({ r }) {
  return (
    <>
      {r.party || '—'}
      {r.project && r.project !== r.party && <span className="block text-[11px] text-tertiary-400">{r.project}</span>}
    </>
  );
}

function Cancelled() {
  return <span className="ml-2 rounded-full bg-danger-50 px-2 py-0.5 text-xs font-medium text-danger-600">Cancelled</span>;
}

function Rows({ title, rows, showCount }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase text-tertiary-500">{title}</p>
      <div className="overflow-x-auto rounded-xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-tertiary-50 text-xs uppercase text-tertiary-500">
            <tr>
              <th className="px-3 py-2 font-medium">Invoice number</th>
              <th className="px-3 py-2 font-medium">Invoice date</th>
              <th className="px-3 py-2 font-medium">Raised in</th>
              <th className="px-3 py-2 font-medium">Billed to</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              {showCount && <th className="px-3 py-2 text-right font-medium">Invoices</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-tertiary-100">
            {rows.map((r) => (
              <tr key={`${r.source}-${r.id}`}>
                <td className="whitespace-nowrap px-3 py-2 font-medium text-tertiary-900">{r.number}{r.cancelled && <Cancelled />}</td>
                <td className="whitespace-nowrap px-3 py-2">{dateText(r.invoice_date)}</td>
                <td className="px-3 py-2 text-tertiary-600">{sourceText(r)}</td>
                <td className="px-3 py-2 text-tertiary-600"><Party r={r} /></td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(r)}</td>
                {showCount && <td className="px-3 py-2 text-right tabular-nums">{r.count}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function GroupInvoiceNumbersTab() {
  const { pushError } = useAlerts();
  const [companies, setCompanies] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    apiClient.get('/super-dashboard/group/invoice-numbers')
      .then(({ data }) => setCompanies(data.data.companies))
      .catch((err) => { setCompanies([]); pushError(apiErrorMessage(err, 'Failed to load the invoice numbers'), 'Something went wrong'); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!companies) return <Skeleton className="h-64 w-full" />;
  if (companies.length === 0) return <EmptyState icon={FileText} title="No companies" description="Invoice numbers show up here once a company raises an invoice." />;

  return (
    <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white" data-testid="group-invoice-numbers">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-tertiary-50 text-xs uppercase text-tertiary-500">
          <tr>
            <th className="px-3 py-2 font-medium">Company</th>
            <th className="px-3 py-2 font-medium">Latest invoice number</th>
            <th className="px-3 py-2 font-medium">Invoice date</th>
            <th className="px-3 py-2 font-medium">Billed to</th>
            <th className="px-3 py-2 text-right font-medium">Amount</th>
            <th className="px-3 py-2 text-right font-medium">Invoices</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-tertiary-100">
          {companies.map((c) => {
            const expanded = open === c.key;
            const Chevron = expanded ? ChevronDown : ChevronRight;
            return (
              <Fragment key={c.key}>
                <tr className={c.latest ? 'hover:bg-tertiary-50' : ''}>
                  <td className="px-3 py-2.5 font-medium text-tertiary-900">
                    {c.latest ? (
                      <button type="button" className="inline-flex items-center gap-1.5 text-left" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : c.key)}>
                        <Chevron className="h-4 w-4 shrink-0 text-tertiary-400" />{c.name}
                      </button>
                    ) : <span className="pl-[1.375rem]">{c.name}</span>}
                  </td>
                  {c.latest ? (
                    <>
                      <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-tertiary-900">{c.latest.number}{c.latest.cancelled && <Cancelled />}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{dateText(c.latest.invoice_date)}</td>
                      <td className="px-3 py-2.5 text-tertiary-600"><Party r={c.latest} /></td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{money(c.latest)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{c.count}</td>
                    </>
                  ) : <td colSpan={5} className="px-3 py-2.5 text-tertiary-400">No invoices yet</td>}
                </tr>
                {expanded && (
                  <tr>
                    <td colSpan={6} className="space-y-4 bg-tertiary-50/60 px-3 py-3">
                      <Rows title="Latest in each series" rows={c.series} showCount />
                      <Rows title={`Newest ${c.recent.length} invoices`} rows={c.recent} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
