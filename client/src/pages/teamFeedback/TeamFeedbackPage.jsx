import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, ListChecks, MessagesSquare, Trash2, Users } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import EmptyState from '../../components/ui/EmptyState.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import SectionTabs from '../../components/ui/SectionTabs.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { FIELD_INPUT } from '../../components/ui/formLayout.jsx';

const dateTime = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const KIND_TONE = { appreciation: 'bg-success-50 text-success-700', improvement: 'bg-warning-50 text-warning-700', concern: 'bg-danger-50 text-danger-700' };
const kindLabel = (meta, id, other) => (id === 'other' && other ? `Other: ${other}` : meta.kinds.find((k) => k.id === id)?.label || id);
const Stars = ({ value }) => (value ? <span className="text-xs text-tertiary-600" title={`${value} out of 5`}>{value}/5</span> : null);
function KindPill({ meta, kind, other }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${KIND_TONE[kind] || 'bg-tertiary-100 text-tertiary-700'}`}>{kindLabel(meta, kind, other)}</span>;
}

/**
 * Team Feedback, a tab of Time & Attendance next to Team availability (`/attendance?section=team-feedback`). Any colleague (team member, HR,
 * the founders) gives feedback about another colleague, so a problem is spotted early. Only the viewers an admin names read it; the person it
 * is about never sees it. Delphic Global. The hub draws the heading; `about` in the URL pre-picks the colleague (button on Team availability).
 */
export default function TeamFeedbackPage() {
  const { pushError } = useAlerts();
  const [params, setParams] = useSearchParams();
  const [meta, setMeta] = useState(null);

  const loadMeta = useCallback(() => {
    apiClient.get('/team-feedback/meta').then(({ data }) => setMeta(data.data)).catch((err) => pushError(apiErrorMessage(err, 'Could not open Team Feedback'), 'Something went wrong'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const tabs = useMemo(() => {
    if (!meta) return [];
    const list = [{ key: 'give', label: 'Give feedback', icon: MessagesSquare }, { key: 'mine', label: 'My feedback', icon: ListChecks }];
    if (meta.can_read) list.push({ key: 'all', label: 'All feedback', icon: Eye });
    if (meta.can_manage) list.push({ key: 'viewers', label: 'Who can read it', icon: Users });
    return list;
  }, [meta]);

  const requested = params.get('tab');
  const tab = tabs.some((t) => t.key === requested) ? requested : tabs[0]?.key;
  const go = (key) => { const next = new URLSearchParams(params); next.set('tab', key); next.delete('about'); setParams(next); };

  if (!meta) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <SectionTabs tabs={tabs} value={tab} onChange={go} />
      {tab === 'give' && <GiveFeedback meta={meta} initialAbout={params.get('about') || ''} onSent={() => go('mine')} />}
      {tab === 'mine' && <MyFeedback meta={meta} onGive={() => go('give')} />}
      {tab === 'all' && <AllFeedback meta={meta} />}
      {tab === 'viewers' && <Viewers onChanged={loadMeta} />}
    </div>
  );
}

const EMPTY = { about_membership_id: '', kind: 'appreciation', kind_other: '', rating: '', message: '' };

function GiveFeedback({ meta, onSent, initialAbout = '' }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState({ ...EMPTY, about_membership_id: meta.people.some((p) => p.id === initialAbout) ? initialAbout : '' });
  const [busy, setBusy] = useState(false);
  const people = useMemo(() => meta.people.map((p) => ({ value: p.id, label: p.name })), [meta]);

  async function send(e) {
    e.preventDefault();
    if (!form.about_membership_id) { pushError('Pick the colleague this feedback is about.', 'Pick a colleague'); return; }
    if (form.kind === 'other' && form.kind_other.trim().length < 2) { pushError('Write what kind of feedback it is.', 'Describe the kind'); return; }
    setBusy(true);
    try {
      await apiClient.post('/team-feedback', { ...form, kind_other: form.kind === 'other' ? form.kind_other.trim() : null, rating: form.rating ? Number(form.rating) : null });
      pushSuccess('Feedback sent. Only the people chosen by the admin can read it.', 'Thank you');
      setForm(EMPTY);
      onSent();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not send the feedback'), 'Could not send');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="max-w-2xl space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="team-feedback-form">
      <div>
        <label className="mb-1 block text-xs font-medium text-tertiary-600">Feedback about</label>
        <SearchableSelect options={people} value={form.about_membership_id} onChange={(v) => setForm((p) => ({ ...p, about_membership_id: v }))} placeholder="Search a colleague" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600" htmlFor="tf-kind">What kind of feedback?</label>
          <select id="tf-kind" className={FIELD_INPUT} value={form.kind} onChange={(e) => setForm((p) => ({ ...p, kind: e.target.value }))}>
            {meta.kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600" htmlFor="tf-rating">Rating (optional)</label>
          <select id="tf-rating" className={FIELD_INPUT} value={form.rating} onChange={(e) => setForm((p) => ({ ...p, rating: e.target.value }))}>
            <option value="">No rating</option>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} out of 5</option>)}
          </select>
        </div>
      </div>
      {form.kind === 'other' && (
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600" htmlFor="tf-kind-other">Type the kind of feedback</label>
          <input id="tf-kind-other" className={FIELD_INPUT} value={form.kind_other} onChange={(e) => setForm((p) => ({ ...p, kind_other: e.target.value }))} maxLength={60} placeholder="For example: Time keeping, Communication, Teamwork" autoFocus required />
        </div>
      )}
      <div>
        <label className="mb-1 block text-xs font-medium text-tertiary-600" htmlFor="tf-message">Your feedback</label>
        <textarea id="tf-message" className={`${FIELD_INPUT} min-h-[140px]`} value={form.message} onChange={(e) => setForm((p) => ({ ...p, message: e.target.value }))} maxLength={3000} placeholder="How is working with them? What is going well, what is not, any problem the team is facing" required />
      </div>
      <p className="text-xs text-tertiary-500">Your name is shown to the people who can read this feedback.</p>
      <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send feedback'}</button>
    </form>
  );
}

function MyFeedback({ meta, onGive }) {
  const { pushError } = useAlerts();
  const [rows, setRows] = useState(null);
  useEffect(() => {
    apiClient.get('/team-feedback/mine').then(({ data }) => setRows(data.data || [])).catch((err) => { setRows([]); pushError(apiErrorMessage(err, 'Could not load your feedback'), 'Something went wrong'); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows) return <Skeleton className="h-40" />;
  if (!rows.length) return <EmptyState icon={MessagesSquare} title="You have not given feedback yet" description="Feedback you give about colleagues is listed here." action={<button type="button" className="btn-primary" onClick={onGive}>Give feedback</button>} />;
  return (
    <div className="space-y-2" data-testid="my-team-feedback">
      {rows.map((r) => (
        <div key={r.id} className="rounded-2xl border border-tertiary-100 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-tertiary-900">About {r.about}</span>
            <span className="flex items-center gap-2"><Stars value={r.rating} /><KindPill meta={meta} kind={r.kind} other={r.kind_other} /></span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-sm text-tertiary-700">{r.message}</p>
          <p className="mt-1 text-xs text-tertiary-500">{dateTime(r.created_at)}</p>
        </div>
      ))}
    </div>
  );
}

function AllFeedback({ meta }) {
  const { pushError, pushSuccess } = useAlerts();
  const [filters, setFilters] = useState({ about: '', kind: '' });
  const [data, setData] = useState(null);

  const load = useCallback(() => {
    const q = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    apiClient.get('/team-feedback', { params: q }).then(({ data: res }) => setData(res.data)).catch((err) => { setData({ summary: [], items: [] }); pushError(apiErrorMessage(err, 'Could not load the feedback'), 'Something went wrong'); });
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  async function remove(item) {
    if (!(await confirmAction(`Delete the feedback from ${item.from} about ${item.about}? It is removed for everyone.`))) return;
    try {
      await apiClient.delete(`/team-feedback/${item.id}`);
      pushSuccess('Deleted.', 'Deleted');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not delete'), 'Could not delete');
    }
  }

  const people = useMemo(() => {
    const seen = new Map();
    for (const s of data?.summary || []) seen.set(s.id, s.name);
    if (filters.about && !seen.has(filters.about)) seen.set(filters.about, 'Selected person');
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [data, filters.about]);

  return (
    <div className="space-y-3" data-testid="all-team-feedback">
      <div className="flex flex-wrap items-center gap-2">
        {meta.kinds.map((k) => (
          <button key={k.id} type="button" onClick={() => setFilters((p) => ({ ...p, kind: p.kind === k.id ? '' : k.id }))} className={`rounded-full border px-3 py-1 text-xs ${filters.kind === k.id ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-tertiary-200 text-tertiary-700'}`}>{k.label}</button>
        ))}
        {filters.about && <button type="button" className="rounded-full border border-primary-500 bg-primary-50 px-3 py-1 text-xs text-primary-700" onClick={() => setFilters((p) => ({ ...p, about: '' }))}>Showing one person - clear</button>}
      </div>
      {!data ? <Skeleton className="h-40" /> : data.items.length === 0 ? (
        <EmptyState icon={Eye} title="No feedback here" description="Nothing matches this filter yet." />
      ) : (
        <>
          {!filters.about && (
            <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
              <table className="w-full text-sm" data-testid="team-feedback-summary">
                <thead className="bg-tertiary-50 text-left text-xs text-tertiary-600"><tr><th className="px-3 py-2">Colleague</th><th className="px-3 py-2">Feedback</th><th className="px-3 py-2">Appreciation</th><th className="px-3 py-2">Improvement</th><th className="px-3 py-2">Concern</th><th className="px-3 py-2">Other</th><th className="px-3 py-2">Avg rating</th><th className="px-3 py-2">Latest</th></tr></thead>
                <tbody>
                  {data.summary.map((s) => (
                    <tr key={s.id} className="border-t border-tertiary-100">
                      <td className="px-3 py-2"><button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setFilters((p) => ({ ...p, about: s.id }))}>{s.name}</button></td>
                      <td className="px-3 py-2">{s.total}</td><td className="px-3 py-2">{s.appreciation}</td><td className="px-3 py-2">{s.improvement}</td>
                      <td className={`px-3 py-2 ${s.concern ? 'font-medium text-danger-700' : ''}`}>{s.concern}</td>
                      <td className="px-3 py-2">{s.other}</td>
                      <td className="px-3 py-2">{s.avg_rating ?? '—'}</td><td className="px-3 py-2 text-xs text-tertiary-500">{dateTime(s.last_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {filters.about && people.length > 0 && <p className="text-sm text-tertiary-600">Feedback about <strong>{people.find((p) => p.value === filters.about)?.label}</strong></p>}
          {data.items.map((it) => (
            <div key={it.id} className="rounded-2xl border border-tertiary-100 bg-white p-3" data-testid="team-feedback-item">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-tertiary-900">{it.from} <span className="font-normal text-tertiary-500">about</span> {it.about}</span>
                <span className="flex items-center gap-2"><Stars value={it.rating} /><KindPill meta={meta} kind={it.kind} other={it.kind_other} />
                  {meta.can_manage && <button type="button" aria-label="Delete feedback" className="text-tertiary-400 hover:text-danger-600" onClick={() => remove(it)}><Trash2 className="h-4 w-4" /></button>}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-tertiary-800">{it.message}</p>
              <p className="mt-1 text-xs text-tertiary-500">{dateTime(it.created_at)}</p>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Viewers({ onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get('/team-feedback/viewers').then(({ data: res }) => { setData(res.data); setPicked(new Set(res.data.members.map((m) => m.org_membership_id))); }).catch((err) => pushError(apiErrorMessage(err, 'Could not load the list'), 'Something went wrong'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const people = useMemo(() => (data?.people || []).filter((p) => !query.trim() || p.name.toLowerCase().includes(query.trim().toLowerCase())), [data, query]);
  const toggle = (id) => setPicked((p) => { const next = new Set(p); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  async function save() {
    setBusy(true);
    try {
      await apiClient.put('/team-feedback/viewers', { membership_ids: [...picked] });
      pushSuccess('The list is updated.', 'Saved');
      onChanged();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the list'), 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Skeleton className="h-40" />;
  return (
    <div className="max-w-2xl space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="team-feedback-viewers">
      <p className="text-sm text-tertiary-600">Pick the people who can read the feedback. Admins who manage Team Feedback can always read it. Everyone else only sees what they gave themselves.</p>
      <input className={FIELD_INPUT} placeholder="Search a person" aria-label="Search a person" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {people.map((p) => (
          <label key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-tertiary-50">
            <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /> {p.name}
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <span className="text-xs text-tertiary-500">{picked.size} can read it</span>
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
