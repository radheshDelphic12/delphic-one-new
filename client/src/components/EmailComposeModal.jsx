import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Mail, Plus, X } from 'lucide-react';
import apiClient from '../lib/apiClient.js';
import { useAlerts } from '../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../lib/alerts/apiErrorMessage.js';
import Modal from './ui/Modal.jsx';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DELIVERY = {
  sent: 'bg-green-50 text-green-700',
  queued: 'bg-amber-50 text-amber-700',
  failed: 'bg-red-50 text-red-700',
  skipped: 'bg-tertiary-100 text-tertiary-600', // no mail provider is set up (local / test): nothing left the building
};

/**
 * The one "email this to someone" dialog: share a profile with the client, email an invoice to the customer. It loads what the server
 * would send (`previewUrl`: the contacts, the exact text, earlier emails), lets the person pick the recipients and edit the subject and
 * the opening line, then posts to `sendUrl`. The server builds the final text itself; this screen only shows it.
 *   renderTop(data)     a summary above the recipients (the resume check, the invoice)
 *   blockers(data)      plain-words reasons the mail cannot go (it stays disabled and says why)
 *   renderOptions(data, extra, setExtra)  extra choices (for an invoice: also mark it sent)
 *   extraPayload(extra) fields added to the POST body
 */
export default function EmailComposeModal({ open, onClose, title, previewUrl, sendUrl, sendLabel = 'Send email', renderTop, blockers, renderOptions, extraPayload, initialExtra, onSent }) {
  const { pushInfo, pushError } = useAlerts();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [picked, setPicked] = useState([]);
  const [added, setAdded] = useState([]);
  const [draft, setDraft] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [ccMe, setCcMe] = useState(true);
  const [extra, setExtra] = useState(initialExtra || {});
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setData(null); setLoadError(''); setAdded([]); setDraft(''); setMessage(''); setShowText(false); setCcMe(true);
    apiClient.get(previewUrl)
      .then(({ data: res }) => {
        if (!live) return;
        setData(res.data);
        setSubject(res.data.subject || '');
        setPicked(res.data.contacts?.length ? [res.data.contacts[0].email] : []);
        // an invoice that is still a draft offers to be marked sent in the same step (on by default)
        setExtra(res.data.mark_sent_offered !== undefined ? { mark_sent: Boolean(res.data.mark_sent_offered) } : (initialExtra || {}));
      })
      .catch((err) => { if (live) setLoadError(apiErrorMessage(err, 'Could not load the email')); });
    return () => { live = false; };
  }, [open, previewUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const recipients = useMemo(() => [...new Set([...picked, ...added])], [picked, added]);
  const problems = data && blockers ? blockers(data) : [];
  // the text as it will read: the typed opening line replaces the default one
  const text = useMemo(() => {
    if (!data) return '';
    return message.trim() && data.message_default ? data.body_text.replace(data.message_default, message.trim()) : data.body_text;
  }, [data, message]);

  const togglePick = (email) => setPicked((list) => (list.includes(email) ? list.filter((e) => e !== email) : [...list, email]));
  function addDraft() {
    const email = draft.trim().toLowerCase();
    if (!EMAIL.test(email)) { pushError('Type a valid email address', 'Not valid'); return; }
    if (!recipients.includes(email)) setAdded((list) => [...list, email]);
    setDraft('');
  }

  async function send() {
    setBusy(true);
    try {
      const { data: res } = await apiClient.post(sendUrl, { to: recipients, subject: subject.trim() || undefined, message: message.trim() || undefined, cc_me: ccMe, ...(extraPayload ? extraPayload(extra) : {}) });
      pushInfo(`Email queued for ${res.data.queued} ${res.data.queued === 1 ? 'person' : 'people'}: ${res.data.to.join(', ')}`);
      // an invoice mail that went out but could not mark the invoice sent: say so, so nobody sends it twice
      if (res.data.mark_error) pushError('The email was queued, but the invoice could not be marked as sent. Do not send it again: use Mark sent on the invoice.', 'Invoice not marked sent');
      onSent?.(res.data);
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'The email could not be sent'), 'Not sent');
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full rounded-lg border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
  const canSend = Boolean(data) && !busy && recipients.length > 0 && problems.length === 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={<span className="inline-flex items-center gap-2"><Mail className="h-4 w-4 text-primary-600" aria-hidden="true" />{title}</span>}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn-primary inline-flex items-center gap-2" disabled={!canSend} onClick={send} data-testid="email-send">{busy ? 'Sending...' : sendLabel}</button></>}
    >
      {loadError ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{loadError}</p> : !data ? <p className="py-6 text-center text-sm text-tertiary-500">Loading...</p> : (
        <div className="space-y-4 text-sm">
          {renderTop?.(data)}
          {problems.length > 0 && (
            <div className="flex gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800" role="alert" data-testid="email-blockers">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <ul className="space-y-0.5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">To</p>
            {data.contacts?.length ? (
              <ul className="space-y-1">
                {data.contacts.map((c) => (
                  <li key={c.email}>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-tertiary-100 px-3 py-2 hover:bg-tertiary-50/60">
                      <input type="checkbox" checked={picked.includes(c.email)} onChange={() => togglePick(c.email)} />
                      <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{c.name || c.email}</span>{c.name && <span className="ml-2 text-xs text-tertiary-500">{c.email}</span>}</span>
                      {c.role && <span className="shrink-0 rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] text-tertiary-600">{c.role}</span>}
                    </label>
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">No email is saved for this contact yet. Type an address below, or add one on the account.</p>}
            {added.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {added.map((e) => <span key={e} className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-xs text-primary-800">{e}<button type="button" aria-label={`Remove ${e}`} onClick={() => setAdded((l) => l.filter((x) => x !== e))}><X className="h-3 w-3" /></button></span>)}
              </div>
            )}
            <div className="mt-2 flex gap-2">
              <input className={input} type="email" value={draft} placeholder="Add another email address" aria-label="Add another email address" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDraft(); } }} />
              <button type="button" className="btn-secondary inline-flex shrink-0 items-center gap-1" onClick={addDraft}><Plus className="h-4 w-4" />Add</button>
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-tertiary-500">Subject</span>
            <input className={input} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-tertiary-500">Opening line <span className="font-normal normal-case text-tertiary-400">(optional - leave empty to use the standard one)</span></span>
            <textarea className={input} rows={2} maxLength={2000} value={message} placeholder={data.message_default || ''} onChange={(e) => setMessage(e.target.value)} />
          </label>

          <div>
            <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setShowText((v) => !v)} aria-expanded={showText}>{showText ? 'Hide' : 'Show'} the full email</button>
            {showText && <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-tertiary-100 bg-tertiary-50/60 p-3 font-sans text-xs text-tertiary-700" data-testid="email-text">{text}</pre>}
          </div>

          <div className="space-y-1.5">
            {data.sender?.email && <label className="flex items-center gap-2 text-tertiary-700"><input type="checkbox" checked={ccMe} onChange={(e) => setCcMe(e.target.checked)} />Send me a copy ({data.sender.email})</label>}
            {renderOptions?.(data, extra, setExtra)}
          </div>

          {data.history?.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Sent before</p>
              <ul className="divide-y divide-tertiary-100 rounded-lg border border-tertiary-100">
                {data.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs text-tertiary-600">
                    <CheckCircle2 className="h-3.5 w-3.5 text-tertiary-400" aria-hidden="true" />
                    <span>{new Date(h.at).toLocaleString()}</span>
                    <span className="min-w-0 flex-1 truncate">{h.by ? `${h.by} to ` : ''}{h.to.join(', ')}</span>
                    <span className={`rounded-full px-2 py-0.5 font-medium ${DELIVERY[h.delivery] || DELIVERY.queued}`}>{h.delivery}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
