import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Eye, Mail, Paperclip, Plus, X } from 'lucide-react';
import apiClient from '../lib/apiClient.js';
import { useAlerts } from '../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../lib/alerts/apiErrorMessage.js';
import Modal from './ui/Modal.jsx';
import SalutationField, { salutationPayload, withSalutation } from './SalutationField.jsx';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DELIVERY = {
  sent: 'bg-green-50 text-green-700',
  queued: 'bg-amber-50 text-amber-700',
  failed: 'bg-red-50 text-red-700',
  skipped: 'bg-tertiary-100 text-tertiary-600', // no mail provider is set up (local / test): nothing left the building
};

/**
 * The one "email this to someone" dialog: share a profile with the client, email an invoice, send a payment reminder. It loads what the
 * server would send (`previewUrl`: the contacts, who is kept in CC, the exact text, earlier emails), lets the person choose who is in
 * To and who is in CC, edit the subject and the opening line, then posts to `sendUrl`. Everyone goes in ONE email, so they share one
 * mail thread. The server builds the final text itself; this screen only shows it.
 *   renderTop(data)     a summary above the recipients (the resume check, the invoice)
 *   blockers(data)      plain-words reasons the mail cannot go (it stays disabled and says why)
 *   renderOptions(data, extra, setExtra)  extra choices (for an invoice: also mark it sent)
 *   extraPayload(extra) fields added to the POST body
 *   attachment(data, extra)  { url, name, body? } of the file that goes with the mail, or a list of them, so they can be looked at before
 *                       sending (`body` = the file is asked for with a POST)
 */
