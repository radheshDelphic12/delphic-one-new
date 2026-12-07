import { useMemo, useState } from 'react';
import { CalendarCheck, CalendarX, FolderOpen, IndianRupee } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import useLiveData from '../../lib/useLiveData.js';
import KpiCard from '../../components/ui/KpiCard.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import PeriodPicker, { currentPeriod, periodLabel } from '../../components/finance/PeriodPicker.jsx';
import { inr } from '../../components/finance/CalculationLockBar.jsx';
import { ClientInvoiceDrawer } from './ClientInvoices.jsx';
import useSavedState from '../../lib/useSavedState.js';

const short = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', timeZone: 'UTC' });
const rangeText = (r) => (r.from === r.to ? short(r.from) : `${short(r.from)} – ${short(r.to)}`);
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** One project month: what is invoiced and what is not. Pending days open the invoice form for them. */
function Cell({ cell, currency, onInvoice }) {
  if (!cell) return <span className="text-tertiary-300">—</span>;
  const numbers = [...new Set(cell.invoices.map((i) => i.number).filter(Boolean))].join(', ');
  const title = [
    ...cell.invoices.map((i) => `${i.number || 'Invoice'}: ${rangeText(i)}`),
    ...cell.uninvoiced_ranges.map((r) => `Not invoiced: ${rangeText(r)}`),
  ].join('\n');
  if (cell.uninvoiced_days > 0) {
    return (
      <button type="button" title={title} onClick={onInvoice} className="w-full rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs text-amber-900 hover:bg-amber-100" data-testid="tracker-pending">
        <span className="block font-semibold">{days(cell.uninvoiced_days)} pending</span>
        <span className="block tabular-nums">{inr(cell.uninvoiced_amount, currency)}</span>
        <span className="block text-amber-700">{cell.invoiced_days} of {cell.billable_days} invoiced</span>
      </button>
    );
  }
  const done = cell.invoiced_days >= cell.billable_days;
  return (
    <div title={title} className={`rounded-lg border px-2 py-1 text-xs ${cell.invoiced_days ? 'border-green-200 bg-green-50 text-green-900' : 'border-tertiary-100 bg-tertiary-50/60 text-tertiary-500'}`}>
      <span className="block font-semibold">{done ? 'Invoiced' : cell.invoiced_days ? 'Invoiced so far' : 'Not due yet'}</span>
      <span className="block">{cell.invoiced_days} of {cell.billable_days} days</span>
      {numbers && <span className="block truncate">{numbers}</span>}
    </div>
  );
}

