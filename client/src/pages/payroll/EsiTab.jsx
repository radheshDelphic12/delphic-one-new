import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock3, Download, FileText, Landmark, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import { downloadCsv } from '../../lib/groupExport.js';
import { cleanParams } from '../analytics/AttendanceSalaryTab.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import KpiCard from '../../components/ui/KpiCard.jsx';
import Modal from '../../components/ui/Modal.jsx';
import Pill from '../../components/ui/Pill.jsx';

const inputCls = 'mt-1 block w-full rounded-xl border px-3 py-2 text-sm';
const labelCls = 'block text-xs font-medium text-tertiary-600';
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);
const day = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const monthsAgo = (n) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};
const STATUS = {
  paid: ['Paid', 'green'],
  partly_paid: ['Partly paid', 'amber'],
  unpaid: ['Unpaid', 'red'],
  not_processed: ['Payroll not processed', 'gray'],
  none: ['No ESIC', 'gray'],
};
const StatusPill = ({ value }) => {
  const [label, tone] = STATUS[value] || [value, 'gray'];
  return <span className="whitespace-nowrap"><Pill tone={tone}>{label}</Pill></span>;
};

async function downloadChallanFile(c) {
  const { data: blob } = await apiClient.get(`/payroll/esi/challans/${c.id}/file`, { responseType: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = c.file_name || 'esic-challan';
  a.click();
  URL.revokeObjectURL(url);
}

/** Record or edit an ESIC challan for one month: challan number, date, amount, bank, file, and the employees it covers. */
function ChallanForm({ month, challan, saving, onSubmit, onCancel }) {
  const rows = month.rows;
  const [v, setV] = useState(() => ({
    challan_number: challan?.challan_number || '',
    paid_on: challan?.paid_on || today(),
    amount: challan?.amount ?? (month.totals.outstanding || month.totals.total || ''),
    bank: challan?.bank || '',
    note: challan?.note || '',
  }));
  // employees it covers: when editing, the ones already on it; when new, everyone not deposited yet
  const [picked, setPicked] = useState(() => new Set(challan ? challan.parties.map((p) => p.id) : rows.filter((r) => !r.deposited).map((r) => r.org_membership_id)));
  const [file, setFile] = useState(null);
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickedTotal = rows.filter((r) => picked.has(r.org_membership_id)).reduce((s, r) => s + r.total, 0);
  const all = rows.length > 0 && rows.every((r) => picked.has(r.org_membership_id));

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        fd.append('period_month', String(month.period_month));
        fd.append('period_year', String(month.period_year));
        for (const k of ['challan_number', 'paid_on', 'amount', 'bank', 'note']) fd.append(k, String(v[k] ?? ''));
        fd.append('parties', JSON.stringify(rows.filter((r) => picked.has(r.org_membership_id)).map((r) => ({ id: r.org_membership_id, amount: r.total }))));
        if (file) fd.append('file', file);
        onSubmit(fd);
      }}
    >
      <p className="text-sm text-tertiary-600">ESIC for <span className="font-medium text-tertiary-900">{month.label}</span> · due {inr(month.totals.total)} · still to deposit {inr(month.totals.outstanding)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Challan number (TRRN)<input className={inputCls} value={v.challan_number} onChange={set('challan_number')} maxLength={60} placeholder="e.g. 1012609012345" data-testid="esi-challan-number" /></label>
        <label className={labelCls}>Paid on<input type="date" required max={today()} className={inputCls} value={v.paid_on} onChange={set('paid_on')} /></label>
        <label className={labelCls}>Amount deposited (₹)<input type="number" required min="0.01" step="0.01" className={inputCls} value={v.amount} onChange={set('amount')} data-testid="esi-challan-amount" /></label>
        <label className={labelCls}>Bank<input className={inputCls} value={v.bank} onChange={set('bank')} maxLength={80} /></label>
      </div>
      <label className={labelCls}>Challan file (PDF or image){challan?.file_name ? <span className="font-normal text-tertiary-500"> · now: {challan.file_name} (choose a file to replace it)</span> : null}
        <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className={`${inputCls} file:mr-3 file:rounded-lg file:border-0 file:bg-tertiary-100 file:px-3 file:py-1 file:text-xs`} onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </label>
      <label className={labelCls}>Note<input className={inputCls} value={v.note} onChange={set('note')} maxLength={500} /></label>

      {rows.length > 0 && (
        <div>
          <div className="flex items-center justify-between">
            <p className={labelCls}>Employees this challan covers</p>
            <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.org_membership_id)))}>{all ? 'Clear all' : 'Select all'}</button>
          </div>
          <div className="mt-1 max-h-52 overflow-y-auto rounded-xl border border-tertiary-100">
            {rows.map((r) => (
              <label key={r.org_membership_id} className="flex items-center justify-between gap-3 border-b border-tertiary-50 px-3 py-1.5 text-sm last:border-0">
                <span className="flex items-center gap-2"><input type="checkbox" checked={picked.has(r.org_membership_id)} onChange={() => toggle(r.org_membership_id)} />{r.name}{r.employee_code && <span className="text-xs text-tertiary-500">{r.employee_code}</span>}</span>
                <span className="tabular-nums text-tertiary-600">{inr(r.total)}</span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-tertiary-500">{picked.size} selected · {inr(pickedTotal)}. A month is marked paid once its challans add up to the month&apos;s total.</p>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving} data-testid="esi-challan-save">{saving ? 'Saving…' : challan ? 'Save changes' : 'Save challan'}</button>
      </div>
    </form>
  );
}

/**
 * Payroll > ESIC (admin): the ESIC (Employee State Insurance) of every month from the processed payroll (employee and employer share per
 * employee) and whether it was deposited, with the challans. Challans are also listed in Group Dashboard > GST & TDS.
 */
export default function EsiTab({ filters }) {
  const { pushError, pushSuccess } = useAlerts();
  const [range, setRange] = useState({ from: monthsAgo(11), to: thisMonth() });
  const [summary, setSummary] = useState(null);
  const [selected, setSelected] = useState(null);
  const [month, setMonth] = useState(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(null); // { challan } or {} for a new one
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const jump = useRef(false); // scroll to the month after View
  const monthRef = useRef(null);
  const alertsRef = useRef({ pushError });
  useEffect(() => { alertsRef.current = { pushError }; });

  const loadSummary = useCallback(async () => {
    try {
      const { data: body } = await apiClient.get('/payroll/esi', { params: range });
      setSummary(body.data);
      // open the latest month that has ESIC, the first time
      setSelected((cur) => cur || body.data.months.find((m) => m.total > 0)?.key || body.data.months[0]?.key || null);
    } catch (err) {
      alertsRef.current.pushError(apiErrorMessage(err, 'Could not load ESIC'), 'Load failed');
    }
  }, [range]);
  useEffect(() => { loadSummary(); }, [loadSummary]);

  const filterKey = JSON.stringify(cleanParams(filters || {}));
  const loadMonth = useCallback(async () => {
    if (!selected) { setMonth(null); return; }
    const mine = ++seq.current;
    setLoading(true);
    try {
      const { data: body } = await apiClient.get(`/payroll/esi/months/${selected}`, { params: JSON.parse(filterKey) });
      if (mine === seq.current) {
        setMonth(body.data);
        if (jump.current) { jump.current = false; requestAnimationFrame(() => monthRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }
      }
    } catch (err) {
      if (mine === seq.current) alertsRef.current.pushError(apiErrorMessage(err, 'Could not load the month'), 'Load failed');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [selected, filterKey]);
  useEffect(() => { loadMonth(); }, [loadMonth]);

  async function save(fd) {
    setSaving(true);
    try {
      if (form.challan) await apiClient.patch(`/payroll/esi/challans/${form.challan.id}`, fd);
      else await apiClient.post('/payroll/esi/challans', fd);
      pushSuccess(form.challan ? 'Challan updated' : 'Challan saved');
      setForm(null);
      loadSummary();
      loadMonth();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the challan'), 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function remove(c) {
    if (!await confirmAction(`Remove challan ${c.challan_number || ''} of ${inr(c.amount)}? The month goes back to unpaid for what it covered.`.replace(/\s+/g, ' '))) return;
    try {
      await apiClient.delete(`/payroll/esi/challans/${c.id}`, { data: {} });
      pushSuccess('Challan removed');
      loadSummary();
      loadMonth();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not remove the challan'), 'Remove failed');
    }
  }

  function exportMonth() {
    if (!month) return;
    downloadCsv(`esic-${month.key}.csv`,
      ['Employee', 'Employee code', 'Department', 'ESIC wage', 'Employee share', 'Employer share', 'Total', 'Deposited', 'Challan'],
      [...month.rows.map((r) => [r.name, r.employee_code || '', r.department || '', r.wage, r.employee, r.employer, r.total, r.deposited ? 'Yes' : 'No', r.challan_numbers.join(' / ')]),
        ['Total', '', '', '', month.totals.employee_share, month.totals.employer_share, month.totals.total, `Deposited ${month.totals.deposited}`, '']]);
  }

  const t = summary?.totals;
  const monthColumns = useMemo(() => [
    { key: 'label', header: 'Month', render: (m) => <span className="whitespace-nowrap font-medium">{m.label}</span> },
    { key: 'employees', header: 'Employees', render: (m) => <span className="tabular-nums">{m.employees}</span> },
    { key: 'employee_share', header: 'Employee share', render: (m) => <span className="tabular-nums">{inr(m.employee_share)}</span> },
    { key: 'employer_share', header: 'Employer share', render: (m) => <span className="tabular-nums">{inr(m.employer_share)}</span> },
    { key: 'total', header: 'Total due', render: (m) => <span className="tabular-nums font-medium">{inr(m.total)}</span> },
    { key: 'deposited', header: 'Deposited', render: (m) => <span className="tabular-nums">{inr(m.deposited)}</span> },
    { key: 'status', header: 'Status', render: (m) => <StatusPill value={m.status} /> },
    { key: 'challans', header: 'Challans', render: (m) => (m.challans.length ? <span className="text-xs text-tertiary-600">{m.challans.map((c) => c.challan_number || day(c.paid_on)).join(', ')}</span> : '—') },
    { key: 'open', header: '', render: (m) => <button type="button" className="btn-ghost whitespace-nowrap text-xs" onClick={() => { setSelected(m.key); jump.current = true; }} disabled={m.key === selected} data-testid={`esi-open-${m.key}`}>{m.key === selected ? 'Showing' : 'View'}</button> },
  ], [selected]);

  const employeeColumns = [
    { key: 'name', header: 'Employee', render: (r) => <span><span className="font-medium text-tertiary-900">{r.name}</span><span className="block text-xs text-tertiary-500">{[r.employee_code, r.department, r.team].filter(Boolean).join(' · ')}</span></span> },
    { key: 'wage', header: 'ESIC wage', render: (r) => <span className="tabular-nums">{inr(r.wage)}</span> },
    { key: 'employee', header: 'Employee share', render: (r) => <span className="tabular-nums">{inr(r.employee)}</span> },
    { key: 'employer', header: 'Employer share', render: (r) => <span className="tabular-nums">{inr(r.employer)}</span> },
    { key: 'total', header: 'Total', render: (r) => <span className="tabular-nums font-medium">{inr(r.total)}</span> },
    { key: 'deposited', header: 'Deposited', render: (r) => <span className="whitespace-nowrap"><Pill tone={r.deposited ? 'green' : 'red'}>{r.deposited ? 'Paid' : 'Unpaid'}</Pill>{r.challan_numbers.length > 0 && <span className="ml-2 text-xs text-tertiary-500">{r.challan_numbers.join(', ')}</span>}</span> },
  ];

  return (
    <div className="space-y-4" data-testid="esi-tab">
      <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-3">
        <label className={labelCls}>From month<input type="month" className={inputCls} value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} /></label>
        <label className={labelCls}>To month<input type="month" className={inputCls} value={range.to} min={range.from} max={thisMonth()} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} /></label>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard label="ESIC due" value={inr(t?.total)} hint={`Employee ${inr(t?.employee_share)} + employer ${inr(t?.employer_share)}`} icon={Landmark} theme="blue" />
        <KpiCard label="Deposited" value={inr(t?.deposited)} hint="Challans recorded for these months" icon={CheckCircle2} theme="green" />
        <KpiCard label="Still to deposit" value={inr(t?.outstanding)} hint="Due minus deposited, month by month" icon={Clock3} theme="orange" />
      </div>

      <DataTable columns={monthColumns} rows={(summary?.months || []).filter((m) => m.payroll !== 'none' || m.deposited > 0).map((m) => ({ ...m, id: m.key }))} loading={!summary} emptyLabel="No payroll in this range yet" />

      {month && (
        <section ref={monthRef} className="scroll-mt-4 space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" aria-busy={loading} data-testid="esi-month">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 font-heading text-base font-semibold text-tertiary-900">ESIC for {month.label} <StatusPill value={month.status} /></h3>
              <p className="text-xs text-tertiary-500">{month.totals.employees} employee{month.totals.employees === 1 ? '' : 's'} · employee {inr(month.totals.employee_share)} + employer {inr(month.totals.employer_share)} = {inr(month.totals.total)} · deposited {inr(month.totals.deposited)} · still to deposit {inr(month.totals.outstanding)}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={exportMonth} disabled={!month.rows.length}><Download className="h-3.5 w-3.5" />Download (Excel)</button>
              <button type="button" className="btn-primary inline-flex items-center gap-1 text-xs" onClick={() => setForm({})} disabled={month.payroll !== 'processed'} title={month.payroll !== 'processed' ? 'Process the payroll of this month first' : undefined} data-testid="esi-add-challan"><Plus className="h-3.5 w-3.5" />Record challan</button>
            </div>
          </div>

          {month.payroll !== 'processed'
            ? <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-sm text-tertiary-600">The payroll of {month.label} is not processed yet, so its ESIC is not worked out. Process it in Payroll Runs.</p>
            : <div className={loading ? 'opacity-60' : ''}><DataTable columns={employeeColumns} rows={month.rows.map((r) => ({ ...r, id: r.org_membership_id }))} emptyLabel="No employee had ESIC this month" /></div>}

          <div>
            <h4 className="text-sm font-semibold text-tertiary-800">Challans</h4>
            {month.challans.length === 0
              ? <p className="mt-1 text-sm text-tertiary-500">No challan recorded for {month.label} yet.</p>
              : (
                <ul className="mt-2 divide-y divide-tertiary-50 rounded-xl border border-tertiary-100">
                  {month.challans.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium text-tertiary-900">{c.challan_number || 'No challan number'}</span>
                        <span className="text-tertiary-500"> · paid {day(c.paid_on)} · {inr(c.amount)}{c.bank ? ` · ${c.bank}` : ''} · {c.parties.length ? `${c.parties.length} employee${c.parties.length === 1 ? '' : 's'}` : 'whole month'}</span>
                        {c.note && <span className="block text-xs text-tertiary-500">{c.note}</span>}
                      </span>
                      <span className="flex gap-1">
                        {c.has_file && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => downloadChallanFile(c).catch((err) => pushError(apiErrorMessage(err, 'Could not download the file'), 'Download failed'))}><FileText className="h-3.5 w-3.5" />File</button>}
                        <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setForm({ challan: c })}><Pencil className="h-3.5 w-3.5" />Edit</button>
                        <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs text-danger-600" onClick={() => remove(c)}><Trash2 className="h-3.5 w-3.5" />Remove</button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </div>
          <p className="text-xs text-tertiary-500">ESIC comes from the processed payroll: the employee&apos;s rate and the company&apos;s rate (set in Payroll &gt; Salary template) on the earned Basic, for employees whose monthly gross is within the ESIC ceiling. The employee&apos;s share is taken from net pay; the company&apos;s share is its own cost. Challans recorded here also show in Group Dashboard &gt; GST &amp; TDS.</p>
        </section>
      )}

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.challan ? 'Edit ESIC challan' : 'Record ESIC challan'} wide>
        {form && month && <ChallanForm key={form.challan?.id || 'new'} month={month} challan={form.challan} saving={saving} onSubmit={save} onCancel={() => setForm(null)} />}
      </Modal>
    </div>
  );
}
