import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, DoorOpen, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Modal from '../../components/ui/Modal.jsx';

const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const DAY_START = 8; // the timeline shows 08:00 to 21:00; bookings outside it are still listed under the room
const DAY_END = 21;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const shiftDay = (date, by) => { const d = new Date(`${date}T00:00`); d.setDate(d.getDate() + by); return ymd(d); };

// the next half hour from now, for a new booking on today
function nextSlot() {
  const d = new Date();
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d;
}

/**
 * People > Meeting rooms: the rooms of an office on a day timeline. Everyone books a free slot (click the empty part of a room's row,
 * or "Book a room") and cancels their own; HR settings (or an admin) add, change, switch off and delete rooms. The server refuses a slot
 * that overlaps another booking, so two people can never hold the same room at the same time.
 */
export default function MeetingRoomsPage() {
  const { pushError, pushSuccess } = useAlerts();
  const [locationId, setLocationId] = useSavedState('rooms.location', '');
  const [date, setDate] = useState(() => ymd(new Date()));
  const [data, setData] = useState(null);
  const [booking, setBooking] = useState(null); // the booking form: { room_id, date, start, end, title, attendees, note }
  const [roomForm, setRoomForm] = useState(null); // add / edit a room
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    const from = new Date(`${date}T00:00`);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    return apiClient.get('/meeting-rooms', { params: { ...(locationId ? { location_id: locationId } : {}), from: from.toISOString(), to: to.toISOString() } })
      .then(({ data: res }) => setData(res.data))
      .catch((err) => { setData({ locations: [], rooms: [], bookings: [], mine: [] }); pushError(apiErrorMessage(err, 'Could not load the meeting rooms'), 'Something went wrong'); });
  }, [date, locationId, pushError]);
  useEffect(() => { load(); }, [load]);

  const byRoom = useMemo(() => {
    const m = new Map();
    for (const b of data?.bookings || []) m.set(b.room_id, [...(m.get(b.room_id) || []), b]);
    return m;
  }, [data]);

  function openBooking(room, startAt) {
    const isToday = date === ymd(new Date());
    const start = startAt || (isToday ? nextSlot() : new Date(`${date}T10:00`));
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setBooking({ room_id: room?.id || data.rooms.find((r) => r.active)?.id || '', date: ymd(start), start: hm(start), end: hm(end), title: '', attendees: '', note: '' });
  }

  async function saveBooking() {
    const start = new Date(`${booking.date}T${booking.start}`);
    const end = new Date(`${booking.date}T${booking.end}`);
    if (!(end > start)) { pushError('The meeting must end after it starts', 'Check the time'); return; }
    setSaving(true);
    try {
      await apiClient.post('/meeting-rooms/bookings', { room_id: booking.room_id, title: booking.title.trim(), note: booking.note.trim() || null, attendees: booking.attendees ? Number(booking.attendees) : null, start_at: start.toISOString(), end_at: end.toISOString() });
      pushSuccess('Room booked');
      setBooking(null);
      if (booking.date !== date) setDate(booking.date); else load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not book the room'), 'Not booked');
    } finally {
      setSaving(false);
    }
  }

  async function cancelBooking(b) {
    if (!(await confirmAction(`Cancel "${b.title}" (${fmtTime(b.start_at)} - ${fmtTime(b.end_at)})?`))) return;
    try { await apiClient.post(`/meeting-rooms/bookings/${b.id}/cancel`); pushSuccess('Booking cancelled'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not cancel'), 'Not cancelled'); }
  }

  async function saveRoom() {
    const body = { name: roomForm.name.trim(), capacity: Number(roomForm.capacity) || 1, floor: roomForm.floor.trim() || null, amenities: roomForm.amenities.split(',').map((a) => a.trim()).filter(Boolean) };
    setSaving(true);
    try {
      if (roomForm.id) await apiClient.patch(`/meeting-rooms/rooms/${roomForm.id}`, { ...body, active: roomForm.active });
      else await apiClient.post('/meeting-rooms/rooms', { ...body, location_id: data.location.id });
      pushSuccess(roomForm.id ? 'Room saved' : 'Room added');
      setRoomForm(null);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the room'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }

  async function deleteRoom(room) {
    if (!(await confirmAction(`Delete the room "${room.name}"?`))) return;
    try { await apiClient.delete(`/meeting-rooms/rooms/${room.id}`); pushSuccess('Room deleted'); setRoomForm(null); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not delete the room'), 'Not deleted'); }
  }

  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  if (!data.location) return <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">Add an office first (HR Settings &gt; Offices).</p>;

  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i);
  const span = (DAY_END - DAY_START) * 60;
  const dayStart = new Date(`${date}T${pad(DAY_START)}:00`);
  const pos = (iso) => Math.min(Math.max((new Date(iso) - dayStart) / 60000, 0), span) / span * 100;
  const now = new Date();
  const nowPct = date === ymd(now) ? pos(now.toISOString()) : null;
  const activeRooms = data.rooms.filter((r) => r.active);

  return (
    <div className="space-y-4" data-testid="meeting-rooms">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-tertiary-600">Office
            <select value={data.location.id} onChange={(e) => setLocationId(e.target.value)} className="mt-1 block rounded-xl border border-tertiary-200 px-3 py-2 text-sm" data-testid="rooms-office">{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.city ? `, ${l.city}` : ''}</option>)}</select>
          </label>
          <div className="text-xs font-medium text-tertiary-600">Day
            <div className="mt-1 flex items-center gap-1">
              <button type="button" className="rounded-lg border border-tertiary-200 p-2 hover:bg-tertiary-50" aria-label="Previous day" onClick={() => setDate((d) => shiftDay(d, -1))}><ChevronLeft className="h-4 w-4" /></button>
              <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Day" data-testid="rooms-date" />
              <button type="button" className="rounded-lg border border-tertiary-200 p-2 hover:bg-tertiary-50" aria-label="Next day" onClick={() => setDate((d) => shiftDay(d, 1))}><ChevronRight className="h-4 w-4" /></button>
              {date !== ymd(new Date()) && <button type="button" className="ml-1 text-xs font-medium text-primary-700 hover:underline" onClick={() => setDate(ymd(new Date()))}>Today</button>}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          {data.can_manage && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => setRoomForm({ name: '', capacity: 4, floor: '', amenities: '', active: true })} data-testid="rooms-add"><Plus className="h-4 w-4" />Add room</button>}
          {activeRooms.length > 0 && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => openBooking(null)} data-testid="rooms-book"><CalendarClock className="h-4 w-4" />Book a room</button>}
        </div>
      </div>

      {data.rooms.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">No meeting rooms for this office yet.{data.can_manage ? ' Add the rooms people can book.' : ' HR adds the rooms people can book.'}</p>
      ) : (
        <section className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
          <div className="min-w-[720px]">
            <div className="grid grid-cols-[13rem_1fr] border-b border-tertiary-100 text-[11px] text-tertiary-400">
              <div className="px-3 py-2 font-semibold uppercase tracking-wide text-tertiary-500">{fmtDay(`${date}T12:00`)}</div>
              <div className="relative h-8">{hours.map((h, i) => <span key={h} className="absolute top-2 -translate-x-1/2" style={{ left: `${(i / hours.length) * 100}%` }}>{i === 0 ? '' : `${pad(h)}:00`}</span>)}</div>
            </div>
            {data.rooms.map((room) => {
              const list = byRoom.get(room.id) || [];
              return (
                <div key={room.id} className={`grid grid-cols-[13rem_1fr] border-b border-tertiary-50 last:border-b-0 ${room.active ? '' : 'opacity-60'}`} data-testid="room-row">
                  <div className="flex items-start justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-tertiary-900"><DoorOpen className="h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />{room.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-tertiary-500"><span className="inline-flex items-center gap-0.5"><Users className="h-3 w-3" aria-hidden="true" />{room.capacity}</span>{room.floor && <span>Floor {room.floor}</span>}{!room.active ? <span className="text-danger-600">Switched off</span> : room.busy_now ? <span className="text-amber-700">In use now</span> : <span className="text-success-700">Free now</span>}</p>
                      {room.amenities?.length > 0 && <p className="mt-0.5 truncate text-[10px] text-tertiary-400" title={room.amenities.join(', ')}>{room.amenities.join(' · ')}</p>}
                    </div>
                    {data.can_manage && <button type="button" className="shrink-0 rounded p-1 text-tertiary-400 hover:bg-tertiary-50 hover:text-primary-700" aria-label={`Edit ${room.name}`} onClick={() => setRoomForm({ id: room.id, name: room.name, capacity: room.capacity, floor: room.floor || '', amenities: (room.amenities || []).join(', '), active: room.active })}><Pencil className="h-3.5 w-3.5" /></button>}
                  </div>
                  <div
                    className={`relative my-1.5 mr-3 min-h-[3.25rem] rounded-xl bg-tertiary-50/50 transition-colors ${room.active ? 'cursor-pointer hover:bg-primary-50/60' : ''}`}
                    role={room.active ? 'button' : undefined}
                    tabIndex={room.active ? 0 : undefined}
                    aria-label={room.active ? `Book ${room.name}` : undefined}
                    onClick={(e) => {
                      if (!room.active || e.target !== e.currentTarget) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const minutes = Math.floor((((e.clientX - rect.left) / rect.width) * span) / 30) * 30;
                      const start = new Date(dayStart.getTime() + minutes * 60000);
                      openBooking(room, start < new Date() && date === ymd(new Date()) ? nextSlot() : start);
                    }}
                    onKeyDown={(e) => { if (room.active && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openBooking(room); } }}
                  >
                    {hours.slice(1).map((h, i) => <span key={h} className="pointer-events-none absolute inset-y-0 w-px bg-tertiary-100" style={{ left: `${((i + 1) / hours.length) * 100}%` }} aria-hidden="true" />)}
                    {nowPct !== null && nowPct > 0 && nowPct < 100 && <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-danger-400" style={{ left: `${nowPct}%` }} aria-hidden="true" />}
                    {list.map((b) => {
                      const left = pos(b.start_at);
                      const width = Math.max(pos(b.end_at) - left, 1.5);
                      return (
                        <div
                          key={b.id}
                          className={`group absolute inset-y-1 overflow-hidden rounded-lg border px-2 py-1 text-[11px] leading-tight shadow-sm transition-shadow hover:z-10 hover:shadow-md ${b.mine ? 'border-primary-300 bg-primary-100 text-primary-900' : 'border-tertiary-200 bg-tertiary-100 text-tertiary-800'}`}
                          style={{ left: `${left}%`, width: `${width}%` }}
                          title={`${b.title}\n${fmtTime(b.start_at)} - ${fmtTime(b.end_at)}${b.booked_by ? `\nBooked by ${b.booked_by}` : ''}${b.attendees ? `\n${b.attendees} people` : ''}${b.note ? `\n${b.note}` : ''}`}
                          data-testid="room-booking"
                        >
                          <p className="truncate font-semibold">{b.title}</p>
                          <p className="truncate opacity-80">{fmtTime(b.start_at)}-{fmtTime(b.end_at)}{b.booked_by ? ` · ${b.booked_by}` : ''}</p>
                          {b.can_cancel && <button type="button" className="absolute right-1 top-1 hidden rounded bg-white/80 p-0.5 text-danger-600 group-hover:block focus:block" aria-label={`Cancel ${b.title}`} onClick={() => cancelBooking(b)}><X className="h-3 w-3" /></button>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {data.mine?.length > 0 && (
        <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="rooms-mine">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">My upcoming bookings</h3>
          <ul className="divide-y divide-tertiary-100">
            {data.mine.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-32 shrink-0 text-xs text-tertiary-500">{fmtDay(b.start_at)} · {fmtTime(b.start_at)}-{fmtTime(b.end_at)}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-tertiary-900">{b.title}</span>
                <span className="text-xs text-tertiary-500">{b.room}{b.office ? `, ${b.office}` : ''}</span>
                <button type="button" className="text-xs font-medium text-danger-600 hover:underline" onClick={() => cancelBooking(b)}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Modal
        open={Boolean(booking)}
        title="Book a meeting room"
        onClose={() => setBooking(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setBooking(null)}>Cancel</button><button type="button" className="btn-primary" disabled={saving || !booking?.title.trim() || !booking?.room_id} onClick={saveBooking} data-testid="rooms-book-save">{saving ? 'Booking...' : 'Book'}</button></>}
      >
        {booking && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">What is the meeting?<input className={inputCls} value={booking.title} maxLength={120} autoFocus onChange={(e) => setBooking((b) => ({ ...b, title: e.target.value }))} placeholder="e.g. Client call with Acme" data-testid="rooms-book-title" /></label>
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Room
              <select className={inputCls} value={booking.room_id} onChange={(e) => setBooking((b) => ({ ...b, room_id: e.target.value }))}>{activeRooms.map((r) => <option key={r.id} value={r.id}>{r.name} (up to {r.capacity}){r.floor ? `, floor ${r.floor}` : ''}</option>)}</select>
            </label>
            <label className="text-xs font-medium text-tertiary-600">Day<input type="date" className={inputCls} value={booking.date} min={ymd(new Date())} onChange={(e) => setBooking((b) => ({ ...b, date: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600">People (optional)<input type="number" min="1" className={inputCls} value={booking.attendees} onChange={(e) => setBooking((b) => ({ ...b, attendees: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600">From<input type="time" step="900" className={inputCls} value={booking.start} onChange={(e) => setBooking((b) => ({ ...b, start: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600">To<input type="time" step="900" className={inputCls} value={booking.end} onChange={(e) => setBooking((b) => ({ ...b, end: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Note (optional)<textarea rows={2} className={inputCls} value={booking.note} maxLength={1000} onChange={(e) => setBooking((b) => ({ ...b, note: e.target.value }))} /></label>
            <p className="text-[11px] text-tertiary-500 sm:col-span-2">If someone else has the room for part of this time, the booking is refused and says whose meeting it clashes with.</p>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(roomForm)}
        title={roomForm?.id ? 'Edit meeting room' : `Add a meeting room to ${data.location.name}`}
        onClose={() => setRoomForm(null)}
        footer={<>
          {roomForm?.id && <button type="button" className="mr-auto inline-flex items-center gap-1 text-sm text-danger-600 hover:underline" onClick={() => deleteRoom(roomForm)}><Trash2 className="h-4 w-4" />Delete</button>}
          <button type="button" className="btn-secondary" onClick={() => setRoomForm(null)}>Cancel</button>
          <button type="button" className="btn-primary" disabled={saving || !roomForm?.name.trim()} onClick={saveRoom} data-testid="rooms-room-save">{saving ? 'Saving...' : 'Save'}</button>
        </>}
      >
        {roomForm && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Room name<input className={inputCls} value={roomForm.name} maxLength={60} onChange={(e) => setRoomForm((r) => ({ ...r, name: e.target.value }))} placeholder="e.g. Board room" data-testid="rooms-room-name" /></label>
            <label className="text-xs font-medium text-tertiary-600">Seats<input type="number" min="1" className={inputCls} value={roomForm.capacity} onChange={(e) => setRoomForm((r) => ({ ...r, capacity: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600">Floor (optional)<input className={inputCls} value={roomForm.floor} maxLength={60} onChange={(e) => setRoomForm((r) => ({ ...r, floor: e.target.value }))} /></label>
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Facilities (optional, comma separated)<input className={inputCls} value={roomForm.amenities} onChange={(e) => setRoomForm((r) => ({ ...r, amenities: e.target.value }))} placeholder="TV, Whiteboard, Video call" /></label>
            {roomForm.id && <label className="flex items-center gap-2 text-sm text-tertiary-700 sm:col-span-2"><input type="checkbox" checked={roomForm.active} onChange={(e) => setRoomForm((r) => ({ ...r, active: e.target.checked }))} />Bookable (untick to switch the room off, e.g. under repair)</label>}
          </div>
        )}
      </Modal>
    </div>
  );
}
