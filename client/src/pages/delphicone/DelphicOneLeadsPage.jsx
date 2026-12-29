import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil, Plus, UserPlus } from 'lucide-react';
import { doxApi } from '../../lib/delphicone/api.js';
import { useDelphicOne, doxCan } from '../../lib/delphicone/useDelphicOne.js';
import { ACTIVITY_KIND, KIND_STAGE, LEAD_STAGE, PLANNABLE, stageLabel } from '../../lib/delphicone/leadStages.js';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { inputCls, labelCls, th, thr, td, tdr, rupees, today, useLoad, useSave } from './ui.jsx';
import LeadFormCard from './LeadFormCard.jsx';
import LeadBoard from './LeadBoard.jsx';
import MeetingFields, { emptyMeeting, meetingBody, toLocalInput } from './MeetingFields.jsx';
import DateShortcuts from '../../components/ui/DateShortcuts.jsx';
import PaginationBar, { pageSlice } from '../../components/ui/PaginationBar.jsx';

const STAGE = LEAD_STAGE;
const SOURCES = { website: 'Website', referral: 'Referral', outbound: 'Outbound', event: 'Event', partner: 'Partner', other: 'Other' };
const EMPTY = { company_name: '', contact_name: '', contact_email: '', contact_phone: '', source: 'website', stage: 'new', expected_value: 0, users_expected: '', next_followup_date: '', notes: '', lost_reason: '', bda_user_id: '', sales_user_id: '' };
const LOGGABLE = ['note', 'call', 'meeting', 'follow_up', 'demo', 'trial', 'email'];

const personOptions = (people, role) => (people || []).filter((p) => p.role === role || p.role === 'admin').map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === 'admin' ? ' (admin)' : ''}</option>);

function LeadDrawer({ lead, people, isAdmin, onClose, onSaved }) {
  const save = useSave();
  const [v, setV] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (lead) setV(lead.id ? { ...EMPTY, ...Object.fromEntries(Object.entries(lead).filter(([k]) => k in EMPTY).map(([k, x]) => [k, x ?? ''])) } : { ...EMPTY }); }, [lead]);
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    const body = { ...v, expected_value: Number(v.expected_value) || 0, users_expected: v.users_expected === '' ? null : Number(v.users_expected), next_followup_date: v.next_followup_date || null, bda_user_id: v.bda_user_id || null, sales_user_id: v.sales_user_id || null };
    if (lead.id) { delete body.stage; delete body.bda_user_id; delete body.sales_user_id; } // the stage changes from the history, the people from Assign: every change is written down
    const r = await save(() => (lead.id ? doxApi.updateLead(lead.id, body) : doxApi.createLead(body)), 'Lead saved', 'Could not save the lead');
    setBusy(false);
    if (r) { onSaved(); onClose(); }
  }
  return (
    <Drawer open={Boolean(lead)} onClose={onClose} size="lg" tone={lead?.id ? 'edit' : 'create'} title={lead?.id ? 'Edit lead' : 'New lead'} footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="dox-lead-form" className="btn-primary" disabled={busy || !v.company_name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </>
    }>
      <form id="dox-lead-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2" data-testid="lead-form">
        <label className={`${labelCls} sm:col-span-2`}>Company<input required className={inputCls} aria-label="Company" value={v.company_name} onChange={set('company_name')} /></label>
        <label className={labelCls}>Contact person<input className={inputCls} value={v.contact_name} onChange={set('contact_name')} /></label>
        <label className={labelCls}>Email<input type="email" className={inputCls} value={v.contact_email} onChange={set('contact_email')} /></label>
        <label className={labelCls}>Phone<input className={inputCls} value={v.contact_phone} onChange={set('contact_phone')} /></label>
        <label className={labelCls}>Where from<select className={inputCls} value={v.source} onChange={set('source')}>{Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={labelCls}>Expected per 30 days (₹)<input type="number" min="0" className={inputCls} value={v.expected_value} onChange={set('expected_value')} /></label>
        <label className={labelCls}>Users expected<input type="number" min="0" className={inputCls} value={v.users_expected} onChange={set('users_expected')} /></label>
        {isAdmin && !lead?.id && (
          <>
            <label className={labelCls}>BDA (brought it)<select className={inputCls} aria-label="BDA" value={v.bda_user_id} onChange={set('bda_user_id')}><option value="">Not assigned yet</option>{personOptions(people, 'bda')}</select></label>
            <label className={labelCls}>Sales (works it)<select className={inputCls} aria-label="Sales" value={v.sales_user_id} onChange={set('sales_user_id')}><option value="">Not assigned yet</option>{personOptions(people, 'sales')}</select></label>
          </>
        )}
        <label className={labelCls}>Follow up on<input type="date" className={inputCls} value={v.next_followup_date} onChange={set('next_followup_date')} /><DateShortcuts value={v.next_followup_date} onPick={(d) => setV((c) => ({ ...c, next_followup_date: d }))} /></label>
        <label className={`${labelCls} sm:col-span-2`}>Notes<textarea rows={3} className={inputCls} value={v.notes} onChange={set('notes')} /></label>
      </form>
    </Drawer>
  );
}

