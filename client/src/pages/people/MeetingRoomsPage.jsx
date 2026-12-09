import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, ChevronLeft, ChevronRight, Clock, DoorOpen, Pencil, Plus, Repeat, Trash2, UserRound, Users, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Modal from '../../components/ui/Modal.jsx';
import RoomsGuide from './RoomsGuide.jsx';

const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const DAY_START = 8; // the timeline shows 08:00 to 21:00; bookings outside it are still listed under the room
const DAY_END = 21;
// width of one hour on the timeline: an hour's meeting shows its title and time, half an hour its title; the timeline scrolls sideways
const HOUR_PX = 140;
const NAME_COL = 224; // the rooms column (14rem), kept in view while the hours scroll
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
// 24-hour clock for the timeline (short, the same width for every time)
const hm24 = (v) => { const d = new Date(v); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const longDay = (date) => new Date(`${date}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const durationText = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${Math.round(m % 60)} min` : ''}` : `${Math.round(m)} min`);
// booking colours: yours, someone else's, and a meeting on right now
const TONE = {
  mine: { bar: 'bg-primary-600 shadow-sm shadow-primary-600/30', card: 'border-primary-600 bg-primary-50 hover:bg-primary-100', title: 'text-primary-900', sub: 'text-primary-700/80' },
  other: { bar: 'bg-slate-500 shadow-sm shadow-slate-500/30', card: 'border-slate-500 bg-slate-100 hover:bg-slate-200/70', title: 'text-slate-800', sub: 'text-slate-500' },
  live: { bar: 'bg-emerald-500 shadow-sm shadow-emerald-500/40', card: 'border-emerald-500 bg-emerald-50 hover:bg-emerald-100', title: 'text-emerald-900', sub: 'text-emerald-700/80' },
};
// how a booking can repeat (the server makes each meeting its own booking and checks every date)
const REPEAT_OPTIONS = [
  ['', 'Does not repeat'],
  ['daily', 'Every day'],
  ['weekdays', 'Every weekday (Mon - Fri)'],
  ['weekly', 'Every week'],
  ['fortnightly', 'Every 2 weeks'],
  ['monthly', 'Every month (same date)'],
];
const REPEAT_WORD = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', fortnightly: 'Every 2 weeks', monthly: 'Monthly' };
const shortDay = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const shiftDay = (date, by) => { const d = new Date(`${date}T00:00`); d.setDate(d.getDate() + by); return ymd(d); };

// where a booking's details popover goes: under the bar, or above it near the bottom of the window; kept inside the window sideways
function tipPosition(rect) {
  const W = 288;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - W - 8));
  return rect.bottom + 260 > window.innerHeight ? { left, bottom: window.innerHeight - rect.top + 6 } : { left, top: rect.bottom + 6 };
}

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
  const [check, setCheck] = useState(null); // which dates of a repeating booking are free: { key, loading, total, free, dates, error }
  const [cancelling, setCancelling] = useState(null); // a meeting of a series being cancelled: this one, or it and the later ones
  const [roomForm, setRoomForm] = useState(null); // add / edit a room
  const [saving, setSaving] = useState(false);
  // the booking whose details are shown: on hover (closes on leave) or pinned by a click / tap (closes on X, outside, Escape)
  const [tip, setTip] = useState(null);
  const [dayWho, setDayWho] = useSavedState('rooms.dayList.who', 'all'); // All bookings list: everyone's or only mine
  const [guideOpen, setGuideOpen] = useSavedState('rooms.guide.open', false); // "Rules & help", remembered per person
  useEffect(() => {
    if (!tip?.pinned) return undefined;
    const close = () => setTip(null);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const t = setTimeout(() => document.addEventListener('click', close), 0);
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); document.removeEventListener('click', close); document.removeEventListener('keydown', onKey); };
  }, [tip?.pinned]);
  // the popover is placed on the screen, so it closes when the page or the timeline scrolls
  useEffect(() => {
    if (!tip) return undefined;
    const close = () => setTip(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [tip]);

  const load = useCallback(() => {
    const from = new Date(`${date}T00:00`);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    return apiClient.get('/meeting-rooms', { params: { ...(locationId ? { location_id: locationId } : {}), from: from.toISOString(), to: to.toISOString() } })
      .then(({ data: res }) => setData(res.data))
      .catch((err) => { setData({ locations: [], rooms: [], bookings: [], mine: [] }); pushError(apiErrorMessage(err, 'Could not load the meeting rooms'), 'Something went wrong'); });
  }, [date, locationId, pushError]);
  useEffect(() => { load(); }, [load]);

  const scroller = useRef(null);
  const scrolledFor = useRef('');
  useEffect(() => {
    const el = scroller.current;
    const key = `${date}|${data?.location?.id || ''}`;
    if (!el || !data?.rooms?.length || scrolledFor.current === key) return;
    scrolledFor.current = key;
    const n = new Date();
    const at = date === ymd(n) ? Math.max(n.getHours() + n.getMinutes() / 60 - 1, DAY_START) : 9;
    el.scrollLeft = Math.max(0, (at - DAY_START) * HOUR_PX);
  }, [date, data]);

  const byRoom = useMemo(() => {
    const m = new Map();
    for (const b of data?.bookings || []) m.set(b.room_id, [...(m.get(b.room_id) || []), b]);
    return m;
  }, [data]);

  function openBooking(room, startAt) {
    const isToday = date === ymd(new Date());
    const start = startAt || (isToday ? nextSlot() : new Date(`${date}T10:00`));
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const until = new Date(start); until.setDate(until.getDate() + 28);
    setBooking({ room_id: room?.id || data.rooms.find((r) => r.active)?.id || '', date: ymd(start), start: hm(start), end: hm(end), title: '', attendees: '', note: '', repeat: '', until: ymd(until) });
  }

  // the times as the server wants them, or null while the form is not complete
  const bookingTimes = (b) => {
    if (!b) return null;
    const start = new Date(`${b.date}T${b.start}`);
    const end = new Date(`${b.date}T${b.end}`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !(end > start)) return null;
    return { room_id: b.room_id, start_at: start.toISOString(), end_at: end.toISOString(), ...(b.repeat ? { repeat: { every: b.repeat, until: b.until } } : {}) };
  };

  // a repeating booking: check every date as the form changes, so the person sees which are free before booking
  const checkKey = booking?.repeat ? JSON.stringify(bookingTimes(booking)) : '';
  useEffect(() => {
    if (!checkKey || checkKey === 'null' || !booking?.room_id) { setCheck(null); return undefined; }
    let live = true;
    setCheck((c) => ({ ...(c?.key === checkKey ? c : {}), key: checkKey, loading: true, error: '' }));
    const t = setTimeout(() => {
      apiClient.post('/meeting-rooms/bookings/check', { ...JSON.parse(checkKey), title: 'check' })
        .then(({ data: res }) => { if (live) setCheck({ key: checkKey, loading: false, ...res.data }); })
        .catch((err) => { if (live) setCheck({ key: checkKey, loading: false, error: apiErrorMessage(err, 'Could not check the dates') }); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [checkKey, booking?.room_id]);

  async function saveBooking() {
    const times = bookingTimes(booking);
    if (!times) { pushError('The meeting must end after it starts', 'Check the time'); return; }
    const someTaken = Boolean(booking.repeat && check?.total && check.free < check.total);
    setSaving(true);
    try {
      const { data: res } = await apiClient.post('/meeting-rooms/bookings', { ...times, title: booking.title.trim(), note: booking.note.trim() || null, attendees: booking.attendees ? Number(booking.attendees) : null, ...(someTaken ? { skip_unavailable: true } : {}) });
      const series = res.data.series;
      pushSuccess(series ? `${series.booked} meetings booked (${REPEAT_WORD[series.every].toLowerCase()} until ${shortDay(`${series.until}T12:00`)})${series.skipped.length ? `; ${series.skipped.length} taken date${series.skipped.length === 1 ? '' : 's'} left out` : ''}` : 'Room booked');
      setBooking(null);
      if (booking.date !== date) setDate(booking.date); else load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not book the room'), 'Not booked');
    } finally {
      setSaving(false);
    }
  }

  async function cancelBooking(b) {
    // a meeting of a repeating booking: ask whether only this one or it and every later one
    if (b.series_id) { setCancelling(b); return; }
    if (!(await confirmAction(`Cancel "${b.title}" (${fmtTime(b.start_at)} - ${fmtTime(b.end_at)})?`))) return;
    await doCancel(b, 'one');
  }

  async function doCancel(b, scope) {
    try {
      const { data: res } = await apiClient.post(`/meeting-rooms/bookings/${b.id}/cancel`, { scope });
      pushSuccess(res.data.count > 1 ? `${res.data.count} meetings cancelled` : 'Booking cancelled');
      setCancelling(null);
      load();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not cancel'), 'Not cancelled'); }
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

      <RoomsGuide open={guideOpen} onToggle={() => setGuideOpen((v) => !v)} rules={data.rules} canManage={data.can_manage} />

      {data.rooms.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-center text-sm text-tertiary-500">No meeting rooms for this office yet.{data.can_manage ? ' Add the rooms people can book.' : ' HR adds the rooms people can book.'}</p>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="rooms-timeline">
          <div>
            {/* title, legend and how to book */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tertiary-100 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-tertiary-900">{longDay(date)}</p>
                <p className="text-[11px] text-tertiary-500">{activeRooms.length} room{activeRooms.length === 1 ? '' : 's'} · {(data.bookings || []).length} booking{(data.bookings || []).length === 1 ? '' : 's'} · click an empty slot to book it</p>
              </div>
              <ul className="flex flex-wrap items-center gap-3 text-[11px] text-tertiary-600" aria-label="Legend">
                <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary-600" />Your booking</li>
                <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />Booked</li>
                <li className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />In progress</li>
                <li className="inline-flex items-center gap-1.5"><span className="h-3 w-0.5 rounded bg-danger-500" />Now</li>
              </ul>
            </div>
          </div>
          <div ref={scroller} className="overflow-x-auto" data-testid="rooms-scroller">
          <div style={{ width: `max(100%, ${NAME_COL + hours.length * HOUR_PX + 16}px)` }}>
            {/* hour scale */}
            <div className="grid grid-cols-[6.75rem_1fr] sm:grid-cols-[14rem_1fr] border-b border-tertiary-100 bg-tertiary-50/40">
              <div className="sticky left-0 z-20 bg-[#f9fafb] px-3 py-2 sm:px-4 text-[11px] font-semibold uppercase tracking-wide text-tertiary-400">Rooms</div>
              <div className="relative mr-4 h-8">
                {hours.map((h, i) => (
                  <span key={h} className="absolute bottom-1.5 pl-1.5 text-[11px] font-medium tabular-nums text-tertiary-400" style={{ left: `${(i / hours.length) * 100}%` }}>{pad(h)}:00</span>
                ))}
                {nowPct !== null && nowPct > 0 && nowPct < 100 && (
                  <span className="absolute bottom-0 z-10 -translate-x-1/2 rounded-full bg-danger-500 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white shadow-sm" style={{ left: `${nowPct}%` }}>{hm24(now)}</span>
                )}
              </div>
            </div>
            {data.rooms.map((room) => {
              const list = byRoom.get(room.id) || [];
              return (
                <div key={room.id} className={`grid grid-cols-[6.75rem_1fr] sm:grid-cols-[14rem_1fr] border-b border-tertiary-100 last:border-b-0 ${room.active ? '' : 'opacity-60'}`} data-testid="room-row">
                  <div className="sticky left-0 z-20 flex items-center justify-between gap-2 border-r border-tertiary-100 bg-white px-2.5 py-3 sm:px-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 max-sm:hidden items-center justify-center rounded-xl bg-primary-50 text-primary-600 ring-1 ring-inset ring-primary-100"><DoorOpen className="h-4 w-4" aria-hidden="true" /></span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-tertiary-900 sm:text-sm">{room.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-tertiary-500">
                          <span className="inline-flex items-center gap-0.5" title={`Seats ${room.capacity}`}><Users className="h-3 w-3" aria-hidden="true" />{room.capacity}</span>
                          {room.floor && <span>Floor {room.floor}</span>}
                          {!room.active ? <span className="inline-flex items-center gap-1 text-danger-600"><span className="h-1.5 w-1.5 rounded-full bg-danger-500" />Switched off</span>
                            : room.busy_now ? <span className="inline-flex items-center gap-1 font-medium text-amber-700"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />In use now</span>
                              : <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Free now</span>}
                        </p>
                        {room.amenities?.length > 0 && <p className="mt-0.5 truncate text-[10px] text-tertiary-400 max-sm:hidden" title={room.amenities.join(', ')}>{room.amenities.join(' · ')}</p>}
                      </div>
                    </div>
                    {data.can_manage && <button type="button" className="shrink-0 rounded-lg p-1.5 text-tertiary-400 hover:bg-tertiary-50 hover:text-primary-700" aria-label={`Edit ${room.name}`} onClick={() => setRoomForm({ id: room.id, name: room.name, capacity: room.capacity, floor: room.floor || '', amenities: (room.amenities || []).join(', '), active: room.active })}><Pencil className="h-3.5 w-3.5" /></button>}
                  </div>
                  <div
                    className={`relative my-2 mr-4 h-14 rounded-xl border border-tertiary-100 bg-white transition-colors ${room.active ? 'cursor-pointer hover:border-primary-200 hover:bg-primary-50/30' : 'bg-tertiary-50'}`}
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
                    {/* time already gone today */}
                    {nowPct !== null && nowPct > 0 && <span className="pointer-events-none absolute inset-y-0 left-0 rounded-l-xl bg-[repeating-linear-gradient(135deg,rgb(241_245_249)_0,rgb(241_245_249)_6px,transparent_6px,transparent_12px)]" style={{ width: `${Math.min(nowPct, 100)}%` }} aria-hidden="true" />}
                    {hours.map((h, i) => (
                      <span key={h}>
                        {i > 0 && <span className="pointer-events-none absolute inset-y-0 w-px bg-tertiary-100" style={{ left: `${(i / hours.length) * 100}%` }} aria-hidden="true" />}
                        <span className="pointer-events-none absolute inset-y-2 border-l border-dashed border-tertiary-100/80" style={{ left: `${((i + 0.5) / hours.length) * 100}%` }} aria-hidden="true" />
                      </span>
                    ))}
                    {nowPct !== null && nowPct > 0 && nowPct < 100 && <span className="pointer-events-none absolute -inset-y-2 z-10 w-0.5 bg-danger-500" style={{ left: `${nowPct}%` }} aria-hidden="true" />}
                    {list.map((b) => {
                      const left = pos(b.start_at);
                      const width = Math.max(pos(b.end_at) - left, 0.6);
                      const minutes = (new Date(b.end_at) - new Date(b.start_at)) / 60000;
                      // by width: a slim bar when no word fits (15 min), the title on up to two lines (30 min), title and time (45 min +)
                      const px = (minutes / 60) * HOUR_PX;
                      const size = px < 50 ? 'bar' : px < 88 ? 'title' : 'full';
                      const live = new Date(b.start_at) <= now && now < new Date(b.end_at);
                      const tone = live ? TONE.live : b.mine ? TONE.mine : TONE.other;
                      const open = tip?.id === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          className={`absolute z-[5] overflow-hidden text-left transition duration-150 hover:z-20 hover:-translate-y-px hover:shadow-md focus:z-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 ${size === 'bar' ? `inset-y-1.5 min-w-[7px] rounded-md ${tone.bar}` : `inset-y-1.5 rounded-lg border-l-[3px] py-1 pl-2 pr-1.5 shadow-sm ${tone.card}`} ${open ? 'z-20 ring-2 ring-primary-400 ring-offset-1' : ''}`}
                          style={{ left: `calc(${left}% + 1px)`, width: `calc(${width}% - 2px)` }}
                          aria-label={`${b.title}, ${hm24(b.start_at)} to ${hm24(b.end_at)}${b.booked_by ? `, booked by ${b.booked_by}` : ''}`}
                          aria-expanded={open}
                          onMouseEnter={(e) => { const rect = e.currentTarget.getBoundingClientRect(); setTip((t) => (t?.pinned ? t : { id: b.id, b, rect, live, room: room.name, pinned: false })); }}
                          onMouseLeave={() => setTip((t) => (t && !t.pinned && t.id === b.id ? null : t))}
                          onFocus={(e) => { const rect = e.currentTarget.getBoundingClientRect(); setTip((t) => (t?.pinned ? t : { id: b.id, b, rect, live, room: room.name, pinned: false })); }}
                          onClick={(e) => { e.stopPropagation(); const rect = e.currentTarget.getBoundingClientRect(); setTip((t) => (t?.id === b.id && t.pinned ? null : { id: b.id, b, rect, live, room: room.name, pinned: true })); }}
                          data-testid="room-booking"
                          data-size={size}
                        >
                          {/* a 30-minute meeting: the title over two lines, broken between words only, "..." when longer */}
                          {size !== 'bar' && <span className={`font-semibold leading-4 ${size === 'title' ? 'line-clamp-2 break-normal text-[10.5px]' : 'block truncate text-[11px]'} ${tone.title}`}>{live && <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 align-middle" />}{b.title}</span>}
                          {size === 'full' && <span className={`block truncate text-[10.5px] tabular-nums leading-4 ${tone.sub}`}>{hm24(b.start_at)}–{hm24(b.end_at)}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </section>
      )}

      {tip && createPortal(
        <div
          className="fixed z-50 w-72 overflow-hidden rounded-2xl border border-tertiary-200 bg-white text-xs shadow-[0_18px_50px_-12px_rgba(15,23,42,0.35)]"
          style={tipPosition(tip.rect)}
          role="dialog"
          aria-label={tip.b.title}
          onClick={(e) => e.stopPropagation()}
          onMouseEnter={() => setTip((t) => (t ? { ...t, pinned: true } : t))}
          data-testid="room-booking-tip"
        >
          <div className={`h-1 ${tip.live ? 'bg-emerald-500' : tip.b.mine ? 'bg-primary-600' : 'bg-slate-500'}`} />
          <div className="p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tip.live ? 'bg-emerald-50 text-emerald-700' : new Date(tip.b.end_at) < now ? 'bg-tertiary-100 text-tertiary-500' : 'bg-primary-50 text-primary-700'}`}>{tip.live ? 'In progress' : new Date(tip.b.end_at) < now ? 'Ended' : 'Upcoming'}</span>
                <p className="mt-1.5 text-sm font-semibold leading-snug text-tertiary-900">{tip.b.title}</p>
                {tip.b.repeat_rule && <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-tertiary-500"><Repeat className="h-3 w-3" aria-hidden="true" />Repeats: {REPEAT_WORD[tip.b.repeat_rule] || tip.b.repeat_rule}</p>}
              </div>
              <button type="button" className="rounded-lg p-1 text-tertiary-400 hover:bg-tertiary-50 hover:text-tertiary-700" aria-label="Close" onClick={() => setTip(null)}><X className="h-3.5 w-3.5" /></button>
            </div>
            <dl className="mt-3 space-y-2 text-tertiary-700">
              <div className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 shrink-0 text-tertiary-400" aria-hidden="true" /><dd><b className="font-semibold tabular-nums text-tertiary-900">{hm24(tip.b.start_at)} – {hm24(tip.b.end_at)}</b> <span className="text-tertiary-400">· {durationText((new Date(tip.b.end_at) - new Date(tip.b.start_at)) / 60000)} · {fmtDay(tip.b.start_at)}</span></dd></div>
              <div className="flex items-center gap-2"><DoorOpen className="h-3.5 w-3.5 shrink-0 text-tertiary-400" aria-hidden="true" /><dd>{tip.room}{data.location?.name ? <span className="text-tertiary-400"> · {data.location.name}</span> : null}</dd></div>
              {tip.b.booked_by && <div className="flex items-center gap-2"><UserRound className="h-3.5 w-3.5 shrink-0 text-tertiary-400" aria-hidden="true" /><dd>Booked by <b className="font-medium text-tertiary-900">{tip.b.booked_by}</b>{tip.b.mine ? <span className="text-tertiary-400"> (you)</span> : null}</dd></div>}
              {tip.b.attendees ? <div className="flex items-center gap-2"><Users className="h-3.5 w-3.5 shrink-0 text-tertiary-400" aria-hidden="true" /><dd>{tip.b.attendees} {tip.b.attendees === 1 ? 'person' : 'people'}</dd></div> : null}
            </dl>
            {tip.b.note && <p className="mt-3 rounded-lg bg-tertiary-50 px-2.5 py-2 leading-relaxed text-tertiary-700">{tip.b.note}</p>}
            {tip.b.can_cancel && new Date(tip.b.end_at) > now && (
              <div className="mt-3 flex justify-end border-t border-tertiary-100 pt-3">
                <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-danger-600 hover:bg-danger-50" onClick={() => { setTip(null); cancelBooking(tip.b); }}><X className="h-3 w-3" />Cancel booking</button>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      {(data.bookings || []).length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="rooms-day-list">
          {(() => {
            const mineToday = data.bookings.filter((b) => b.mine).sort((a, b) => new Date(a.start_at) - new Date(b.start_at));
            const minutes = mineToday.reduce((sum, b) => sum + (new Date(b.end_at) - new Date(b.start_at)) / 60000, 0);
            const next = mineToday.find((b) => new Date(b.end_at) > now);
            const onlyMine = dayWho === 'mine';
            const pill = (key, label, count) => (
              <button key={key} type="button" onClick={() => setDayWho(key)} aria-pressed={dayWho === key} data-testid={`rooms-day-${key}`}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${dayWho === key ? 'bg-white text-tertiary-900 shadow-sm' : 'text-tertiary-600 hover:text-tertiary-900'}`}>
                {label}<span className={`rounded-full px-1.5 text-[10px] font-semibold ${dayWho === key ? (key === 'mine' ? 'bg-primary-50 text-primary-700' : 'bg-tertiary-100 text-tertiary-600') : 'bg-tertiary-200/60 text-tertiary-500'}`}>{count}</span>
              </button>
            );
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-tertiary-100 px-4 py-3">
                  <h3 className="text-sm font-semibold text-tertiary-900">{onlyMine ? 'My bookings' : 'All bookings'} · {longDay(date)}</h3>
                  <div className="inline-flex rounded-xl bg-tertiary-100 p-0.5" role="group" aria-label="Whose bookings">
                    {pill('all', 'All', data.bookings.length)}
                    {pill('mine', 'Mine', mineToday.length)}
                  </div>
                </div>
                {onlyMine && (
                  <p className="border-b border-tertiary-100 bg-primary-50/40 px-4 py-2 text-xs text-tertiary-600" data-testid="rooms-mine-summary">
                    {mineToday.length === 0
                      ? 'You have no booking in this office on this day.'
                      : <>You have <span className="font-semibold text-tertiary-900">{mineToday.length} booking{mineToday.length === 1 ? '' : 's'}</span> ({durationText(minutes)} in all){next ? <> · {new Date(next.start_at) <= now ? 'now' : 'next'}: <span className="font-medium text-tertiary-900">{hm24(next.start_at)} {next.title}</span></> : ' · all done for the day'}</>}
                  </p>
                )}
              </>
            );
          })()}
          <ul className="divide-y divide-tertiary-100">
            {[...data.bookings].filter((b) => dayWho !== 'mine' || b.mine).sort((a, b) => new Date(a.start_at) - new Date(b.start_at)).map((b) => {
              const live = new Date(b.start_at) <= now && now < new Date(b.end_at);
              const ended = new Date(b.end_at) <= now;
              const roomName = data.rooms.find((r) => r.id === b.room_id)?.name || b.room || '';
              return (
                <li key={b.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm ${ended ? 'text-tertiary-400' : ''}`} data-testid="rooms-day-item">
                  <span className={`w-28 shrink-0 font-semibold tabular-nums ${ended ? 'text-tertiary-400' : 'text-tertiary-900'}`}>{hm24(b.start_at)} – {hm24(b.end_at)}</span>
                  <span className={`h-2 w-2 shrink-0 rounded-full ${live ? 'bg-emerald-500' : b.mine ? 'bg-primary-600' : 'bg-slate-500'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className={`block break-words font-medium ${ended ? 'text-tertiary-500' : 'text-tertiary-900'}`}>{b.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-tertiary-500">
                      <span className="inline-flex items-center gap-1"><DoorOpen className="h-3 w-3" aria-hidden="true" />{roomName}</span>
                      {b.booked_by && <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3" aria-hidden="true" />{b.booked_by}{b.mine ? ' (you)' : ''}</span>}
                      <span>{durationText((new Date(b.end_at) - new Date(b.start_at)) / 60000)}</span>
                      {b.repeat_rule && <span className="inline-flex items-center gap-1"><Repeat className="h-3 w-3" aria-hidden="true" />{REPEAT_WORD[b.repeat_rule] || b.repeat_rule}</span>}
                    </span>
                  </span>
                  {live && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">In progress</span>}
                  {ended && <span className="text-[11px]">Ended</span>}
                  {b.can_cancel && !ended && <button type="button" className="rounded-lg border border-tertiary-200 px-2.5 py-1 text-xs font-medium text-danger-600 hover:border-red-200 hover:bg-danger-50" onClick={() => cancelBooking(b)}>Cancel</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {data.mine?.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="rooms-mine">
          <div className="flex items-center justify-between border-b border-tertiary-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-tertiary-900">My upcoming bookings</h3>
            <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700">{data.mine.length}</span>
          </div>
          <ul className="divide-y divide-tertiary-100">
            {data.mine.map((b) => {
              const d = new Date(b.start_at);
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm transition-colors hover:bg-tertiary-50/60">
                  <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-primary-50 text-primary-700 ring-1 ring-inset ring-primary-100">
                    <span className="text-[10px] font-semibold uppercase leading-none">{d.toLocaleDateString([], { month: 'short' })}</span>
                    <span className="text-base font-bold leading-tight">{d.getDate()}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-tertiary-900">{b.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-tertiary-500">
                      <span className="inline-flex items-center gap-1 tabular-nums"><Clock className="h-3 w-3" aria-hidden="true" />{d.toLocaleDateString([], { weekday: 'short' })} · {hm24(b.start_at)} – {hm24(b.end_at)}</span>
                      <span className="inline-flex items-center gap-1"><DoorOpen className="h-3 w-3" aria-hidden="true" />{b.room}{b.office ? `, ${b.office}` : ''}</span>
                      {b.repeat_rule && <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-0.5 font-medium text-primary-700"><Repeat className="h-3 w-3" aria-hidden="true" />{REPEAT_WORD[b.repeat_rule] || b.repeat_rule}{b.series_left > 1 ? ` · ${b.series_left} to come` : ''}</span>}
                    </span>
                  </span>
                  <button type="button" className="rounded-lg border border-tertiary-200 px-2.5 py-1 text-xs font-medium text-danger-600 hover:border-red-200 hover:bg-danger-50" onClick={() => cancelBooking(b)}>Cancel</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Modal
        open={Boolean(booking)}
        title="Book a meeting room"
        onClose={() => setBooking(null)}
        footer={<><button type="button" className="btn-secondary" onClick={() => setBooking(null)}>Cancel</button><button type="button" className="btn-primary" disabled={saving || !booking?.title.trim() || !booking?.room_id || (booking?.repeat && (!check || check.loading || check.error || !check.free))} onClick={saveBooking} data-testid="rooms-book-save">{saving ? 'Booking...' : !booking?.repeat ? 'Book' : check?.free && check.free < check.total ? `Book the ${check.free} free dates` : check?.free ? `Book ${check.free} meetings` : 'Book'}</button></>}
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
            <label className="text-xs font-medium text-tertiary-600">Repeat
              <select className={inputCls} value={booking.repeat} onChange={(e) => setBooking((b) => ({ ...b, repeat: e.target.value }))} data-testid="rooms-book-repeat">{REPEAT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </label>
            {booking.repeat ? (
              <label className="text-xs font-medium text-tertiary-600">Until (last date)<input type="date" className={inputCls} value={booking.until} min={booking.date} onChange={(e) => setBooking((b) => ({ ...b, until: e.target.value }))} data-testid="rooms-book-until" /></label>
            ) : <span className="hidden sm:block" />}
            {booking.repeat && <RepeatCheck check={check} />}
            <label className="text-xs font-medium text-tertiary-600 sm:col-span-2">Note (optional)<textarea rows={2} className={inputCls} value={booking.note} maxLength={1000} onChange={(e) => setBooking((b) => ({ ...b, note: e.target.value }))} /></label>
            <p className="text-[11px] text-tertiary-500 sm:col-span-2">{booking.repeat ? 'Each meeting is booked on its own. Dates someone else has (or where you already hold 3 bookings of this room) are left out, and you can cancel one meeting or the rest of the series later.' : 'If someone else has the room for part of this time, the booking is refused and says whose meeting it clashes with.'}</p>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(cancelling)}
        title="Cancel a repeating booking"
        onClose={() => setCancelling(null)}
        footer={<button type="button" className="btn-secondary" onClick={() => setCancelling(null)}>Keep it</button>}
      >
        {cancelling && (
          <div className="space-y-3 text-sm">
            <p className="text-tertiary-700"><b className="font-semibold text-tertiary-900">{cancelling.title}</b> repeats ({(REPEAT_WORD[cancelling.repeat_rule] || '').toLowerCase()}). Which meetings do you want to cancel?</p>
            <button type="button" className="flex w-full items-start gap-3 rounded-xl border border-tertiary-200 px-3 py-2.5 text-left hover:border-red-200 hover:bg-danger-50" onClick={() => doCancel(cancelling, 'one')} data-testid="rooms-cancel-one">
              <X className="mt-0.5 h-4 w-4 shrink-0 text-danger-600" aria-hidden="true" />
              <span><b className="block font-semibold text-tertiary-900">Only this meeting</b><span className="text-xs text-tertiary-500">{shortDay(cancelling.start_at)}, {hm24(cancelling.start_at)} – {hm24(cancelling.end_at)}. The others stay booked.</span></span>
            </button>
            <button type="button" className="flex w-full items-start gap-3 rounded-xl border border-tertiary-200 px-3 py-2.5 text-left hover:border-red-200 hover:bg-danger-50" onClick={() => doCancel(cancelling, 'series')} data-testid="rooms-cancel-series">
              <Repeat className="mt-0.5 h-4 w-4 shrink-0 text-danger-600" aria-hidden="true" />
              <span><b className="block font-semibold text-tertiary-900">This and all later meetings</b><span className="text-xs text-tertiary-500">From {shortDay(cancelling.start_at)} on. Meetings already held stay on record.</span></span>
            </button>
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

/** Which dates of a repeating booking are free, shown in the booking form before booking. */
function RepeatCheck({ check }) {
  if (!check || (check.loading && !check.dates)) return <p className="rounded-xl bg-tertiary-50 px-3 py-2 text-xs text-tertiary-500 sm:col-span-2">Checking the dates…</p>;
  if (check.error) return <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700 sm:col-span-2" role="alert">{check.error}</p>;
  const taken = check.total - check.free;
  return (
    <div className={`rounded-xl border px-3 py-2.5 sm:col-span-2 ${taken ? 'border-amber-200 bg-amber-50/60' : 'border-emerald-200 bg-emerald-50/60'}`} data-testid="rooms-repeat-check">
      <p className={`text-xs font-semibold ${taken ? 'text-amber-900' : 'text-emerald-800'}`}>
        {check.total} meeting{check.total === 1 ? '' : 's'} · {taken ? `${check.free} free, ${taken} not free (left out)` : 'all free'}
        {check.loading && <span className="ml-2 font-normal text-tertiary-500">checking…</span>}
      </p>
      <ul className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
        {(check.dates || []).map((d) => (
          <li
            key={d.start_at}
            title={d.free ? 'Free' : d.reason === 'slot_taken' ? `Booked: ${d.clash?.title || ''} (${hm24(d.clash?.start_at)} - ${hm24(d.clash?.end_at)})` : 'You already have 3 bookings of this room that day'}
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${d.free ? 'bg-white text-tertiary-700 ring-1 ring-inset ring-tertiary-200' : 'bg-red-100 text-red-700 line-through decoration-red-400'}`}
          >
            {shortDay(d.start_at)}
          </li>
        ))}
      </ul>
      {taken > 0 && <p className="mt-1.5 text-[11px] text-amber-900">Crossed-out dates are taken (point at one to see by whom). Book the free ones, or pick another time or room.</p>}
    </div>
  );
}
