import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Check, FilePlus2, Search, Undo2, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { adminFor } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Badge from '../../components/ui/Badge.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Modal from '../../components/ui/Modal.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import { useOrgMembershipOptions } from '../../lib/lookups.js';
import LeaveBalancesPanel from './LeaveBalancesPanel.jsx';
import LeaveTypesAdmin from './LeaveTypesAdmin.jsx';
import LeaveHistoryDrawer from './LeaveHistoryDrawer.jsx';
import WeekendCompOffPanel from './WeekendCompOffPanel.jsx';
import { confirmAction } from '../../lib/confirmAction.js';

const STANDARD_LEAVE_TYPES = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'Casual Leave', paid: true, annual_quota: 12 },
  { id: '00000000-0000-4000-8000-000000000002', name: 'Sick Leave', paid: true, annual_quota: 12 },
  { id: '00000000-0000-4000-8000-000000000003', name: 'Earned Leave', paid: true, annual_quota: 18 },
  { id: '00000000-0000-4000-8000-000000000004', name: 'Unpaid Leave', paid: false, annual_quota: 0 },
  { id: '00000000-0000-4000-8000-000000000005', name: 'Comp Off', paid: true, annual_quota: 0 },
];

function parseDateValue(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00`);
  }
  return new Date(value);
}

function formatDate(value) {
  const parsed = parseDateValue(value);
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleDateString() : 'Not set';
}

const num = (n) => { const v = Number(n) || 0; return Number.isInteger(v) ? String(v) : v.toFixed(1); };

// "Wed, 16 Oct" or "Mon, 21 Dec – Thu, 24 Dec" for the request list.
function shortRange(row) {
  const f = (v) => { const d = parseDateValue(v); return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : 'Not set'; };
  const from = row?.start_date || row?.from_date;
  const to = row?.end_date || row?.to_date;
  return !to || String(to).slice(0, 10) === String(from).slice(0, 10) ? f(from) : `${f(from)} – ${f(to)}`;
}

function formatRequestDate(row, side) {
  const value = side === 'start'
    ? row?.start_date || row?.from_date || row?.created_at
    : row?.end_date || row?.to_date || row?.created_at;
  return formatDate(value);
}

// `admin` = an admin applying leave: they pick the employee (blank = themselves)
// and may approve it in the same step. Everything else - the rules and the
// conflict checks against timesheets - is the same as a self request.
function LeaveRequestDrawer({ types, open, onClose, onSaved, admin = false }) {
  const { pushError } = useAlerts();
  const employees = useOrgMembershipOptions(admin && open);
  const [fields, setFields] = useState({
    org_membership_id: '',
    auto_approve: false,
    override_attendance: false,
    leave_type_id: '',
    from_date: '',
    to_date: '',
    reason: '',
    is_half_day: false,
    half_day_session: null,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setFields({
        org_membership_id: '',
        auto_approve: false,
        override_attendance: false,
        leave_type_id: types[0]?.id || '',
        from_date: '',
        to_date: '',
        reason: '',
        is_half_day: false,
        half_day_session: null,
      });
    }
  }, [open, types]);

  function set(key, value) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  // Admin special case: full-day leave over days marked present (approved at once, reason required).
  const overrideOn = admin && fields.override_attendance && !fields.is_half_day;

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const { org_membership_id: employeeId, auto_approve: autoApprove, override_attendance: _override, ...rest } = fields;
      const body = { ...rest, half_day_session: fields.is_half_day ? fields.half_day_session : null };
      const { data } = admin
        ? await apiClient.post('/leave/requests/admin', { ...body, ...(employeeId ? { org_membership_id: employeeId } : {}), auto_approve: overrideOn || autoApprove, ...(overrideOn ? { override_attendance: true } : {}) })
        : await apiClient.post('/leave/requests', body);
      onSaved(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to submit leave request'), 'Leave request not submitted');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} title={admin ? 'Apply leave for an employee' : 'Request leave'} onClose={onClose} size="md" tone="create" footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="leave-request-form" className="btn-primary" disabled={saving || !fields.leave_type_id || !fields.from_date || !fields.to_date || (overrideOn && fields.reason.trim().length < 3)}>{saving ? 'Submitting...' : admin && (fields.auto_approve || overrideOn) ? 'Apply and approve' : 'Submit request'}</button>
      </>
    )}>
      <form id="leave-request-form" onSubmit={submit} className="space-y-4">
        {admin && <label className="block text-xs font-medium text-tertiary-600">Employee<SearchableSelect value={fields.org_membership_id} onChange={(value) => set('org_membership_id', value)} options={employees} allowClear className="mt-1" placeholder="Myself" searchPlaceholder="Search employees..." ariaLabel="Employee" /><span className="mt-1 block font-normal text-tertiary-500">Leave blank to apply for yourself.</span></label>}
        <label className="block text-xs font-medium text-tertiary-600">Leave type<select required value={fields.leave_type_id} onChange={(event) => set('leave_type_id', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm"><option value="">Select leave type</option>{types.map((type) => <option key={type.id} value={type.id}>{type.name}{type.paid ? ' (paid)' : ' (unpaid)'}</option>)}</select></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-medium text-tertiary-600">From<input required type="date" value={fields.from_date} onChange={(event) => set('from_date', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><label className="text-xs font-medium text-tertiary-600">To<input required type="date" value={fields.to_date} onChange={(event) => set('to_date', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label></div>
        <p className="text-xs text-tertiary-500">A full day is 9h and a half day 4.5h (paid leave counts toward paid hours, unpaid does not). Only working days are deducted — weekends and holidays on your calendar inside the dates are not counted. You can&apos;t take a full day off on a date you were marked present.</p>
        <label className="flex items-center gap-2 text-sm text-tertiary-700">
          <input
            type="checkbox"
            checked={fields.is_half_day}
            onChange={(event) => {
              const isHalfDay = event.target.checked;
              setFields((current) => ({
                ...current,
                is_half_day: isHalfDay,
                half_day_session: isHalfDay ? current.half_day_session || 'FIRST_HALF' : null,
              }));
            }}
          />
          Half-day request
        </label>
        {fields.is_half_day && (
          <fieldset className="rounded-xl border border-tertiary-200 p-3">
            <legend className="px-1 text-xs font-medium text-tertiary-600">Half-day session</legend>
            <div className="flex gap-4 text-sm text-tertiary-700">
              <label className="flex items-center gap-2">
                <input type="radio" name="half_day_session" value="FIRST_HALF" checked={fields.half_day_session === 'FIRST_HALF'} onChange={(event) => set('half_day_session', event.target.value)} />
                First half
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="half_day_session" value="SECOND_HALF" checked={fields.half_day_session === 'SECOND_HALF'} onChange={(event) => set('half_day_session', event.target.value)} />
                Second half
              </label>
            </div>
          </fieldset>
        )}
        {admin && !fields.is_half_day && <label className="flex items-start gap-2 text-sm text-tertiary-700"><input type="checkbox" className="mt-1" checked={fields.override_attendance} onChange={(event) => set('override_attendance', event.target.checked)} /><span>Override attendance (special case)<span className="block text-xs text-tertiary-500">Applies the leave even on days the employee was marked present. Those days change to leave and are audited, and the leave is approved immediately. A reason is required.</span></span></label>}
        {admin && <label className="flex items-start gap-2 text-sm text-tertiary-700"><input type="checkbox" className="mt-1" checked={fields.auto_approve || overrideOn} disabled={overrideOn} onChange={(event) => set('auto_approve', event.target.checked)} /><span>Approve immediately<span className="block text-xs text-tertiary-500">Otherwise it goes to the approval queue as Pending. Either way it is refused if the employee already has a conflicting timesheet.</span></span></label>}
        <label className="block text-xs font-medium text-tertiary-600">Reason{overrideOn && <span className="font-normal text-tertiary-500"> (required - why the attendance is changed, e.g. emergency)</span>}<textarea required={overrideOn} minLength={overrideOn ? 3 : undefined} value={fields.reason} onChange={(event) => set('reason', event.target.value)} rows={4} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
      </form>
    </Drawer>
  );
}

function DecisionDrawer({ row, open, onClose, onSaved }) {
  const { pushError } = useAlerts();
  const [status, setStatus] = useState('approved');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await apiClient.post(`/leave/requests/${row.id}/decision`, { status, reason: reason.trim() || undefined });
      onSaved(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to decide leave request'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return <Drawer open={open} title="Review leave request" onClose={onClose} size="sm" tone="edit" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="leave-decision-form" className="btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save decision'}</button></>}>
    <form id="leave-decision-form" onSubmit={submit} className="space-y-4"><div className="rounded-xl bg-tertiary-50 p-3 text-sm text-tertiary-600">{row?.org_membership?.person?.name} · {row?.leave_type?.name}<br />{formatRequestDate(row, 'start')} to {formatRequestDate(row, 'end')}</div><label className="block text-xs font-medium text-tertiary-600">Decision<select value={status} onChange={(event) => setStatus(event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label><label className="block text-xs font-medium text-tertiary-600">Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label></form>
  </Drawer>;
}

// An already-approved paid leave can be converted to Unpaid Leave as a whole.
// The request stays approved. Only the type changes.
function MarkUnpaidModal({ row, onClose, onDone }) {
  const { pushError } = useAlerts();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (row) setReason(''); }, [row]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await apiClient.post(`/leave/requests/${row.id}/mark-unpaid`, { reason: reason.trim() || undefined });
      onDone();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to mark the leave unpaid'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={Boolean(row)} title="Mark leave unpaid" onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Keep paid</button><button type="submit" form="mark-unpaid-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Mark unpaid'}</button></>}>
      <form id="mark-unpaid-form" onSubmit={submit} className="space-y-3">
        <p className="text-tertiary-600">{row?.org_membership?.person?.name} · {row?.leave_type?.name} · {formatRequestDate(row, 'start')} to {formatRequestDate(row, 'end')}</p>
        <p className="text-xs text-tertiary-500">The leave stays approved. It becomes Unpaid Leave, so those days no longer count as paid.</p>
        <label className="block text-xs font-medium text-tertiary-600">Reason <span className="font-normal text-tertiary-400">(optional)</span><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
      </form>
    </Modal>
  );
}

// Admin withdraws a pending or already-approved leave. The days go back to the
// employee's balance on their own (balances are computed from approved leave).
function WithdrawModal({ row, onClose, onDone }) {
  const { pushError } = useAlerts();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (row) setReason(''); }, [row]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await apiClient.post(`/leave/requests/${row.id}/revoke`, { reason: reason.trim() || undefined });
      onDone();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to withdraw the leave'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={Boolean(row)} title="Withdraw leave" onClose={onClose} footer={<><button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Keep leave</button><button type="submit" form="withdraw-leave-form" className="btn-primary" disabled={saving}>{saving ? 'Withdrawing…' : 'Withdraw leave'}</button></>}>
      <form id="withdraw-leave-form" onSubmit={submit} className="space-y-3">
        <p className="text-tertiary-600">{row?.org_membership?.person?.name} · {row?.leave_type?.name} · {formatRequestDate(row, 'start')} to {formatRequestDate(row, 'end')}</p>
        <p className="text-xs text-tertiary-500">The leave is cancelled and the days go back to the employee&apos;s balance. If it was approved, attendance and timesheets open up again for those dates.</p>
        <label className="block text-xs font-medium text-tertiary-600">Reason <span className="font-normal text-tertiary-400">(optional, shown to the employee)</span><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label>
      </form>
    </Modal>
  );
}

export default function LeavePage() {
  const { user } = useAuth();
  const { pushError, pushInfo } = useAlerts();
  const isAdmin = adminFor(user, ['leave.update', 'leave.approve']);
  const [searchParams] = useSearchParams(); // a dashboard link opens the approval queue: ?tab=team&status=pending
  const [tab, setTab] = useState(() => (isAdmin && searchParams.get('tab') === 'team' ? 'team' : 'mine'));
  const [types, setTypes] = useState([]);
  const [balances, setBalances] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [balancesLoading, setBalancesLoading] = useState(true);
  const [requestOpen, setRequestOpen] = useState(false);
  const [adminApplyOpen, setAdminApplyOpen] = useState(false);
  const [decision, setDecision] = useState(null);
  const [withdrawing, setWithdrawing] = useState(null);
  const [markingUnpaid, setMarkingUnpaid] = useState(null);
  const [status, setStatus] = useState(() => searchParams.get('status') || '');
  const [nameFilter, setNameFilter] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [weekendHolidays, setWeekendHolidays] = useState([]);

  async function load() {
    setLoading(true);
    try {
      const [typesResponse, rowsResponse, balancesResponse] = await Promise.all([
        apiClient.get('/leave/types'),
        apiClient.get(tab === 'team' ? '/leave/requests' : '/leave/requests/me', { params: status ? { status } : {} }),
        apiClient.get('/leave/balances/me'),
      ]);
      const apiTypes = typesResponse.data.data || [];
      setTypes(apiTypes.length > 0 ? apiTypes : STANDARD_LEAVE_TYPES);
      setRows(rowsResponse.data.data || []);
      setBalances(balancesResponse.data.data || []);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load leave data'), 'Something went wrong');
    } finally {
      setLoading(false);
      setBalancesLoading(false);
    }
  }

  useEffect(() => { load(); }, [tab, status]);
  // Holidays on a weekend this year and where the employee's comp off for each stands (it is credited only after HR approves it).
  useEffect(() => {
    apiClient.get('/leave/comp-off/weekend-holidays/me', { params: { year: new Date().getFullYear() } })
      .then(({ data }) => setWeekendHolidays((data.data?.holidays || []).map((h) => ({ date: h.date, name: h.holiday_name, weekday: h.weekday, status: h.employees[0]?.status || 'pending' }))))
      .catch(() => setWeekendHolidays([]));
  }, []);

  async function cancelRequest(row) {
    try {
      await apiClient.post(`/leave/requests/${row.id}/cancel`);
      pushInfo('Leave request cancelled');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to cancel leave request'), 'Something went wrong');
    }
  }

  // Approval queue: approve every pending request shown, one decision each.
  // The approval queue can be narrowed to one employee by name; "Approve all pending" then means the ones shown.
  const shownRows = tab === 'team' && nameFilter.trim() ? rows.filter((row) => (row.org_membership?.person?.name || '').toLowerCase().includes(nameFilter.trim().toLowerCase())) : rows;
  const pendingRows = tab === 'team' ? shownRows.filter((row) => row.status === 'pending') : [];
  const [bulkBusy, setBulkBusy] = useState(false);
  async function approveAllPending() {
    if (!pendingRows.length || !await confirmAction(`Approve all ${pendingRows.length} pending leave request${pendingRows.length === 1 ? '' : 's'}?`)) return;
    setBulkBusy(true);
    let failed = 0;
    for (const row of pendingRows) {
      try { await apiClient.post(`/leave/requests/${row.id}/decision`, { status: 'approved' }); } catch { failed += 1; }
    }
    setBulkBusy(false);
    if (failed) pushError(`${pendingRows.length - failed} approved; ${failed} could not be approved.`, 'Some requests were skipped');
    else pushInfo(`${pendingRows.length} leave request${pendingRows.length === 1 ? '' : 's'} approved`);
    load();
  }

  function replaceRow(updated) {
    setRows((current) => current.map((row) => row.id === updated.id ? { ...row, ...updated } : row));
    setDecision(null);
    pushInfo('Leave request updated');
  }

  const columns = [
    ...(tab === 'team' ? [{ key: 'employee', header: 'Employee', render: (row) => row.org_membership?.person?.name || 'Unknown' }] : []),
    { key: 'type', header: 'Leave type', render: (row) => <span><span className="font-medium text-tertiary-900">{row.leave_type?.name || 'Unknown'}</span>{row.leave_type?.paid === false && <span className="ml-1.5 text-xs text-tertiary-500">(Unpaid)</span>}</span> },
    { key: 'dates', header: 'Dates', render: (row) => <span className="whitespace-nowrap text-tertiary-800">{shortRange(row)}</span> },
    { key: 'days', header: 'Days', render: (row) => (row.is_half_day ? <span className="text-tertiary-800">0.5 <span className="text-xs text-tertiary-500">({row.half_day_session === 'SECOND_HALF' ? 'second half' : 'first half'})</span></span> : <span className="tabular-nums text-tertiary-800">{row.days ?? '—'}</span>) },
    { key: 'status', header: 'Status', render: (row) => <Badge value={row.status} /> },
    { key: 'reason', header: 'Reason', render: (row) => <div className="max-w-xs"><p className={row.reason ? 'text-tertiary-700' : 'text-tertiary-400'}>{row.reason || 'Not provided'}</p>{row.status === 'rejected' && row.decision_reason && <p className="mt-0.5 text-xs text-danger-600">Manager: {row.decision_reason}</p>}</div> },
    { key: 'actions', header: 'Actions', render: (row) => tab === 'team' && (row.status === 'pending' || row.status === 'approved') ? <div className="flex gap-1">{row.status === 'pending' && <button type="button" className="btn-ghost inline-flex items-center gap-1" onClick={() => setDecision(row)}><Check className="h-3.5 w-3.5" /> Review</button>}{row.status === 'approved' && row.leave_type?.paid !== false && <button type="button" className="btn-ghost inline-flex items-center gap-1" onClick={() => setMarkingUnpaid(row)}>Mark unpaid</button>}<button type="button" className="btn-ghost inline-flex items-center gap-1" onClick={() => setWithdrawing(row)}><Undo2 className="h-3.5 w-3.5" /> Withdraw</button></div> : tab === 'mine' && row.status === 'pending' ? <button type="button" className="btn-ghost inline-flex items-center gap-1" onClick={() => cancelRequest(row)}><X className="h-3.5 w-3.5" /> Cancel</button> : null },
  ];

  const today = new Date().toISOString().slice(0, 10);
  const capped = balances.filter((b) => !b.unlimited);
  const daysTaken = balances.reduce((sum, b) => sum + (Number(b.used) || 0), 0);
  const daysLeft = capped.reduce((sum, b) => sum + (Number(b.remaining) || 0), 0);
  const daysPending = balances.reduce((sum, b) => sum + (Number(b.pending) || 0), 0);
  const nextLeave = tab === 'mine' ? [...rows].filter((r) => r.status === 'approved' && String(r.from_date || r.start_date || '').slice(0, 10) >= today).sort((a, b) => String(a.from_date).localeCompare(String(b.from_date)))[0] : null;
  const pendingMine = tab === 'mine' ? rows.filter((r) => r.status === 'pending').length : 0;
  const tabs = [['mine', 'My requests'], ...(isAdmin ? [['team', 'Approval queue'], ['balances', 'Balances'], ['comp-off', 'Comp off']] : [])];
  const weekendWaiting = weekendHolidays.filter((h) => h.status === 'pending');
  const weekendApproved = weekendHolidays.filter((h) => h.status === 'approved');

  return <div className="space-y-4">
    <div className="ta-head overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card">
      <div className="flex flex-col gap-4 bg-gradient-to-r from-primary-50/70 via-white to-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm"><CalendarDays className="h-5 w-5" /></span>
          <div><h2 className="font-heading text-base font-semibold text-tertiary-900">Leave management</h2><p className="text-xs text-tertiary-500">Request time away, see what you have left and follow each approval.</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <button type="button" className="btn-secondary inline-flex h-10 items-center gap-2" onClick={() => setAdminApplyOpen(true)}><FilePlus2 className="h-4 w-4" /> Apply for employee</button>}
          {tab === 'mine' && <button type="button" className="btn-primary inline-flex h-10 items-center gap-2 px-4 shadow-sm" onClick={() => setRequestOpen(true)}><FilePlus2 className="h-4 w-4" /> Request leave</button>}
        </div>
      </div>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <section className="overflow-hidden rounded-xl border border-tertiary-100 bg-white shadow-card lg:col-span-2" aria-label="Your leave balances">
        <div className="flex items-center justify-between gap-2 border-b border-tertiary-100 px-5 py-3">
          <h3 className="font-heading text-sm font-semibold text-tertiary-900">Your leave balances</h3>
          <span className="text-xs text-tertiary-500">{balances[0]?.as_of ? `1 Jan – ${new Date(`${balances[0].as_of}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'Current year'}</span>
        </div>
        {balancesLoading ? <p className="px-5 py-4 text-sm text-tertiary-500">Loading balances...</p> : balances.length === 0 ? <p className="px-5 py-4 text-sm text-tertiary-500">No leave balance records are available.</p> : (
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {balances.map((balance) => {
              const allocated = Number(balance.allocated) || 0;
              const usedPct = balance.unlimited || !allocated ? 0 : Math.min(100, Math.round((Number(balance.used) / allocated) * 100));
              const out = !balance.unlimited && allocated > 0 && Number(balance.remaining) <= 0;
              const notes = [`${num(balance.used)} taken`, balance.pending > 0 ? `${num(balance.pending)} pending` : null, balance.upcoming > 0 ? `${num(balance.upcoming)} approved ahead` : null].filter(Boolean).join(' · ');
              return (
                <div key={balance.leave_type_id} className="rounded-lg border border-tertiary-200 bg-white p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-medium text-tertiary-800">{balance.leave_type_name}</p>
                    <span className="shrink-0 text-xs text-tertiary-400">{balance.code}</span>
                  </div>
                  {balance.unlimited ? (
                    <p className="mt-2 text-sm text-tertiary-500"><span className="font-heading text-2xl font-semibold tabular-nums text-tertiary-900">{num(balance.used)}</span> {Number(balance.used) === 1 ? 'day' : 'days'} taken</p>
                  ) : !allocated ? (
                    <p className="mt-2"><span className="font-heading text-2xl font-semibold text-tertiary-400">Not allotted</span></p>
                  ) : (
                    <p className="mt-2 text-sm text-tertiary-500"><span className={`font-heading text-2xl font-semibold tabular-nums ${out ? 'text-danger-600' : 'text-tertiary-900'}`}>{num(balance.remaining)}</span> of {num(allocated)} days left</p>
                  )}
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-tertiary-100" role="img" aria-label={balance.unlimited ? `${num(balance.used)} days taken` : `${usedPct}% used`}>
                    {!balance.unlimited && <div className="h-full rounded-full bg-primary-500" style={{ width: `${usedPct}%` }} />}
                  </div>
                  <p className="mt-2 text-xs text-tertiary-500">{!balance.unlimited && !allocated ? 'Ask HR if you expect a balance here' : balance.unlimited ? ([balance.pending > 0 ? `${num(balance.pending)} pending` : null, balance.upcoming > 0 ? `${num(balance.upcoming)} approved ahead` : null].filter(Boolean).join(' · ') || 'Not deducted from a balance') : notes}</p>
                </div>
              );
            })}
          </div>
        )}
      </section>
      <section className="rounded-xl border border-tertiary-100 bg-white shadow-card" aria-label="This year">
        <h3 className="border-b border-tertiary-100 px-5 py-3 font-heading text-sm font-semibold text-tertiary-900">This year</h3>
        <dl className="divide-y divide-tertiary-100 text-sm">
          <div className="flex items-center justify-between px-5 py-2.5"><dt className="text-tertiary-600">Days left (paid types)</dt><dd className="font-semibold tabular-nums text-tertiary-900">{balancesLoading ? '…' : num(daysLeft)}</dd></div>
          <div className="flex items-center justify-between px-5 py-2.5"><dt className="text-tertiary-600">Days taken</dt><dd className="font-semibold tabular-nums text-tertiary-900">{balancesLoading ? '…' : num(daysTaken)}</dd></div>
          <div className="flex items-center justify-between px-5 py-2.5"><dt className="text-tertiary-600">Waiting for approval</dt><dd className="font-semibold tabular-nums text-tertiary-900">{loading ? '…' : tab === 'mine' ? `${pendingMine} request${pendingMine === 1 ? '' : 's'}` : `${num(daysPending)} days`}</dd></div>
          <div className="flex items-start justify-between gap-3 px-5 py-2.5"><dt className="text-tertiary-600">Next leave</dt><dd className="text-right font-medium text-tertiary-900">{nextLeave ? <>{nextLeave.leave_type?.name || 'Leave'}<span className="block text-xs font-normal text-tertiary-500">{shortRange(nextLeave)}</span></> : <span className="font-normal text-tertiary-500">None approved</span>}</dd></div>
        </dl>
        {weekendHolidays.length > 0 && (
          <div className="border-t border-tertiary-100 px-5 py-2.5 text-sm" data-testid="my-weekend-holidays">
            <p className="text-tertiary-600">Holidays on a weekend</p>
            <ul className="mt-1 space-y-0.5 text-xs">
              {weekendHolidays.map((h) => <li key={h.date} className="flex justify-between gap-2"><span className="text-tertiary-700">{h.name} <span className="text-tertiary-400">({h.weekday})</span></span><span className={h.status === 'approved' ? 'text-green-700' : h.status === 'rejected' ? 'text-tertiary-400' : 'text-amber-700'}>{h.status === 'approved' ? 'Comp off added' : h.status === 'rejected' ? 'No comp off' : 'Comp off waiting for HR'}</span></li>)}
            </ul>
            {(weekendWaiting.length > 0 || weekendApproved.length > 0) && <p className="mt-1 text-[11px] text-tertiary-400">A comp off is added to your balance only once HR approves it.</p>}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-tertiary-100 px-5 py-3">
          <p className="text-xs text-tertiary-500">Leave goes to your reporting manager for approval. Weekends and holidays inside the dates are not counted.</p>
          <button type="button" className="shrink-0 text-xs font-medium text-primary-700 hover:underline" onClick={() => setHistoryOpen(true)} data-testid="my-leave-history">Balance history</button>
        </div>
      </section>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      {tabs.length === 1 ? <h3 className="font-heading text-sm font-semibold text-tertiary-900">My requests <span className="ml-1 text-xs font-normal text-tertiary-500">({loading ? '…' : rows.length})</span></h3> : <div className="inline-flex rounded-xl border border-tertiary-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Leave views">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${tab === key ? 'bg-primary-600 text-white shadow-sm' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setTab(key)}>{label}</button>)}</div>}
      {tab !== 'balances' && tab !== 'comp-off' && <div className="flex flex-wrap items-center gap-2">
        {tab === 'team' && <label className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" /><input value={nameFilter} onChange={(event) => setNameFilter(event.target.value)} placeholder="Search by employee" aria-label="Filter the approval queue by employee name" className="h-9 w-56 rounded-lg border border-tertiary-200 bg-white pl-9 pr-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" /></label>}
        {tab === 'team' && nameFilter.trim() && <span className="text-xs text-tertiary-500">{shownRows.length} of {rows.length} shown</span>}
        <div className="inline-flex flex-wrap rounded-lg border border-tertiary-200 bg-white p-0.5 text-xs" role="group" aria-label="Status">{[['', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']].map(([key, label]) => <button key={key || 'all'} type="button" aria-pressed={status === key} onClick={() => setStatus(key)} className={`rounded-md px-2.5 py-1.5 font-medium ${status === key ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`}>{label}</button>)}</div>
      </div>}
    </div>
    {pendingRows.length > 1 && <div className="flex justify-end"><button type="button" className="btn-primary inline-flex items-center gap-1.5 text-sm" disabled={bulkBusy} onClick={approveAllPending}><Check className="h-4 w-4" /> {bulkBusy ? 'Approving…' : `Approve all pending (${pendingRows.length})`}</button></div>}
    {tab === 'balances' ? <LeaveBalancesPanel /> : tab === 'comp-off' ? <WeekendCompOffPanel /> : !loading && shownRows.length === 0 ? <div className="rounded-2xl border border-tertiary-100 bg-white shadow-card"><EmptyState icon={CalendarDays} title="No leave requests" description={nameFilter.trim() ? 'No request matches that employee name.' : status ? 'There are no leave requests with this status.' : 'Your leave requests show up here once you apply.'} /></div> : <DataTable columns={columns} rows={shownRows} loading={loading} maxHeight="calc(100dvh - 25rem)" emptyLabel="No leave requests" />}
    {isAdmin && <LeaveTypesAdmin />}
    <LeaveHistoryDrawer open={historyOpen} onClose={() => setHistoryOpen(false)} />
    <LeaveRequestDrawer types={types} open={requestOpen} onClose={() => setRequestOpen(false)} onSaved={(created) => { setRows((current) => [created, ...current]); setRequestOpen(false); pushInfo('Leave request submitted'); }} />
    {isAdmin && <LeaveRequestDrawer admin types={types} open={adminApplyOpen} onClose={() => setAdminApplyOpen(false)} onSaved={() => { setAdminApplyOpen(false); pushInfo('Leave applied'); load(); }} />}
    <MarkUnpaidModal row={markingUnpaid} onClose={() => setMarkingUnpaid(null)} onDone={() => { setMarkingUnpaid(null); pushInfo('Leave marked unpaid'); load(); }} />
    <WithdrawModal row={withdrawing} onClose={() => setWithdrawing(null)} onDone={() => { setWithdrawing(null); pushInfo('Leave withdrawn'); load(); }} />
    <DecisionDrawer row={decision} open={Boolean(decision)} onClose={() => setDecision(null)} onSaved={replaceRow} />
  </div>;
}
