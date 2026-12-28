import { useCallback, useEffect, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import { downloadFile } from '../../lib/downloadFile.js';
import { dateTime, deleteQuestion, escalationApi, LINK_KINDS, LINK_KIND_LABEL, linksOf, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, timeLeft } from '../../lib/escalations.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';

const INPUT = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const LABEL = 'block text-xs font-medium text-tertiary-600';
const EVENT_LABEL = { raised: 'raised it', acknowledge: 'is on it', start: 'started work', update: 'added an update', resolve: 'resolved it', close: 'closed it', reopen: 'reopened it', assign: 'changed the owner', priority: 'changed the priority', add_people: 'added people', attachment: 'attached a file', escalated: 'escalated it', overdue: 'flagged it overdue' };

function Fact({ label, children }) {
  return <div><dt className="text-xs text-tertiary-500">{label}</dt><dd className="text-sm text-tertiary-900">{children}</dd></div>;
}

export default function EscalationDrawer({ id, meta, onClose, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [e, setE] = useState(null);
  const [note, setNote] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [prevention, setPrevention] = useState('');
  const [resolving, setResolving] = useState(false);
  const [adding, setAdding] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setE(await escalationApi.get(id));
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not open the escalation'), 'Something went wrong');
      onClose();
    }
  }, [id, pushError]); // eslint-disable-line react-hooks/exhaustive-deps -- onClose changes on every render
  useEffect(() => {
    setE(null); setNote(''); setRootCause(''); setPrevention(''); setResolving(false); setAdding([]);
    if (id) load();
  }, [id, load]);

  if (!id) return null;

  async function run(body, done) {
    if (busy) return;
    setBusy(true);
    try {
      setE(await escalationApi.act(id, body));
      setNote(''); setResolving(false); setAdding([]);
      pushSuccess(done, 'Saved');
      onChanged();
    } catch (err) {
      pushError(apiErrorMessage(err, 'That did not work'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!(await confirmAction(deleteQuestion(e)))) return;
    try {
      await escalationApi.remove(id);
      pushSuccess(`${e.code} is deleted`, 'Deleted');
      onClose();
      onChanged();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not delete the escalation'), 'Not deleted');
    }
  }

  async function attach(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setE(await escalationApi.attach(id, file));
      pushSuccess(`${file.name} is attached`, 'Attached');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not attach the file'), 'Not attached');
    }
  }

  const serious = e && ['P1', 'P2'].includes(e.priority);
  const left = e && timeLeft(e);
  const text = note.trim();

  return (
    <Drawer open title={e ? `${e.code} · ${e.title}` : 'Escalation'} onClose={onClose} size="xl">
      {!e ? <Skeleton className="h-40 w-full" /> : (
        <div className="space-y-5" data-testid="escalation-detail">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={PRIORITY_TONE[e.priority]}>{e.priority}</Pill>
            <Pill tone={STATUS_TONE[e.status]}>{STATUS_LABEL[e.status]}</Pill>
            {left && <span className={`text-sm ${left.late ? 'font-medium text-danger-600' : 'text-tertiary-600'}`}>{left.text}</span>}
            <span className="ml-auto flex gap-2">
              {e.can.acknowledge && <button type="button" className="btn-primary" disabled={busy} onClick={() => run({ action: 'acknowledge' }, 'You are the owner now')} data-testid="escalation-ack">I&apos;m on it</button>}
              {e.can.start && <button type="button" className="btn-secondary" disabled={busy} onClick={() => run({ action: 'start' }, 'Marked in progress')}>Start work</button>}
              {e.can.close && <button type="button" className="btn-primary" disabled={busy} onClick={() => run({ action: 'close' }, 'Closed')}>Close</button>}
            </span>
          </div>

          <p className="whitespace-pre-wrap text-sm text-tertiary-800">{e.description}</p>

          <dl className="grid gap-3 sm:grid-cols-3">
            <Fact label="Raised by">{e.raised_by_name}<span className="block text-xs text-tertiary-500">{dateTime(e.created_at)}</span></Fact>
            <Fact label="Owner">{e.owner_name || 'Nobody yet'}</Fact>
            <Fact label="Category">{e.category}</Fact>
            {(e.link_label && !['project', 'client'].includes(e.link_type)) || !(e.links || []).length ? <Fact label="About">{e.link_label && !['project', 'client'].includes(e.link_type) ? e.link_label : 'General'}</Fact> : null}
            <Fact label="Respond by">{dateTime(e.ack_due_at)}</Fact>
            <Fact label="Resolve by">{dateTime(e.resolve_due_at)}</Fact>
            {e.impact && <Fact label="Impact">{e.impact}</Fact>}
          </dl>

          {(e.links || []).length > 0 && (
            <div className="space-y-2 rounded-xl border border-tertiary-100 px-4 py-3" data-testid="escalation-linked">
              <p className="text-xs font-medium uppercase text-tertiary-500">Linked to</p>
              {LINK_KINDS.filter((k) => linksOf(e, k).length).map((k) => (
                <div key={k} className="flex flex-wrap items-center gap-1.5 text-sm">
                  <span className="w-36 shrink-0 text-xs text-tertiary-500">{LINK_KIND_LABEL[k]}</span>
                  {linksOf(e, k).map((l) => <span key={l.id} className="rounded-full bg-tertiary-100 px-2.5 py-0.5 text-xs text-tertiary-800">{l.label}</span>)}
                </div>
              ))}
            </div>
          )}

          {e.resolution && (
            <div className="rounded-xl border border-green-100 bg-green-50 px-4 py-3 text-sm text-tertiary-800">
              <p><b>Resolution:</b> {e.resolution}</p>
              {e.root_cause && <p><b>Root cause:</b> {e.root_cause}</p>}
              {e.prevention && <p><b>So it does not happen again:</b> {e.prevention}</p>}
            </div>
          )}

          {e.can.update && (
            <div className="space-y-2 rounded-xl border border-tertiary-100 p-3">
              <label className={LABEL}>{resolving ? 'How was it resolved? *' : 'Add an update'}
                <textarea className={`${INPUT} h-20`} value={note} onChange={(ev) => setNote(ev.target.value)} data-testid="escalation-note" />
              </label>
              {resolving && serious && (
                <>
                  <label className={LABEL}>Root cause *<textarea className={`${INPUT} h-16`} value={rootCause} onChange={(ev) => setRootCause(ev.target.value)} /></label>
                  <label className={LABEL}>What stops it from happening again *<textarea className={`${INPUT} h-16`} value={prevention} onChange={(ev) => setPrevention(ev.target.value)} /></label>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {!resolving && <button type="button" className="btn-secondary" disabled={busy || !text} onClick={() => run({ action: 'update', note: text }, 'Update posted and emailed')}>Post update</button>}
                {e.can.resolve && !resolving && <button type="button" className="btn-primary" onClick={() => setResolving(true)}>Resolve…</button>}
                {resolving && (
                  <>
                    <button type="button" className="btn-primary" disabled={busy || !text || (serious && !(rootCause.trim() && prevention.trim()))} onClick={() => run({ action: 'resolve', note: text, ...(serious ? { root_cause: rootCause.trim(), prevention: prevention.trim() } : {}) }, 'Resolved')}>Mark resolved</button>
                    <button type="button" className="btn-secondary" onClick={() => setResolving(false)}>Back</button>
                  </>
                )}
                {e.can.reopen && <button type="button" className="btn-secondary" disabled={busy || !text} title={text ? '' : 'Write why in the box above'} onClick={() => run({ action: 'reopen', note: text }, 'Reopened')}>Reopen</button>}
              </div>
            </div>
          )}

          {(e.can.assign || e.can.priority || e.can.add_people) && (
            <div className="grid gap-3 sm:grid-cols-3">
              {e.can.assign && (
                <div className={LABEL}>Change owner
                  <SearchableSelect className="mt-1" value={e.owner_id || ''} onChange={(v) => v && v !== e.owner_id && run({ action: 'assign', owner_id: v }, 'Owner changed')} options={meta.people.map((p) => ({ value: p.user_id, label: p.name }))} placeholder="Choose…" ariaLabel="Change owner" />
                </div>
              )}
              {e.can.priority && (
                <label className={LABEL}>Change priority
                  <select className={INPUT} value={e.priority} onChange={(ev) => run({ action: 'priority', priority: ev.target.value }, 'Priority changed')}>
                    {meta.priorities.map((p) => <option key={p.key} value={p.key}>{p.key} {p.name}</option>)}
                  </select>
                </label>
              )}
              {e.can.add_people && (
                <div className={LABEL}>Add people to the emails
                  <div className="mt-1 font-normal">
                    <MultiSelectDropdown value={adding} onChange={setAdding} options={meta.people.filter((p) => !e.people.some((x) => x.user_id === p.user_id)).map((p) => ({ id: p.user_id, label: p.name }))} placeholder="Choose…" />
                  </div>
                  {adding.length > 0 && <button type="button" className="btn-secondary mt-2" disabled={busy} onClick={() => run({ action: 'add_people', user_ids: adding }, 'People added')}>Add</button>}
                </div>
              )}
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase text-tertiary-500">Emailed to</h3>
            <p className="mt-1 text-sm text-tertiary-700">{e.people.map((p) => p.name).join(', ') || 'Nobody'}</p>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase text-tertiary-500">Files</h3>
              <label className="btn-ghost inline-flex cursor-pointer items-center gap-1 text-xs"><Paperclip size={14} aria-hidden />Attach<input type="file" className="hidden" onChange={attach} accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.log,.png,.jpg,.jpeg,.webp" /></label>
            </div>
            <ul className="mt-1 space-y-1 text-sm">
              {e.attachments.map((a) => <li key={a.id}><button type="button" className="text-primary-700 hover:underline" onClick={() => downloadFile(`/escalations/attachments/${a.id}`, undefined, a.name).catch((err) => pushError(apiErrorMessage(err, 'Could not download'), 'Download failed'))}>{a.name}</button> <span className="text-xs text-tertiary-500">by {a.by}</span></li>)}
              {!e.attachments.length && <li className="text-tertiary-400">None</li>}
            </ul>
          </div>

          {e.can.delete && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={remove}>Delete escalation</button>}

          <div>
            <h3 className="text-xs font-semibold uppercase text-tertiary-500">Timeline</h3>
            <ol className="mt-2 space-y-3 border-l border-tertiary-200 pl-4">
              {[...e.events].reverse().map((v) => (
                <li key={v.id} className="text-sm">
                  <span className="text-tertiary-900"><b>{v.by}</b> {EVENT_LABEL[v.action] || v.action}</span>
                  <span className="ml-2 text-xs text-tertiary-500">{dateTime(v.created_at)}</span>
                  {v.note && <span className="block whitespace-pre-wrap text-tertiary-700">{v.note}</span>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Drawer>
  );
}
