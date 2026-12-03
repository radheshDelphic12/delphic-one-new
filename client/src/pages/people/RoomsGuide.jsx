import { BookOpenCheck, CalendarPlus, ChevronDown, CircleHelp, Clock, Eye, ShieldCheck, Sparkles, Trash2, Users, XCircle } from 'lucide-react';

/**
 * People > Meeting rooms > "Rules & help": how booking works, the limits the system enforces and good practice, in one place, so anyone
 * with a question can read it here. The numbers come from the server (`rules`), so the guide always matches what the booking form does.
 */
function Section({ icon: Icon, title, children, tone = 'primary' }) {
  const tones = { primary: 'bg-primary-50 text-primary-700 ring-primary-100', amber: 'bg-amber-50 text-amber-700 ring-amber-100', emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-100', slate: 'bg-slate-100 text-slate-700 ring-slate-200' };
  return (
    <div className="rounded-xl border border-tertiary-100 bg-white p-4">
      <h4 className="flex items-center gap-2 text-sm font-semibold text-tertiary-900">
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset ${tones[tone]}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>
        {title}
      </h4>
      <div className="mt-2.5 text-[13px] leading-relaxed text-tertiary-600">{children}</div>
    </div>
  );
}

const Li = ({ children }) => <li className="flex gap-2"><span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-tertiary-300" aria-hidden="true" />{children}</li>;

export default function RoomsGuide({ open, onToggle, rules, canManage }) {
  const maxHours = rules?.max_hours ?? 12;
  const grace = rules?.grace_minutes ?? 15;
  const perRoom = rules?.max_per_room_day ?? 3;
  const maxRepeat = rules?.max_repeat_count ?? 52;
  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="rooms-guide">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-tertiary-50/60">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary-600 to-primary-500 text-white shadow-sm"><BookOpenCheck className="h-4 w-4" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-tertiary-900">Meeting room rules &amp; help</span>
          <span className="block text-xs text-tertiary-500">How to book, the limits, cancelling, and how to read the timeline</span>
        </span>
        <span className="hidden flex-wrap gap-1.5 md:flex" aria-hidden="true">
          <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] font-medium text-tertiary-600">Up to {maxHours} h per booking</span>
          <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] font-medium text-tertiary-600">{perRoom} bookings per room a day</span>
          <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] font-medium text-tertiary-600">Repeating bookings</span>
          <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] font-medium text-tertiary-600">Cancel your own anytime</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-tertiary-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="grid gap-3 border-t border-tertiary-100 bg-tertiary-50/40 p-4 md:grid-cols-2 xl:grid-cols-3">
          <Section icon={CalendarPlus} title="How to book">
            <ol className="space-y-1.5">
              {[
                'Choose the office and the day at the top.',
                'Click an empty part of a room\'s row (it starts at that half hour), or press "Book a room".',
                'Give the meeting a name; set the time in 15-minute steps; add how many people and a note if useful.',
                'Press Book. It shows on the timeline and under "My upcoming bookings" straight away.',
                'A meeting that repeats (daily, weekdays, weekly, every 2 weeks or monthly)? Choose Repeat and the last date; the form shows which dates are free before you book.',
              ].map((t, i) => <li key={t} className="flex gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-600 text-[10px] font-bold text-white">{i + 1}</span><span>{t}</span></li>)}
            </ol>
          </Section>

          <Section icon={ShieldCheck} title="Rules the system checks" tone="emerald">
            <ul className="space-y-1.5">
              <Li><span><b className="text-tertiary-800">One meeting at a time per room.</b> If any part of your time is already booked, the booking is refused and tells you whose meeting it is. First come, first served; two people clicking the same slot together cannot both get it.</span></Li>
              <Li><span><b className="text-tertiary-800">Up to {maxHours} hours</b> in one booking; the end must be after the start.</span></Li>
              <Li><span><b className="text-tertiary-800">Not in the past.</b> A meeting that started up to {grace} minutes ago can still be booked (you walked in first); earlier than that cannot.</span></Li>
              <Li><span><b className="text-tertiary-800">Not more people than the room holds</b> (the number next to the room, <Users className="inline h-3 w-3" aria-hidden="true" />).</span></Li>
              <Li><span><b className="text-tertiary-800">At most {perRoom} bookings of one room per person per day.</b> The {perRoom + 1}th is refused; book another room instead.</span></Li>
              <Li><span>A room that is <b className="text-tertiary-800">switched off</b> cannot be booked.</span></Li>
            </ul>
          </Section>

          <Section icon={Clock} title="How many bookings can I make?" tone="amber">
            <div className="flex items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 ring-1 ring-inset ring-amber-100">
              <span className="font-heading text-2xl font-bold tabular-nums text-amber-700">{perRoom}</span>
              <span className="text-xs leading-snug text-amber-900"><b>bookings of the same room</b> per person in one day, at most.</span>
            </div>
            <ul className="mt-2.5 space-y-1.5">
              <Li><span>Need more meetings that day? <b className="text-tertiary-800">Book another room</b>; the limit is counted for each room on its own.</span></Li>
              <Li><span>A booking you cancel no longer counts, so you can book a new slot in its place.</span></Li>
              <Li><span>The day is the calendar day in India time; each booking can be up to {maxHours} hours.</span></Li>
              <Li><span><b className="text-tertiary-800">Repeating bookings:</b> each meeting is booked and checked on its own, up to {maxRepeat} meetings and about six months ahead. Dates someone else has are left out.</span></Li>
              <Li><span>Rooms are shared: book only what you will use, and cancel as soon as plans change.</span></Li>
            </ul>
          </Section>

          <Section icon={XCircle} title="Cancelling and changing" tone="slate">
            <ul className="space-y-1.5">
              <Li><span>You can cancel <b className="text-tertiary-800">your own</b> booking any time before it ends: from &quot;My upcoming bookings&quot;, or open the booking on the timeline.</span></Li>
              <Li><span>A repeating booking: cancel <b className="text-tertiary-800">only one meeting</b>, or <b className="text-tertiary-800">it and all later ones</b>.</span></Li>
              <Li><span>To change the time or room, cancel and book again.</span></Li>
              <Li><span>HR (and admins) can cancel any booking, for example when a room is needed for something urgent.</span></Li>
              <Li><span>A meeting that has already ended stays on the timeline as a record.</span></Li>
            </ul>
          </Section>

          <Section icon={Eye} title="Reading the timeline">
            <ul className="space-y-1.5">
              <Li><span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-primary-600 align-middle" />your booking, <span className="mx-1 inline-block h-2.5 w-2.5 rounded-sm bg-slate-500 align-middle" />someone else&apos;s, <span className="mx-1 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500 align-middle" />in progress now.</span></Li>
              <Li><span>A short meeting shows as a thin bar. <b className="text-tertiary-800">Hover over it or tap it</b> to see the name, time, who booked it, how many people and the note.</span></Li>
              <Li><span>The red line is the time now; the striped part of today has already passed.</span></Li>
              <Li><span>The timeline shows 08:00 to 21:00. &quot;Free now&quot; / &quot;In use now&quot; next to a room is live.</span></Li>
            </ul>
          </Section>

          <Section icon={Sparkles} title="Good practice">
            <ul className="space-y-1.5">
              <Li><span>Use a clear name (for example &quot;Client call - Acme&quot;) so others know what the room is used for.</span></Li>
              <Li><span>Start and end on time; leave the room as you found it.</span></Li>
              <Li><span>Need a room someone has booked? Hover over the booking to see who has it and ask them, or ask HR.</span></Li>
            </ul>
          </Section>

          <div className="flex flex-wrap items-start gap-3 rounded-xl border border-dashed border-tertiary-200 bg-white px-4 py-3 text-[13px] text-tertiary-600 md:col-span-2 xl:col-span-3">
            <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <b className="text-tertiary-800">Rooms are set up by HR.</b> {canManage ? 'You can add a room (Add room), and change, switch off or delete one with the pencil next to it. A room with meetings still to come cannot be deleted; switch it off instead, so nobody loses a booking.' : 'For a new room, a wrong capacity or a room that is out of order, ask HR.'}
            </p>
            {canManage && <span className="inline-flex items-center gap-1 rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] font-medium text-tertiary-600"><Trash2 className="h-3 w-3" aria-hidden="true" />HR / admin</span>}
          </div>
        </div>
      )}
    </section>
  );
}
