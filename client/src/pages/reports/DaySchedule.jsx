import useSavedState from '../../lib/useSavedState.js';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Modal from '../../components/ui/Modal.jsx';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const toMin = (hhmm) => {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const pct = (min) => `${(min / 1440) * 100}%`;
// A start / end pair as bars on a 0-24h track; an end at or before the start runs past midnight and wraps to the morning.
function segments(start, end) {
  const s = toMin(start);
  const e = toMin(end);
  if (s == null || e == null) return [];
  return e > s ? [[s, e]] : [[s, 1440], ...(e > 0 ? [[0, e]] : [])];
}
const span = (start, end) => {
  const s = toMin(start);
  const e = toMin(end);
  const mins = e > s ? e - s : 1440 - s + e;
  return `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
};

function Track({ segs, tone, label }) {
  return (
    <div className="relative h-7 flex-1 rounded bg-tertiary-50" aria-label={label}>
      {HOURS.map((h) => <span key={h} className="absolute top-0 h-full border-l border-tertiary-100" style={{ left: pct(h * 60) }} />)}
      {segs.map(([a, b], i) => <span key={i} className={`absolute top-1 h-5 rounded ${tone}`} style={{ left: pct(a), width: pct(b - a) }} />)}
    </div>
  );
}

function Row({ name, sub, checked, onToggle, children, indent }) {
  return (
    <div className={`flex items-center gap-3 py-1 ${indent ? 'pl-6' : ''}`}>
      <label className="flex w-60 shrink-0 items-start gap-2 text-sm">
        {onToggle ? <input type="checkbox" className="mt-1" checked={checked} onChange={onToggle} /> : <span className="w-4" />}
        <span className="min-w-0"><span className="block truncate font-medium text-tertiary-900">{name}</span>{sub && <span className="block truncate text-xs text-tertiary-500">{sub}</span>}</span>
      </label>
      {children}
    </div>
  );
}

/** Reports > Day schedule: the 24-hour day with the working hours of the projects you tick, and the shifts (and people on them) beside them. */
export default function DaySchedule() {
  const { pushError } = useAlerts();
  const [data, setData] = useState(null);
  // Saved as plain id lists (a Set does not survive localStorage - it is stored as {}), used as Sets here. null = all with hours.
  const [savedProjects, setSavedProjects] = useSavedState('reports.daySchedule.shownProjects', null);
  const [savedShifts, setSavedShifts] = useSavedState('reports.daySchedule.shownShifts', null);
  const shownProjects = useMemo(() => (Array.isArray(savedProjects) ? new Set(savedProjects) : null), [savedProjects]);
  const shownShifts = useMemo(() => (Array.isArray(savedShifts) ? new Set(savedShifts) : null), [savedShifts]);
  const setShownProjects = (set) => setSavedProjects(set ? [...set] : null);
  const setShownShifts = (set) => setSavedShifts(set ? [...set] : null);
  const [showPeople, setShowPeople] = useSavedState('reports.daySchedule.showPeople', true);
  // Two multi-select filters that work together: the projects to draw and the employees to show under their shifts (empty = everyone).
  const [selProjects, setSelProjects] = useSavedState('reports.daySchedule.selProjects', []);
  const [selPeople, setSelPeople] = useSavedState('reports.daySchedule.selPeople', []);
  // Picking projects also picks the people allocated to them today (switch off to choose the employees by hand).
  const [autoPeople, setAutoPeople] = useSavedState('reports.daySchedule.autoPeople', true);
  // Office and work type narrow the employees drawn, and the projects to those with such a person allocated today.
  const [office, setOffice] = useSavedState('reports.daySchedule.office', '');
  const [workMode, setWorkMode] = useSavedState('reports.daySchedule.workMode', '');
  const [noticeOpen, setNoticeOpen] = useState(false); // the list of projects without working hours and employees without a shift

  useEffect(() => {
    apiClient.get('/reports/day-schedule').then((res) => setData(res.data.data), (e) => pushError(apiErrorMessage(e, 'Could not load the schedule'), 'Load failed'));
  }, [pushError]);

  const withHours = useMemo(() => (data?.projects || []).filter((p) => p.start && p.end), [data]);
  const noHours = useMemo(() => (data?.projects || []).filter((p) => !(p.start && p.end)), [data]);
  const pOn = (id) => (shownProjects ? shownProjects.has(id) : true);
  const sOn = (id) => (shownShifts ? shownShifts.has(id) : true);
  const toggle = (set, setSet, all, id) => {
    const next = new Set(set || all);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSet(next);
  };
  const projectOptions = useMemo(() => (data?.projects || []).map((p) => ({ id: p.id, label: `${p.code ? `${p.code} ` : ''}${p.name}`, hint: [p.client, p.start && p.end ? null : 'no working hours'].filter(Boolean).join(' · ') || undefined })), [data]);
  const peopleOptions = useMemo(() => {
    const seen = new Map();
    (data?.shifts || []).forEach((sh) => sh.people.forEach((p) => { if (!seen.has(p.id)) seen.set(p.id, { id: p.id, label: p.name, hint: [p.employee_code, sh.name].filter(Boolean).join(' · ') }); }));
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [data]);
  // the people allocated today to the picked projects (only those who are on a shift can be drawn)
  const onShift = useMemo(() => new Set(peopleOptions.map((p) => p.id)), [peopleOptions]);
  const pickProjects = (ids) => {
    setSelProjects(ids);
    if (!autoPeople) return;
    const chosen = new Set();
    (data?.projects || []).filter((p) => ids.includes(p.id)).forEach((p) => (p.allocated || []).forEach((a) => { if (onShift.has(a.id)) chosen.add(a.id); }));
    setSelPeople([...chosen]);
  };
  const allocatedAway = (data?.projects || []).filter((p) => selProjects.includes(p.id)).flatMap((p) => (p.allocated || []).filter((a) => !onShift.has(a.id)).map((a) => a.name));
  const projectFilter = selProjects.length > 0;
  const peopleFilter = selPeople.length > 0;
  // picked projects with nobody on a shift allocated: show no employees (an empty pick would otherwise mean everyone)
  const noPeople = autoPeople && selProjects.length > 0 && !peopleFilter;
  const projectVisible = (id) => (!projectFilter || selProjects.includes(id)) && pOn(id);
  const workplaceFilter = Boolean(office || workMode);
  const fitsWorkplace = (p) => (!office || p.office_id === office) && (!workMode || p.work_mode === workMode);
  const projectInScope = (p) => (!projectFilter || selProjects.includes(p.id)) && (!workplaceFilter || (p.allocated || []).some(fitsWorkplace));
  const nowMin = (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })();

  if (!data) return <div className="py-10 text-center text-sm text-tertiary-500">Loading…</div>;
  const allProjectIds = withHours.map((p) => p.id);
  const allShiftIds = data.shifts.map((s) => s.id);

  const missingProjects = data.missing?.projects || [];
  const missingPeople = data.missing?.employees || [];
  const hasMissing = missingProjects.length > 0 || missingPeople.length > 0;

  return (
    <div className="space-y-4" data-testid="day-schedule">
      {hasMissing && (
        <div role="alert" data-testid="missing-hours-notice" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">Working hours are not set everywhere yet</p>
              <p className="text-xs">
                {missingProjects.length > 0 && <span data-testid="missing-projects-count">{missingProjects.length} project{missingProjects.length === 1 ? ' has' : 's have'} no working hours</span>}
                {missingProjects.length > 0 && missingPeople.length > 0 && ' · '}
                {missingPeople.length > 0 && <span data-testid="missing-people-count">{missingPeople.length} employee{missingPeople.length === 1 ? ' has' : 's have'} no shift added</span>}
                . They do not appear in the 24-hour day below.
              </p>
            </div>
          </div>
          <button type="button" className="btn-secondary" data-testid="see-missing" onClick={() => setNoticeOpen(true)}>See the list</button>
        </div>
      )}
      <Modal open={noticeOpen} wide title="Working hours still to be set" onClose={() => setNoticeOpen(false)} footer={<button type="button" className="btn-secondary" onClick={() => setNoticeOpen(false)}>Close</button>}>
        <div className="space-y-5" data-testid="missing-hours-list">
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">Projects with no working hours ({missingProjects.length})</h3>
            <p className="mt-0.5 text-[11px] text-tertiary-500">Set the start and end time of the project (Finance &gt; Projects &gt; open the project).</p>
            {missingProjects.length === 0 ? <p className="mt-2 text-sm text-tertiary-500">Every running project has its working hours.</p> : (
              <ul className="mt-2 max-h-56 divide-y divide-tertiary-100 overflow-auto rounded-xl border border-tertiary-100">
                {missingProjects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span><span className="font-medium text-tertiary-900">{p.code ? `${p.code} ` : ''}{p.name}</span>{p.client && <span className="block text-xs text-tertiary-500">{p.client}</span>}</span>
                    {p.on_hold && <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-[11px] text-tertiary-600">On hold</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-tertiary-500">Employees with no shift added ({missingPeople.length})</h3>
            <p className="mt-0.5 text-[11px] text-tertiary-500">Give each person a shift (People &gt; the employee &gt; Shift, shifts are made in HR Settings). Contractors follow their project&apos;s hours.</p>
            {missingPeople.length === 0 ? <p className="mt-2 text-sm text-tertiary-500">Every employee is on a shift.</p> : (
              <ul className="mt-2 max-h-56 divide-y divide-tertiary-100 overflow-auto rounded-xl border border-tertiary-100">
                {missingPeople.map((e) => (
                  <li key={e.membership_id} className="px-3 py-2 text-sm">
                    <span className="font-medium text-tertiary-900">{e.name}</span>
                    <span className="block text-xs text-tertiary-500">{[e.employee_code, e.team, e.department].filter(Boolean).join(' · ') || '—'}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </Modal>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card">
        <div className="w-64"><MultiSelectDropdown value={selProjects} onChange={pickProjects} options={projectOptions} placeholder="All projects" searchPlaceholder="Search projects…" emptyMessage="No project yet." /></div>
        <div className="w-64"><MultiSelectDropdown value={selPeople} onChange={setSelPeople} options={peopleOptions} placeholder="All employees" searchPlaceholder="Search employees…" emptyMessage="No employee is on a shift yet." /></div>
        <label className="flex items-center gap-2 text-sm text-tertiary-700" title="When you pick projects, the people allocated to them today are picked too"><input type="checkbox" checked={autoPeople} onChange={(e) => setAutoPeople(e.target.checked)} data-testid="auto-people" />Pick allocated people</label>
        <select value={office} onChange={(e) => setOffice(e.target.value)} aria-label="Office" className="rounded-xl border px-3 py-2 text-sm">
          <option value="">All offices</option>
          {(data.offices || []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <select value={workMode} onChange={(e) => setWorkMode(e.target.value)} aria-label="Work type" className="rounded-xl border px-3 py-2 text-sm">
          <option value="">All work types</option>
          <option value="onsite">On-site</option>
          <option value="hybrid">Hybrid</option>
          <option value="remote">Remote</option>
        </select>
        {(projectFilter || peopleFilter || workplaceFilter) && <button type="button" className="text-xs text-primary-700 underline" onClick={() => { setSelProjects([]); setSelPeople([]); setOffice(''); setWorkMode(''); }}>Clear filters</button>}
        <div className="flex w-full flex-wrap items-center gap-3 border-t border-tertiary-100 pt-3">
        <span className="text-sm font-medium text-tertiary-800">Show:</span>
        <button type="button" className="btn-secondary text-xs" onClick={() => setShownProjects(new Set(allProjectIds))}>All projects</button>
        <button type="button" className="btn-secondary text-xs" onClick={() => setShownProjects(new Set())}>No projects</button>
        <button type="button" className="btn-secondary text-xs" onClick={() => setShownShifts(new Set(allShiftIds))}>All shifts</button>
        <button type="button" className="btn-secondary text-xs" onClick={() => setShownShifts(new Set())}>No shifts</button>
        <label className="flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} />Show employees under each shift</label>
        </div>
      </div>

      {autoPeople && projectFilter && (
        <p className="text-xs text-tertiary-500" data-testid="auto-people-note">
          {peopleFilter ? `${selPeople.length} ${selPeople.length === 1 ? 'person' : 'people'} allocated to the picked ${selProjects.length === 1 ? 'project' : 'projects'} today.` : 'Nobody on a shift is allocated to the picked projects today.'}
          {allocatedAway.length > 0 && ` Allocated but not on a shift (so not drawn): ${[...new Set(allocatedAway)].join(', ')}.`}
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
        <div className="min-w-[920px]">
          <div className="flex items-end gap-3 pb-1">
            <div className="w-60 shrink-0" />
            <div className="relative h-5 flex-1">
              {HOURS.map((h) => <span key={h} className="absolute -translate-x-1/2 text-[10px] tabular-nums text-tertiary-500" style={{ left: pct(h * 60) }}>{String(h).padStart(2, '0')}</span>)}
              <span className="absolute right-0 text-[10px] text-tertiary-400">24</span>
            </div>
          </div>
          <div className="relative">
            <span className="pointer-events-none absolute z-10 w-px bg-red-400" style={{ left: `calc(15.75rem + (100% - 15.75rem) * ${nowMin / 1440})`, top: 0, bottom: 0 }} title="Now" />

            <h3 className="mb-1 mt-2 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Projects — working hours</h3>
            {withHours.length === 0 && <p className="py-2 text-sm text-tertiary-500">No project has working hours yet. Set Work start / end time in Finance &gt; Projects.</p>}
            {withHours.length > 0 && projectFilter && !withHours.some((p) => selProjects.includes(p.id)) && <p className="py-2 text-sm text-tertiary-500" data-testid="picked-no-hours">The picked {selProjects.length === 1 ? 'project has' : 'projects have'} no working hours set (Finance &gt; Projects), so there is no bar to draw. The people allocated to {selProjects.length === 1 ? 'it' : 'them'} are shown under their shifts.</p>}
            {withHours.length > 0 && workplaceFilter && !withHours.some(projectInScope) && <p className="py-2 text-sm text-tertiary-500">No project with working hours has a person of this office / work type allocated today.</p>}
            {withHours.filter(projectInScope).map((p) => (
              <Row key={p.id} name={`${p.code ? `${p.code} ` : ''}${p.name}`} sub={`${p.client || 'No client'} · ${p.start}–${p.end} (${span(p.start, p.end)})`} checked={projectVisible(p.id)} onToggle={() => toggle(shownProjects, setShownProjects, allProjectIds, p.id)}>
                <Track segs={projectVisible(p.id) ? segments(p.start, p.end) : []} tone={p.on_hold ? 'bg-amber-400/80' : 'bg-primary-500'} label={`${p.name} ${p.start} to ${p.end}`} />
              </Row>
            ))}

            <h3 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Employee shifts</h3>
            {data.shifts.length === 0 && <p className="py-2 text-sm text-tertiary-500">No shifts are set up yet (HR settings).</p>}
            {workplaceFilter && data.shifts.length > 0 && !data.shifts.some((sh) => sh.people.some(fitsWorkplace)) && <p className="py-2 text-sm text-tertiary-500">Nobody of this office / work type is on a shift.</p>}
            {peopleFilter && data.shifts.length > 0 && !data.shifts.some((sh) => sh.people.some((p) => selPeople.includes(p.id))) && <p className="py-2 text-sm text-tertiary-500">None of the selected employees is on a shift.</p>}
            {data.shifts.map((s) => {
              const atWorkplace = s.people.filter(fitsWorkplace);
              const people = noPeople ? [] : peopleFilter ? atWorkplace.filter((p) => selPeople.includes(p.id)) : atWorkplace;
              if ((peopleFilter || noPeople || workplaceFilter) && people.length === 0) return null;
              return (
                <div key={s.id}>
                  <Row name={s.name} sub={`${s.start}–${s.end} (${span(s.start, s.end)}) · ${atWorkplace.length} ${atWorkplace.length === 1 ? 'person' : 'people'}`} checked={sOn(s.id)} onToggle={() => toggle(shownShifts, setShownShifts, allShiftIds, s.id)}>
                    <Track segs={sOn(s.id) ? segments(s.start, s.end) : []} tone="bg-emerald-500" label={`${s.name} ${s.start} to ${s.end}`} />
                  </Row>
                  {sOn(s.id) && (showPeople || peopleFilter) && people.map((p) => (
                    <Row key={p.id} indent name={p.name} sub={[p.employee_code, p.team].filter(Boolean).join(' · ')}>
                      <Track segs={segments(s.start, s.end)} tone="bg-emerald-300" label={`${p.name} ${s.start} to ${s.end}`} />
                    </Row>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {noHours.length > 0 && (
        <p className="text-xs text-tertiary-500">
          {noHours.length} project{noHours.length === 1 ? ' has' : 's have'} no working hours yet: {noHours.slice(0, 8).map((p) => p.name).join(', ')}{noHours.length > 8 ? '…' : ''}. Add them under <Link to="/finance" className="text-primary-700 hover:underline">Finance &gt; Projects</Link> (Work start time / Work end time). They are for reporting only.
        </p>
      )}
    </div>
  );
}