// Give one or more leads a BDA and / or a Sales person. A BDA can only hand the lead to Sales; the admin can change both.
function AssignDrawer({ leads, people, isAdmin, onClose, onSaved }) {
  const save = useSave();
  const [bda, setBda] = useState('');
  const [sales, setSales] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setBda(''); setSales(''); }, [leads]);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    const body = { lead_ids: leads.map((l) => l.id), ...(bda ? { bda_user_id: bda === 'none' ? null : bda } : {}), ...(sales ? { sales_user_id: sales === 'none' ? null : sales } : {}) };
    const r = await save(() => doxApi.assignLeads(body), 'Assigned', 'Could not assign');
    setBusy(false);
    if (r) { onSaved(); onClose(); }
  }
  return (
    <Drawer open={Boolean(leads)} onClose={onClose} size="md" tone="edit" title={leads?.length === 1 ? `Assign ${leads[0].company_name}` : `Assign ${leads?.length || 0} leads`} footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="dox-assign-form" className="btn-primary" disabled={busy || (!bda && !sales)}>{busy ? 'Saving…' : 'Assign'}</button>
      </>
    }>
      <form id="dox-assign-form" onSubmit={submit} className="space-y-3 text-sm" data-testid="assign-form">
        {isAdmin && (
          <label className={labelCls}>BDA (responsible for bringing the lead)
            <select className={inputCls} aria-label="BDA" value={bda} onChange={(e) => setBda(e.target.value)}><option value="">Leave as it is</option>{personOptions(people, 'bda')}<option value="none">Take the BDA off</option></select>
          </label>
        )}
        <label className={labelCls}>Sales (works the lead, manages the customer)
          <select className={inputCls} aria-label="Sales" value={sales} onChange={(e) => setSales(e.target.value)}><option value="">Leave as it is</option>{personOptions(people, 'sales')}<option value="none">Take Sales off</option></select>
        </label>
        <p className="text-xs text-tertiary-500">Each change is written into the history of the lead. A customer made from the lead follows its Sales person.</p>
      </form>
    </Drawer>
  );
}

const whenLabel = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

