import HubTabs from '../../components/layout/HubTabs.jsx';
import HubHeading from '../../components/layout/HubHeading.jsx';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Banknote, CalendarCheck, Landmark, CalendarClock, Clock, DoorOpen, FileText, Pencil, Play, Plus, Printer, SlidersHorizontal, Trash2, Wallet } from 'lucide-react';
import { EMPLOYMENT_STATUS_OPTIONS } from '../../lib/employeeOptions.js';
import AttendanceSalaryTab, { EMPTY_PEOPLE_FILTERS, PeopleFilters, cleanParams } from '../analytics/AttendanceSalaryTab.jsx';
import SalaryAdjustmentsTab from './SalaryAdjustmentsTab.jsx';
import SalaryPaymentsTab from './SalaryPaymentsTab.jsx';
import PfTab from './PfTab.jsx';
import EsiTab from './EsiTab.jsx';
import SalaryTemplateTab from './SalaryTemplateTab.jsx';
import OtDashboardTab from './OtDashboardTab.jsx';
import RefreshRunModal from './RefreshRunModal.jsx';
import { LATE_ROW, LateBadge, LateNotice, lateDay, loadLateAppointments, useLateAppointments } from './lateAppointments.jsx';
import { FnfTab, IncrementRemindersTab, PreviousDuesModal } from './PeopleExitTabs.jsx';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { hasNeed, isPermissionMode } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { useOrgMembershipOptions } from '../../lib/lookups.js';
import Badge from '../../components/ui/Badge.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import { confirmAction } from '../../lib/confirmAction.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function money(n) {
  return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function periodLabel(month, year) {
  return `${MONTHS[month - 1] || month} ${year}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Opens a standalone window with a static, styled payslip and triggers the
 * browser print dialog — "Save as PDF" there is the download action. No
 * server-side PDF generation exists yet (documented plan-doc gap), and
 * printing from a detached window sidesteps the app shell's fixed layout /
 * animated-transform containing blocks entirely, which a same-page
 * @media print rule would otherwise fight with.
 */
// Older payslips were frozen from approved timesheet hours. Current ones are attendance.
function payslipFacts(b, moneyValue) {
  if (b.source === 'approved_timesheets') {
    return [
      ['Working days', b.working_days],
      ['Expected hours', b.expected_hours],
      ['Approved hours paid', b.paid_hours],
      ['Short hours', b.deficit_hours],
      ['Approved overtime (h)', b.ot_approved_hours],
      ['Overtime amount', b.ot_amount == null ? undefined : (moneyValue ? moneyValue(b.ot_amount) : b.ot_amount)],
      ['Hourly rate', b.hourly_rate == null ? undefined : (moneyValue ? moneyValue(b.hourly_rate) : b.hourly_rate)],
    ];
  }
  return [
    ['Working days', b.working_days],
    ['Weekend days', b.weekend_days],
    ['Holidays', b.holiday_days],
    ['Present / work from home', b.present_days != null ? Math.max(0, b.present_days - (b.half_days || 0)) : undefined],
    ['Half days', b.half_days],
    ['Absent', b.absent_days],
    ['Unmarked', b.unmarked_days],
    ['Paid leave', b.paid_leave_days],
    ['Unpaid leave', b.unpaid_leave_days],
    ['Paid hours', b.paid_hours],
    ['Unpaid hours', b.deficit_hours],
    ['Approved overtime (h)', b.ot_approved_hours],
    ['Overtime amount', b.ot_amount == null ? undefined : (moneyValue ? moneyValue(b.ot_amount) : b.ot_amount)],
    ['Hourly rate', b.hourly_rate == null ? undefined : (moneyValue ? moneyValue(b.hourly_rate) : b.hourly_rate)],
  ];
}

const dash = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const titleCase = (v) => String(v || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const LEAVE_ORDER = ['CL', 'SL', 'EL', 'CO'];

// The earnings of the month as printed lines: monthly pay, overtime (hours x rate x multiplier), then the gross. Overtime is never hidden inside the gross.
function earningLines(d) {
  const ot = d.earnings?.overtime;
  const lines = [['Monthly pay (CTC for the month)', d.earnings ? d.earnings.base_pay : null]];
  if (ot && (ot.amount > 0 || ot.approved_hours > 0)) {
    const how = ot.hourly_rate != null && ot.multiplier != null ? ` - ${ot.approved_hours}h x ${titleNum(ot.hourly_rate)} x ${ot.multiplier}` : ` - ${ot.approved_hours}h`;
    lines.push([`Overtime (approved)${how}`, ot.amount]);
  }
  return lines;
}
const titleNum = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/**
 * The salary slip: Delphic logo header, employee + bank details, leaves taken
 * and balances, the salary breakup, and the month's calculation down to the
 * final net paid. Everything comes from the payslip + its `detail` (served by
 * GET /payroll/payslips/:id). Printed from a detached window; "Save as PDF" in
 * the print dialog is the download.
 */
function payslipHtml(payslip, orgName) {
  const d = payslip.detail || {};
  const e = d.employee || {};
  const t = d.totals || { gross: payslip.gross, loss_of_pay: payslip.deductions, additions: 0, adjustment_deductions: 0, net_paid: payslip.net };
  const period = periodLabel(payslip.payroll_run?.period_month, payslip.payroll_run?.period_year);
  const pair = (label, value) => `<tr><td class="k">${escapeHtml(label)}</td><td>${escapeHtml(dash(value))}</td></tr>`;
  const leaves = [...(d.leaves || [])].sort((x, y) => LEAVE_ORDER.indexOf(x.code) - LEAVE_ORDER.indexOf(y.code));
  const comps = d.salary?.components || [];
  const line = (label, amount, sign = '') => `<tr><td>${escapeHtml(label)}</td><td class="r">${sign}${escapeHtml(money(amount))}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Salary slip — ${escapeHtml(e.name || '')} — ${escapeHtml(period)}</title>
    <style>
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; padding: 28px 36px; }
      .head { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid #105aa9; padding-bottom: 12px; margin-bottom: 14px; }
      .head img { height: 64px; width: auto; }
      .head .t { text-align: right; }
      h1 { font-size: 20px; margin: 0; } .sub { color: #64748b; font-size: 12px; margin-top: 2px; }
      h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #105aa9; margin: 16px 0 6px; }
      table { width: 100%; border-collapse: collapse; }
      td, th { padding: 5px 8px; font-size: 12.5px; text-align: left; border-bottom: 1px solid #e8ebf2; }
      th { background: #f1f5f9; font-weight: 600; }
      td.k { color: #64748b; width: 38%; } td.r, th.r { text-align: right; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 28px; }
      .total td { font-weight: 700; } .net td { font-size: 15px; font-weight: 800; color: #105aa9; border-top: 2px solid #105aa9; }
      .foot { margin-top: 22px; color: #94a3b8; font-size: 11px; text-align: center; }
    </style></head><body>
    <div class="head">
      <img src="${window.location.origin}/delphic-logo.svg" alt="Delphic" />
      <div class="t"><h1>Salary Slip</h1><div class="sub">${escapeHtml(orgName || 'Delphic')} · ${escapeHtml(period)}</div></div>
    </div>
    <h2>Employee &amp; bank details</h2>
    <div class="grid">
      <table>${pair('Employee Code', e.employee_code)}${pair('Employee Name', e.name)}${pair('Department', e.department)}${pair('Team', e.team)}${pair('Designation', e.designation)}</table>
      <table>${pair('Aadhar Number', e.aadhaar_number)}${pair('PAN', e.pan_number)}${pair('Account Number', e.bank_account_number)}${pair('IFSC Code', e.bank_ifsc)}</table>
    </div>
    <h2>Leave details</h2>
    <table><thead><tr><th></th>${leaves.map((l) => `<th class="r">${escapeHtml(l.label)}</th>`).join('')}</tr></thead><tbody>
      <tr><td class="k">Leaves taken (${escapeHtml(period)})</td>${leaves.map((l) => `<td class="r">${escapeHtml(l.taken)}</td>`).join('')}</tr>
      <tr><td class="k">Leaves balance as of now</td>${leaves.map((l) => `<td class="r">${escapeHtml(l.balance === null ? 'No cap' : l.balance)}</td>`).join('')}</tr>
    </tbody></table>
    <h2>Salary &amp; earnings breakup</h2>
    <table><tbody>
      <tr class="total"><td>Monthly CTC</td><td class="r">${escapeHtml(d.salary ? money(d.salary.monthly_ctc) : '—')}</td></tr>
      ${comps.map((c) => line(titleCase(c.name), c.amount)).join('')}
    </tbody></table>
    <h2>Calculation &amp; net pay — ${escapeHtml(period)}</h2>
    <table><tbody>
      ${d.earnings ? earningLines(d).map(([label, amount]) => line(label, amount)).join('') : ''}
      <tr class="total"><td>Gross salary</td><td class="r">${escapeHtml(money(t.gross))}</td></tr>
      ${line('Less: loss of pay', t.loss_of_pay, '-')}
      ${d.pf ? line(`Less: provident fund (employee ${Math.round(d.pf.rate * 100)}% of ${money(d.pf.wage)})`, d.pf.employee, '-') : ''}
      ${d.esi ? line(`Less: ESIC (employee ${Number((d.esi.rate * 100).toFixed(2))}% of ${money(d.esi.wage)})`, d.esi.employee, '-') : ''}
      ${(d.additions || []).length ? `<tr><th colspan="2">Add-ons (added to the pay)</th></tr>${d.additions.map((a) => line(`${a.label}${a.note ? ` (${a.note})` : ''}`, a.amount, '+')).join('')}` : ''}
      ${(d.other_deductions || []).length ? `<tr><th colspan="2">Other deductions</th></tr>${d.other_deductions.map((a) => line(`${a.label}${a.note ? ` (${a.note})` : ''}`, a.amount, '-')).join('')}` : ''}
      <tr class="net"><td>Final net paid amount</td><td class="r">${escapeHtml(money(t.net_paid))}</td></tr>
      ${d.pf ? `<tr><td class="k">Employer PF contribution (not deducted from the pay)</td><td class="r">${escapeHtml(money(d.pf.employer))}</td></tr>` : ''}
      ${d.esi ? `<tr><td class="k">Employer ESIC contribution (not deducted from the pay)</td><td class="r">${escapeHtml(money(d.esi.employer))}</td></tr>` : ''}
    </tbody></table>
    ${d.needs_refresh ? `<p class="foot" style="color:#b45309">Note: an add-on or deduction was changed after this salary was processed (it comes to ${escapeHtml(money(t.expected_net))}); the payroll run has to be updated.</p>` : ''}
    ${(() => { const rows = payslipFacts(payslip.breakdown || {}, money).filter(([, v]) => v !== undefined && v !== null && v !== ''); return rows.length ? `<h2>${payslip.breakdown?.source === 'approved_timesheets' ? 'Timesheet' : 'Attendance'} breakdown</h2><div class="grid"><table>${rows.slice(0, Math.ceil(rows.length / 2)).map(([k, v]) => pair(k, v)).join('')}</table><table>${rows.slice(Math.ceil(rows.length / 2)).map(([k, v]) => pair(k, v)).join('')}</table></div>` : ''; })()}
    <p class="foot">Generated ${escapeHtml(new Date(payslip.generated_at).toLocaleDateString())} · This is a computer-generated salary slip.</p>
  </body></html>`;
}

function printPayslip(payslip, orgName) {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) return;
  win.document.write(payslipHtml(payslip, orgName));
  win.document.close();
  win.focus();
  // Print once the logo has loaded, so the slip never prints without it.
  const img = win.document.querySelector('img');
  const go = () => win.print();
  if (img && !img.complete) { img.onload = go; img.onerror = go; } else setTimeout(go, 150);
}

function SlipSection({ title, children }) {
  return (
    <section>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary-700">{title}</h4>
      {children}
    </section>
  );
}

function SlipRows({ rows }) {
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 border-b border-tertiary-50 pb-1">
          <dt className="text-tertiary-500">{label}</dt>
          <dd className="text-right font-medium text-tertiary-800">{dash(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

// The on-screen salary slip — the same sections as the printed one (see payslipHtml).
function PayslipDrawer({ open, payslip, onClose }) {
  const { user } = useAuth();
  const d = payslip?.detail || {};
  const e = d.employee || {};
  const t = d.totals || { gross: payslip?.gross, loss_of_pay: payslip?.deductions, net_paid: payslip?.net };
  const period = payslip ? periodLabel(payslip.payroll_run?.period_month, payslip.payroll_run?.period_year) : '';
  const leaves = [...(d.leaves || [])].sort((x, y) => LEAVE_ORDER.indexOf(x.code) - LEAVE_ORDER.indexOf(y.code));
  const comps = d.salary?.components || [];
  const facts = payslip ? payslipFacts(payslip.breakdown || {}, money).filter(([, v]) => v !== undefined && v !== null) : [];
  return (
    <Drawer open={open} title="Salary slip" onClose={onClose} size="lg" tone="info" footer={
      payslip && (
        <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => printPayslip(payslip, user?.active_org?.name)}>
          <Printer className="h-4 w-4" /> Print / Save as PDF
        </button>
      )
    }>
      {payslip && (
        <div className="space-y-5">
          <div className="flex items-center justify-between border-b-2 border-primary-600 pb-3">
            <img src="/delphic-logo.svg" alt="Delphic" className="h-12 w-auto" />
            <div className="text-right">
              <p className="font-heading text-lg font-semibold text-tertiary-900">Salary Slip</p>
              <p className="text-xs text-tertiary-500">{user?.active_org?.name || 'Delphic'} · {period}</p>
            </div>
          </div>
          {Array.isArray(payslip.breakdown?.revisions) && payslip.breakdown.revisions.length > 0 && (() => {
            const last = payslip.breakdown.revisions[payslip.breakdown.revisions.length - 1];
            return (
              <p className="rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-800">
                Revised {payslip.breakdown.revisions.length} time(s). Last: {new Date(last.at).toLocaleDateString()} — {last.reason} (net was {money(last.previous?.net)}).
              </p>
            );
          })()}
          <SlipSection title="Employee & bank details">
            <SlipRows rows={[['Employee Code', e.employee_code], ['Aadhar Number', e.aadhaar_number], ['Employee Name', e.name], ['PAN', e.pan_number], ['Department', e.department], ['Account Number', e.bank_account_number], ['Team', e.team], ['IFSC Code', e.bank_ifsc], ['Designation', e.designation]]} />
          </SlipSection>
          <SlipSection title="Leave details">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-tertiary-500"><th className="py-1 font-medium" />{leaves.map((l) => <th key={l.code} className="py-1 text-right font-medium">{l.label}</th>)}</tr></thead>
              <tbody>
                <tr className="border-t border-tertiary-100"><td className="py-1.5 text-tertiary-500">Leaves taken ({period})</td>{leaves.map((l) => <td key={l.code} className="py-1.5 text-right font-medium">{l.taken}</td>)}</tr>
                <tr className="border-t border-tertiary-100"><td className="py-1.5 text-tertiary-500">Leaves balance as of now</td>{leaves.map((l) => <td key={l.code} className="py-1.5 text-right font-medium">{l.balance === null ? 'No cap' : l.balance}</td>)}</tr>
              </tbody>
            </table>
          </SlipSection>
          <SlipSection title="Salary & earnings breakup">
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between border-b border-tertiary-100 pb-1 font-semibold"><dt>Monthly CTC</dt><dd>{d.salary ? money(d.salary.monthly_ctc) : '—'}</dd></div>
              {comps.map((c) => <div key={c.name} className="flex justify-between border-b border-tertiary-50 pb-1"><dt className="text-tertiary-500">{titleCase(c.name)}</dt><dd className="font-medium">{money(c.amount)}</dd></div>)}
            </dl>
          </SlipSection>
          <SlipSection title={`Calculation & net pay — ${period}`}>
            <dl className="space-y-1.5 text-sm">
              {d.earnings && earningLines(d).map(([label, amount]) => <div key={label} className="flex justify-between border-b border-tertiary-50 pb-1" data-testid="slip-earning"><dt className="text-tertiary-500">{label}</dt><dd className="font-medium">{money(amount)}</dd></div>)}
              <div className="flex justify-between border-b border-tertiary-100 pb-1 font-semibold"><dt>Gross salary</dt><dd>{money(t.gross)}</dd></div>
              <div className="flex justify-between border-b border-tertiary-50 pb-1"><dt className="text-tertiary-500">Less: loss of pay</dt><dd className="font-medium text-danger-600">-{money(t.loss_of_pay)}</dd></div>
              {d.pf && <div className="flex justify-between border-b border-tertiary-50 pb-1" data-testid="slip-pf"><dt className="text-tertiary-500">Less: provident fund (employee {Math.round(d.pf.rate * 100)}% of {money(d.pf.wage)})</dt><dd className="font-medium text-danger-600">-{money(d.pf.employee)}</dd></div>}
              {d.esi && <div className="flex justify-between border-b border-tertiary-50 pb-1" data-testid="slip-esi"><dt className="text-tertiary-500">Less: ESIC (employee {Number((d.esi.rate * 100).toFixed(2))}% of {money(d.esi.wage)})</dt><dd className="font-medium text-danger-600">-{money(d.esi.employee)}</dd></div>}
              {(d.additions || []).length > 0 && <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Add-ons (added to the pay)</p>}
              {(d.additions || []).map((a) => <div key={a.id} className="flex justify-between border-b border-tertiary-50 pb-1" data-testid="slip-addon"><dt className="text-tertiary-500">{a.label}{a.note ? ` (${a.note})` : ''}</dt><dd className="font-medium text-success-700">+{money(a.amount)}</dd></div>)}
              {(d.other_deductions || []).length > 0 && <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Other deductions</p>}
              {(d.other_deductions || []).map((a) => <div key={a.id} className="flex justify-between border-b border-tertiary-50 pb-1"><dt className="text-tertiary-500">{a.label}{a.note ? ` (${a.note})` : ''}</dt><dd className="font-medium text-danger-600">-{money(a.amount)}</dd></div>)}
              <div className="flex justify-between rounded-xl bg-primary-50 px-3 py-2 text-base font-bold text-primary-800"><dt>Final net paid amount</dt><dd>{money(t.net_paid)}</dd></div>
            </dl>
            {d.pf && <p className="mt-2 text-xs text-tertiary-500">Employer PF contribution (not deducted from the pay): {money(d.pf.employer)}</p>}
            {d.esi && <p className="mt-2 text-xs text-tertiary-500">Employer ESIC contribution (not deducted from the pay): {money(d.esi.employer)}</p>}
            {d.needs_refresh && <p className="mt-2 rounded-xl bg-warning-50 px-3 py-2 text-xs text-warning-800" data-testid="slip-needs-refresh">An add-on or deduction was changed after this salary was processed: the lines above come to {money(t.expected_net)}, but the net paid is {money(t.net_paid)}. Use &quot;Update payroll&quot; on the run to bring the payslip in line.</p>}
          </SlipSection>
          {facts.length > 0 && (
            <SlipSection title={payslip.breakdown?.source === 'approved_timesheets' ? 'Timesheet breakdown (older payslip)' : 'Attendance breakdown'}>
              <SlipRows rows={facts} />
            </SlipSection>
          )}
        </div>
      )}
    </Drawer>
  );
}

function MyPayslipsTab() {
  const { pushError } = useAlerts();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  function load() {
    setLoading(true);
    apiClient.get('/payroll/payslips/me', { params: { limit: 50 } }).then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load payslips'), 'Something went wrong')).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function openDetail(row) {
    try {
      const { data } = await apiClient.get(`/payroll/payslips/${row.id}`);
      setSelected(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load payslip'), 'Something went wrong');
    }
  }

  const columns = [
    { key: 'period', header: 'Period', render: (row) => periodLabel(row.payroll_run?.period_month, row.payroll_run?.period_year) },
    { key: 'gross', header: 'Gross', render: (row) => money(row.gross) },
    { key: 'deductions', header: 'Deductions', render: (row) => money(row.deductions) },
    { key: 'net', header: 'Net pay', render: (row) => <span className="font-semibold text-primary-700">{money(row.net)}</span> },
    { key: 'generated', header: 'Generated', render: (row) => new Date(row.generated_at).toLocaleDateString() },
  ];

  return (
    <div className="space-y-3">
      {!loading && rows.length === 0 ? (
        <EmptyState icon={Wallet} title="No payslips yet" description="Payslips appear here once your organization runs payroll for a period." />
      ) : (
        <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No payslips." onRowClick={openDetail} />
      )}
      <PayslipDrawer open={Boolean(selected)} payslip={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

// A component is typed as an amount or as a % of the monthly CTC (the % line follows the CTC); it is saved as an amount.
function emptyComponent(label = '', percent = '') { return { label, amount: '', unit: percent === '' ? 'amount' : 'percent', percent: String(percent) }; }
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const componentAmount = (c, ctc) => (c.unit === 'percent' ? round2((Number(ctc) || 0) * (Number(c.percent) || 0) / 100) : Number(c.amount) || 0);
// The employee's PF in a full month (no loss of pay): 12% of Basic (the CTC when there is no Basic line), PF wage capped at 15,000.
function pfPreview(components, ctc, rules) {
  if (!(ctc > 0)) return null;
  const basicLine = components.find((c) => /^basic(\s*(pay|salary))?$/i.test(c.label.trim()));
  const basic = basicLine ? Math.max(componentAmount(basicLine, ctc), 0) : ctc;
  const ceiling = rules ? Number(rules.pf_wage_ceiling) : 15000;
  return Math.round((ceiling > 0 ? Math.min(basic, ceiling) : basic) * (rules ? Number(rules.pf_employee_rate) : 12) / 100);
}
const pctOf = (amount, ctc) => (Number(ctc) > 0 ? round2((Number(amount) / Number(ctc)) * 100) : 0);

// Create (no `structure`) and edit (`structure` set) share one form: an edit keeps the
// employee, and changes CTC, the components (base, allowances, and deductions as
// negative lines) and the effective date.
function StructureDrawer({ open, structure, presetMemberId = '', onClose, onSubmit }) {
  const isEditing = Boolean(structure);
  const membershipOptions = useOrgMembershipOptions(open, { includeExited: true }); // an admin can set a salary structure under any status
  const [orgMembershipId, setOrgMembershipId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [ctc, setCtc] = useState('');
  const [components, setComponents] = useState([emptyComponent('Basic'), emptyComponent('HRA'), emptyComponent('Allowances')]);
  const [pfEnrolled, setPfEnrolled] = useState(false);
  const [saving, setSaving] = useState(false);
  // the company's salary template (Payroll > Salary template): the split a new structure starts from, and the PF / ESIC rules
  const [tpl, setTpl] = useState(null);
  const tplComponents = (t) => t.components.map((c) => emptyComponent(c.name, c.percent));
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiClient.get('/payroll/salary-template').then(({ data }) => {
      if (!live) return;
      setTpl(data.data);
      if (!structure) setComponents(tplComponents(data.data));
    }).catch(() => {});
    return () => { live = false; };
  }, [open, structure]);

  useEffect(() => {
    if (!open) return;
    setPfEnrolled(Boolean(structure?.pf_enrolled));
    if (structure) {
      setOrgMembershipId(structure.org_membership_id);
      setEffectiveFrom(String(structure.effective_from).slice(0, 10));
      setCtc(String(Number(structure.ctc)));
      setComponents(Object.entries(structure.components || {}).map(([label, amount]) => ({ label, amount: String(amount), unit: 'amount', percent: '' })));
      return;
    }
    setOrgMembershipId(presetMemberId || ''); setEffectiveFrom(new Date().toISOString().slice(0, 10)); setCtc('');
    setComponents(tpl ? tplComponents(tpl) : [emptyComponent('Basic'), emptyComponent('HRA'), emptyComponent('Allowances')]);
  }, [open, structure, presetMemberId]); // eslint-disable-line react-hooks/exhaustive-deps

  function setComponent(index, key, value) {
    setComponents((current) => current.map((c, i) => (i === index ? { ...c, [key]: value } : c)));
  }

  const ctcNumber = Number(ctc) || 0;
  const total = round2(components.reduce((sum, c) => sum + componentAmount(c, ctcNumber), 0));
  // switch a line between amount and %: the value is converted so the line keeps its amount
  function setUnit(index, unit) {
    setComponents((current) => current.map((c, i) => {
      if (i !== index || c.unit === unit) return c;
      const amount = componentAmount(c, ctcNumber);
      return unit === 'percent' ? { ...c, unit, percent: String(pctOf(amount, ctcNumber)) } : { ...c, unit, amount: String(amount) };
    }));
  }
  // put whatever is left of the CTC on this line
  function fillRest(index) {
    const others = components.reduce((sum, c, i) => (i === index ? sum : sum + componentAmount(c, ctcNumber)), 0);
    const rest = round2(ctcNumber - others);
    setComponents((current) => current.map((c, i) => (i !== index ? c : c.unit === 'percent' ? { ...c, percent: String(pctOf(rest, ctcNumber)), amount: String(rest) } : { ...c, amount: String(rest) })));
  }
  // the company's salary template in one click (the default split until the company saves its own)
  function standardSplit() {
    setComponents(tpl ? tplComponents(tpl) : [emptyComponent('Basic', 50), emptyComponent('HRA', 20), emptyComponent('Allowances', 30)]);
  }
  const balanced = ctcNumber > 0 && Math.abs(total - ctcNumber) < 0.01 && components.every((c) => c.label.trim());

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const componentMap = {};
      for (const c of components) componentMap[c.label.trim()] = componentAmount(c, ctcNumber);
      await onSubmit(isEditing
        ? { effective_from: effectiveFrom, ctc: ctcNumber, components: componentMap, pf_enrolled: pfEnrolled }
        : { org_membership_id: orgMembershipId, effective_from: effectiveFrom, ctc: ctcNumber, components: componentMap, pf_enrolled: pfEnrolled });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title={isEditing ? `Edit salary structure — ${structure.org_membership?.person?.name || 'employee'}` : 'New salary structure'} onClose={onClose} size="lg" tone={isEditing ? 'edit' : 'create'} footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="salary-structure-form" className="btn-primary" disabled={saving || !orgMembershipId || !balanced}>{saving ? 'Saving…' : isEditing ? 'Update structure' : 'Save structure'}</button>
      </>
    }>
      <form id="salary-structure-form" onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Employee</label>
          {isEditing ? (
            <p className="rounded-xl border bg-tertiary-50 px-3 py-2 text-sm text-tertiary-700">{structure.org_membership?.person?.name || 'Employee'}</p>
          ) : (
            <SearchableSelect value={orgMembershipId} onChange={setOrgMembershipId} options={membershipOptions} placeholder="Select employee" searchPlaceholder="Search employees…" />
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">Effective from<input required type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">Monthly CTC (gross)<input required type="number" min="0" step="0.01" value={ctc} onChange={(e) => setCtc(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-tertiary-600">Components <span className="font-normal text-tertiary-400">- type each as an amount or as % of the CTC</span></p>
            <button type="button" className="btn-ghost text-xs" onClick={standardSplit} data-testid="salary-standard-split">{tpl ? 'Apply the company salary template' : 'Basic 50% · HRA 20% · Allowances 30%'}</button>
          </div>
          {components.map((c, index) => (
            <div key={index} className="flex items-center gap-2" data-testid="salary-component-row">
              <input required placeholder="Component (e.g. Basic, HRA, Allowances)" value={c.label} onChange={(e) => setComponent(index, 'label', e.target.value)} className="flex-1 rounded-xl border px-3 py-2 text-sm" />
              <select aria-label="Amount or percent" value={c.unit} onChange={(e) => setUnit(index, e.target.value)} className="rounded-xl border px-2 py-2 text-sm">
                <option value="amount">₹</option>
                <option value="percent">% of CTC</option>
              </select>
              {c.unit === 'percent' ? (
                <span className="flex w-40 items-center gap-1">
                  <input type="number" step="0.01" min="-100" max="100" placeholder="%" aria-label="Percent of CTC" value={c.percent} onChange={(e) => setComponent(index, 'percent', e.target.value)} className="w-20 rounded-xl border px-3 py-2 text-sm" />
                  <span className="text-xs tabular-nums text-tertiary-500">= {money(componentAmount(c, ctcNumber))}</span>
                </span>
              ) : (
                <span className="flex w-40 items-center gap-1">
                  <input type="number" step="0.01" placeholder="Amount" value={c.amount} onChange={(e) => setComponent(index, 'amount', e.target.value)} className="w-28 rounded-xl border px-3 py-2 text-sm" />
                  {ctcNumber > 0 && c.amount !== '' && <span className="text-xs tabular-nums text-tertiary-500">{pctOf(c.amount, ctcNumber)}%</span>}
                </span>
              )}
              <button type="button" title="Put the rest of the CTC on this line" className="rounded-lg px-1.5 py-1 text-[11px] text-primary-700 hover:bg-primary-50" onClick={() => fillRest(index)} disabled={!ctcNumber}>Rest</button>
              {components.length > 1 && (
                <button type="button" className="rounded-lg p-2 text-tertiary-400 hover:text-danger-600" onClick={() => setComponents((current) => current.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></button>
              )}
            </div>
          ))}
          <button type="button" className="btn-ghost text-xs" onClick={() => setComponents((current) => [...current, emptyComponent()])}>+ Add component</button>
        </div>
        <p className={`text-xs font-medium ${balanced ? 'text-success-700' : 'text-danger-600'}`}>
          Components total {money(total)} · CTC {money(ctcNumber)} {balanced ? '· Balanced' : '· Components must sum exactly to CTC'}
        </p>
        {tpl && !tpl.pf_enabled ? (
          <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-xs text-tertiary-600" data-testid="salary-pf-off">Provident Fund is switched off for the company (Payroll &gt; Salary template), so no PF is deducted.</p>
        ) : tpl && tpl.pf_for_all ? (
          <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-xs text-tertiary-600" data-testid="salary-pf-all">PF applies to every employee ({tpl.pf_employee_rate}% of the earned Basic{pfPreview(components, ctcNumber, tpl) !== null ? `, about ${money(pfPreview(components, ctcNumber, tpl))} in a full month` : ''}).</p>
        ) : (
        <label className="flex items-start gap-3 rounded-xl border border-tertiary-200 px-3 py-2.5" data-testid="salary-pf-enrolled">
          <input type="checkbox" checked={pfEnrolled} onChange={(e) => setPfEnrolled(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-tertiary-300 text-primary-600" />
          <span className="text-sm">
            <span className="font-medium text-tertiary-800">Enrolled in Provident Fund (PF)</span>
            <span className="mt-0.5 block text-xs text-tertiary-500">
              {pfEnrolled
                ? `${tpl ? tpl.pf_employee_rate : 12}% of the earned Basic (PF wage up to ₹${Number(tpl ? tpl.pf_wage_ceiling : 15000).toLocaleString('en-IN')}) is deducted from net pay each month${pfPreview(components, ctcNumber, tpl) !== null ? ` - about ${money(pfPreview(components, ctcNumber, tpl))} in a full month` : ''}.`
                : 'Not enrolled: no PF is deducted. Tick this if the employee has chosen to join PF.'}
            </span>
          </span>
        </label>
        )}
        {tpl && tpl.esi_enabled && (
          <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-xs text-tertiary-600" data-testid="salary-esi-note">ESIC is on for the company: {tpl.esi_employee_rate}% of the earned Basic is deducted while the monthly gross is up to ₹{Number(tpl.esi_gross_ceiling).toLocaleString('en-IN')}{ctcNumber > Number(tpl.esi_gross_ceiling) ? ' (this CTC is above it, so no ESIC applies)' : ''}.</p>
        )}
        {isEditing && (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This changes the structure itself. A payroll run that is still a draft will use the new figures when it is processed; payslips already processed keep the amounts they were generated with.
          </p>
        )}
        <p className="text-xs text-tertiary-400">Use a negative amount for a deduction-type component (e.g. a fixed “Deductions” line of -5000) — CTC is the net of all components.</p>
      </form>
    </Drawer>
  );
}

function SalaryStructuresTab({ filters }) {
  const { pushError, pushInfo } = useAlerts();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [presetMemberId, setPresetMemberId] = useState('');
  const [editing, setEditing] = useState(null);
  const [missing, setMissing] = useState(null);
  const [showMissing, setShowMissing] = useState(false);
  const params = cleanParams(filters);
  // PF / ESIC and date filters of this tab (the person / department / team filters above are shared with the other payroll tabs)
  const [sf, setSf] = useState({ employment_status: '', pf: '', esi: '', as_on: '', from: '', to: '' });
  const setFilter = (patch) => setSf((p) => ({ ...p, ...patch }));
  const listParams = { ...params, ...Object.fromEntries(Object.entries(sf).filter(([, v]) => v)) };
  const filtered = Object.values(sf).some(Boolean);

  function load() {
    setLoading(true);
    apiClient.get('/payroll/salary-structures', { params: listParams }).then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load salary structures'), 'Something went wrong')).finally(() => setLoading(false));
    // current employees with no structure in force today (payroll skips them)
    apiClient.get('/payroll/salary-structures/missing', { params }).then(({ data }) => setMissing(data.data || [])).catch(() => setMissing(null));
  }
  const openNew = (memberId = '') => { setPresetMemberId(memberId); setDrawerOpen(true); };
  useEffect(load, [JSON.stringify(listParams)]); // eslint-disable-line react-hooks/exhaustive-deps

  async function update(payload) {
    try {
      await apiClient.patch(`/payroll/salary-structures/${editing.id}`, payload);
      pushInfo('Salary structure updated');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the salary structure'), 'Something went wrong');
      throw err;
    }
  }

  async function remove(row) {
    const who = row.org_membership?.person?.name || 'this employee';
    if (!await confirmAction(`Delete ${who}'s salary structure from ${new Date(row.effective_from).toLocaleDateString()} (${money(row.ctc)})? Payroll falls back to their previous structure. This can't be undone.`)) return;
    try {
      const { data } = await apiClient.delete(`/payroll/salary-structures/${row.id}`);
      const flagged = data.data?.flagged || 0;
      pushInfo(`Salary structure deleted${flagged ? ` — ${flagged} locked month${flagged === 1 ? '' : 's'} flagged for review` : ''}`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete the salary structure'), 'Something went wrong');
    }
  }

  async function create(payload) {
    try {
      await apiClient.post('/payroll/salary-structures', payload);
      pushInfo('Salary structure saved');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to save salary structure'), 'Something went wrong');
      throw err;
    }
  }

  // Total monthly CTC: each active employee's structure in force today, once —
  // the list also holds their past and upcoming versions. Follows the filters.
  const { totalCtc, employees } = useMemo(() => {
    // The server marks each person's structure in force, so narrowing the list by date never turns an old version into the current one.
    // Exited people are left out of the total unless the list is filtered to them.
    const current = rows.filter((row) => row.is_current && (sf.employment_status === 'terminated' || row.org_membership?.employment_status !== 'terminated'));
    return { totalCtc: current.reduce((sum, row) => sum + Number(row.ctc || 0), 0), employees: current.length };
  }, [rows, sf.employment_status]);
  const versionLabel = (row) => {
    if (row.is_current) return ['Current', 'bg-success-50 text-success-700'];
    if (new Date(row.effective_from) > (sf.as_on ? new Date(`${sf.as_on}T23:59:59`) : new Date())) return ['Upcoming', 'bg-primary-50 text-primary-700'];
    return ['Past', 'bg-tertiary-100 text-tertiary-500'];
  };

  const columns = [
    { key: 'person', header: 'Employee', render: (row) => <MemberCell membership={row.org_membership} /> },
    {
      key: 'effective',
      header: 'Effective from',
      render: (row) => {
        const [label, tone] = versionLabel(row);
        return <span className="whitespace-nowrap">{new Date(row.effective_from).toLocaleDateString()}<span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${tone}`}>{label}</span></span>;
      },
    },
    { key: 'ctc', header: 'Monthly CTC', render: (row) => <span>{money(row.ctc)}{row.updated_at && <span className="ml-1.5 text-[11px] text-tertiary-400" title={`Edited ${new Date(row.updated_at).toLocaleString()}`}>edited</span>}</span> },
    { key: 'components', header: 'Components', render: (row) => Object.keys(row.components || {}).join(', ') || '—' },
    {
      key: 'pf',
      header: 'PF',
      render: (row) => (row.pf_applies
        ? <span className="whitespace-nowrap"><span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-700">Enrolled</span><span className="ml-1.5 text-[11px] text-tertiary-500" title="PF applies from this date">from {new Date(row.pf_from).toLocaleDateString()}</span></span>
        : <span className="text-xs text-tertiary-400">Not enrolled</span>),
    },
    {
      key: 'esi',
      header: 'ESIC',
      render: (row) => (row.esi_applies
        ? <span className="whitespace-nowrap"><span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-700">Applies</span><span className="ml-1.5 text-[11px] text-tertiary-500" title="ESIC applies from this date">from {new Date(row.esi_from).toLocaleDateString()}</span></span>
        : <span className="text-xs text-tertiary-400">Not applicable</span>),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <span className="flex gap-1">
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setEditing(row)}><Pencil className="h-3.5 w-3.5" /> Edit</button>
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs text-danger-600" onClick={() => remove(row)}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!loading && rows.length > 0 ? (
          <div className="rounded-xl border border-tertiary-100 bg-white px-4 py-2.5">
            <p className="text-xs text-tertiary-500">Total monthly CTC · {employees} employee{employees === 1 ? '' : 's'}</p>
            <p className="font-heading text-lg font-semibold tabular-nums text-tertiary-900">{money(totalCtc)}</p>
            <p className="text-[11px] text-tertiary-400">{sf.employment_status === 'terminated' ? 'Exited employees’ last structure, once' : 'Each active employee’s current structure, once'} · annual {money(totalCtc * 12)}</p>
          </div>
        ) : <span />}
        <div className="flex flex-wrap items-center gap-2">
          {missing && (
            <button type="button" data-testid="salary-missing-toggle" className={`rounded-xl border px-3 py-2 text-sm ${missing.length ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-tertiary-200 text-tertiary-600'}`} onClick={() => setShowMissing((v) => !v)} aria-expanded={showMissing}>
              Without a salary structure: <strong>{missing.length}</strong>
            </button>
          )}
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => openNew()}><Plus className="h-4 w-4" /> New structure</button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-tertiary-100 bg-white p-3" data-testid="salary-structure-filters">
        <label className="block text-xs font-medium text-tertiary-600">Employment status
          <select className="mt-1 block rounded-xl border px-3 py-2 text-sm" data-testid="salary-employment-status" value={sf.employment_status} onChange={(e) => setFilter({ employment_status: e.target.value })}>
            <option value="">All</option>{EMPLOYMENT_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">PF
          <select className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={sf.pf} onChange={(e) => setFilter({ pf: e.target.value })}>
            <option value="">All</option><option value="enrolled">Enrolled</option><option value="not_enrolled">Not enrolled</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">ESIC
          <select className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={sf.esi} onChange={(e) => setFilter({ esi: e.target.value })}>
            <option value="">All</option><option value="enrolled">Applies</option><option value="not_enrolled">Not applicable</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">Applicable on
          <input type="date" className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={sf.as_on} onChange={(e) => setFilter({ as_on: e.target.value })} title="Only the structure in force on this day, one per employee" />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">Applicable from
          <input type="date" className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={sf.from} onChange={(e) => setFilter({ from: e.target.value })} />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">to
          <input type="date" className="mt-1 block rounded-xl border px-3 py-2 text-sm" value={sf.to} onChange={(e) => setFilter({ to: e.target.value })} />
        </label>
        {filtered && <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setSf({ employment_status: '', pf: '', esi: '', as_on: '', from: '', to: '' })}>Clear</button>}
        <p className="w-full text-[11px] text-tertiary-500">ESIC applies on its own when the company has ESIC on and the monthly CTC is within the ceiling (Payroll &gt; Salary template). &quot;from&quot; is the date since when PF / ESIC has applied without a break.</p>
      </div>
      {showMissing && missing && (
        <div className="rounded-2xl border border-amber-200 bg-white p-3" data-testid="salary-missing-list">
          <p className="text-sm font-semibold text-tertiary-900">Employees without a salary structure in force today</p>
          <p className="mb-2 text-xs text-tertiary-500">Current employees (contractors are paid on their vendor rate, so they are not listed). A payroll run skips anyone here.</p>
          {missing.length === 0 ? <p className="text-sm text-success-700">Everyone has a salary structure.</p> : (
            <ul className="divide-y divide-tertiary-100">
              {missing.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="font-medium text-tertiary-900">{m.person?.name || 'Employee'}</span>
                    <span className="ml-2 text-xs text-tertiary-500">{[m.employee_code, m.department?.name || m.person?.department?.name, m.team?.name, m.joined_at ? `joined ${new Date(m.joined_at).toLocaleDateString()}` : null].filter(Boolean).join(' · ')}</span>
                    {m.upcoming_from && <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] text-primary-700">structure from {new Date(m.upcoming_from).toLocaleDateString()}</span>}
                  </span>
                  <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => openNew(m.id)}>Set structure</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!loading && rows.length === 0 ? (
        filtered
          ? <EmptyState icon={FileText} title="No salary structures match" description="Change or clear the employment status, PF, ESIC and date filters." />
          : <EmptyState icon={FileText} title="No salary structures yet" description="Set a CTC breakdown per employee before running payroll — a run skips anyone without one." />
      ) : (
        <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No salary structures." />
      )}
      <StructureDrawer open={drawerOpen} presetMemberId={presetMemberId} onClose={() => setDrawerOpen(false)} onSubmit={create} />
      <StructureDrawer open={Boolean(editing)} structure={editing} onClose={() => setEditing(null)} onSubmit={update} />
    </div>
  );
}

function NewRunDrawer({ open, onClose, onSubmit }) {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (open) { setMonth(now.getMonth() + 1); setYear(now.getFullYear()); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ period_month: Number(month), period_year: Number(year) });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title="New payroll run" onClose={onClose} size="sm" tone="create" footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="payroll-run-form" className="btn-primary" disabled={saving}>{saving ? 'Creating…' : 'Create run'}</button>
      </>
    }>
      <form id="payroll-run-form" onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-tertiary-600">Month<input required type="number" min="1" max="12" value={month} onChange={(e) => setMonth(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-tertiary-600">Year<input required type="number" value={year} onChange={(e) => setYear(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
        </div>
        <p className="text-xs text-tertiary-500">Creates a draft run for the period. Nothing is paid until it&apos;s processed. Processing uses the attendance-based salary (Payroll → Attendance salary) — the month&apos;s locked version if it has been locked.</p>
      </form>
    </Drawer>
  );
}

const mailedOn = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

function RunPayslipsDrawer({ open, run, filters, onClose, onOpenPayslip }) {
  const { pushError, pushSuccess, pushWarning } = useAlerts();
  const [rows, setRows] = useState([]);
  const [mail, setMail] = useState(new Map());
  const [selected, setSelected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const params = cleanParams(filters || {});
  const late = useLateAppointments(open ? run?.period_month : null, run?.period_year);

  function loadMail() {
    if (!run) return Promise.resolve();
    return apiClient.get(`/payroll/runs/${run.id}/mail-status`).then(({ data }) => setMail(new Map((data.data.rows || []).map((r) => [r.payslip_id, r])))).catch(() => {});
  }

  useEffect(() => {
    if (!open || !run) return;
    setLoading(true);
    setSelected([]);
    apiClient.get(`/payroll/runs/${run.id}/payslips`, { params }).then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load payslips'), 'Something went wrong')).finally(() => setLoading(false));
    loadMail();
  }, [open, run, pushError, JSON.stringify(params)]); // eslint-disable-line react-hooks/exhaustive-deps

  const sentCell = (row, key, emptyText) => {
    const m = mail.get(row.id);
    if (!m) return <span className="text-tertiary-400">-</span>;
    if (!m.email) return <span className="text-warning-700">No email</span>;
    return m[key] ? <span className="text-success-700">Sent {mailedOn(m[key])}</span> : <span className="text-tertiary-500">{emptyText}</span>;
  };
  const columns = [
    { key: 'person', header: 'Employee', render: (row) => <><MemberCell membership={row.org_membership} /><LateBadge person={late.get(row.org_membership?.id)} /></> },
    { key: 'gross', header: 'Gross', render: (row) => money(row.gross) },
    { key: 'deductions', header: 'Deductions', render: (row) => money(row.deductions) },
    { key: 'net', header: 'Net', render: (row) => <span className="font-semibold text-primary-700">{money(row.net)}</span> },
    { key: 'paid', header: 'Salary paid', render: (row) => (mail.get(row.id)?.paid ? <span className="text-success-700">Paid {mail.get(row.id).paid_on}</span> : <span className="text-tertiary-500">Not paid</span>) },
    { key: 'slip', header: 'Payslip mail', render: (row) => sentCell(row, 'payslip_sent_at', 'Not sent') },
    { key: 'credit', header: 'Credit mail', render: (row) => sentCell(row, 'credit_sent_at', mail.get(row.id)?.paid ? 'Not sent' : 'Not paid yet') },
  ];

  async function send(kind) {
    const targets = selected.length ? rows.filter((r) => selected.includes(r.id)) : rows;
    if (!targets.length) return;
    const label = kind === 'payslip' ? 'payslip' : 'salary credited mail';
    const who = selected.length ? `${targets.length} selected employee(s)` : `all ${targets.length} employees in this run`;
    if (!await confirmAction(`Email the ${label} for ${periodLabel(run.period_month, run.period_year)} to ${who}? It goes to each person's own email address.`)) return;
    const already = targets.filter((r) => mail.get(r.id)?.[kind === 'payslip' ? 'payslip_sent_at' : 'credit_sent_at']).length;
    const resend = already > 0 && await confirmAction(`${already} of them already got this ${label}. Send it to them again as well? Cancel sends only to the others.`);
    setSending(true);
    try {
      const { data } = await apiClient.post(`/payroll/runs/${run.id}/email`, { kind, membership_ids: selected.length ? targets.map((r) => r.org_membership_id) : [], resend });
      const r = data.data;
      const why = { no_email: 'no email address', already_sent: 'already sent', not_paid_yet: 'salary not marked paid yet', payslip_unreadable: 'slip could not be read', not_queued: 'could not be queued' };
      const skipText = r.skipped.length ? ` ${r.skipped.length} skipped: ${r.skipped.slice(0, 4).map((x) => `${x.name} (${why[x.reason] || x.reason})`).join(', ')}${r.skipped.length > 4 ? ' ...' : ''}.` : '';
      if (r.queued) pushSuccess(`${r.queued} ${label}(s) queued.${skipText}`, 'Mail sent');
      else pushWarning(`Nothing was sent.${skipText}`, 'No mail sent');
      setSelected([]);
      await loadMail();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to send the mail'), 'Something went wrong');
    } finally { setSending(false); }
  }

  const scope = selected.length ? `${selected.length} selected` : `all ${rows.length}`;
  return (
    <Drawer open={open} title={run ? `Payslips — ${periodLabel(run.period_month, run.period_year)}` : 'Payslips'} onClose={onClose} size="2xl" tone="info">
      {run?.skipped?.length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          {run.skipped.length} employee(s) skipped — no salary structure effective for this period.
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="run-mail-bar">
        <button type="button" className="btn-primary text-xs" disabled={sending || !rows.length} onClick={() => send('payslip')} data-testid="email-payslips">Email payslips ({scope})</button>
        <button type="button" className="btn-secondary text-xs" disabled={sending || !rows.length} onClick={() => send('salary_credit')} data-testid="email-salary-credit">Send salary credited mail ({scope})</button>
        <span className="text-xs text-tertiary-500">Tick people to send to some, or leave none ticked for everyone. The credited mail goes only to people whose salary is marked paid.</span>
      </div>
      <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No payslips generated." onRowClick={onOpenPayslip} selectable selectedIds={selected} onSelectionChange={setSelected} rowClassName={(row) => (late.has(row.org_membership?.id) ? LATE_ROW : '')} />
    </Drawer>
  );
}

function PayrollRunsTab({ filters }) {
  const { pushError, pushInfo } = useAlerts();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [processingId, setProcessingId] = useState(null);
  const [viewingRun, setViewingRun] = useState(null);
  const [refreshingRun, setRefreshingRun] = useState(null);
  const [duesRun, setDuesRun] = useState(null);
  const [selectedPayslip, setSelectedPayslip] = useState(null);

  // who was appointed late in each draft run's month
  const [lateByRun, setLateByRun] = useState({});
  useEffect(() => {
    let alive = true;
    Promise.all(rows.filter((r) => r.status === 'draft').map((r) => loadLateAppointments(r.period_month, r.period_year).then((people) => [r.id, people])))
      .then((pairs) => { if (alive) setLateByRun(Object.fromEntries(pairs)); });
    return () => { alive = false; };
  }, [rows]);

  function load() {
    setLoading(true);
    apiClient.get('/payroll/runs').then(({ data }) => setRows(data.data || [])).catch((err) => pushError(apiErrorMessage(err, 'Failed to load payroll runs'), 'Something went wrong')).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function create(payload) {
    try {
      await apiClient.post('/payroll/runs', payload);
      pushInfo('Payroll run created');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to create payroll run'), 'Something went wrong');
      throw err;
    }
  }

  async function process(row) {
    const late = await loadLateAppointments(row.period_month, row.period_year);
    const warning = late.length ? `\n\nAppointed in the last 7 working days of the month, check their pay:\n${late.map((p) => `• ${p.name} (${lateDay(p.appointment_date)})`).join('\n')}` : '';
    if (!await confirmAction(`Process payroll for ${periodLabel(row.period_month, row.period_year)}? This generates payslips for every eligible employee. It can't be re-run, but later salary changes can be applied with "Update payroll".${warning}`)) return;
    setProcessingId(row.id);
    try {
      const { data } = await apiClient.post(`/payroll/runs/${row.id}/process`);
      pushInfo(`Processed — ${data.data.payslips_generated} payslip(s) generated${data.data.skipped?.length ? `, ${data.data.skipped.length} skipped` : ''}`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to process payroll run'), 'Something went wrong');
    } finally {
      setProcessingId(null);
    }
  }

  async function openPayslip(row) {
    try {
      const { data } = await apiClient.get(`/payroll/payslips/${row.id}`);
      setSelectedPayslip(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load payslip'), 'Something went wrong');
    }
  }

  const columns = [
    { key: 'period', header: 'Period', render: (row) => periodLabel(row.period_month, row.period_year) },
    { key: 'status', header: 'Status', render: (row) => <Badge value={row.status} /> },
    { key: 'run_at', header: 'Processed', render: (row) => (row.run_at ? new Date(row.run_at).toLocaleString() : '—') },
    { key: 'skipped', header: 'Skipped', render: (row) => row.skipped?.length || 0 },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <div className="flex gap-2">
          {row.status === 'draft' && (
            <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" disabled={processingId === row.id} onClick={() => process(row)}>
              <Play className="h-3.5 w-3.5" /> {processingId === row.id ? 'Processing…' : 'Process'}
            </button>
          )}
          {row.status === 'processed' && (
            <button type="button" className="btn-ghost text-xs" onClick={() => setViewingRun(row)}>View payslips</button>
          )}
          <button type="button" className="btn-ghost text-xs" onClick={() => setDuesRun(row)}>Previous dues</button>
          {row.status === 'processed' && (
            <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setRefreshingRun(row)}><Pencil className="h-3.5 w-3.5" /> Update payroll</button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setDrawerOpen(true)}><Plus className="h-4 w-4" /> New run</button>
      </div>
      {!loading && rows.length === 0 ? (
        <EmptyState icon={Wallet} title="No payroll runs yet" description="Create a run for a period, then process it to generate payslips from attendance, leave, and salary structures." />
      ) : (
        <DataTable columns={columns} rows={rows} loading={loading} emptyLabel="No payroll runs." />
      )}
      {rows.filter((r) => r.status === 'draft' && lateByRun[r.id]?.length).map((r) => (
        <div key={r.id}>
          <p className="mb-1 text-xs font-semibold text-tertiary-600">{periodLabel(r.period_month, r.period_year)} (not processed)</p>
          <LateNotice people={lateByRun[r.id]} />
        </div>
      ))}
      <NewRunDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onSubmit={create} />
      <RunPayslipsDrawer open={Boolean(viewingRun)} run={viewingRun} filters={filters} onClose={() => setViewingRun(null)} onOpenPayslip={openPayslip} />
      <PayslipDrawer open={Boolean(selectedPayslip)} payslip={selectedPayslip} onClose={() => setSelectedPayslip(null)} />
      <PreviousDuesModal run={duesRun} onClose={() => setDuesRun(null)} />
      <RefreshRunModal open={Boolean(refreshingRun)} run={refreshingRun} periodText={refreshingRun ? periodLabel(refreshingRun.period_month, refreshingRun.period_year) : ''} onClose={() => setRefreshingRun(null)} onDone={load} />
    </div>
  );
}

/** Employee name with code / department / team under it. */
function MemberCell({ membership }) {
  if (!membership) return '—';
  const sub = [membership.employee_code, membership.department?.name || membership.person?.department?.name, membership.team?.name].filter(Boolean).join(' · ');
  return <span>{membership.person?.name || '—'}{sub && <span className="block text-xs text-tertiary-500">{sub}</span>}</span>;
}

const BASE_TABS = [{ key: 'my-payslips', label: 'My Payslips', icon: FileText }];
const ADMIN_TABS = [
  // Paid or not, with the transaction details, for every employee and month.
  { key: 'salary-payments', label: 'Salary Payments', icon: Banknote },
  // Salary from attendance / check-ins on each employee's calendar — what a
  // run processes (and, once the month is locked, exactly the locked figures).
  { key: 'attendance-salary', label: 'Attendance Salary', icon: CalendarCheck },
  // Normal and overtime hours paid per employee, month and project.
  { key: 'ot', label: 'OT & Hours', icon: Clock },
  // What each person is paid from (timesheet hours or attendance), compared before switching.
  { key: 'salary-structures', label: 'Salary Structures', icon: Wallet },
  // How a CTC is split into components, and the PF / ESIC rules payroll follows.
  { key: 'salary-template', label: 'Salary Template', icon: SlidersHorizontal },
  // TDS, OT adjustment, variable pay, reimbursements and the final payable salary.
  { key: 'adjustments', label: 'Adjustments', icon: SlidersHorizontal },
  { key: 'runs', label: 'Payroll Runs', icon: Play },
  // Provident Fund per employee per month and whether it was deposited (challans).
  { key: 'pf', label: 'PF', icon: Landmark },
  // ESIC per employee per month and whether it was deposited; shown only when the company switched ESIC on.
  { key: 'esi', label: 'ESIC', icon: Landmark },
  // Full and final settlement of everyone who has left.
  { key: 'fnf', label: 'FnF', icon: DoorOpen },
];
// One line under the tab bar for the open tab. Salary Adjustments already draws its own heading.
const TAB_HELP = {
  'my-payslips': 'Your salary slips, month by month.',
  'salary-payments': 'Paid and unpaid salaries by month, with transaction details.',
  'attendance-salary': 'Salary worked out from attendance for the month.',
  ot: 'Normal hours paid and extra (overtime) hours paid, by employee, month and project.',
  'salary-structures': 'Monthly CTC and salary components for each employee.',
  runs: 'Process payroll for a month and generate payslips.',
  'salary-template': 'The salary split (percent of CTC) and the PF and ESIC rules your company follows.',
  pf: 'Provident Fund for every employee by month, and whether it was deposited, with the challans.',
  esi: 'ESIC for every employee by month, and whether it was deposited, with the challans.',
  fnf: 'Full and final settlement for employees who are leaving.',
  increments: 'Employees whose salary increment is due.',
};
const SELF_HEADED = new Set(['adjustments']);
const INCREMENT_TAB = { key: 'increments', label: 'Increment Reminders', icon: CalendarClock };

/**
 * Payroll hub — Phase 4 frontend. Self-service payslips for every role;
 * salary-structure configuration and run processing are admin-only, matching
 * the backend's own authorize('admin') gating on those endpoints.
 */
export default function PayrollHubPage() {
  const { user, isGroupSuperadmin } = useAuth();
  // everyone except the group superadmin gets the refreshed look; the superadmin keeps the original one
  const modern = !isGroupSuperadmin;
  // Salary amounts: a custom role (for example Admin) needs the financials permission even on the admin base role.
  // A company on permissions: the admin tabs need Payroll View, the payslips tab needs the basic payslips item, increments need Increments.
  const onPermissions = isPermissionMode(user);
  const isAdmin = onPermissions ? hasNeed(user, 'payroll.view') : user?.role === 'admin' && (!user?.permissions || Boolean(user.permissions['financials.view']));
  const showIncrements = onPermissions ? hasNeed(user, 'increments.receive') : Boolean(user?.is_superadmin);
  // the company's salary template decides which statutory tabs exist: PF while it is on, ESIC only once it is switched on
  const [template, setTemplate] = useState(null);
  useEffect(() => { if (isAdmin) apiClient.get('/payroll/salary-template').then(({ data }) => setTemplate(data.data)).catch(() => {}); }, [isAdmin]);
  const adminTabs = ADMIN_TABS.filter((t) => (t.key === 'pf' ? !template || template.pf_enabled : t.key === 'esi' ? Boolean(template?.esi_enabled) : true));
  const tabs = [...(onPermissions && !hasNeed(user, 'basic.payslips') ? [] : BASE_TABS), ...(isAdmin ? [...adminTabs, ...(showIncrements ? [INCREMENT_TAB] : [])] : [])];
  const [params, setParams] = useSearchParams();
  const requested = params.get('section') || 'my-payslips';
  const section = tabs.some((t) => t.key === requested) ? requested : (tabs[0]?.key || 'my-payslips');
  // Employee / Department / Team — one filter bar for every admin tab.
  const [people, setPeople] = useState(EMPTY_PEOPLE_FILTERS);

  return (
    <div className={`space-y-4 ${modern ? 'ta-modern' : ''}`}>
      <HubTabs tabs={tabs} value={section} onSelect={(key) => setParams({ section: key })} modern={modern} />
      <HubHeading tabs={tabs} section={section} help={TAB_HELP} skip={SELF_HEADED} />
      {isAdmin && section !== 'my-payslips' && section !== 'salary-template' && (
        <div className="grid gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Payroll filters">
          <PeopleFilters value={people} onChange={setPeople} />
          <div className="flex items-end">
            <button type="button" className="btn-ghost text-xs" onClick={() => setPeople(EMPTY_PEOPLE_FILTERS)} disabled={!Object.values(people).some(Boolean)}>Clear filters</button>
          </div>
        </div>
      )}
      {section === 'my-payslips' && <MyPayslipsTab />}
      {section === 'salary-payments' && isAdmin && <SalaryPaymentsTab filters={people} />}
      {section === 'attendance-salary' && isAdmin && <AttendanceSalaryTab people={people} endpoint="/payroll/attendance-salary" />}
      {section === 'ot' && isAdmin && <OtDashboardTab filters={people} />}
      {section === 'salary-structures' && isAdmin && <SalaryStructuresTab filters={people} />}
      {section === 'adjustments' && isAdmin && <SalaryAdjustmentsTab />}
      {section === 'runs' && isAdmin && <PayrollRunsTab filters={people} />}
      {section === 'salary-template' && isAdmin && <SalaryTemplateTab onSaved={setTemplate} />}
      {section === 'pf' && isAdmin && <PfTab filters={people} />}
      {section === 'esi' && isAdmin && <EsiTab filters={people} />}
      {section === 'fnf' && isAdmin && <FnfTab />}
      {section === 'increments' && isAdmin && <IncrementRemindersTab />}
    </div>
  );
}
