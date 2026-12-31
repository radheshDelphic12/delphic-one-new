import { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import apiClient from '../lib/apiClient.js';
import { useAlerts } from '../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../lib/alerts/apiErrorMessage.js';
import Modal from './ui/Modal.jsx';
import RecipientEmails, { EMAIL, pickedEmails, startPick } from './RecipientEmails.jsx';

export const MAIL_LABEL = { onboarding: 'Welcome email', offboarding: 'Offboarding email', fnf: 'FnF date email' };
const input = 'mt-1 block w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';

/** The eye button's content: the mail exactly as it will look in the inbox (rendered by the server, shown in a sandbox). */
export function MailPreview({ subject, body }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    apiClient.post('/employee-emails/preview', { subject, body })
      .then(({ data }) => alive && setHtml(data.data.html))
      .catch((err) => alive && setError(apiErrorMessage(err, 'Could not build the preview')));
    return () => { alive = false; };
  }, [subject, body]);
  if (error) return <p className="text-sm text-danger-700">{error}</p>;
  return <iframe title="Email preview" data-testid="mail-preview" sandbox="" srcDoc={html} className="h-[55vh] w-full rounded-xl border border-tertiary-200 bg-white" />;
}

/**
 * HR's send window for one person and one kind of email: the template filled with their details, editable, with a preview.
 * Nothing is sent until "Send email" is pressed. `target` = { org_membership_id, name, kind } or null.
 */
export default function EmployeeEmailDialog({ target, onClose, onSent }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback((fnfDate) => {
    if (!target) return;
    apiClient.post('/employee-emails/draft', { org_membership_id: target.org_membership_id, kind: target.kind, ...(fnfDate ? { fnf_date: fnfDate } : {}) })
      .then(({ data }) => setForm((old) => ({ ...data.data, cc_email: old?.cc_email || '', emails: old?.emails || data.data.emails, pick: old?.pick || startPick(data.data.emails) })))
      .catch((err) => { pushError(apiErrorMessage(err, 'Could not prepare the email'), 'Something went wrong'); onClose(); });
  }, [target, pushError, onClose]);
  // only a new person / kind reloads the draft: a parent re-render must not overwrite what HR has typed
  const key = target ? `${target.org_membership_id}-${target.kind}` : '';
  useEffect(() => { setForm(null); setPreview(false); load(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const unfilled = form ? [...new Set(`${form.subject}\n${form.body}`.match(/\{\{\s*[a-z_]+\s*\}\}/g) || [])] : [];
  const to = form ? pickedEmails(form.emails, form.pick) : [];
  const ready = form && to.length > 0 && to.every((e) => EMAIL.test(e)) && !unfilled.length && form.subject.trim().length >= 3 && form.body.trim().length >= 10;

  async function submit() {
    setBusy(true);
    try {
      const { org_membership_id: id, kind } = target;
      await apiClient.post('/employee-emails/send', { org_membership_id: id, kind, to_email: to, cc_email: form.cc_email.trim(), subject: form.subject, body: form.body, fnf_date: form.fnf_date || null });
      pushSuccess(`The email is queued to ${to.join(', ')}.`, 'Done');
      onSent?.();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not send'), 'Not sent');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(target)}
      wide
      title={target ? `${MAIL_LABEL[target.kind]}: ${target.name}` : ''}
      onClose={onClose}
      footer={form && target && (
        <>
          <button type="button" className="btn-secondary mr-auto" data-testid="mail-eye" onClick={() => setPreview((v) => !v)}>
            {preview ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
            {preview ? 'Back to editing' : 'Preview'}
          </button>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn-primary" data-testid="mail-send" disabled={busy || !ready} onClick={submit}>{busy ? 'Sending…' : 'Send email'}</button>
        </>
      )}
    >
      {!form || !target ? <p className="text-sm text-tertiary-500">Preparing the email…</p> : preview ? <MailPreview subject={form.subject} body={form.body} /> : (
        <div className="space-y-3">
          <RecipientEmails
            emails={form.emails}
            value={form.pick}
            onChange={(pick) => set({ pick })}
            onSaved={(personal) => setForm((old) => ({ ...old, emails: { ...old.emails, personal }, pick: { ...old.pick, personal: true } }))}
          />
          <label className={label}>CC (optional)<input type="email" className={input} value={form.cc_email} onChange={(e) => set({ cc_email: e.target.value })} /></label>
          {target.kind !== 'onboarding' && (
            <label className={label}>Full and final settlement date
              <input type="date" className={`${input} sm:w-60`} value={form.fnf_date || ''} onChange={(e) => { if (e.target.value) load(e.target.value); }} />
              <span className="mt-1 block font-normal text-tertiary-400">Changing the date writes the email again from the template.</span>
            </label>
          )}
          <label className={label}>Subject<input className={input} maxLength={200} value={form.subject} onChange={(e) => set({ subject: e.target.value })} /></label>
          <label className={label}>Message<textarea rows={12} maxLength={6000} className={input} value={form.body} onChange={(e) => set({ body: e.target.value })} /></label>
          {unfilled.length > 0 && <p className="text-xs text-danger-700">Some details are missing on this person&apos;s profile. Replace {unfilled.join(', ')} before sending.</p>}
        </div>
      )}
    </Modal>
  );
}
