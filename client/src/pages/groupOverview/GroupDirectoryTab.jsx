import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plane, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Drawer from '../../components/ui/Drawer.jsx';
import DateShortcuts from '../../components/ui/DateShortcuts.jsx';
import RichTextEditor from '../../components/ui/RichTextEditor.jsx';
import RichTextView, { richTextToHtml } from '../../components/ui/RichTextView.jsx';

const STATUS = { in_connect: ['In connect', 'bg-success-50 text-success-800'], fresh: ['Fresh', 'bg-sky-50 text-sky-800'], left: ['Left', 'bg-tertiary-100 text-tertiary-600'] };
const SOURCES = [['linkedin', 'LinkedIn'], ['event', 'Event'], ['reference', 'Reference'], ['other', 'Other']];
const KINDS = [['client', 'Client'], ['vendor', 'Vendor'], ['customer', 'Customer'], ['employee', 'Employee'], ['contractor', 'Contractor'], ['other', 'Other']];
const label = 'block text-xs font-medium text-tertiary-600';
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const today = () => new Date().toISOString().slice(0, 10);
// Status of the client / vendor account a pipeline person was found in
const STAGES = { active: ['Active', 'bg-success-50 text-success-700'], lead: ['Lead', 'bg-primary-50 text-primary-700'], meeting_scheduled: ['Meeting scheduled', 'bg-amber-50 text-amber-800'], rescheduled: ['Rescheduled', 'bg-amber-50 text-amber-800'], dropped: ['Dropped', 'bg-tertiary-100 text-tertiary-600'] };
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const Status = ({ s }) => <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[s]?.[1] || ''}`}>{STATUS[s]?.[0] || s}</span>;

/**
 * Group Dashboard > Directory: the people the group knows across all companies (one person can be linked to several of our companies),
 * with status (in connect / fresh / left), source, follow-ups and when they were last contacted. The Pipeline lists the people found in
 * any company that are not in the directory yet: add them or skip them. Skipped people wait in the Skipped list and can be brought back.
 * The pipeline filters by kind, client / vendor status, company and text.
 */
export default function GroupDirectoryTab() {
  const { pushError, pushSuccess } = useAlerts();
  const [view, setView] = useSavedState('groupDirectory.view', 'directory');
  const [filters, setFilters] = useSavedState('groupDirectory.filters', { q: '', status: '', kind: '', company_id: '', source: '', followup: '' });
  const [pipeView, setPipeView] = useSavedState('groupDirectory.pipeView', 'new');
  const [pf, setPf] = useSavedState('groupDirectory.pipeFilters', { q: '', kind: '', stage: '', company_id: '' });
  const [data, setData] = useState(null);
  const [pipe, setPipe] = useState(null);
  const [editing, setEditing] = useState(null);
  const [follow, setFollow] = useState(null);
  const loadDir = useCallback(() => apiClient.get('/group-directory', { params: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }).then(({ data: res }) => setData(res.data)).catch((err) => { setData({ contacts: [], counts: {}, companies: [] }); pushError(apiErrorMessage(err, 'Could not load the directory'), 'Something went wrong'); }), [filters, pushError]);
  const loadPipe = useCallback(() => apiClient.get('/group-directory/pipeline', { params: pipeView === 'skipped' ? { view: 'skipped' } : {} }).then(({ data: res }) => setPipe({ ...res.data, view: pipeView })).catch(() => setPipe({ candidates: [], count: 0, skipped: 0, view: pipeView })), [pipeView]);
  useEffect(() => { loadDir(); }, [loadDir]);
  useEffect(() => { loadPipe(); }, [loadPipe]);
  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const setP = (k) => (e) => setPf((f) => ({ ...f, [k]: e.target.value }));
  const pq = pf.q.trim().toLowerCase();
  const pipeRows = (pipe?.candidates || []).filter((c) => (!pq || `${c.name} ${c.email || ''} ${c.phone || ''} ${c.organisation || ''} ${c.designation || ''}`.toLowerCase().includes(pq))
    && (!pf.kind || c.kind === pf.kind) && (!pf.stage || c.stage === pf.stage) && (!pf.company_id || c.company_ids.includes(pf.company_id)));
  async function remove(c) {
    if (!await confirmAction(`Remove ${c.name} from the directory?`)) return;
    try { await apiClient.delete(`/group-directory/${c.id}`); pushSuccess('Removed'); loadDir(); } catch (err) { pushError(apiErrorMessage(err, 'Could not remove'), 'Not removed'); }
  }
  async function pipeAction(cand, action, source) {
    try {
      await apiClient.post(`/group-directory/pipeline/${action}`, { keys: action === 'add' ? [cand.key] : cand.keys, ...(source ? { source } : {}) });
      pushSuccess(action === 'add' ? `${cand.name} added to the directory` : action === 'unskip' ? `${cand.name} is back in the pipeline` : `${cand.name} skipped`);
      loadPipe(); if (action === 'add') loadDir();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not do that'), 'Not done'); }
  }
  return (
    <div className="space-y-3" data-testid="group-directory">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-tertiary-100 bg-white p-0.5 text-sm">
          {[['directory', `Directory (${(data?.counts?.in_connect || 0) + (data?.counts?.fresh || 0) + (data?.counts?.left || 0)})`], ['pipeline', `Pipeline (${pipe && pipe.view !== 'skipped' ? pipe.count : '…'})`]].map(([k, l]) => <button key={k} type="button" onClick={() => setView(k)} data-testid={`dir-view-${k}`} className={`rounded-[10px] px-3 py-1.5 font-medium ${view === k ? 'bg-primary-600 text-white' : 'text-tertiary-600'}`}>{l}</button>)}
        </div>
        {view === 'directory' && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setEditing({})} data-testid="dir-new"><Plus className="h-4 w-4" />Add contact</button>}
      </div>

      {view === 'directory' ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <input value={filters.q} onChange={setF('q')} placeholder="Name, email, phone, organisation" className="w-60 rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" />
            <select value={filters.status} onChange={setF('status')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Status"><option value="">Any status</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l} ({data?.counts?.[k] ?? 0})</option>)}</select>
            <select value={filters.company_id} onChange={setF('company_id')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Company"><option value="">All companies</option>{(data?.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select value={filters.kind} onChange={setF('kind')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Kind"><option value="">Any kind</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={filters.source} onChange={setF('source')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Source"><option value="">Any source</option>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <label className="flex items-center gap-1.5 text-xs text-tertiary-700"><input type="checkbox" checked={filters.followup === 'due'} onChange={(e) => setFilters((f) => ({ ...f, followup: e.target.checked ? 'due' : '' }))} /> Follow-up due</label>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
            {!data ? <p className="p-4 text-sm text-tertiary-500">Loading...</p> : data.contacts.length === 0 ? <p className="p-6 text-center text-sm text-tertiary-500">No contacts match.</p> : (
              <table className="min-w-full text-sm">
                <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Contact</th><th className="px-3 py-2">Companies</th><th className="px-3 py-2">Status / source</th><th className="px-3 py-2">Last connected</th><th className="px-3 py-2">Next follow-up</th><th /></tr></thead>
                <tbody>{data.contacts.map((c) => (
                  <tr key={c.id} className="border-t border-tertiary-100 align-top" data-testid="dir-row">
                    <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{c.name}</span><span className="block text-xs text-tertiary-500">{[c.designation, c.organisation, KINDS.find(([k]) => k === c.kind)?.[1]].filter(Boolean).join(' · ')}</span></td>
                    <td className="px-3 py-2 text-xs">{c.email || <span className="text-tertiary-400">no email</span>}<span className="block">{c.phone || <span className="text-tertiary-400">no phone</span>}</span></td>
                    <td className="px-3 py-2"><div className="flex flex-wrap gap-1">{c.companies.map((x) => <span key={x.id} className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] text-primary-800">{x.name}</span>)}</div></td>
                    <td className="px-3 py-2"><Status s={c.status} />{c.source && <span className="ml-1 text-xs text-tertiary-500">{SOURCES.find(([k]) => k === c.source)?.[1]}</span>}</td>
                    <td className="px-3 py-2 text-xs">{c.last_connected_on || <span className="text-tertiary-400">never</span>}</td>
                    <td className={`px-3 py-2 text-xs ${c.followup_due ? 'font-semibold text-danger-600' : ''}`}>{c.next_followup_date || '-'}</td>
                    <td className="px-3 py-2"><span className="flex justify-end gap-1">
                      <button type="button" className="btn-ghost text-xs" onClick={() => setFollow(c)} data-testid="dir-followup">Follow-up</button>
                      <button type="button" aria-label="Edit" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditing(c)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" aria-label="Remove" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => remove(c)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </span></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-tertiary-100 bg-white p-0.5 text-sm" role="tablist">
              {[['new', 'New'], ['skipped', `Skipped${pipe ? ` (${pipe.view === 'skipped' ? pipe.count : pipe.skipped ?? 0})` : ''}`]].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={pipeView === k} onClick={() => { if (k !== pipeView) { setPipe(null); setPipeView(k); } }} data-testid={`pipe-view-${k}`} className={`rounded-[10px] px-3 py-1 font-medium ${pipeView === k ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600'}`}>{l}</button>)}
            </div>
            <input value={pf.q} onChange={setP('q')} placeholder="Name, email, phone, organisation" className="w-56 rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" />
            <select value={pf.kind} onChange={setP('kind')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Kind" data-testid="pipe-kind"><option value="">Any kind</option>{KINDS.filter(([k]) => k !== 'other').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={pf.stage} onChange={setP('stage')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Client / vendor status" data-testid="pipe-stage"><option value="">Any client / vendor status</option>{Object.entries(STAGES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={pf.company_id} onChange={setP('company_id')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Company"><option value="">All companies</option>{(data?.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
          <p className="text-sm text-tertiary-600">{pipeView === 'skipped'
            ? 'People skipped for now. Bring one back to see them in the pipeline again.'
            : 'New people found in the companies (client and vendor contacts, customers, employees, contractors). Add them to the directory, or skip them for now; skipped people wait in the Skipped list.'}</p>
          <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
            {!pipe ? <p className="p-4 text-sm text-tertiary-500">Loading...</p> : pipeRows.length === 0 ? <p className="p-6 text-center text-sm text-tertiary-500">{pipeView === 'skipped' ? 'Nobody is skipped.' : pipe.candidates.length ? 'Nobody matches the filters.' : 'Nobody new.'}</p> : (
              <table className="min-w-full text-sm">
                <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Person</th><th className="px-3 py-2">Contact</th><th className="px-3 py-2">Found in</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">{pipeView === 'skipped' ? 'Skipped' : 'Add with source'}</th><th /></tr></thead>
                <tbody>{pipeRows.slice(0, 300).map((c) => <PipeRow key={c.key} c={c} skippedView={pipeView === 'skipped'} onAct={pipeAction} />)}</tbody>
              </table>
            )}
          </div>
          {pipeRows.length > 300 && <p className="text-xs text-tertiary-500">Showing the first 300 of {pipeRows.length}. Use the filters to narrow it down.</p>}
        </div>
      )}
      <ContactDrawer contact={editing} companies={data?.companies || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); loadDir(); }} />
      <FollowupDrawer contact={follow} onClose={() => setFollow(null)} onSaved={() => { setFollow(null); loadDir(); }} onChanged={loadDir} />
    </div>
  );
}

