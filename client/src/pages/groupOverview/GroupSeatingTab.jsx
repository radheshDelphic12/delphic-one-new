import { useCallback, useEffect, useMemo, useState } from 'react';
import { Armchair, DoorClosed, Plus, Trash2, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Modal from '../../components/ui/Modal.jsx';
import HiringPlanTable from '../people/HiringPlanTable.jsx';

const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';

function Stat({ label, value, hint, tone = '' }) {
  return (
    <div className={`rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card ${tone}`}>
      <p className="text-xs text-tertiary-500">{label}</p>
      <p className="font-heading text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-tertiary-500">{hint}</p>}
    </div>
  );
}

/**
 * Group Dashboard > Seating: one seating plan for every office of every company of the group. An office belongs to one company, but
 * anybody from any group company can be given a desk there (a shared office), and every seat shows whose company the people are from.
 * A desk seats one person, a cabin up to its capacity (cabins are added in People > Seating of the office's company).
 * The desks are the same as People > Seating of the office's company.
 */
export default function GroupSeatingTab() {
  const { pushError, pushSuccess } = useAlerts();
  const [locationId, setLocationId] = useSavedState('groupSeating.location', '');
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [add, setAdd] = useState({ prefix: 'D-', count: 10, start: 1, zone: '' });
  const [seatFor, setSeatFor] = useState(null);
  const [find, setFind] = useState('');
  const [company, setCompany] = useState(''); // narrows who can be seated to one company
  const load = useCallback(() => apiClient.get('/group-seating', { params: locationId ? { location_id: locationId } : {} })
    .then(({ data: res }) => setData(res.data))
    .catch((err) => { setData({ locations: [], seats: [], unseated: [], candidates: [], summary: null }); pushError(apiErrorMessage(err, 'Could not load the seating'), 'Something went wrong'); }), [locationId, pushError]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn, msg) => { try { await fn(); if (msg) pushSuccess(msg); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); } };
  const zones = useMemo(() => {
    const m = new Map();
    for (const s of data?.seats || []) { const z = s.zone || (s.kind === 'cabin' ? 'Cabins' : 'Desks'); m.set(z, [...(m.get(z) || []), s]); }
    return [...m.entries()];
  }, [data]);
  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  if (!data.location) return <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">No office yet. Add one in the Offices tab.</p>;
  const s = data.summary;
  const needle = find.trim().toLowerCase();
  const hereIds = new Set([...data.unseated, ...(data.joining || [])].map((p) => p.id));
  // the people of this office first, then everyone else of the group without a desk
  const candidates = [...data.unseated, ...(data.joining || []), ...data.candidates.filter((p) => !hereIds.has(p.id))]
    .filter((p) => (!company || p.org_id === company) && (!needle || `${p.name} ${p.company || ''} ${p.designation || ''}`.toLowerCase().includes(needle)));
  const unseat = (seat, p) => run(() => apiClient.delete(`/group-seating/seats/${seat.id}/people/${p.id}`), `${p.name} moved out of ${seat.label}`);
  return (
    <div className="space-y-4" data-testid="group-seating">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="text-xs font-medium text-tertiary-600">Office
          <select value={data.location.id} onChange={(e) => setLocationId(e.target.value)} className="mt-1 block rounded-xl border px-3 py-2 text-sm" data-testid="group-seating-office">
            {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.city ? `, ${l.city}` : ''}{l.company ? ` (${l.company})` : ''}</option>)}
          </select>
        </label>
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setAdding(true)} data-testid="group-seating-add"><Plus className="h-4 w-4" />Add desks</button>
      </div>
      <p className="text-xs text-tertiary-500">Shared offices: seat anybody from any company of the group. The office belongs to {data.location.company || 'its company'}; its desks also show under that company&apos;s People &gt; Seating.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="group-seating-summary">
        <Stat label="Desks & cabins" value={s.seats} hint={!s.seats ? 'none added yet' : `${s.places} place${s.places === 1 ? '' : 's'}: ${s.occupied} taken · ${s.free} free`} />
        <Stat label="Taken, by company" value={s.by_company.length} hint={s.by_company.map((c) => `${c.company} ${c.count}`).join(' · ') || 'nobody seated yet'} />
        <Stat label="In the office today" value={s.in_office_today} hint="of the people seated here" />
        <Stat label="Room for hiring" value={s.room_for_hiring} hint={s.room_for_hiring < 0 ? `${-s.room_for_hiring} more places needed for the office's people without a seat and those joining` : `free places after seating the ${s.unseated} without a seat and ${s.joining_soon} joining`} tone={s.room_for_hiring < 0 ? 'border-danger-200 bg-danger-50/30' : ''} />
      </div>

      {data.seats.length === 0 ? <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">No desks for this office yet. Add desks to start the seating map.</p> : zones.map(([zone, seats]) => (
        <section key={zone} className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">{zone} · {seats.reduce((t, x) => t + (x.active ? x.free : 0), 0)} free of {seats.reduce((t, x) => t + (x.active ? x.capacity : 0), 0)}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {seats.map((seat) => (
              <div key={seat.id} data-testid="group-seat" className={`relative rounded-xl border p-2 text-xs ${seat.kind === 'cabin' ? 'ring-1 ring-inset ring-amber-200 ' : ''}${!seat.active ? 'border-dashed border-tertiary-200 bg-tertiary-50 text-tertiary-400' : seat.people.length ? (seat.people.some((p) => p.in_office_today) ? 'border-success-200 bg-success-50' : 'border-primary-100 bg-primary-50/50') : 'border-tertiary-200 bg-white'}`}>
                <div className="flex items-center justify-between gap-1"><span className="inline-flex min-w-0 items-center gap-1 font-semibold text-tertiary-800">{seat.kind === 'cabin' ? <DoorClosed className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Cabin" /> : <Armchair className="h-3.5 w-3.5 shrink-0" />}<span className="truncate">{seat.label}</span></span>
                  <span className="flex shrink-0 items-center gap-1">
                    {seat.kind === 'cabin' && <span className="rounded-full bg-white/80 px-1.5 text-[11px] font-semibold tabular-nums text-tertiary-600" title={`${seat.people.length + seat.others} of ${seat.capacity} places taken`}>{seat.people.length + seat.others} / {seat.capacity}</span>}
                    {!seat.people.length && !seat.others && <button type="button" aria-label={`Delete ${seat.label}`} className="text-tertiary-300 hover:text-danger-600" onClick={async () => { if (await confirmAction(`Delete ${seat.kind === 'cabin' ? 'cabin' : 'desk'} ${seat.label}?`)) run(() => apiClient.delete(`/group-seating/seats/${seat.id}`), seat.kind === 'cabin' ? 'Cabin deleted' : 'Desk deleted'); }}><Trash2 className="h-3 w-3" /></button>}
                  </span>
                </div>
                {seat.kind !== 'cabin' && seat.people[0] ? (
                  <div className="mt-1">
                    <p className="truncate font-medium text-tertiary-900" title={seat.people[0].name}>{seat.people[0].name}</p>
                    <p className="truncate text-[11px] text-primary-800" title={seat.people[0].company || ''}>{seat.people[0].company}</p>
                    <p className="truncate text-[11px] text-tertiary-500">{seat.people[0].designation || seat.people[0].department || ''}</p>
                    <p className={`text-[11px] ${seat.people[0].in_office_today ? 'text-success-700' : 'text-tertiary-500'}`}>{seat.people[0].in_office_today ? 'In today' : seat.people[0].today ? seat.people[0].today.replace('_', ' ') : 'Not in yet'}</p>
                    <button type="button" className="mt-1 text-[11px] text-primary-700 hover:underline" onClick={() => run(() => apiClient.put(`/group-seating/seats/${seat.id}/person`, { org_membership_id: null }), 'Desk freed')}>Free desk</button>
                  </div>
                ) : seat.kind === 'cabin' && seat.people.length > 0 ? (
                  <ul className="mt-1 space-y-1">
                    {seat.people.map((p) => (
                      <li key={p.id} className="flex items-start gap-1">
                        <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${p.in_office_today ? 'bg-success-500' : 'bg-tertiary-300'}`} title={p.in_office_today ? 'In today' : 'Not in yet'} />
                        <span className="min-w-0 flex-1"><span className="block truncate font-medium text-tertiary-900" title={p.name}>{p.name}</span><span className="block truncate text-[11px] text-primary-800">{p.company}</span></span>
                        <button type="button" aria-label={`Move ${p.name} out of ${seat.label}`} className="shrink-0 text-tertiary-300 hover:text-danger-600" onClick={() => unseat(seat, p)}><X className="h-3 w-3" /></button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {seat.free > 0 && seat.active && <button type="button" className="mt-1.5 text-[11px] font-medium text-primary-700 hover:underline" onClick={() => { setSeatFor(seat); setFind(''); setCompany(''); }} data-testid="group-seat-assign">{seat.people.length ? 'Add someone' : 'Seat someone'}</button>}
                {!seat.active && <p className="mt-1 text-[11px] text-tertiary-400">Switched off</p>}
              </div>
            ))}
          </div>
        </section>
      ))}

      {data.unseated.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
          <h3 className="text-sm font-semibold text-tertiary-900">People of this office without a seat ({data.unseated.length})</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">{data.unseated.map((p) => <span key={p.id} className="rounded-full bg-white px-2.5 py-0.5 text-xs text-tertiary-800 shadow-sm">{p.name} · {p.company}{p.in_office_today ? ' · in today' : ''}</span>)}</div>
        </section>
      )}

      <HiringPlanTable plan={data.hiring_plan} office={data.location.name} />

      <Modal open={adding} title={`Add desks to ${data.location.name}`} onClose={() => setAdding(false)} footer={<><button type="button" className="btn-secondary" onClick={() => setAdding(false)}>Cancel</button><button type="button" className="btn-primary" onClick={() => run(() => apiClient.post('/group-seating/seats', { location_id: data.location.id, prefix: add.prefix, count: Number(add.count), start: Number(add.start), zone: add.zone || null }), 'Desks added').then(() => setAdding(false))} data-testid="group-seating-add-save">Add</button></>}>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-medium text-tertiary-600">Desk number prefix<input className={inputCls} value={add.prefix} onChange={(e) => setAdd((a) => ({ ...a, prefix: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">How many<input type="number" min="1" max="500" className={inputCls} value={add.count} onChange={(e) => setAdd((a) => ({ ...a, count: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">Start at<input type="number" min="1" className={inputCls} value={add.start} onChange={(e) => setAdd((a) => ({ ...a, start: e.target.value }))} /></label>
          <label className="text-xs font-medium text-tertiary-600">Floor / zone (optional)<input className={inputCls} value={add.zone} onChange={(e) => setAdd((a) => ({ ...a, zone: e.target.value }))} placeholder="e.g. Floor 2" /></label>
        </div>
        <p className="mt-2 text-xs text-tertiary-500">Adds {add.prefix}{add.start} to {add.prefix}{Number(add.start) + Number(add.count || 1) - 1}. Desk numbers already in use are skipped.</p>
      </Modal>

      <Modal open={Boolean(seatFor)} title={seatFor ? (seatFor.kind === 'cabin' ? `Add someone to ${seatFor.label} (${seatFor.people.length + seatFor.others} of ${seatFor.capacity} places taken)` : `Who sits at ${seatFor.label}?`) : ''} onClose={() => setSeatFor(null)}>
        <div className="grid grid-cols-2 gap-2">
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a person" className={inputCls} />
          <select value={company} onChange={(e) => setCompany(e.target.value)} className={inputCls} aria-label="Company" data-testid="group-seat-company">
            <option value="">Every company</option>
            {(data.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <ul className="mt-2 max-h-72 divide-y divide-tertiary-100 overflow-y-auto">
          {candidates.length === 0 && <li className="py-2 text-xs text-tertiary-500">Nobody without a seat matches.</li>}
          {candidates.slice(0, 200).map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-sm hover:bg-primary-50" data-testid="group-seat-candidate" onClick={() => run(() => apiClient.put(`/group-seating/seats/${seatFor.id}/person`, { org_membership_id: p.id }), `${p.name} seated ${seatFor.kind === 'cabin' ? 'in' : 'at'} ${seatFor.label}`).then(() => setSeatFor(null))}>
                <span>{p.name}{hereIds.has(p.id) && <span className="ml-1.5 rounded-full bg-primary-50 px-1.5 text-[11px] text-primary-700">this office</span>}</span>
                <span className="text-xs text-tertiary-500">{[p.company, p.status === 'pending_onboarding' ? 'joining' : p.designation].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
