import { useCallback, useEffect, useMemo, useState } from 'react';
import { Armchair, DoorClosed, Pencil, Plus, Trash2, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { adminFor } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Modal from '../../components/ui/Modal.jsx';
import HiringPlanTable from './HiringPlanTable.jsx';

const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';

function Stat({ label, value, hint, tone = '' }) {
  return (
    <div className={`rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card ${tone}`}>
      <p className="text-xs text-tertiary-500">{label}</p>
      <p className="font-heading text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-tertiary-500">{hint}</p>}
    </div>
  );
}

/**
 * People > Seating: the desks and cabins of an office, who sits where, who is in the office today, and the room left for hiring (free places against
 * the people still without a seat, the people joining soon and the open positions of the teams). A desk seats one person, a cabin up to its capacity.
 */
export default function SeatingPage() {
  const { user } = useAuth();
  const canEdit = adminFor(user, 'hr_settings.update');
  const { pushError, pushSuccess } = useAlerts();
  const [locationId, setLocationId] = useSavedState('seating.location', '');
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [add, setAdd] = useState({ prefix: 'D-', count: 10, start: 1, zone: '', kind: 'desk', capacity: 1 });
  const [seatFor, setSeatFor] = useState(null); // the desk or cabin being assigned
  const [editing, setEditing] = useState(null); // the seat being changed: { id, label, zone, kind, capacity, active, taken }
  const [show, setShow] = useState('all'); // all | desk | cabin
  const [find, setFind] = useState('');
  const load = useCallback(() => apiClient.get('/seating', { params: locationId ? { location_id: locationId } : {} }).then(({ data: res }) => setData(res.data)).catch((err) => { setData({ locations: [], seats: [], unseated: [], summary: null }); pushError(apiErrorMessage(err, 'Could not load the seating'), 'Something went wrong'); }), [locationId, pushError]);
  useEffect(() => { load(); }, [load]);
  // true when it worked: a dialog closes only then, so a refused save keeps what was typed
  const run = async (fn, msg) => { try { await fn(); if (msg) pushSuccess(msg); load(); return true; } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); return false; } };
  const zones = useMemo(() => {
    const m = new Map();
    for (const s of (data?.seats || []).filter((x) => show === 'all' || (x.kind || 'desk') === show)) {
      const zone = s.zone || (s.kind === 'cabin' ? 'Cabins' : 'Desks');
      m.set(zone, [...(m.get(zone) || []), s]);
    }
    return [...m.entries()];
  }, [data, show]);
  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  if (!data.location) return <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">Add an office first (HR Settings &gt; Offices).</p>;
  const s = data.summary;
  const match = (p) => !find.trim() || p.name.toLowerCase().includes(find.trim().toLowerCase());
  const candidates = [...data.unseated, ...(data.joining || [])].filter(match);
  // people already seated here can be moved to this seat (they leave their old one)
  const movable = data.seats.filter((x) => x.id !== seatFor?.id).flatMap((x) => x.people.filter((p) => !p.other_company && match(p)).map((p) => ({ ...p, from: x.label })));
  const taken = (seat) => seat.people.length + seat.others;
  const unseat = (seat, p) => run(() => apiClient.delete(`/seating/seats/${seat.id}/people/${p.id}`), `${p.name} moved out of ${seat.label}`);
  const hasCabins = data.seats.some((x) => x.kind === 'cabin');
  return (
    <div className="space-y-4" data-testid="seating">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="text-xs font-medium text-tertiary-600">Office
          <select value={data.location.id} onChange={(e) => setLocationId(e.target.value)} className="mt-1 block rounded-xl border px-3 py-2 text-sm" data-testid="seating-office">{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.city ? `, ${l.city}` : ''}</option>)}</select>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {hasCabins && (
            <div className="inline-flex rounded-xl border border-tertiary-200 bg-white p-0.5 text-xs" role="group" aria-label="Show">
              {[['all', 'All'], ['desk', 'Desks'], ['cabin', 'Cabins']].map(([k, l]) => <button key={k} type="button" aria-pressed={show === k} className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors ${show === k ? 'bg-primary-600 text-white' : 'text-tertiary-600 hover:bg-tertiary-50'}`} onClick={() => setShow(k)}>{l}</button>)}
            </div>
          )}
          {canEdit && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setAdding(true)} data-testid="seating-add"><Plus className="h-4 w-4" />Add desks / cabins</button>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="seating-summary">
        <Stat label="Desks & cabins" value={s.seats} hint={!s.seats ? 'none added yet' : `${s.places} place${s.places === 1 ? '' : 's'}: ${s.occupied} taken · ${s.free} free${s.cabins ? ` · ${s.cabins} cabin${s.cabins === 1 ? '' : 's'} (${s.cabins_free} with room)` : ''}`} />
        <Stat label="People at this office" value={s.people} hint={`${s.unseated} without a seat`} tone={s.unseated ? 'border-amber-200 bg-amber-50/40' : ''} />
        <Stat label="In the office today" value={s.in_office_today} hint="checked in today" />
        <Stat label="Joining soon / open positions" value={`${s.joining_soon} / ${s.open_positions}`} hint="people not started yet / positions open at this office" />
        <Stat label="Room for hiring" value={s.room_for_hiring} hint={s.room_for_hiring < 0 ? `${-s.room_for_hiring} more places needed for those already planned` : s.room_for_hiring < s.open_positions ? `free places after seating everyone; ${s.open_positions - Math.max(s.room_for_hiring, 0)} short of the open positions` : 'free places after seating everyone'} tone={s.room_for_hiring < 0 ? 'border-danger-200 bg-danger-50/30' : ''} />
      </div>

      {zones.length === 0 ? <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">{data.seats.length ? 'Nothing to show for this filter.' : 'No desks for this office yet.'}{canEdit && !data.seats.length ? ' Add desks to start the seating map.' : ''}</p> : zones.map(([zone, seats]) => (
        <section key={zone} className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">{zone} · {seats.reduce((t, x) => t + (x.active ? x.free : 0), 0)} free of {seats.reduce((t, x) => t + (x.active ? x.capacity : 0), 0)}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {seats.map((seat) => (
              <div key={seat.id} data-testid="seat" className={`relative rounded-xl border p-2 text-xs transition-shadow hover:shadow-md ${seat.kind === 'cabin' ? 'ring-1 ring-inset ring-amber-200 ' : ''}${!seat.active ? 'border-dashed border-tertiary-200 bg-tertiary-50 text-tertiary-400' : seat.people.length ? (seat.people.some((p) => p.in_office_today) ? 'border-success-200 bg-success-50' : 'border-primary-100 bg-primary-50/50') : 'border-tertiary-200 bg-white'}`}>
                <div className="flex items-center justify-between gap-1"><span className="inline-flex min-w-0 items-center gap-1 font-semibold text-tertiary-800">{seat.kind === 'cabin' ? <DoorClosed className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Cabin" /> : <Armchair className="h-3.5 w-3.5 shrink-0" />}<span className="truncate">{seat.label}</span></span>
                  <span className="flex shrink-0 items-center gap-1">
                  {seat.kind === 'cabin' && <span className="rounded-full bg-white/80 px-1.5 text-[10px] font-semibold tabular-nums text-tertiary-600" title={`${taken(seat)} of ${seat.capacity} places taken`} data-testid="seat-count">{taken(seat)} / {seat.capacity}</span>}
                  {canEdit && <button type="button" aria-label={`Change ${seat.label}`} className="text-tertiary-300 hover:text-primary-700" onClick={() => setEditing({ id: seat.id, label: seat.label, zone: seat.zone || '', kind: seat.kind || 'desk', capacity: seat.capacity, active: seat.active, taken: taken(seat) })}><Pencil className="h-3 w-3" /></button>}
                  {canEdit && !taken(seat) && <button type="button" aria-label={`Delete ${seat.label}`} className="text-tertiary-300 hover:text-danger-600" onClick={async () => { if (await confirmAction(`Delete ${seat.kind === 'cabin' ? 'cabin' : 'desk'} ${seat.label}?`)) run(() => apiClient.delete(`/seating/seats/${seat.id}`), seat.kind === 'cabin' ? 'Cabin deleted' : 'Desk deleted'); }}><Trash2 className="h-3 w-3" /></button>}
                  </span>
                </div>
                {seat.kind !== 'cabin' && seat.people[0] ? (
                  <div className="mt-1">
                    <p className="truncate font-medium text-tertiary-900" title={seat.people[0].name}>{seat.people[0].name}</p>
                    <p className="truncate text-[10px] text-tertiary-500">{seat.people[0].designation || seat.people[0].department || ''}</p>
                    {seat.people[0].elsewhere && <p className="truncate text-[10px] font-medium text-amber-700" title={`Not of this office: ${seat.people[0].elsewhere}`}>From: {seat.people[0].elsewhere}</p>}
                    <p className={`text-[10px] ${seat.people[0].in_office_today ? 'text-success-700' : 'text-tertiary-500'}`}>{seat.people[0].in_office_today ? 'In today' : seat.people[0].today ? seat.people[0].today.replace('_', ' ') : 'Not in yet'}</p>
                    {canEdit && <button type="button" className="mt-1 text-[10px] text-primary-700 hover:underline" onClick={() => run(() => apiClient.put(`/seating/seats/${seat.id}/person`, { org_membership_id: null }), 'Desk freed')}>Free desk</button>}
                  </div>
                ) : seat.kind === 'cabin' && seat.people.length > 0 ? (
                  <ul className="mt-1 space-y-0.5" data-testid="cabin-people">
                    {seat.people.map((p) => (
                      <li key={p.id} className="flex items-center gap-1">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${p.in_office_today ? 'bg-success-500' : 'bg-tertiary-300'}`} title={p.in_office_today ? 'In today' : 'Not in yet'} />
                        <span className="min-w-0 flex-1 truncate font-medium text-tertiary-900" title={[p.name, p.designation, p.elsewhere ? `from ${p.elsewhere}` : null, p.in_office_today ? 'in today' : null].filter(Boolean).join(' · ')}>{p.name}{p.elsewhere && <span className="font-normal text-amber-700"> ({p.elsewhere})</span>}</span>
                        {canEdit && <button type="button" aria-label={`Move ${p.name} out of ${seat.label}`} className="shrink-0 text-tertiary-300 hover:text-danger-600" onClick={() => unseat(seat, p)}><X className="h-3 w-3" /></button>}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {seat.others > 0 && <p className="mt-1 text-[10px] text-tertiary-500">{seat.others === 1 ? 'Taken by someone from another office' : `${seat.others} people from another office`}</p>}
                {seat.free > 0 && (canEdit && seat.active
                  ? <button type="button" className="mt-1.5 text-[11px] font-medium text-primary-700 hover:underline" onClick={() => { setSeatFor(seat); setFind(''); }} data-testid="seat-assign">{seat.people.length || seat.others ? 'Add someone' : 'Seat someone'}</button>
                  : !seat.people.length && !seat.others && <p className="mt-1 text-[10px] text-tertiary-400">{seat.active ? 'Free' : 'Switched off'}</p>)}
                {!seat.active && seat.free === 0 && !taken(seat) && <p className="mt-1 text-[10px] text-tertiary-400">Switched off</p>}
              </div>
            ))}
          </div>
        </section>
      ))}

      {data.unseated.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
          <h3 className="text-sm font-semibold text-tertiary-900">Without a seat ({data.unseated.length})</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">{data.unseated.map((p) => <span key={p.id} className="rounded-full bg-white px-2.5 py-0.5 text-xs text-tertiary-800 shadow-sm">{p.name}{p.in_office_today ? ' · in today' : ''}</span>)}</div>
        </section>
      )}

      <HiringPlanTable plan={data.hiring_plan} office={data.location.name} />

      <Modal open={adding} title={`Add desks or cabins to ${data.location.name}`} onClose={() => setAdding(false)} footer={<><button type="button" className="btn-secondary" onClick={() => setAdding(false)}>Cancel</button><button type="button" className="btn-primary" onClick={() => run(() => apiClient.post('/seating/seats', { location_id: data.location.id, prefix: add.prefix, count: Number(add.count), start: Number(add.start), zone: add.zone || null, kind: add.kind, capacity: add.kind === 'cabin' ? Number(add.capacity) || 1 : undefined }), add.kind === 'cabin' ? 'Cabins added' : 'Desks added').then((done) => done && setAdding(false))} data-testid="seating-add-save">Add</button></>}>
        <div className="grid grid-cols-2 gap-2">
          <label className="col-span-2 text-xs font-medium text-tertiary-600">What to add
            <select className={inputCls} value={add.kind} onChange={(e) => { const kind = e.target.value; setAdd((a) => ({ ...a, kind, prefix: kind === 'cabin' ? 'Cabin ' : 'D-', count: kind === 'cabin' ? 1 : a.count, zone: kind === 'cabin' && !a.zone ? 'Cabins' : a.zone })); }} data-testid="seating-add-kind"><option value="desk">Desks (open seating)</option><option value="cabin">Cabins (a room for one or more people)</option></select>
          </label>
          {add.kind === 'cabin' && <label className="col-span-2 text-xs font-medium text-tertiary-600">People per cabin<input type="number" min="1" max="50" className={inputCls} value={add.capacity} onChange={(e) => setAdd((a) => ({ ...a, capacity: e.target.value }))} data-testid="seating-add-capacity" /></label>}
          <label className="text-xs font-medium text-tertiary-600">Number prefix<input className={inputCls} value={add.prefix} onChange={(e) => setAdd((a) => ({ ...a, prefix: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">How many<input type="number" min="1" max="500" className={inputCls} value={add.count} onChange={(e) => setAdd((a) => ({ ...a, count: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">Start at<input type="number" min="1" className={inputCls} value={add.start} onChange={(e) => setAdd((a) => ({ ...a, start: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">Floor / zone (optional)<input className={inputCls} value={add.zone} onChange={(e) => setAdd((a) => ({ ...a, zone: e.target.value }))} placeholder="e.g. Floor 2" /></label>
        </div>
        <p className="mt-2 text-xs text-tertiary-500">Adds {add.prefix}{add.start}{Number(add.count) > 1 ? ` to ${add.prefix}${Number(add.start) + Number(add.count || 1) - 1}` : ''}. Numbers already in use in this office are skipped.</p>
      </Modal>

      <Modal open={Boolean(seatFor)} title={seatFor ? (seatFor.kind === 'cabin' ? `Add someone to ${seatFor.label} (${taken(seatFor)} of ${seatFor.capacity} places taken)` : `Who sits at ${seatFor.label}?`) : ''} onClose={() => setSeatFor(null)}>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a person" className={inputCls} />
        <ul className="mt-2 max-h-72 divide-y divide-tertiary-100 overflow-y-auto">
          {candidates.length === 0 && <li className="py-2 text-xs text-tertiary-500">Everyone at this office has a seat.</li>}
          {candidates.map((p) => <li key={p.id}><button type="button" className="flex w-full items-center justify-between px-2 py-1.5 text-left text-sm hover:bg-primary-50" data-testid="seat-candidate" onClick={() => run(() => apiClient.put(`/seating/seats/${seatFor.id}/person`, { org_membership_id: p.id }), `${p.name} seated ${seatFor.kind === 'cabin' ? 'in' : 'at'} ${seatFor.label}`).then((done) => done && setSeatFor(null))}><span>{p.name}</span><span className="text-xs text-tertiary-500">{p.status === 'pending_onboarding' ? 'joining' : p.designation || ''}</span></button></li>)}
          {movable.length > 0 && <li className="bg-tertiary-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-tertiary-500">Move from another seat</li>}
          {movable.map((p) => <li key={p.id}><button type="button" className="flex w-full items-center justify-between px-2 py-1.5 text-left text-sm hover:bg-primary-50" data-testid="seat-move" onClick={() => run(() => apiClient.put(`/seating/seats/${seatFor.id}/person`, { org_membership_id: p.id }), `${p.name} moved from ${p.from} to ${seatFor.label}`).then((done) => done && setSeatFor(null))}><span>{p.name}</span><span className="text-xs text-tertiary-500">now at {p.from}</span></button></li>)}
        </ul>
      </Modal>

      <Modal open={Boolean(editing)} title={editing ? `Change ${editing.label}` : ''} onClose={() => setEditing(null)} footer={<><button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button><button type="button" className="btn-primary" disabled={!editing?.label.trim() || (editing.kind === 'cabin' ? !(Number(editing.capacity) >= Math.max(1, editing.taken)) : editing.taken > 1)} onClick={() => run(() => apiClient.patch(`/seating/seats/${editing.id}`, { label: editing.label.trim(), zone: editing.zone.trim() || null, kind: editing.kind, ...(editing.kind === 'cabin' ? { capacity: Number(editing.capacity) } : {}), active: editing.active }), 'Saved').then((done) => done && setEditing(null))} data-testid="seat-edit-save">Save</button></>}>
        {editing && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-medium text-tertiary-600">Number / name<input className={inputCls} value={editing.label} maxLength={30} onChange={(e) => setEditing((x) => ({ ...x, label: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600">Type<select className={inputCls} value={editing.kind} onChange={(e) => setEditing((x) => ({ ...x, kind: e.target.value }))}><option value="desk">Desk</option><option value="cabin">Cabin</option></select></label>
            {editing.kind === 'cabin' && <label className="col-span-2 text-xs font-medium text-tertiary-600">People in this cabin (most)<input type="number" min={Math.max(1, editing.taken)} max="50" className={inputCls} value={editing.capacity} onChange={(e) => setEditing((x) => ({ ...x, capacity: e.target.value }))} data-testid="seat-edit-capacity" />{editing.taken > 0 && <span className="mt-0.5 block font-normal text-tertiary-500">{editing.taken} sit{editing.taken === 1 ? 's' : ''} here now; it cannot go below that.</span>}</label>}
            {editing.kind === 'desk' && editing.taken > 1 && <p className="col-span-2 text-xs text-danger-600">{editing.taken} people sit here; a desk seats one. Move people out first.</p>}
            <label className="col-span-2 text-xs font-medium text-tertiary-600">Floor / zone (optional)<input className={inputCls} value={editing.zone} maxLength={60} onChange={(e) => setEditing((x) => ({ ...x, zone: e.target.value }))} /></label>
            <label className="col-span-2 flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" checked={editing.active} disabled={editing.taken && editing.active} onChange={(e) => setEditing((x) => ({ ...x, active: e.target.checked }))} />In use{editing.taken && editing.active ? <span className="text-xs text-tertiary-500">(someone sits here: free it first to switch it off)</span> : !editing.active ? <span className="text-xs text-tertiary-500">(switched off: tick to use it again)</span> : null}</label>
          </div>
        )}
      </Modal>
    </div>
  );
}