// One line of the history. A planned meeting or demo can be marked done / cancelled and its details changed in place (no stage change), like Delphic Global's meeting edit.
function HistoryItem({ n, canEdit, people, onChanged, leadId, locked }) {
  const save = useSave();
  const [editing, setEditing] = useState(false);
  const [m, setM] = useState(emptyMeeting());
  const isMeeting = n.kind === 'meeting' || n.kind === 'demo';
  const open = () => { setM({ meeting_mode: n.meeting_mode || 'online', meeting_at: toLocalInput(n.meeting_at), location: n.location || '', duration_minutes: n.duration_minutes ?? '', attendee_ids: n.attendee_ids || [] }); setEditing(true); };
  async function patch(body, ok) { const r = await save(() => doxApi.updateLeadNote(leadId, n.id, body), ok, 'Could not change it'); if (r) { setEditing(false); onChanged(); } }
  const kindText = n.kind && !['note', 'stage'].includes(n.kind) ? ` · ${ACTIVITY_KIND[n.kind] || n.kind}${n.status === 'scheduled' ? ' (planned)' : n.status === 'cancelled' ? ' (cancelled)' : ''}` : '';
  return (
    <li className="px-3 py-2" data-testid="lead-note">
      <p className="text-xs text-tertiary-500">
        {new Date(n.created_at).toLocaleDateString()}{n.by ? ` · ${n.by}` : ''}{kindText}{n.stage_to ? ` · → ${stageLabel(n.stage_to)}` : ''}
      </p>
      <p className="whitespace-pre-wrap">{n.note}</p>
      {isMeeting && (n.meeting_at || n.meeting_mode) && (
        <p className="mt-0.5 text-xs text-tertiary-600" data-testid="meeting-details">
          {[n.meeting_at ? whenLabel(n.meeting_at) : null, n.meeting_mode === 'offline' ? `Offline${n.location ? `: ${n.location}` : ''}` : n.meeting_mode ? 'Online' : null, n.duration_minutes ? `${n.duration_minutes} min` : null, n.attendees?.length ? `With ${n.attendees.join(', ')}` : null].filter(Boolean).join(' · ')}
        </p>
      )}
      {isMeeting && canEdit && !locked && !editing && (
        <div className="mt-1 flex gap-3 text-xs">
          {n.status === 'scheduled' && <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => patch({ status: 'done' }, 'Marked done')}>Mark done</button>}
          {n.status === 'scheduled' && <button type="button" className="font-medium text-danger-700 hover:underline" onClick={() => patch({ status: 'cancelled' }, 'Cancelled')}>Cancel</button>}
          <button type="button" className="font-medium text-tertiary-600 hover:underline" onClick={open}>Edit details</button>
        </div>
      )}
      {editing && (
        <div className="mt-2 space-y-2">
          <MeetingFields value={m} onChange={setM} people={people} requireWhen={n.status === 'scheduled'} />
          <div className="flex gap-2"><button type="button" className="btn-primary text-xs" onClick={() => patch(meetingBody(m), 'Details saved')}>Save details</button><button type="button" className="btn-secondary text-xs" onClick={() => setEditing(false)}>Close</button></div>
        </div>
      )}
    </li>
  );
}

