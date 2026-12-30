import { useState } from 'react';
import { Check, Plus, Target, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';

// The milestones of one company on Our Group, drawn as a timeline in date order: what has been achieved and what is projected, with a
// marker for today. Those who manage the company open a point to change or delete it.

const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';
const show = (v) => new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
// today in the viewer's own time zone, as YYYY-MM-DD
const today = () => new Date().toLocaleDateString('en-CA');

const daysFrom = (start, days) => {
  const d = new Date(`${start}T00:00:00`);
  d.setDate(d.getDate() + days - 1);
  return d.toLocaleDateString('en-CA');
};

function Form({ name, postUrl, milestone, onClose, onSaved, onRemove }) {
  const [form, setForm] = useState({
    title: milestone?.title || '', projected_date: milestone?.projected_date || '', achieved_date: milestone?.achieved_date || '', note: milestone?.note || '',
  });
  const [announce, setAnnounce] = useState({
    on: Boolean(milestone?.announce_from), mode: milestone?.announce_from ? 'dates' : 'days', days: 7,
    from: milestone?.announce_from || today(), until: milestone?.announce_until || today(),
  });
  const setA = (k) => (e) => setAnnounce((a) => ({ ...a, [k]: e.target.value }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.projected_date && !form.achieved_date) return setError('Give a projected date or an achieved date.');
    let shown = { announce_from: null, announce_until: null };
    if (announce.on && announce.mode === 'days') {
      const n = Number(announce.days);
      if (!Number.isInteger(n) || n < 1 || n > 365) return setError('Announce for 1 to 365 days.');
      shown = { announce_from: today(), announce_until: daysFrom(today(), n) };
    } else if (announce.on) {
      if (!announce.from || !announce.until || announce.until < announce.from) return setError('Choose the first and last day to announce, in order.');
      shown = { announce_from: announce.from, announce_until: announce.until };
    }
    setBusy(true);
    try {
      if (milestone) await apiClient.patch(`/our-group/milestones/${milestone.id}`, { ...form, ...shown });
      else await apiClient.post(postUrl, { ...form, ...shown });
      await onSaved();
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
    return undefined;
  };

  return (
    <Modal open title={`${milestone ? 'Edit' : 'Add'} milestone: ${name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-xs font-medium text-tertiary-600">
          Milestone
          <input required maxLength={200} value={form.title} onChange={set('title')} className={input} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-tertiary-600">
            Projected date
            <input type="date" value={form.projected_date} onChange={set('projected_date')} className={input} />
          </label>
          <label className="block text-xs font-medium text-tertiary-600">
            Achieved on
            <input type="date" max={today()} value={form.achieved_date} onChange={set('achieved_date')} className={input} />
          </label>
        </div>
        <p className="text-xs text-tertiary-500">Leave “Achieved on” empty while the milestone is still projected.</p>
        <label className="block text-xs font-medium text-tertiary-600">
          Note (optional)
          <textarea rows={2} maxLength={1000} value={form.note} onChange={set('note')} className={input} />
        </label>
        <div className="space-y-2 rounded-xl border border-tertiary-100 p-3">
          <label className="flex items-center gap-2 text-sm font-medium text-tertiary-900">
            <input type="checkbox" checked={announce.on} onChange={(e) => setAnnounce((a) => ({ ...a, on: e.target.checked }))} />
            Announce to all employees
          </label>
          {announce.on && (
            <>
              <div className="flex flex-wrap gap-4 text-sm text-tertiary-700">
                <label className="flex items-center gap-1.5"><input type="radio" name="announce-mode" checked={announce.mode === 'days'} onChange={() => setAnnounce((a) => ({ ...a, mode: 'days' }))} />For a number of days</label>
                <label className="flex items-center gap-1.5"><input type="radio" name="announce-mode" checked={announce.mode === 'dates'} onChange={() => setAnnounce((a) => ({ ...a, mode: 'dates' }))} />On specific dates</label>
              </div>
              {announce.mode === 'days' ? (
                <label className="block text-xs font-medium text-tertiary-600">
                  Days, starting today
                  <input type="number" min={1} max={365} value={announce.days} onChange={setA('days')} className={input} />
                </label>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-tertiary-600">From<input type="date" value={announce.from} onChange={setA('from')} className={input} /></label>
                  <label className="block text-xs font-medium text-tertiary-600">To (same day for one date)<input type="date" min={announce.from} value={announce.until} onChange={setA('until')} className={input} /></label>
                </div>
              )}
            </>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          {milestone && (
            <button type="button" className="btn-ghost mr-auto text-red-600" onClick={() => onRemove(milestone)}><Trash2 className="mr-1 inline h-4 w-4" aria-hidden="true" />Delete</button>
          )}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

const LOOK = {
  achieved: { label: 'Achieved', dot: 'bg-emerald-600 text-white ring-emerald-100', date: 'text-emerald-600' },
  projected: { label: 'Projected', dot: 'border-2 border-primary-600 bg-white text-primary-600 ring-primary-100', date: 'text-primary-600' },
  overdue: { label: 'Overdue', dot: 'border-2 border-amber-500 bg-white text-amber-600 ring-amber-100', date: 'text-amber-600' },
};
const stateOf = (m) => (m.achieved_date ? 'achieved' : m.projected_date < today() ? 'overdue' : 'projected');
const dayOf = (m) => m.achieved_date || m.projected_date;

function Point({ milestone: m, onEdit }) {
  const state = stateOf(m);
  const look = LOOK[state];
  const Icon = state === 'achieved' ? Check : Target;
  const body = (
    <>
      <span className={`block text-xs font-semibold ${look.date}`}>{show(dayOf(m))}</span>
      <span className={`relative z-10 mx-auto my-1.5 flex h-6 w-6 items-center justify-center rounded-full ring-4 ${look.dot}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>
      <span className="block break-words text-sm font-medium leading-snug text-tertiary-900">{m.title}</span>
      <span className="block text-xs text-tertiary-500">{look.label}</span>
      {m.achieved_date && m.projected_date && <span className="block text-xs text-tertiary-500">Projected {show(m.projected_date)}</span>}
      {m.announce_until >= today() && <span className="block text-xs font-medium text-primary-700">Announced till {show(m.announce_until)}</span>}
      {m.note && <span className="mt-0.5 line-clamp-2 block break-words text-xs text-tertiary-500">{m.note}</span>}
    </>
  );
  const box = 'block w-full rounded-xl px-1.5 py-1 text-center';
  return onEdit
    ? <button type="button" className={`${box} hover:bg-canvas-muted`} title={m.note || 'Edit milestone'} aria-label={`Edit milestone ${m.title}`} onClick={() => onEdit(m)}>{body}</button>
    : <div className={box} title={m.note || undefined}>{body}</div>;
}

// The line is drawn in pieces, one per point: solid up to what is achieved, dashed for what is still to come.
const line = (state) => `absolute top-[2.4rem] border-t-2 ${state === 'achieved' ? 'border-emerald-600' : 'border-dashed border-tertiary-300'}`;

function Timeline({ items, onEdit }) {
  const ordered = [...items].sort((a, b) => dayOf(a).localeCompare(dayOf(b)));
  // "Today" sits before the first point that is dated after today
  const now = ordered.findIndex((m) => dayOf(m) > today());
  const todayAt = now === -1 ? ordered.length : now;
  const marker = (
    <li key="today" className="flex w-12 shrink-0 flex-col items-center" aria-label="Today">
      <span className="text-[0.65rem] font-semibold uppercase tracking-wide text-tertiary-500">Today</span>
      <span className="mt-1 w-0.5 flex-1 rounded bg-tertiary-300" aria-hidden="true" />
    </li>
  );
  const points = ordered.map((m, i) => (
    <li key={m.id} className="relative min-w-[8rem] flex-1">
      {i > 0 && <span className={`${line(stateOf(m))} left-0 right-1/2`} aria-hidden="true" />}
      {i < ordered.length - 1 && <span className={`${line(stateOf(ordered[i + 1]))} left-1/2 right-0`} aria-hidden="true" />}
      <Point milestone={m} onEdit={onEdit} />
    </li>
  ));
  points.splice(todayAt, 0, marker);
  return <ol className="flex overflow-x-auto pb-1">{points}</ol>;
}

// `company` = null for the milestones of the whole group.
export default function Milestones({ company, name, items, canManage, onSaved }) {
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const all = items || [];
  const postUrl = company ? `/our-group/companies/${company.id}/milestones` : '/our-group/milestones';
  if (!all.length && !canManage) return null;

  const remove = async (m) => {
    if (!(await confirmAction(`Delete the milestone "${m.title}"?`))) return;
    try {
      await apiClient.delete(`/our-group/milestones/${m.id}`);
      setEditing(null);
      await onSaved();
    } catch (err) {
      setEditing(null);
      setError(message(err));
    }
  };
  const achieved = all.filter((m) => m.achieved_date).length;

  return (
    <section aria-label={`Milestones of ${name}`} className="space-y-3 rounded-xl border border-tertiary-100 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-tertiary-900">
          Milestones{all.length > 0 && <span className="ml-2 text-xs font-normal text-tertiary-500">{achieved} achieved, {all.length - achieved} projected</span>}
        </h3>
        {canManage && (
          <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => setEditing({})}><Plus className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Add</button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {all.length ? <Timeline items={all} onEdit={canManage ? (milestone) => setEditing({ milestone }) : null} /> : <p className="text-sm text-tertiary-500">No milestones yet.</p>}
      {editing && <Form name={name} postUrl={postUrl} milestone={editing.milestone} onClose={() => setEditing(null)} onSaved={onSaved} onRemove={remove} />}
    </section>
  );
}