function PipeRow({ c, skippedView, onAct }) {
  const [source, setSource] = useState('');
  return (
    <tr className="border-t border-tertiary-100" data-testid="pipe-row">
      <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{c.name}</span><span className="block text-xs text-tertiary-500">{[c.designation, c.organisation].filter(Boolean).join(' · ')}</span></td>
      <td className="px-3 py-2 text-xs">{c.email || '-'}<span className="block">{c.phone || ''}</span></td>
      <td className="px-3 py-2 text-xs">{c.found_in}<div className="mt-0.5 flex flex-wrap gap-1">{c.companies.map((x) => <span key={x.id} className="rounded-full bg-primary-50 px-2 py-0.5 text-[10px] text-primary-800">{x.name}</span>)}</div></td>
      <td className="whitespace-nowrap px-3 py-2">{c.stage ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGES[c.stage]?.[1] || 'bg-tertiary-100 text-tertiary-600'}`} data-testid="pipe-stage-badge">{STAGES[c.stage]?.[0] || c.stage}</span> : <span className="text-xs text-tertiary-400">-</span>}</td>
      <td className="px-3 py-2">{skippedView
        ? <span className="text-xs text-tertiary-600">{day(c.skipped?.at)}{c.skipped?.by?.name ? ` by ${c.skipped.by.name}` : ''}</span>
        : <select value={source} onChange={(e) => setSource(e.target.value)} className="rounded-lg border border-tertiary-200 px-2 py-1 text-xs" aria-label="Source"><option value="">No source</option>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</td>
      <td className="px-3 py-2"><span className="flex justify-end gap-1">{skippedView
        ? <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => onAct(c, 'unskip')} data-testid="pipe-unskip">Bring back</button>
        : <><button type="button" className="btn-primary px-3 py-1 text-xs" onClick={() => onAct(c, 'add', source)} data-testid="pipe-add">Add</button><button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => onAct(c, 'skip')} data-testid="pipe-skip">Skip</button></>}</span></td>
    </tr>
  );
}

function ContactDrawer({ contact, companies, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const open = contact !== null;
  const blank = { name: '', email: '', phone: '', designation: '', organisation: '', kind: 'other', company_ids: [], status: 'fresh', source: '', linkedin_url: '', last_connected_on: '', next_followup_date: '', notes: '' };
  const [v, setV] = useState(blank);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setV(contact.id ? { ...blank, ...Object.fromEntries(Object.entries(contact).filter(([k]) => k in blank).map(([k, x]) => [k, x ?? ''])), company_ids: contact.companies.map((c) => c.id) } : blank); }, [open, contact]);
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault(); setSaving(true);
    const body = { ...v, source: v.source || null, company_ids: v.company_ids.filter((id) => companies.some((c) => c.id === id)) };
    try { if (contact.id) await apiClient.patch(`/group-directory/${contact.id}`, body); else await apiClient.post('/group-directory', body); pushSuccess('Saved'); onSaved(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); } finally { setSaving(false); }
  }
  return (
    <Drawer open={open} title={contact?.id ? `Edit ${contact.name}` : 'Add a contact'} onClose={onClose} size="lg" tone={contact?.id ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="dir-form" className="btn-primary" disabled={saving || !v.name.trim()} data-testid="dir-save">{saving ? 'Saving...' : 'Save'}</button></>}>
      <form id="dir-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Name<input className={input} value={v.name} onChange={set('name')} required data-testid="dir-name" /></label>
        <label className={label}>Their organisation<input className={input} value={v.organisation} onChange={set('organisation')} /></label>
        <label className={label}>Email<input type="email" className={input} value={v.email} onChange={set('email')} /></label>
        <label className={label}>Phone<input className={input} value={v.phone} onChange={set('phone')} /></label>
        <label className={label}>Designation<input className={input} value={v.designation} onChange={set('designation')} /></label>
        <label className={label}>LinkedIn<input className={input} value={v.linkedin_url} onChange={set('linkedin_url')} /></label>
        <label className={label}>Kind<select className={input} value={v.kind} onChange={set('kind')}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Status<select className={input} value={v.status} onChange={set('status')}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Source<select className={input} value={v.source} onChange={set('source')}><option value="">Not set</option>{SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Last connected<input type="date" className={input} value={v.last_connected_on} onChange={set('last_connected_on')} /></label>
        <label className={label}>Next follow-up<input type="date" className={input} value={v.next_followup_date} onChange={set('next_followup_date')} /><DateShortcuts value={v.next_followup_date} onPick={(d) => set('next_followup_date')({ target: { value: d } })} /></label>
        <div className="sm:col-span-2">
          <p className={label}>Our companies (several if they are a network across them)</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{companies.map((c) => <label key={c.id} className={`inline-flex cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs ${v.company_ids.includes(c.id) ? 'border-primary-300 bg-primary-50 text-primary-800' : 'border-tertiary-200 text-tertiary-700'}`}><input type="checkbox" className="hidden" checked={v.company_ids.includes(c.id)} onChange={() => setV((x) => ({ ...x, company_ids: x.company_ids.includes(c.id) ? x.company_ids.filter((i) => i !== c.id) : [...x.company_ids, c.id] }))} />{c.name}</label>)}</div>
        </div>
        <label className={`${label} sm:col-span-2`}>Notes<textarea rows={3} className={input} value={v.notes} onChange={set('notes')} /></label>
      </form>
    </Drawer>
  );
}

const noteEmpty = (html) => !String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ').trim();

/** Follow-ups of one contact: write a new one in the rich-text editor, and edit or delete the earlier ones. */
function FollowupDrawer({ contact, onClose, onSaved, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const blank = () => ({ note: '', contacted_on: today(), next_followup_date: '', status: '' });
  const [v, setV] = useState(blank());
  const [current, setCurrent] = useState(contact); // the contact as last saved, so edits and deletes show here without closing
  const [editing, setEditing] = useState(null); // the follow-up being edited, or null for a new one
  const [round, setRound] = useState(0); // reloads the editor's text when another follow-up is picked
  useEffect(() => { setCurrent(contact); setEditing(null); setV(blank()); setRound((n) => n + 1); }, [contact]);
  const startEdit = (f) => { setEditing(f.id); setV({ note: richTextToHtml(f.note), contacted_on: f.contacted_on, next_followup_date: f.next_followup_date || '', status: '' }); setRound((n) => n + 1); };
  const stopEdit = () => { setEditing(null); setV(blank()); setRound((n) => n + 1); };
  async function save(e) {
    e.preventDefault();
    try {
      if (editing) {
        const { data } = await apiClient.patch(`/group-directory/${contact.id}/followups/${editing}`, { note: v.note, contacted_on: v.contacted_on, next_followup_date: v.next_followup_date || null });
        setCurrent(data.data); stopEdit(); pushSuccess('Follow-up updated'); onChanged();
      } else {
        await apiClient.post(`/group-directory/${contact.id}/followups`, { note: v.note, contacted_on: v.contacted_on, next_followup_date: v.next_followup_date || null, ...(v.status ? { status: v.status } : {}) });
        pushSuccess('Follow-up saved'); onSaved();
      }
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); }
  }
  async function remove(f) {
    if (!await confirmAction(`Delete the follow-up of ${f.contacted_on}? This cannot be undone.`)) return;
    try {
      const { data } = await apiClient.delete(`/group-directory/${contact.id}/followups/${f.id}`);
      setCurrent(data.data); if (editing === f.id) stopEdit(); pushSuccess('Follow-up deleted'); onChanged();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not delete'), 'Not deleted'); }
  }
  return (
    <Drawer open={Boolean(contact)} title={contact ? `${editing ? 'Edit follow-up' : 'Follow-up'} with ${contact.name}` : ''} onClose={onClose} size="md" footer={<><button type="button" className="btn-secondary" onClick={onClose}>Close</button><button type="submit" form="dir-follow-form" className="btn-primary" disabled={noteEmpty(v.note)} data-testid="dir-followup-save">{editing ? 'Save changes' : 'Save'}</button></>}>
      <form id="dir-follow-form" onSubmit={save} className="space-y-3">
        <div>
          <p className={label}>What happened</p>
          <div className="mt-1" data-testid="dir-followup-note"><RichTextEditor value={v.note} onChange={(html) => setV((x) => ({ ...x, note: html }))} resetKey={`${contact?.id}:${round}`} placeholder="What was discussed, next steps…" minHeight="9rem" /></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className={label}>Contacted on<input type="date" className={input} value={v.contacted_on} onChange={(e) => setV((x) => ({ ...x, contacted_on: e.target.value }))} /></label>
          <label className={label}>Next follow-up<input type="date" className={input} value={v.next_followup_date} onChange={(e) => setV((x) => ({ ...x, next_followup_date: e.target.value }))} /><DateShortcuts value={v.next_followup_date} onPick={(d) => setV((x) => ({ ...x, next_followup_date: d }))} /></label>
        </div>
        {editing ? (
          <p className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">You are editing an earlier follow-up. <button type="button" className="font-medium underline" onClick={stopEdit} data-testid="dir-followup-stop-edit">Write a new one instead</button></p>
        ) : (
          <label className={label}>Status after this<select className={input} value={v.status} onChange={(e) => setV((x) => ({ ...x, status: e.target.value }))}><option value="">Keep (fresh becomes in connect)</option>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
        )}
      </form>
      {current?.followups?.length > 0 && (
        <div className="mt-5">
          <p className={label}>Earlier</p>
          <ul className="mt-1 space-y-2">
            {current.followups.map((f) => (
              <li key={f.id} className={`rounded-xl border px-3 py-2 ${editing === f.id ? 'border-primary-300 bg-primary-50/40' : 'border-tertiary-100 bg-canvas-muted'}`} data-testid="dir-followup-item">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-tertiary-700">{day(f.contacted_on)}{f.next_followup_date ? <span className="font-normal text-tertiary-500"> · next {day(f.next_followup_date)}</span> : null}</p>
                  <span className="flex shrink-0 gap-1">
                    <button type="button" aria-label="Edit follow-up" title="Edit" className="rounded-lg p-1 text-tertiary-400 hover:bg-white hover:text-primary-700" onClick={() => startEdit(f)} data-testid="dir-followup-edit"><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Delete follow-up" title="Delete" className="rounded-lg p-1 text-tertiary-400 hover:bg-white hover:text-danger-600" onClick={() => remove(f)} data-testid="dir-followup-delete"><Trash2 className="h-3.5 w-3.5" /></button>
                  </span>
                </div>
                {f.meeting_label && <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700" data-testid="dir-followup-meeting"><Plane className="h-3 w-3" />From travel meeting: {f.meeting_label}</p>}
                <RichTextView value={f.note} className="mt-1 text-sm" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Drawer>
  );
}