function NotesDrawer({ lead, people, canEdit, canConvert, onClose, onChanged }) {
  const save = useSave();
  const [notes, reload] = useLoad(() => (lead ? doxApi.leadNotes(lead.id) : Promise.resolve([])), [lead?.id], []);
  const blank = () => ({ kind: 'note', status: 'done', on_date: today(), note: '', stage: '', reason: '', next_followup_date: '', meeting: emptyMeeting() });
  const [form, setForm] = useState(blank);
  const [back, setBack] = useState({ stage: 'follow_up', reason: '' });
  const [convert, setConvert] = useState({ status: 'active', trial_days: 15, plan_name: '' });
  useEffect(() => { setForm(blank()); setBack({ stage: 'follow_up', reason: '' }); }, [lead?.id]);
  const locked = Boolean(lead?.is_locked);
  const open = lead && !['won', 'lost'].includes(lead.stage);
  const plannable = PLANNABLE.includes(form.kind);
  const isMeeting = form.kind === 'meeting' || form.kind === 'demo';
  const planned = plannable && form.status === 'scheduled';
  // what logging this kind of work usually does to the stage; the person can always change or clear it
  const pickKind = (kind) => setForm((f) => ({ ...f, kind, status: PLANNABLE.includes(kind) ? f.status : 'done', stage: KIND_STAGE[kind] && KIND_STAGE[kind] !== lead.stage && f.status === 'done' ? KIND_STAGE[kind] : '' }));
  const moveOptions = Object.keys(STAGE).filter((k) => k !== 'won' && k !== lead?.stage);
  const needsWhen = isMeeting && planned && (!form.meeting.meeting_at || (form.meeting.meeting_mode === 'offline' && !form.meeting.location.trim()));
  async function add(e) {
    e.preventDefault();
    const body = {
      kind: form.kind, note: form.note, on_date: form.on_date || today(), ...(plannable ? { status: form.status } : {}), ...(form.stage ? { stage: form.stage } : {}), ...(form.stage === 'lost' ? { reason: form.reason } : {}),
      ...(form.next_followup_date ? { next_followup_date: form.next_followup_date } : {}), ...(isMeeting && (planned || form.meeting.meeting_at) ? meetingBody(form.meeting) : {}),
    };
    const r = await save(() => doxApi.addLeadNote(lead.id, body), 'Saved', 'Could not save');
    if (r) { setForm(blank()); reload(); onChanged(); }
  }
  async function reactivate(e) {
    e.preventDefault();
    const r = await save(() => doxApi.reactivateLead(lead.id, { stage: back.stage, reason: back.reason }), 'Lead is back in the pipeline', 'Could not reactivate');
    if (r) { reload(); onChanged(); onClose(); }
  }
  async function win() {
    const r = await save(() => doxApi.convertLead(lead.id, { status: convert.status, trial_days: convert.status === 'trial' ? Number(convert.trial_days) || 0 : 0, plan_name: convert.plan_name || null }), 'Customer created from this lead', 'Could not convert the lead');
    if (r) { reload(); onChanged(); onClose(); }
  }
  return (
    <Drawer open={Boolean(lead)} onClose={onClose} size="lg" tone="info" title={lead ? `${lead.company_name}` : ''}>
      {lead && (
        <div className="space-y-4 text-sm" data-testid="lead-drawer">
          <p className="text-xs text-tertiary-500">{[lead.contact_name, lead.contact_email, lead.contact_phone].filter(Boolean).join(' · ') || 'No contact details'} · {SOURCES[lead.source]} · <Pill tone={STAGE[lead.stage][0]}>{STAGE[lead.stage][1]}</Pill>{lead.is_stuck ? <> · <Pill tone="amber">Stuck</Pill></> : null}</p>
          <p className="text-xs text-tertiary-500">BDA: <span className="font-medium text-tertiary-700">{lead.bda_name || 'not assigned'}</span> · Sales: <span className="font-medium text-tertiary-700">{lead.sales_name || 'not assigned'}</span>{lead.origin_name && lead.origin_name !== lead.bda_name ? <> · Brought by: <span className="font-medium text-tertiary-700">{lead.origin_name}</span></> : null}</p>
          {locked && (
            <div className="space-y-2 rounded-xl border border-tertiary-200 bg-tertiary-50 p-3" data-testid="locked-banner">
              <p className="text-xs font-semibold text-tertiary-700">Not active{lead.lost_reason ? `: ${lead.lost_reason}` : ''}. This lead is locked until it is brought back.</p>
              {canEdit && (
                <form onSubmit={reactivate} className="grid grid-cols-2 gap-3">
                  <label className={labelCls}>Bring it back to<select className={inputCls} aria-label="Reactivate to stage" value={back.stage} onChange={(e) => setBack((b) => ({ ...b, stage: e.target.value }))}>{Object.keys(STAGE).filter((k) => !['won', 'lost'].includes(k)).map((k) => <option key={k} value={k}>{STAGE[k][1]}</option>)}</select></label>
                  <label className={labelCls}>Why<input className={inputCls} aria-label="Reason to reactivate" value={back.reason} onChange={(e) => setBack((b) => ({ ...b, reason: e.target.value }))} placeholder="They came back" /></label>
                  <div className="col-span-2"><button type="submit" className="btn-primary text-xs" disabled={back.reason.trim().length < 3}>Reactivate</button></div>
                </form>
              )}
            </div>
          )}
          {canEdit && open && !locked && (
            <form onSubmit={add} className="space-y-2 rounded-xl border border-tertiary-100 bg-canvas-muted p-3" data-testid="activity-form">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <label className={labelCls}>What was it<select className={inputCls} aria-label="Type of work" value={form.kind} onChange={(e) => pickKind(e.target.value)}>{LOGGABLE.map((k) => <option key={k} value={k}>{ACTIVITY_KIND[k]}</option>)}</select></label>
                {plannable && <label className={labelCls}>Is it<select className={inputCls} aria-label="Done or planned" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value, stage: e.target.value === 'done' && KIND_STAGE[f.kind] && KIND_STAGE[f.kind] !== lead.stage ? KIND_STAGE[f.kind] : '' }))}><option value="done">Done</option><option value="scheduled">Planned for later</option></select></label>}
                {!isMeeting && <label className={labelCls}>{planned ? 'Planned for' : 'On'}<input type="date" className={inputCls} aria-label="Date of the work" value={form.on_date} onChange={(e) => setForm((f) => ({ ...f, on_date: e.target.value }))} /></label>}
              </div>
              {isMeeting && <MeetingFields value={form.meeting} onChange={(meeting) => setForm((f) => ({ ...f, meeting }))} people={people} requireWhen={planned} />}
              <label className={labelCls}>What happened<textarea required rows={3} aria-label="Lead note" className={inputCls} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="Called; wants a demo on Friday" /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className={labelCls}>Move to<select className={inputCls} aria-label="Move to stage" value={form.stage} onChange={(e) => setForm((f) => ({ ...f, stage: e.target.value }))}><option value="">Stay at {STAGE[lead.stage][1]}</option>{moveOptions.map((k) => <option key={k} value={k}>{STAGE[k][1]}</option>)}</select></label>
                <label className={labelCls}>Next follow-up on<input type="date" className={inputCls} aria-label="Follow up on" value={form.next_followup_date} onChange={(e) => setForm((f) => ({ ...f, next_followup_date: e.target.value }))} /><DateShortcuts value={form.next_followup_date} onPick={(d) => setForm((f) => ({ ...f, next_followup_date: d }))} /></label>
              </div>
              {form.stage === 'lost' && <label className={`${labelCls} block`}>Why is it Not active? *<input className={inputCls} aria-label="Reason for Not active" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="Went with another vendor" /></label>}
              <button type="submit" className="btn-primary text-xs" disabled={!form.note.trim() || needsWhen || (form.stage === 'lost' && !form.reason.trim())}>Save</button>
              {needsWhen && <p className="text-[11px] text-warning-700">A planned meeting or demo needs the date and time{form.meeting.meeting_mode === 'offline' ? ' and the place' : ''}.</p>}
            </form>
          )}
          {canConvert && open && !locked && (
            <div className="space-y-2 rounded-xl border border-success-200 bg-success-50/40 p-3">
              <p className="text-xs font-semibold text-tertiary-700">Became a customer? Turn this lead into one</p>
              <div className="grid grid-cols-2 gap-3">
                <label className={labelCls}>Customer starts as<select className={inputCls} aria-label="Customer starts as" value={convert.status} onChange={(e) => setConvert((c) => ({ ...c, status: e.target.value }))}><option value="active">Active</option><option value="trial">On a trial</option></select></label>
                {convert.status === 'trial' && <label className={labelCls}>Trial days<input type="number" min="0" max="90" className={inputCls} value={convert.trial_days} onChange={(e) => setConvert((c) => ({ ...c, trial_days: e.target.value }))} /></label>}
                <label className={labelCls}>Plan<input className={inputCls} value={convert.plan_name} onChange={(e) => setConvert((c) => ({ ...c, plan_name: e.target.value }))} placeholder="IT Services" /></label>
              </div>
              <button type="button" className="btn-primary text-xs" data-testid="convert-lead" onClick={win}>Convert to customer</button>
            </div>
          )}
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-tertiary-500">History ({(notes || []).length})</h4>
            <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
              {(notes || []).length === 0 && <li className="px-3 py-3 text-xs text-tertiary-500">Nothing written yet.</li>}
              {(notes || []).map((n) => <HistoryItem key={n.id} n={n} canEdit={canEdit} people={people} leadId={lead.id} locked={locked} onChanged={() => { reload(); onChanged(); }} />)}
            </ul>
          </section>
        </div>
      )}
    </Drawer>
  );
}

