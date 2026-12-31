import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, FolderKanban, Plus } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import useSavedState from '../../lib/useSavedState.js';
import DashCard, { DashCardHeader, initialsOf, toneFor, segment, SEGMENT_TRACK } from './DashCard.jsx';

const PERIODS = [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']];
const fmt = (h) => (h ? Number(h).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '');

/**
 * Dashboard > My projects: the projects you are allocated to and the hours you logged on each, for a week (day by day), a month (week by
 * week), a quarter or a year (month by month). Move back and forward with the arrows. Hidden for someone with no projects at all.
 */
export default function MyWorkCard() {
  const [period, setPeriod] = useSavedState('dashboard.myWork.period', 'week');
  const [date, setDate] = useState('');
  const [data, setData] = useState(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let live = true;
    apiClient.get('/timesheets/my-work', { params: { period, ...(date ? { date } : {}) } })
      .then(({ data: res }) => { if (live) setData(res.data); })
      .catch(() => { if (live) setHidden(true); });
    return () => { live = false; };
  }, [period, date]);
  if (hidden || (data && data.projects.length === 0 && !date && period === 'week' && data.total_hours === 0 && data.projects.every((p) => !p.allocated))) return null;
  return (
    <DashCard testId="my-work-card">
      <DashCardHeader tone="violet" icon={FolderKanban} title="My projects" hint="Projects you are allocated to and the hours you logged">
        <div className="flex flex-wrap items-center gap-2">
          <div className={SEGMENT_TRACK}>
            {PERIODS.map(([k, l]) => <button key={k} type="button" onClick={() => { setPeriod(k); setDate(''); }} data-testid={`my-work-${k}`} className={segment(period === k)}>{l}</button>)}
          </div>
          <span className="inline-flex items-center gap-0.5 rounded-lg bg-tertiary-100/80 p-0.5 text-xs text-tertiary-700 max-sm:w-full max-sm:justify-between">
            <button type="button" aria-label="Previous" className="rounded-md p-1 text-tertiary-500 transition-colors hover:bg-white hover:text-primary-700 max-sm:p-1.5" disabled={!data} onClick={() => setDate(data.previous)}><ChevronLeft className="h-3.5 w-3.5" /></button>
            <span className="min-w-[7rem] text-center font-medium" data-testid="my-work-label">{data?.label || '…'}</span>
            <button type="button" aria-label="Next" className="rounded-md p-1 text-tertiary-500 transition-colors hover:bg-white hover:text-primary-700 max-sm:p-1.5" disabled={!data} onClick={() => setDate(data.next)}><ChevronRight className="h-3.5 w-3.5" /></button>
          </span>
        </div>
      </DashCardHeader>
      {!data ? <p className="px-4 py-4 text-sm text-tertiary-500 sm:px-5">Loading...</p> : data.projects.length === 0 ? <p className="px-4 py-4 text-sm text-tertiary-500 sm:px-5">No projects in this period.</p> : !data.total_hours ? (
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-5" data-testid="my-work-empty">
          <div className="min-w-0">
            <p className="text-sm font-medium text-tertiary-900">No hours logged in this period yet.</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {data.projects.map((r) => (
                <li key={r.id} className="inline-flex items-center gap-2 rounded-full border border-tertiary-100 bg-tertiary-50/60 py-1 pl-1 pr-3 text-xs font-medium text-tertiary-700">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${toneFor(r.name)}`} aria-hidden="true">{initialsOf(r.name)}</span>{r.name}
                </li>
              ))}
            </ul>
          </div>
          <Link to="/attendance?section=log" className="btn-primary inline-flex items-center gap-2 text-sm"><Plus className="h-4 w-4" aria-hidden="true" />Log time</Link>
        </div>
      ) : (
        <>
        <div className="lg:hidden" data-testid="my-work-cards">
          <ul className="divide-y divide-tertiary-100">
            {data.projects.map((r) => {
              const parts = data.parts.filter((p) => r.by_part[p.key]);
              return (
                <li key={r.id} className="px-4 py-3" data-testid="my-work-card-row">
                  <div className="flex items-start gap-3">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${toneFor(r.name)}`} aria-hidden="true">{initialsOf(r.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-snug text-tertiary-900">{r.name}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-tertiary-500">{[r.client, r.allocated ? `allocated${r.allocation?.percent != null ? ` ${r.allocation.percent}%` : ''}${r.allocation?.to ? ` until ${r.allocation.to}` : ''}` : 'hours logged, not allocated'].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className={`inline-flex min-w-[2.5rem] shrink-0 justify-center rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${r.hours ? 'bg-primary-50 text-primary-800' : 'bg-tertiary-50 text-tertiary-500'}`}>{fmt(r.hours) || 0}h</span>
                  </div>
                  {parts.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5 pl-12">
                      {parts.map((p) => <span key={p.key} className="rounded-md bg-tertiary-50 px-2 py-0.5 text-[11px] text-tertiary-600">{p.label} <b className="font-semibold tabular-nums text-tertiary-900">{fmt(r.by_part[p.key])}</b></span>)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-tertiary-200 bg-tertiary-50/70 px-4 py-2.5 text-xs font-semibold text-tertiary-900">
            <span>Total</span><span className="tabular-nums">{fmt(data.total_hours) || 0} h</span>
          </div>
        </div>
        <div className="overflow-x-auto max-lg:hidden">
          <table className="min-w-full text-sm">
            <thead className="bg-tertiary-50/70 text-left text-[11px] font-medium uppercase tracking-wider text-tertiary-500">
              <tr>
                <th className="px-5 py-2.5">Project</th>
                {data.parts.map((p) => <th key={p.key} className="whitespace-nowrap px-2 py-2 text-right">{p.label}</th>)}
                <th className="px-5 py-2.5 text-right">Total h</th>
              </tr>
            </thead>
            <tbody>
              {data.projects.map((r) => (
                <tr key={r.id} className="border-t border-tertiary-100 transition-colors hover:bg-tertiary-50/50" data-testid="my-work-row">
                  <td className="px-5 py-2.5"><div className="flex items-center gap-3"><span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${toneFor(r.name)}`} aria-hidden="true">{initialsOf(r.name)}</span><span className="min-w-0"><span className="block font-medium text-tertiary-900">{r.name}</span>
                    <span className="block text-[11px] text-tertiary-500">{[r.client, r.allocated ? `allocated${r.allocation?.percent != null ? ` ${r.allocation.percent}%` : ''}${r.allocation?.to ? ` until ${r.allocation.to}` : ''}` : 'hours logged, not allocated'].filter(Boolean).join(' · ')}</span></span></div></td>
                  {data.parts.map((p) => <td key={p.key} className={`px-2 py-2 text-right tabular-nums ${r.by_part[p.key] ? 'text-tertiary-900' : 'text-tertiary-300'}`}>{fmt(r.by_part[p.key])}</td>)}
                  <td className="px-5 py-2.5 text-right"><span className={`inline-flex min-w-[2.5rem] justify-center rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${r.hours ? "bg-primary-50 text-primary-800" : "bg-tertiary-50 text-tertiary-500"}`}>{fmt(r.hours) || 0}</span></td>
                </tr>
              ))}
              <tr className="border-t border-tertiary-200 bg-tertiary-50/70 text-xs font-semibold text-tertiary-900">
                <td className="px-5 py-2.5">Total</td>
                {data.parts.map((p) => <td key={p.key} className="px-2 py-2 text-right tabular-nums">{fmt(data.totals[p.key])}</td>)}
                <td className="px-5 py-2.5 text-right tabular-nums">{fmt(data.total_hours) || 0}</td>
              </tr>
            </tbody>
          </table>
        </div>
        </>
      )}
    </DashCard>
  );
}