export default function EmailComposeModal({ open, onClose, title, previewUrl, sendUrl, sendLabel = 'Send email', renderTop, blockers, renderOptions, extraPayload, initialExtra, onSent, attachment }) {
  const { pushInfo, pushError } = useAlerts();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [toPicked, setToPicked] = useState([]);
  const [ccPicked, setCcPicked] = useState([]); // client contacts chosen for CC
  const [ccInternal, setCcInternal] = useState([]); // our own people kept in CC (all ticked at first)
  const [added, setAdded] = useState([]); // typed addresses: { email, as: 'to' | 'cc' }
  const [draft, setDraft] = useState('');
  const [draftAs, setDraftAs] = useState('to');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [extra, setExtra] = useState(initialExtra || {});
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);
  const [useSignature, setUseSignature] = useState(false); // optional, off by default
  const [signature, setSignature] = useState('');
  const [greeting, setGreeting] = useState({ on: true, text: '', standard: '' }); // optional, on by default
  const [saveDefault, setSaveDefault] = useState(false); // keep this To list as the customer's default list (invoice emails)

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setData(null); setLoadError(''); setSaveDefault(false); setAdded([]); setDraft(''); setDraftAs('to'); setMessage(''); setShowText(false); setUseSignature(false); setSignature('');
    apiClient.get(previewUrl)
      .then(({ data: res }) => {
        if (!live) return;
        const d = res.data;
        setData(d);
        setSubject(d.subject || '');
        setSignature(d.signature_default || '');
        const standard = String(d.body_text || '').split('\n')[0] || '';
        setGreeting({ on: true, text: standard, standard });
        // the customer's default list is ticked to start with (optional: tick or untick anyone); without one, the main contact
        const defaults = (d.default_to || []).filter((e) => (d.contacts || []).some((c) => c.email === e));
        setToPicked(defaults.length ? defaults : d.contacts?.length ? [d.contacts[0].email] : []);
        setCcPicked([]);
        setCcInternal((d.cc_suggestions || []).map((p) => p.email));
        // an invoice that is still a draft offers to be marked sent in the same step (on by default)
        setExtra(d.mark_sent_offered !== undefined ? { ...(initialExtra || {}), mark_sent: Boolean(d.mark_sent_offered) } : (initialExtra || {}));
      })
      .catch((err) => { if (live) setLoadError(apiErrorMessage(err, 'Could not load the email')); });
    return () => { live = false; };
  }, [open, previewUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const to = useMemo(() => [...new Set([...toPicked, ...added.filter((a) => a.as === 'to').map((a) => a.email)])], [toPicked, added]);
  const cc = useMemo(() => [...new Set([...ccPicked, ...ccInternal, ...added.filter((a) => a.as === 'cc').map((a) => a.email)])].filter((e) => !to.includes(e)), [ccPicked, ccInternal, added, to]);
  const problems = data && blockers ? blockers(data, extra) : [];
  // the text as it will read: the typed opening line replaces the default one
  const text = useMemo(() => {
    if (!data) return '';
    const opened = message.trim() && data.message_default ? data.body_text.replace(data.message_default, message.trim()) : data.body_text;
    const body = withSalutation(opened, greeting);
    // the signature replaces the plain sign-off under "Regards,"; without one the mail ends at "Regards," (as the server does)
    const lines = body.split('\n');
    const at = lines.lastIndexOf('Regards,');
    if (!useSignature || !signature.trim()) return at === -1 ? body : lines.slice(0, at + 1).join('\n');
    return at === -1 ? `${body}\n\n${signature.trim()}` : [...lines.slice(0, at + 1), signature.trim()].join('\n');
  }, [data, message, greeting, useSignature, signature]);

  const toggle = (setter) => (email) => setter((list) => (list.includes(email) ? list.filter((e) => e !== email) : [...list, email]));
  const toggleTo = toggle(setToPicked);
  const toggleCc = toggle(setCcPicked);
  const toggleInternal = toggle(setCcInternal);
  function addDraft() {
    const email = draft.trim().toLowerCase();
    if (!EMAIL.test(email)) { pushError('Type a valid email address', 'Not valid'); return; }
    if (![...to, ...cc].includes(email)) setAdded((list) => [...list, { email, as: draftAs }]);
    setDraft('');
  }

  async function send() {
    setBusy(true);
    try {
      const { data: res } = await apiClient.post(sendUrl, { to, cc, subject: subject.trim() || undefined, message: message.trim() || undefined, ...salutationPayload(greeting), ...(useSignature && signature.trim() ? { signature: signature.trim() } : {}), ...(saveDefault && data?.can_save_default ? { save_default: true } : {}), ...(extraPayload ? extraPayload(extra) : {}) });
      pushInfo(`One email queued to ${res.data.to.join(', ')}${res.data.cc?.length ? ` (cc ${res.data.cc.join(', ')})` : ''}`);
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
  const canSend = Boolean(data) && !busy && to.length > 0 && problems.length === 0;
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
            <p className="mb-1.5 flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-tertiary-500">
              <span>Send to</span>
              <span className="font-normal normal-case text-tertiary-400">Everyone below goes in one email (one thread)</span>
            </p>
            {data.contacts?.length ? (
              <ul className="space-y-1">
                {data.contacts.map((c) => (
                  <li key={c.email} className="flex flex-wrap items-center gap-3 rounded-lg border border-tertiary-100 px-3 py-2">
                    <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{c.name || c.email}</span>{c.name && <span className="ml-2 text-xs text-tertiary-500">{c.email}</span>}{c.role && <span className="ml-2 rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] text-tertiary-600">{c.role}</span>}</span>
                    <label className="inline-flex items-center gap-1.5 text-xs text-tertiary-700"><input type="checkbox" checked={toPicked.includes(c.email)} onChange={() => { toggleTo(c.email); if (ccPicked.includes(c.email)) toggleCc(c.email); }} aria-label={`To: ${c.email}`} />To</label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-tertiary-700"><input type="checkbox" checked={ccPicked.includes(c.email) && !toPicked.includes(c.email)} onChange={() => { toggleCc(c.email); if (toPicked.includes(c.email)) toggleTo(c.email); }} aria-label={`CC: ${c.email}`} />CC</label>
                  </li>
                ))}
              </ul>
            ) : <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">No email is saved for this contact yet. Type an address below, or add one on the account.</p>}
            {added.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {added.map((a) => <span key={a.email} className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2.5 py-1 text-xs text-primary-800"><b className="font-semibold">{a.as === 'cc' ? 'CC' : 'To'}</b> {a.email}<button type="button" aria-label={`Remove ${a.email}`} onClick={() => setAdded((l) => l.filter((x) => x.email !== a.email))}><X className="h-3 w-3" /></button></span>)}
              </div>
            )}
            <div className="mt-2 flex gap-2">
              <input className={input} type="email" value={draft} placeholder="Add another email address" aria-label="Add another email address" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDraft(); } }} />
              <select className="shrink-0 rounded-lg border border-tertiary-200 px-2 text-sm" value={draftAs} onChange={(e) => setDraftAs(e.target.value)} aria-label="Add as To or CC"><option value="to">To</option><option value="cc">CC</option></select>
              <button type="button" className="btn-secondary inline-flex shrink-0 items-center gap-1" onClick={addDraft}><Plus className="h-4 w-4" />Add</button>
            </div>
            {data.can_save_default && (
              <div className="mt-2 rounded-lg border border-tertiary-100 px-3 py-2" data-testid="default-list-box">
                {data.default_to?.length > 0 && <p className="text-xs text-tertiary-500">Default list of {data.customer?.name || 'this customer'}: {data.default_to.join(', ')}. It only decides who is ticked to start with; tick or untick anyone for this email.</p>}
                <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs font-medium text-tertiary-700">
                  <input type="checkbox" checked={saveDefault} onChange={(e) => setSaveDefault(e.target.checked)} disabled={to.length === 0} data-testid="save-default-list" />
                  Keep the people in To as the default list of {data.customer?.name || 'this customer'} <span className="font-normal text-tertiary-400">(optional)</span>
                </label>
              </div>
            )}
          </div>

          {data.cc_suggestions?.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Kept in CC (our side)</p>
              <ul className="space-y-1">
                {data.cc_suggestions.map((p) => (
                  <li key={p.email}>
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-tertiary-100 px-3 py-2 hover:bg-tertiary-50/60">
                      <input type="checkbox" checked={ccInternal.includes(p.email)} onChange={() => toggleInternal(p.email)} data-testid="cc-internal" />
                      <span className="min-w-0 flex-1"><span className="font-medium text-tertiary-900">{p.name || p.email}</span>{p.name && <span className="ml-2 text-xs text-tertiary-500">{p.email}</span>}</span>
                      <span className="shrink-0 rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] text-tertiary-600">{p.role}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-tertiary-500">Subject</span>
            <input className={input} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          </label>

          <SalutationField value={greeting} onChange={setGreeting} />

          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-tertiary-500">Opening line <span className="font-normal normal-case text-tertiary-400">(optional - leave empty to use the standard one)</span></span>
            <textarea className={input} rows={2} maxLength={2000} value={message} placeholder={data.message_default || ''} onChange={(e) => setMessage(e.target.value)} />
          </label>

          <div className="rounded-lg border border-tertiary-100 px-3 py-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-tertiary-800">
              <input type="checkbox" checked={useSignature} onChange={(e) => setUseSignature(e.target.checked)} data-testid="email-signature-toggle" />
              Add my signature <span className="text-xs font-normal text-tertiary-400">(optional)</span>
            </label>
            {useSignature && (
              <textarea className={`${input} mt-2 font-mono text-xs`} rows={Math.min(7, Math.max(3, signature.split('\n').length + 1))} maxLength={800} value={signature} onChange={(e) => setSignature(e.target.value)} placeholder="Your name, designation, company, phone" aria-label="Signature" data-testid="email-signature" />
            )}
            {useSignature && <p className="mt-1 text-[11px] text-tertiary-500">Goes under &quot;Regards,&quot; in place of your name and company. Edit it for this email if you like.</p>}
          </div>

          <div>
            <button type="button" className="text-xs font-medium text-primary-700 hover:underline" onClick={() => setShowText((v) => !v)} aria-expanded={showText}>{showText ? 'Hide' : 'Show'} the full email</button>
            {showText && <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-tertiary-100 bg-tertiary-50/60 p-3 font-sans text-xs text-tertiary-700" data-testid="email-text">{text}</pre>}
          </div>

          {renderOptions && <div className="space-y-1.5">{renderOptions(data, extra, setExtra)}</div>}

          {attachment && [].concat(attachment(data, extra) || []).map((a) => <AttachmentPreview key={`${a.url}:${a.name}`} {...a} />)}

          {data.history?.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Sent before</p>
              <ul className="divide-y divide-tertiary-100 rounded-lg border border-tertiary-100">
                {data.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs text-tertiary-600">
                    <CheckCircle2 className="h-3.5 w-3.5 text-tertiary-400" aria-hidden="true" />
                    <span>{new Date(h.at).toLocaleString()}</span>
                    {h.kind === 'reminder' && <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">Reminder</span>}
                    <span className="min-w-0 flex-1 truncate">{h.by ? `${h.by} to ` : ''}{h.to.join(', ')}{h.cc?.length ? ` (cc ${h.cc.length})` : ''}</span>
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

/**
 * The file that goes with the mail. "Preview" loads it (with the person's login) and shows a PDF right here; a Word file cannot be
 * shown in a browser, so it is downloaded to be opened instead. Choosing another file (e.g. a client CV) resets the preview.
 */
function AttachmentPreview({ url, name, body }) {
  const { pushError } = useAlerts();
  const [view, setView] = useState(null); // { src, pdf }
  const [loading, setLoading] = useState(false);
  const isPdf = /\.pdf$/i.test(name || '') || /\/pdf(\?|$)/.test(url);

  useEffect(() => () => { if (view?.src) URL.revokeObjectURL(view.src); }, [view]);
  useEffect(() => { setView(null); }, [url]);

  async function load() {
    if (view) { setView(null); return; }
    setLoading(true);
    try {
      const { data: blob } = body ? await apiClient.post(url, body, { responseType: 'blob' }) : await apiClient.get(url, { responseType: 'blob' });
      const src = URL.createObjectURL(blob);
      if (isPdf || blob.type === 'application/pdf') { setView({ src, pdf: true }); return; }
      const link = document.createElement('a');
      link.href = src; link.download = name || 'attachment';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(src), 60_000);
    } catch (err) {
      pushError(apiErrorMessage(err, 'The attachment could not be opened'), 'Preview failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-lg border border-tertiary-100" data-testid="email-attachment">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Paperclip className="h-4 w-4 text-tertiary-400" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-tertiary-800"><span className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">Attachment</span> <span className="ml-1 font-medium">{name}</span></span>
        <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline disabled:opacity-50" onClick={load} disabled={loading} data-testid="email-attachment-preview">
          {isPdf ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
          {loading ? 'Opening...' : view ? 'Hide preview' : isPdf ? 'Preview' : 'Download to check'}
        </button>
      </div>
      {view?.pdf && <iframe title={`Preview of ${name}`} src={view.src} className="h-[60vh] w-full rounded-b-lg border-t border-tertiary-100 bg-tertiary-50" />}
    </div>
  );
}
