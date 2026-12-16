import { useCallback, useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Modal from '../../components/ui/Modal.jsx';
import EmployeeEmailDialog, { MailPreview, MAIL_LABEL } from '../../components/EmployeeEmailDialog.jsx';

const box = 'rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card';
const input = 'mt-1 block w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';
const STATUS_TEXT = { notice_period: 'Serving notice', terminated: 'Exited', pending_onboarding: 'Joining soon', active: 'Joined', on_leave: 'On leave' };
const MAIL_STATE = { sent: 'Sent', queued: 'Queued', failed: 'Failed', skipped: 'Not sent (email is not set up)' };
const day = (value) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const KINDS_OF = { onboarding: ['onboarding'], exit: ['offboarding', 'fnf'] };

function TemplateCard({ t, placeholders, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState({ subject: t.subject, body: t.body });
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = form.subject !== t.subject || form.body !== t.body;

  async function run(fn, done) {
    setBusy(true);
    try {
      await fn();
      pushSuccess(done);
      await onSaved();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    const yes = await confirmAction(`Your own wording for the ${MAIL_LABEL[t.kind]} is removed.`, { title: 'Restore the standard wording?', confirmLabel: 'Restore' });
    if (yes) run(() => apiClient.delete(`/employee-emails/templates/${t.kind}`), 'Standard wording restored');
  }

  return (
    <div className={`${box} space-y-3`} data-testid={`template-${t.kind}`}>
      <div className="flex items-center justify-between">
        <h3 className="font-heading text-sm font-semibold text-tertiary-900">{MAIL_LABEL[t.kind]}</h3>
        <button type="button" className="btn-secondary px-2 py-1" aria-label={`Preview the ${MAIL_LABEL[t.kind]} template`} onClick={() => setPreview(true)}><Eye className="h-4 w-4" aria-hidden /></button>
      </div>
      <label className={label}>Subject<input className={input} maxLength={200} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
      <label className={label}>Message<textarea rows={10} maxLength={6000} className={input} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></label>
      <p className="text-xs text-tertiary-400">Filled in automatically: {placeholders.map((p) => `{{${p}}}`).join(' ')}</p>
      <div className="flex justify-end gap-2">
        {!t.is_default && <button type="button" className="btn-secondary" disabled={busy} onClick={reset}>Restore standard wording</button>}
        <button type="button" className="btn-primary" disabled={busy || !dirty} onClick={() => run(() => apiClient.put(`/employee-emails/templates/${t.kind}`, form), 'Template saved')}>{busy ? 'Saving…' : 'Save template'}</button>
      </div>
      <Modal open={preview} wide title={`${MAIL_LABEL[t.kind]}: preview`} onClose={() => setPreview(false)}>
        {preview && <MailPreview subject={form.subject} body={form.body} />}
      </Modal>
    </div>
  );
}

export default function EmployeeEmailsTab() {
  const { pushError, pushSuccess } = useAlerts();
  const [view, setView] = useState('people');
  const [people, setPeople] = useState(null);
  const [templates, setTemplates] = useState(null);
  const [stage, setStage] = useState('exit');
  const [days, setDays] = useState('');
  const [target, setTarget] = useState(null);

  const load = useCallback(async () => {
    try {
      const [p, t] = await Promise.all([apiClient.get('/employee-emails/people'), apiClient.get('/employee-emails/templates')]);
      setPeople(p.data.data);
      setTemplates(t.data.data);
      setDays(String(t.data.data.fnf_days_after_lwd));
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not load'), 'Something went wrong');
    }
  }, [pushError]);
  useEffect(() => { load(); }, [load]);
  const close = useCallback(() => setTarget(null), []);

  async function saveDays() {
    try {
      await apiClient.put('/employee-emails/settings', { fnf_days_after_lwd: Number(days) });
      pushSuccess('FnF date rule saved');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save'), 'Not saved');
    }
  }

  if (!people || !templates) return <p className="text-sm text-tertiary-400">Loading…</p>;
  const count = (s) => people.filter((p) => p.stage === s).length;
  const rows = people.filter((p) => p.stage === stage).map((p) => ({ ...p, id: p.org_membership_id }));

  const columns = [
    { key: 'name', header: 'Employee', render: (r) => <span>{r.name}<span className="block text-xs text-tertiary-500">{[r.employee_code, r.designation].filter(Boolean).join(' · ')}</span></span> },
    { key: 'status', header: 'Status', render: (r) => STATUS_TEXT[r.employment_status] || r.employment_status },
    ...(stage === 'exit' ? [
      { key: 'lwd', header: 'Last working day', render: (r) => (r.last_working_day ? day(r.last_working_day) : '-') },
      { key: 'fnf', header: 'FnF date', render: (r) => (r.fnf_date ? day(r.fnf_date) : '-') },
    ] : [{ key: 'joined', header: 'Joining date', render: (r) => (r.joined_at ? day(r.joined_at) : '-') }]),
    ...KINDS_OF[stage].map((kind) => ({
      key: kind,
      header: MAIL_LABEL[kind],
      render: (r) => {
        const sent = r.sent[kind];
        return (
          <span>
            <button type="button" className={`${sent ? 'btn-secondary' : 'btn-primary'} px-3 py-1 text-xs`} data-testid={`send-${kind}`} onClick={() => setTarget({ org_membership_id: r.org_membership_id, name: r.name, kind })}>{sent ? 'Send again' : 'Send'}</button>
            {sent && <span className="mt-1 block text-[11px] text-tertiary-500" title={sent.to}>{MAIL_STATE[sent.status] || sent.status} · {day(sent.sent_at)}</span>}
          </span>
        );
      },
    })),
  ];

  const chip = (active) => `rounded-full px-3 py-1 text-xs font-medium ${active ? 'bg-primary-600 text-white' : 'bg-tertiary-100 text-tertiary-700 hover:bg-tertiary-200'}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-heading text-sm font-semibold text-tertiary-900">Employee Onboarding &amp; Exit Emails</h2>
          <p className="mt-0.5 text-xs text-tertiary-500">Nothing is sent by itself. Press Send, check the email, then confirm.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={chip(view === 'people')} onClick={() => setView('people')}>Send emails</button>
          <button type="button" className={chip(view === 'templates')} onClick={() => setView('templates')}>Email templates</button>
        </div>
      </div>

      {view === 'people' ? (
        <>
          <div className="flex gap-2">
            <button type="button" className={chip(stage === 'exit')} onClick={() => setStage('exit')}>Leaving or left ({count('exit')})</button>
            <button type="button" className={chip(stage === 'onboarding')} onClick={() => setStage('onboarding')}>New joiners ({count('onboarding')})</button>
          </div>
          <DataTable columns={columns} rows={rows} emptyLabel={stage === 'exit' ? 'Nobody is serving notice or has left.' : 'Nobody joined in the last 90 days.'} />
        </>
      ) : (
        <>
          <div className={`${box} flex flex-wrap items-end gap-3`}>
            <label className={label}>FnF date = last working day + days
              <input type="number" min="0" max="180" className={`${input} w-40`} value={days} onChange={(e) => setDays(e.target.value)} />
            </label>
            <button type="button" className="btn-secondary" disabled={days === '' || Number(days) === templates.fnf_days_after_lwd} onClick={saveDays}>Save</button>
          </div>
          {templates.items.map((t) => <TemplateCard key={`${t.kind}-${t.subject}-${t.body}`} t={t} placeholders={templates.placeholders} onSaved={load} />)}
        </>
      )}
      <EmployeeEmailDialog target={target} onClose={close} onSent={load} />
    </div>
  );
}
