import { useEffect, useMemo, useState } from 'react';
import { MessageSquareText, Pencil, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import RichTextEditor from '../../components/ui/RichTextEditor.jsx';
import RichTextView from '../../components/ui/RichTextView.jsx';

const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const labelCls = 'block text-xs font-medium text-tertiary-600';
const hasText = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;

/**
 * Optional feedback on a meeting of a trip: what happened with the client. Ticking "Also add as a follow-up in the Directory" and
 * picking a person makes the same note that person's follow-up (changes on either side stay in step).
 */
export default function MeetingFeedback({ trip, meeting, onChanged }) {
  const { pushError } = useAlerts();
  const fb = meeting.feedback;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [link, setLink] = useState(false);
  const [contactId, setContactId] = useState('');
  const [next, setNext] = useState('');
  const [find, setFind] = useState('');
  const [contacts, setContacts] = useState(null);
  const [busy, setBusy] = useState(false);

  const begin = () => {
    setNote(fb?.note || '');
    setLink(Boolean(fb?.contact));
    setContactId(fb?.contact?.id || '');
    setNext('');
    setFind('');
    setOpen(true);
  };

  useEffect(() => {
    if (!open || !link || contacts) return;
    let live = true;
    apiClient.get('/group-directory').then(({ data: res }) => { if (live) setContacts(res.data?.contacts || []); }).catch(() => { if (live) setContacts([]); });
    return () => { live = false; };
  }, [open, link, contacts]);

  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    const list = (contacts || []).filter((c) => !q || [c.name, c.organisation, c.email].some((v) => String(v || '').toLowerCase().includes(q)));
    return list.slice(0, 200);
  }, [contacts, find]);
  const picked = (contacts || []).find((c) => c.id === contactId);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiClient.put(`/super-dashboard/group/travel/${trip.id}/meetings/${meeting.key}/feedback`, {
        note,
        contact_id: link && contactId ? contactId : null,
        ...(link && contactId && next ? { next_followup_date: next } : {}),
      });
      setOpen(false);
      await onChanged();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save the feedback'), 'Not saved'); } finally { setBusy(false); }
  }

  async function remove() {
    const also = fb?.contact ? ` The follow-up it added for ${fb.contact.name} in the Directory is removed too.` : '';
    if (!await confirmAction(`Delete the feedback of this meeting?${also}`)) return;
    setBusy(true);
    try {
      await apiClient.delete(`/super-dashboard/group/travel/${trip.id}/meetings/${meeting.key}/feedback`);
      await onChanged();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not delete the feedback'), 'Not deleted'); } finally { setBusy(false); }
  }

  if (meeting.status === 'missing') return null;
  return (
    <div className="mt-2 pl-6" data-testid={`meeting-feedback-${meeting.key}`}>
      {fb && !open && (
        <div className="rounded-xl border border-tertiary-100 bg-canvas-muted px-3 py-2">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-tertiary-700">
              Feedback{fb.contact ? <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700" data-testid="feedback-contact">Follow-up of {fb.contact.name}</span> : null}
            </p>
            <span className="flex shrink-0 gap-1">
              <button type="button" aria-label="Edit feedback" title="Edit feedback" className="rounded-lg p-1 text-tertiary-400 hover:bg-white hover:text-primary-700" disabled={busy} onClick={begin} data-testid="feedback-edit"><Pencil className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Delete feedback" title="Delete feedback" className="rounded-lg p-1 text-tertiary-400 hover:bg-white hover:text-danger-600" disabled={busy} onClick={remove} data-testid="feedback-delete"><Trash2 className="h-3.5 w-3.5" /></button>
            </span>
          </div>
          <RichTextView value={fb.note} className="mt-1 text-sm" />
        </div>
      )}
      {!fb && !open && (
        <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline" onClick={begin} data-testid="feedback-add"><MessageSquareText className="h-3.5 w-3.5" />Add feedback (optional)</button>
      )}
      {open && (
        <form className="space-y-2 rounded-xl bg-tertiary-50 p-3" onSubmit={save}>
          <p className={labelCls}>What happened in this meeting?</p>
          <RichTextEditor value={note} onChange={setNote} resetKey={`${meeting.key}:${fb?.id || 'new'}`} minHeight="7rem" placeholder="Write what was discussed, what the client said, next steps…" />
          <label className="flex items-center gap-2 text-sm text-tertiary-700">
            <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} data-testid="feedback-link" />
            Also add as a follow-up in the Directory
          </label>
          {link && (
            <div className="space-y-2 rounded-xl border border-tertiary-100 bg-white p-3">
              <label className={labelCls}>Find the person
                <input className={inputCls} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name, company or email" data-testid="feedback-find" />
              </label>
              <label className={labelCls}>Directory contact
                <select className={inputCls} value={contactId} onChange={(e) => setContactId(e.target.value)} data-testid="feedback-contact">
                  <option value="">{contacts ? 'Pick a person' : 'Loading…'}</option>
                  {picked && !shown.some((c) => c.id === picked.id) && <option value={picked.id}>{picked.name}</option>}
                  {shown.map((c) => <option key={c.id} value={c.id}>{c.name}{c.organisation ? ` · ${c.organisation}` : ''}</option>)}
                </select>
              </label>
              {contacts && !contacts.length && <p className="text-xs text-tertiary-500">The Directory has no people yet. Add the person there first.</p>}
              <label className={labelCls}>Next follow-up date (optional)
                <input type="date" className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} />
              </label>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !hasText(note) || (link && !contactId)} data-testid="feedback-save">Save feedback</button>
          </div>
        </form>
      )}
    </div>
  );
}
