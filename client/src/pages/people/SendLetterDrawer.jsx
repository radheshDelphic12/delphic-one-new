import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, FileSignature, Mail, Send, Stamp } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';
import RecipientEmails, { EMAIL, emailsIn as list, pickedEmails, startPick } from '../../components/RecipientEmails.jsx';
import SalutationField, { salutationPayload } from '../../components/SalutationField.jsx';

const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const label = 'block text-xs font-medium text-tertiary-600';
const when = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * People > Letters > "Sign & send": one step instead of download - sign - download - email. The letter goes to the signatory; when they
 * press "Sign & send" (Documents > Sign documents) it is signed with their saved signature (and the company stamp) and emailed to the
 * person (company email, personal email or both, as ticked), and a signed copy is saved on their file. If you are the signatory, it is signed and sent straight away.
 * With "they sign it too", the email carries a private link where the person signs; then it shows as signed by both parties.
 */
export default function SendLetterDrawer({ letter, onClose, onDone }) {
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!letter) return undefined;
    let live = true;
    setData(null); setV(null);
    apiClient.get(`/letters/${letter.id}/send`)
      .then(({ data: res }) => {
        if (!live) return;
        const d = res.data;
        setData(d);
        const standard = `Dear ${d.letter.recipient_name},`;
        setV({ signer: d.default_signer_id || '', pick: startPick(d.emails, d.to.join(', ')), cc: d.cc.join(', '), subject: d.subject, message: d.message, stamp: d.has_stamp, recipientSign: d.recipient_sign_default, greeting: { on: true, text: standard, standard } });
      })
      .catch((err) => { if (live) { pushError(apiErrorMessage(err, 'Could not open'), 'Something went wrong'); onClose(); } });
    return () => { live = false; };
  }, [letter]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toList = v ? pickedEmails(data.emails, v.pick) : [];
  const ccList = v ? list(v.cc) : [];
  const badEmail = [...toList, ...ccList].find((e) => !EMAIL.test(e));
  const iSign = v && v.signer === user?.id;
  const waiting = data?.request?.status === 'pending';
  const signerName = data?.signers.find((s) => s.id === v?.signer)?.name || 'the signatory';
  const canSend = Boolean(v) && !busy && !waiting && v.signer && toList.length > 0 && !badEmail && v.subject.trim();

  // the address looks wrong: the signatory's own, or none of the addresses on the person's record
  const onRecord = [...new Set([data?.emails?.personal, data?.emails?.company, data?.to?.[0]].filter(Boolean).map((e) => e.toLowerCase()))];
  const signerEmail = data?.signers.find((s) => s.id === v?.signer)?.email?.toLowerCase();
  const wrongTo = !v || !toList.length ? '' : signerEmail && !onRecord.includes(signerEmail) && toList.includes(signerEmail)
    ? `${signerEmail} is the signatory's own email, so ${data.letter.recipient_name} may not receive the letter.`
    : onRecord.length && !toList.some((e) => onRecord.includes(e)) ? `None of ${data.letter.recipient_name}'s emails on record (${onRecord.join(', ')}) is selected.` : '';
  const confirmed = async () => !wrongTo || confirmAction(`${wrongTo} Send to ${toList.join(', ')} anyway?`);
  const signedAlready = data?.request?.status === 'signed';

  async function send() {
    if (!await confirmed()) return;
    setBusy(true);
    try {
      const { data: res } = await apiClient.post(`/letters/${letter.id}/send`, { signer_user_id: v.signer, to: toList, cc: ccList, subject: v.subject.trim(), message: v.message.trim() || undefined, ...salutationPayload(v.greeting), stamp: Boolean(v.stamp), recipient_sign: Boolean(v.recipientSign) });
      if (res.data.status === 'sent') pushSuccess(`Signed and emailed to ${res.data.sent_to.join(', ')}${res.data.recipient_sign ? ' for their signature' : ''}`);
      else pushSuccess(`Sent to ${signerName} to sign. It is emailed to ${toList.join(', ')} as soon as it is signed${v.recipientSign ? ', for their signature' : ''}.`);
      onDone?.();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not send the letter'), 'Not sent');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!toList.length || badEmail) { pushError('Check who it is sent to', 'Not sent'); return; }
    if (!await confirmed()) return;
    setBusy(true);
    try {
      const { data: res } = await apiClient.post(`/letters/${letter.id}/resend-sign-link`, { to: toList, cc: ccList });
      pushSuccess(res.data.recipient_sign ? `A new signing link is emailed to ${res.data.sent_to.join(', ')}` : `The signed copy is emailed to ${res.data.sent_to.join(', ')}`);
      onDone?.();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not send the link'), 'Not sent');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={Boolean(letter)}
      onClose={onClose}
      size="md"
      tone="create"
      title={<span className="inline-flex items-center gap-2"><FileSignature className="h-4 w-4 text-primary-600" />Sign &amp; send</span>}
      footer={<><button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="btn-primary inline-flex items-center gap-2" disabled={!canSend} onClick={send} data-testid="letter-send">{busy ? 'Sending…' : iSign ? <><Send className="h-4 w-4" />Sign &amp; send now</> : <><Send className="h-4 w-4" />Send to {signerName} to sign</>}</button></>}
    >
      {!data || !v ? <p className="py-8 text-center text-sm text-tertiary-500">Loading…</p> : (
        <div className="space-y-4 text-sm">
          <div className="rounded-xl border border-tertiary-100 bg-tertiary-50/60 px-3 py-2.5">
            <p className="font-semibold text-tertiary-900">{data.letter.template_name} · {data.letter.recipient_name}</p>
            <p className="text-xs text-tertiary-500">Ref {data.letter.serial_number}</p>
          </div>

          {/* what happens, in three steps */}
          <ol className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100 bg-white" aria-label="What happens">
            {[
              [FileSignature, iSign ? 'You sign it' : `${signerName} signs it`, iSign ? 'now, with your saved signature' : 'with one click, from Documents > Sign documents'],
              [Stamp, 'Signature and stamp', 'are placed under "Yours sincerely"'],
              [Mail, 'Emailed and saved', v.recipientSign ? 'to the person with a private link to sign' : 'to the person, and a signed copy on their file'],
              ...(v.recipientSign ? [[CheckCircle2, `${data.letter.recipient_name} signs it`, 'and it shows as signed by both parties']] : []),
            ].map(([Icon, t, s], i) => (
              <li key={t} className="flex items-center gap-3 px-3 py-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-50 text-[11px] font-bold text-primary-700 ring-1 ring-inset ring-primary-100">{i + 1}</span>
                <Icon className="h-4 w-4 shrink-0 text-primary-600" />
                <span className="min-w-0 text-xs"><b className="font-semibold text-tertiary-900">{t}</b> <span className="text-tertiary-500">{s}</span></span>
              </li>
            ))}
          </ol>

          {data.request && (
            <div className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${waiting ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
              {waiting ? <Clock className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{waiting ? `Waiting for ${data.request.signer.name || 'the signatory'} to sign (sent ${when(data.request.requested_at)}). It goes to ${data.request.to.join(', ')} as soon as it is signed.` : data.request.waiting_recipient ? <>Signed by {data.request.signer.name} and emailed to {data.request.to.join(', ')}. Waiting for {data.letter.recipient_name} to sign.</> : data.request.sent_at ? `Signed by ${data.request.signer.name} and emailed to ${data.request.to.join(', ')} on ${when(data.request.sent_at)}.` : `Last request: ${data.request.status}.`}</span>
            </div>
          )}

          {data.signers.length === 0 ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-800">{data.named_signatory ? `This letter is signed by ${data.named_signatory}, who has not saved a signature yet.` : 'Nobody has saved a signature yet.'} The signatory adds it once in Documents &gt; Sign documents &gt; My signature.</p>
          ) : (
            <label className={label}>Signed by
              <select className={input} value={v.signer} onChange={set('signer')} data-testid="letter-send-signer">
                {data.signers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === user?.id ? ' (you)' : ''}</option>)}
              </select>
            </label>
          )}
          {data.named_signatory && data.signers.length > 0 && <p className="-mt-2 text-[11px] text-tertiary-500">The letter names {data.named_signatory} as the signatory, so only they can sign it.</p>}
          <label className="flex items-center gap-2 text-sm text-tertiary-800">
            <input type="checkbox" checked={Boolean(v.recipientSign)} onChange={set('recipientSign')} data-testid="letter-recipient-sign" />
            {data.letter.recipient_name} signs it too
          </label>
          <label className={`flex items-center gap-2 text-sm ${data.has_stamp ? 'text-tertiary-800' : 'text-tertiary-400'}`}>
            <input type="checkbox" checked={Boolean(v.stamp)} disabled={!data.has_stamp} onChange={set('stamp')} />
            Put the company stamp beside the signature {!data.has_stamp && <span className="text-xs">(no stamp uploaded yet)</span>}
          </label>

          <RecipientEmails
            emails={data.emails}
            value={v.pick}
            onChange={(pick) => setV((cur) => ({ ...cur, pick }))}
            onSaved={(personal) => { setData((cur) => ({ ...cur, emails: { ...cur.emails, personal } })); setV((cur) => ({ ...cur, pick: { ...cur.pick, personal: true, company: cur.pick.company && data.emails.prefer !== 'personal' } })); }}
          />
          <label className={label}>CC <span className="font-normal text-tertiary-400">(optional)</span>
            <input className={input} value={v.cc} onChange={set('cc')} />
          </label>
          {badEmail && <p className="text-xs text-red-600">&quot;{badEmail}&quot; is not a valid email address.</p>}
          {wrongTo && !badEmail && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="letter-wrong-to">{wrongTo}</p>}
          {signedAlready && (
            <div className="rounded-xl border border-primary-100 bg-primary-50 px-3 py-2.5 text-xs text-tertiary-700">
              <p>Already signed. {data.request.waiting_recipient ? 'Send the signing link to the addresses above' : 'Email this signed copy to the addresses above'} without asking for a new signature.</p>
              <button type="button" className="btn-secondary mt-2 inline-flex items-center gap-1.5 text-xs" disabled={busy || !toList.length || Boolean(badEmail)} onClick={resend} data-testid="letter-resend-link"><Mail className="h-3.5 w-3.5" />{data.request.waiting_recipient ? 'Send the link again' : 'Send the signed copy'}</button>
            </div>
          )}
          <label className={label}>Subject<input className={input} value={v.subject} maxLength={200} onChange={set('subject')} /></label>
          <SalutationField value={v.greeting} onChange={(greeting) => setV((c) => ({ ...c, greeting }))} />
          <label className={label}>Message<textarea className={input} rows={3} maxLength={2000} value={v.message} onChange={set('message')} /></label>
          <p className="text-[11px] text-tertiary-500">The signed PDF ({data.file_name}) is attached. Every send is recorded in the audit log.</p>
        </div>
      )}
    </Drawer>
  );
}
