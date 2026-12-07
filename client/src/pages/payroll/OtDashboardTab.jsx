import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Clock } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Skeleton from '../../components/ui/Skeleton.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import { cleanParams } from '../analytics/AttendanceSalaryTab.jsx';

// Payroll > OT & hours: normal hours paid and extra (overtime) hours paid, by employee, by month and by project.

const hours = (n) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} h`;
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const monthValue = (back) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - back); return d.toLocaleDateString('en-CA').slice(0, 7); };
const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const th = 'px-3 py-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500';
const td = 'px-3 py-2';
const num = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
const VIEWS = [['employees', 'By employee'], ['months', 'By month'], ['projects', 'By project']];

function Tile({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-tertiary-100 bg-white p-3">
      <p className="text-xs font-medium text-tertiary-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-tertiary-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-tertiary-400">{hint}</p>}
    </div>
  );
}

function Table({ head, children }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-tertiary-100 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-tertiary-50"><tr>{head.map(([label, right]) => <th key={label} className={`${th} ${right ? 'text-right' : 'text-left'}`}>{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-tertiary-100">{children}</tbody>
      </table>
    </div>
  );
}

function Toggle({ open, onClick, children }) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return <button type="button" className="inline-flex items-center gap-1.5 text-left font-medium text-tertiary-900" aria-expanded={open} onClick={onClick}><Chevron className="h-4 w-4 shrink-0 text-tertiary-400" />{children}</button>;
}

const NotProcessed = () => <span className="ml-2 rounded-full bg-warning-50 px-2 py-0.5 text-[11px] font-medium text-warning-800">payroll not processed</span>;

function PersonDetail({ person }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase text-tertiary-500">Month wise</p>
        <Table head={[['Month'], ['Normal hours', true], ['OT hours', true], ['OT pay', true]]}>
          {person.months.map((m) => (
            <tr key={m.key}><td className={td}>{m.label}{!m.processed && <NotProcessed />}</td><td className={num}>{hours(m.normal_hours)}</td><td className={num}>{hours(m.ot_hours)}</td><td className={num}>{money(m.ot_amount)}</td></tr>
          ))}
        </Table>
      </div>
      <div>
        <p className="mb-1 text-xs font-semibold uppercase text-tertiary-500">Project wise</p>
        <Table head={[['Project'], ['Logged normal hours', true], ['OT hours', true], ['OT pay', true]]}>
          {person.projects.map((p) => (
            <tr key={p.key}><td className={td}>{p.name}</td><td className={num}>{hours(p.normal_hours)}</td><td className={num}>{hours(p.ot_hours)}</td><td className={num}>{money(p.ot_amount)}</td></tr>
          ))}
          {!person.projects.length && <tr><td colSpan={4} className="px-3 py-4 text-center text-xs text-tertiary-500">No project hours logged.</td></tr>}
        </Table>
      </div>
    </div>
  );
}

export default function OtDashboardTab({ filters }) {
  const { pushError } = useAlerts();
  const [from, setFrom] = useState(monthValue(2));
  const [to, setTo] = useState(monthValue(0));
  const [project, setProject] = useState('');
  const [projectOptions, setProjectOptions] = useState([]);
  const [view, setView] = useState('employees');
  const [open, setOpen] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify([from, to, project, filters]);

  useEffect(() => {
    if (!from || !to || from > to) return undefined;
    let stale = false;
    setLoading(true);
    apiClient.get('/payroll/ot-dashboard', { params: { from, to, ...cleanParams(filters), ...(project ? { account_id: project } : {}) } })
      .then(({ data: res }) => {
        if (stale) return;
        setData(res.data);
        // the project list is the unfiltered one, so choosing a project does not empty the picker
        if (!project) setProjectOptions(res.data.projects.filter((p) => p.key !== 'none').map((p) => ({ value: p.key, label: p.name })));
      })
      .catch((err) => { if (!stale) { setData(null); pushError(apiErrorMessage(err, 'Failed to load the OT figures'), 'Something went wrong'); } })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setOpen((cur) => (cur === id ? null : id));
  const show = (v) => { setView(v); setOpen(null); };

  return (
    <div className="space-y-3" data-testid="ot-dashboard">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-3 lg:grid-cols-4">
        <label className="block text-xs font-medium text-tertiary-600">From month<input type="month" className={inputCls} aria-label="From month" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="block text-xs font-medium text-tertiary-600">To month (up to 12 months)<input type="month" className={inputCls} aria-label="To month" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="text-xs font-medium text-tertiary-600">Project
          <div className="mt-1"><SearchableSelect ariaLabel="Project" allowClear value={project} onChange={setProject} options={projectOptions} placeholder="All projects" searchPlaceholder="Search projects…" /></div>
        </div>
      </div>

      {loading ? <Skeleton className="h-64 w-full" /> : !data ? null : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label={project ? 'Logged normal hours' : 'Normal hours paid'} value={hours(data.totals.normal_hours)} hint={project ? 'approved timesheet hours on this project' : `includes ${hours(data.totals.leave_hours)} of paid leave`} />
            <Tile label="Extra (OT) hours paid" value={hours(data.totals.ot_hours)} hint={data.totals.pending_ot_hours > 0 ? `${hours(data.totals.pending_ot_hours)} still waiting for approval` : 'approved overtime'} />
            <Tile label="OT pay" value={money(data.totals.ot_amount)} hint={data.totals.ot_adjustment ? `plus ${money(data.totals.ot_adjustment)} OT adjustment` : 'from approved OT hours'} />
            <Tile label="Employees with OT" value={data.employees.filter((e) => e.totals.ot_hours > 0).length} hint={`of ${data.employees.length} shown`} />
          </div>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="OT views">
            {VIEWS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} data-testid={`ot-view-${k}`} onClick={() => show(k)} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${view === k ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-100 bg-white text-tertiary-600 hover:bg-tertiary-50'}`}>{l}</button>)}
          </div>

          {data.employees.length === 0 && <EmptyState icon={Clock} title="Nothing to show" description="No salary or project hours for these months and filters." />}

          {data.employees.length > 0 && view === 'employees' && (
            <Table head={[['Employee'], [project ? 'Logged normal hours' : 'Normal hours paid', true], ['OT hours paid', true], ['OT pay', true], ['OT adjustment', true]]}>
              {data.employees.map((e) => (
                <Fragment key={e.org_membership_id}>
                  <tr data-testid="ot-employee-row">
                    <td className={td}><Toggle open={open === e.org_membership_id} onClick={() => toggle(e.org_membership_id)}>{e.name}</Toggle><span className="block pl-[1.375rem] text-[11px] text-tertiary-500">{[e.employee_code, e.department].filter(Boolean).join(' · ')}</span></td>
                    <td className={num}>{hours(e.totals.normal_hours)}</td><td className={`${num} font-semibold`}>{hours(e.totals.ot_hours)}</td><td className={num}>{money(e.totals.ot_amount)}</td><td className={num}>{e.totals.ot_adjustment ? money(e.totals.ot_adjustment) : '—'}</td>
                  </tr>
                  {open === e.org_membership_id && <tr><td colSpan={5} className="bg-tertiary-50/60 px-3 py-3"><PersonDetail person={e} /></td></tr>}
                </Fragment>
              ))}
            </Table>
          )}

          {data.employees.length > 0 && view === 'months' && (
            <Table head={[['Month'], [project ? 'Logged normal hours' : 'Normal hours paid', true], ['OT hours paid', true], ['OT pay', true]]}>
              {data.months.map((m) => {
                const rows = data.employees.map((e) => ({ e, m: e.months.find((x) => x.key === m.key) })).filter((r) => r.m);
                return (
                  <Fragment key={m.key}>
                    <tr><td className={td}><Toggle open={open === m.key} onClick={() => toggle(m.key)}>{m.label}</Toggle>{!m.processed && <NotProcessed />}</td><td className={num}>{hours(m.normal_hours)}</td><td className={`${num} font-semibold`}>{hours(m.ot_hours)}</td><td className={num}>{money(m.ot_amount)}</td></tr>
                    {open === m.key && rows.map(({ e, m: own }) => (
                      <tr key={e.org_membership_id} className="bg-tertiary-50/60"><td className={`${td} pl-9`}>{e.name}</td><td className={num}>{hours(own.normal_hours)}</td><td className={num}>{hours(own.ot_hours)}</td><td className={num}>{money(own.ot_amount)}</td></tr>
                    ))}
                  </Fragment>
                );
              })}
            </Table>
          )}

          {data.employees.length > 0 && view === 'projects' && (
            <Table head={[['Project'], ['Logged normal hours', true], ['OT hours paid', true], ['OT pay', true]]}>
              {data.projects.map((p) => (
                <Fragment key={p.key}>
                  <tr data-testid="ot-project-row"><td className={td}><Toggle open={open === p.key} onClick={() => toggle(p.key)}>{p.name}</Toggle></td><td className={num}>{hours(p.normal_hours)}</td><td className={`${num} font-semibold`}>{hours(p.ot_hours)}</td><td className={num}>{money(p.ot_amount)}</td></tr>
                  {open === p.key && p.employees.map((e) => (
                    <tr key={e.org_membership_id} className="bg-tertiary-50/60"><td className={`${td} pl-9`}>{e.name}</td><td className={num}>{hours(e.normal_hours)}</td><td className={num}>{hours(e.ot_hours)}</td><td className={num}>{money(e.ot_amount)}</td></tr>
                  ))}
                </Fragment>
              ))}
              {!data.projects.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-sm text-tertiary-500">No project hours in these months.</td></tr>}
            </Table>
          )}

          <p className="text-xs text-tertiary-500">Normal and OT hours per person are what payroll pays (the payslip once the month is processed). Hours by project come from approved timesheets and OT tickets. Contractors are paid through their vendor and are not listed.</p>
        </>
      )}
    </div>
  );
}