/** Live Analytics → Invoice tracker: invoiced and not-invoiced billable days, project by project and month by month. */
export default function InvoiceTrackerTab() {
  const [period, setPeriod] = useSavedState('analytics.tracker.period', currentPeriod());
  const [months, setMonths] = useSavedState('analytics.tracker.months', 6);
  const [client, setClient] = useSavedState('analytics.tracker.client', '');
  const [project, setProject] = useSavedState('analytics.tracker.project', '');
  const [onlyPending, setOnlyPending] = useSavedState('analytics.tracker.onlyPending', false);
  const [invoiceFor, setInvoiceFor] = useState(null);

  const params = { period_month: period.period_month, period_year: period.period_year, months };
  const { data, loading, refresh } = useLiveData(() => apiClient.get('/analytics/invoice-coverage', { params }).then((r) => r.data.data), { deps: [JSON.stringify(params)], intervalMs: 120000 });

  const all = useMemo(() => data?.projects || [], [data]);
  const clientOptions = useMemo(() => [...new Set(all.map((r) => r.project.client_name).filter(Boolean))].sort().map((n) => ({ value: n, label: n })), [all]);
  const projectOptions = all.map((r) => ({ value: r.id, label: r.project.code ? `${r.project.name} · ${r.project.code}` : r.project.name, hint: r.project.client_name || undefined }));
  const rows = all.filter((r) => (!client || r.project.client_name === client) && (!project || r.id === project) && (!onlyPending || r.totals.uninvoiced_days > 0));
  const sum = (pick) => rows.reduce((s, r) => s + (pick(r) || 0), 0);

  const invoiceCell = (row, cell) => {
    const first = cell.uninvoiced_ranges[0];
    setInvoiceFor({ account_id: row.id, period_month: cell.period_month, period_year: cell.period_year, ...(first ? { billable_from: first.from, billable_to: first.to } : {}) });
  };

  return (
    <div className="space-y-4" data-testid="invoice-tracker">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2"><PeriodPicker value={period} onChange={setPeriod} label="Up to month" /></div>
        <label className="block text-xs font-medium text-tertiary-600">Months shown
          <select value={months} onChange={(e) => setMonths(Number(e.target.value))} className="mt-1 w-full rounded-xl border px-3 py-1.5 text-sm">
            <option value={3}>Last 3</option>
            <option value={6}>Last 6</option>
            <option value={12}>Last 12</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">Client<div className="mt-1"><SearchableSelect value={client} onChange={setClient} options={clientOptions} placeholder="All clients" allowClear /></div></label>
        <label className="block text-xs font-medium text-tertiary-600">Project<div className="mt-1"><SearchableSelect value={project} onChange={setProject} options={projectOptions} placeholder="All projects" allowClear /></div></label>
        <label className="flex items-end gap-2 pb-2 text-xs font-medium text-tertiary-600">
          <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} />
          Only with pending days
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Projects with pending days', value: data ? `${rows.filter((r) => r.totals.uninvoiced_days > 0).length} of ${rows.length}` : '…', icon: FolderOpen, theme: 'blue' },
          { label: 'Days not invoiced', value: data ? sum((r) => r.totals.uninvoiced_days) : '…', icon: CalendarX, theme: 'red' },
          { label: 'Value not invoiced', value: data ? inr(sum((r) => r.totals.uninvoiced_inr)) : '…', icon: IndianRupee, theme: 'purple' },
          { label: 'Days invoiced', value: data ? sum((r) => r.totals.invoiced_days) : '…', icon: CalendarCheck, theme: 'green', all: true },
        ].map(({ all: showAll, ...k }) => (
          <button key={k.label} type="button" className="text-left" title={showAll ? 'Show every project' : 'Show only projects with pending days'} onClick={() => setOnlyPending(!showAll)}>
            <KpiCard {...k} />
          </button>
        ))}
      </div>
      {data?.missing_rates?.length > 0 && <p className="rounded-xl bg-warning-50 px-3 py-2 text-xs text-warning-800">Set the {data.missing_rates.join(', ')} exchange rate — those amounts are left out of the INR value.</p>}

      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-tertiary-100 text-left text-xs text-tertiary-500">
              <th className="sticky left-0 z-10 min-w-[14rem] bg-white px-3 py-2 font-medium">Project</th>
              {(data?.months || []).map((m) => <th key={`${m.period_year}-${m.period_month}`} className="min-w-[9rem] px-2 py-2 font-medium">{periodLabel(m)}</th>)}
              <th className="min-w-[9rem] px-3 py-2 font-medium">Total pending</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-tertiary-50 align-top">
                <td className="sticky left-0 z-10 bg-white px-3 py-2">
                  <span className="block font-medium text-tertiary-900">{r.project.name}</span>
                  <span className="block text-xs text-tertiary-500">{[r.project.code, r.project.client_name].filter(Boolean).join(' · ')}</span>
                </td>
                {r.cells.map((c, i) => <td key={`${data.months[i].period_year}-${data.months[i].period_month}`} className="px-2 py-2"><Cell cell={c} currency={r.currency} onInvoice={() => invoiceCell(r, c)} /></td>)}
                <td className="px-3 py-2 text-xs">
                  {r.totals.uninvoiced_days > 0 ? <><span className="block font-semibold text-amber-800">{days(r.totals.uninvoiced_days)}</span><span className="block tabular-nums">{inr(r.totals.uninvoiced_amount, r.currency)}</span></> : <span className="text-tertiary-400">Nothing</span>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={(data?.months?.length || 0) + 2} className="px-3 py-8 text-center text-sm text-tertiary-500">{loading || !data ? 'Loading…' : 'No projects match these filters'}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-tertiary-500">A billable day is a working day inside the agreement (or any day with approved hours). Today and later days are not counted as pending. Fixed-bid projects are invoiced by amount, so they are not listed. Click a pending box to invoice those days.</p>

      <ClientInvoiceDrawer open={Boolean(invoiceFor)} initial={invoiceFor || {}} onClose={() => setInvoiceFor(null)} onGenerated={() => refresh?.()} />
    </div>
  );
}