// Dragging a card on the board: the move asks for what the new stage needs (Active is done from the lead, because it makes a customer).
function MoveDrawer({ move, onClose, onDone }) {
  const save = useSave();
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [next, setNext] = useState('');
  useEffect(() => { setNote(''); setReason(''); setNext(''); }, [move]);
  if (!move) return null;
  const { lead, to } = move;
  const reactivating = lead.stage === 'lost';
  const needsReason = to === 'lost' || reactivating;
  async function submit(e) {
    e.preventDefault();
    const r = await save(() => (reactivating ? doxApi.reactivateLead(lead.id, { stage: to, reason }) : doxApi.addLeadNote(lead.id, { kind: 'note', note, stage: to, ...(to === 'lost' ? { reason } : {}), ...(next ? { next_followup_date: next } : {}) })), `Moved to ${stageLabel(to)}`, 'Could not move the lead');
    if (r) { onDone(); onClose(); }
  }
  return (
    <Drawer open onClose={onClose} size="md" tone="edit" title={`${lead.company_name}: ${reactivating ? 'bring back to' : 'move to'} ${stageLabel(to)}`} footer={
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" form="dox-move-form" className="btn-primary" disabled={needsReason ? reason.trim().length < 3 : !note.trim()}>Move</button>
      </>
    }>
      <form id="dox-move-form" onSubmit={submit} className="space-y-3 text-sm" data-testid="move-form">
        {!reactivating && <label className={labelCls}>What happened *<textarea rows={3} className={inputCls} aria-label="Move note" value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        {needsReason && <label className={labelCls}>{reactivating ? 'Why is it coming back? *' : 'Why is it Not active? *'}<input className={inputCls} aria-label="Move reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {to !== 'lost' && !reactivating && <label className={labelCls}>Next follow-up on<input type="date" className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} /></label>}
      </form>
    </Drawer>
  );
}

export default function DelphicOneLeadsPage() {
  const { me } = useDelphicOne();
  const canEdit = doxCan(me, 'leadsEdit');
  const canAssign = doxCan(me, 'assign');
  const isAdmin = me?.role === 'admin';
  const [search] = useSearchParams();
  // the Overview counts and the bell open this page already filtered, e.g. ?stage=demo, ?stuck=stuck, ?open=<lead>
  const [filters, setFilters] = useState(() => ({ stage: search.get('stage') || '', q: '', followup: search.get('followup') || '', bda: '', sales: '', stuck: search.get('stuck') || '' }));
  const [view, setView] = useState('list');
  const [pageNo, setPageNo] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [rows, reload] = useLoad(() => doxApi.leads(filters), [filters.stage, filters.q, filters.followup, filters.bda, filters.sales, filters.stuck], []);
  const [people] = useLoad(() => doxApi.people(), [], []);
  const [editing, setEditing] = useState(null);
  const [notesFor, setNotesFor] = useState(null);
  const [assigning, setAssigning] = useState(null);
  const [moving, setMoving] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const pickedLeads = useMemo(() => (rows || []).filter((l) => picked.has(l.id)), [rows, picked]);
  useEffect(() => { setPicked(new Set()); setPageNo(1); }, [filters.stage, filters.q, filters.followup, filters.bda, filters.sales, filters.stuck]);
  const pg = useMemo(() => pageSlice(rows, pageNo, pageSize), [rows, pageNo, pageSize]);
  const openId = search.get('open');
  useEffect(() => { if (openId && rows) { const l = rows.find((x) => x.id === openId); if (l) setNotesFor(l); } }, [openId, rows]);
  // the open lead follows the list when it reloads (a move, a note)
  useEffect(() => { if (notesFor && rows) { const fresh = rows.find((x) => x.id === notesFor.id); if (fresh && fresh !== notesFor) setNotesFor(fresh); } }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // a card dropped on a column: Active makes a customer (done from the lead), everything else asks for what it needs
  const onBoardMove = (lead, to) => { if (to === 'won') setNotesFor(lead); else setMoving({ lead, to }); };
  return (
    <div className="space-y-3" data-testid="dox-leads">
      {canEdit && <LeadFormCard onNewLeads={reload} />}
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>Search<input className={inputCls} placeholder="Company or person" value={filters.q} onChange={set('q')} /></label>
        <label className={labelCls}>Stage<select className={inputCls} aria-label="Stage" value={filters.stage} onChange={set('stage')}><option value="">All</option>{Object.entries(STAGE).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {isAdmin && (
          <>
            <label className={labelCls}>BDA<select className={inputCls} aria-label="Filter by BDA" value={filters.bda} onChange={set('bda')}><option value="">Everyone</option><option value="none">Not assigned</option>{personOptions(people, 'bda')}</select></label>
            <label className={labelCls}>Sales<select className={inputCls} aria-label="Filter by Sales" value={filters.sales} onChange={set('sales')}><option value="">Everyone</option><option value="none">Not assigned</option>{personOptions(people, 'sales')}</select></label>
          </>
        )}
        <label className={labelCls}>Stuck<select className={inputCls} aria-label="Stuck" value={filters.stuck} onChange={set('stuck')}><option value="">All</option><option value="stuck">Stuck (no activity for 7 days)</option><option value="not_stuck">Not stuck</option></select></label>
        <label className="flex items-center gap-2 pb-2 text-sm text-tertiary-700"><input type="checkbox" checked={filters.followup === 'due'} onChange={(e) => setFilters((f) => ({ ...f, followup: e.target.checked ? 'due' : '' }))} /> Follow-up due</label>
        <div className="ml-auto flex items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-xl border border-tertiary-200 text-xs" role="group" aria-label="View">
            {[['list', 'List'], ['board', 'Board']].map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`px-3 py-2 ${view === k ? 'bg-primary-600 font-semibold text-white' : 'bg-white text-tertiary-600 hover:bg-canvas-muted'}`}>{l}</button>)}
          </div>
          {canAssign && view === 'list' && pickedLeads.length > 0 && <button type="button" className="btn-secondary inline-flex items-center gap-2" data-testid="assign-picked" onClick={() => setAssigning(pickedLeads)}><UserPlus className="h-4 w-4" />Assign {pickedLeads.length}</button>}
          {canEdit && <button type="button" className="btn-primary inline-flex items-center gap-2" data-testid="new-lead" onClick={() => setEditing({})}><Plus className="h-4 w-4" />New lead</button>}
        </div>
      </div>
      {!rows ? <Skeleton className="h-40" /> : rows.length === 0 ? <EmptyState title="No leads" description={isAdmin ? 'Early-access requests and prospects show here.' : 'Leads brought by you or assigned to you show here.'} /> : view === 'board' ? (
        <LeadBoard leads={rows} canMove={canEdit} onOpen={setNotesFor} onMove={onBoardMove} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
          <table className="min-w-full text-sm">
            <thead className="bg-canvas-muted">
              <tr>
                {canAssign && <th className={th}><input type="checkbox" aria-label="Select all leads on this page" checked={pg.rows.length > 0 && pg.rows.every((l) => picked.has(l.id))} onChange={(e) => setPicked((cur) => { const n = new Set(cur); pg.rows.forEach((l) => (e.target.checked ? n.add(l.id) : n.delete(l.id))); return n; })} /></th>}
                <th className={th}>Lead</th><th className={th}>Stage</th><th className={th}>BDA</th><th className={th}>Sales</th><th className={th}>Work done</th><th className={thr}>Expected / 30 days</th><th className={th}>Follow up</th><th className={th}>Last note</th><th className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {pg.rows.map((l) => (
                <tr key={l.id} className="cursor-pointer border-t border-tertiary-100 hover:bg-primary-50/40" data-testid="lead-row" onClick={() => setNotesFor(l)}>
                  {canAssign && <td className={td} onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${l.company_name}`} checked={picked.has(l.id)} onChange={() => toggle(l.id)} /></td>}
                  <td className={`${td} font-medium`}>{l.company_name}<span className="block text-[11px] font-normal text-tertiary-500">{[l.contact_name, l.contact_email].filter(Boolean).join(' · ')}</span></td>
                  <td className={`${td} whitespace-nowrap`}><Pill tone={STAGE[l.stage][0]}>{STAGE[l.stage][1]}</Pill>{l.is_stuck && <span className="ml-1"><Pill tone="amber">Stuck</Pill></span>}{l.is_locked && <span className="ml-1 text-[11px] text-tertiary-500">Locked</span>}</td>
                  <td className={`${td} text-xs`}>{l.bda_name || <span className="text-tertiary-400">—</span>}</td>
                  <td className={`${td} text-xs`}>{l.sales_name || <span className="text-tertiary-400">—</span>}</td>
                  <td className={`${td} whitespace-nowrap text-xs font-medium text-primary-700 underline-offset-2 hover:underline`} title="Meetings held · follow-ups and calls · demos done. Click to open the history">{l.work.meetings} meet · {l.work.followups} follow-up · {l.work.demos} demo</td>
                  <td className={tdr}>{rupees(l.expected_value)}</td>
                  <td className={`${td} whitespace-nowrap text-xs`}>{l.next_followup_date ? <span className={l.followup_due ? 'font-semibold text-warning-700' : ''}>{l.next_followup_date}</span> : '—'}</td>
                  <td className={`${td} max-w-[16rem] truncate text-xs text-tertiary-600`}>{l.last_note || '—'}</td>
                  <td className={`${td} whitespace-nowrap text-right`} onClick={(e) => e.stopPropagation()}>
                    {canAssign && !l.is_locked && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setAssigning([l])}><UserPlus className="h-3.5 w-3.5" />Assign</button>}
                    {canEdit && !l.is_locked && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setEditing(l)}><Pencil className="h-3.5 w-3.5" />Edit</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length > 0 && view === 'list' && <PaginationBar page={pg} pageSize={pageSize} onPage={setPageNo} onPageSize={(n) => { setPageSize(n); setPageNo(1); }} label="leads" />}
      <LeadDrawer lead={editing} people={people} isAdmin={isAdmin} onClose={() => setEditing(null)} onSaved={reload} />
      <AssignDrawer leads={assigning} people={people} isAdmin={isAdmin} onClose={() => setAssigning(null)} onSaved={() => { setPicked(new Set()); reload(); }} />
      <NotesDrawer lead={notesFor} people={people} canEdit={canEdit} canConvert={doxCan(me, 'customersEdit')} onClose={() => setNotesFor(null)} onChanged={reload} />
      <MoveDrawer move={moving} onClose={() => setMoving(null)} onDone={reload} />
    </div>
  );
}
