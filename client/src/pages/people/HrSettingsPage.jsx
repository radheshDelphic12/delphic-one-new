import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Download, FolderPlus, MapPin, Pencil, Plus, Settings2, Share2, Trash2, UsersRound } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { adminFor } from '../../lib/access.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import ProjectCalendarPanel, { AddProjectModal } from './ProjectCalendarPanel.jsx';
import { confirmAction } from '../../lib/confirmAction.js';

const TABS = [
  { key: 'departments', label: 'Departments', icon: UsersRound },
  { key: 'designations', label: 'Designations', icon: UsersRound },
  { key: 'teams', label: 'Teams', icon: UsersRound },
  { key: 'locations', label: 'Locations', icon: MapPin },
  { key: 'shifts', label: 'Shifts', icon: Settings2 },
  { key: 'calendars', label: 'Calendars', icon: CalendarDays },
];

const ENDPOINTS = {
  departments: '/departments',
  designations: '/designations',
  teams: '/teams',
  locations: '/orgs/locations',
  shifts: '/attendance/shifts',
  calendars: '/calendars',
};

function minutesToTime(value) {
  if (value === undefined || value === null) return '';
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function timeToMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function NameDrawer({ open, title, value, onClose, onSubmit, editing = false }) {
  const [name, setName] = useState(value || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setName(value || ''); }, [open, value]);
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try { await onSubmit(name.trim()); onClose(); } finally { setSaving(false); }
  }
  return <Drawer open={open} title={title} onClose={onClose} size="sm" tone={editing ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="settings-name-form" className="btn-primary" disabled={saving || !name.trim()}>{saving ? 'Saving...' : 'Save'}</button></>}><form id="settings-name-form" onSubmit={submit}><label className="block text-xs font-medium text-tertiary-600">Name<input required value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label></form></Drawer>;
}

// Team: name, department, lead, and how it sits on the org chart — the manager
// it reports to (used when it has no lead yet; otherwise the lead's own
// manager), open seats (drawn as vacant circles) and its order among siblings.
// `team` is null to add one, else the team being edited.
const EMPTY_TEAM = { name: '', department_id: '', lead_membership_id: '', manager_membership_id: '', open_positions: 0, sort_order: 0, projects_per_resource: '', openings: {} };

function TeamDrawer({ open, team, onClose, onSubmit }) {
  const [fields, setFields] = useState(EMPTY_TEAM);
  const [departments, setDepartments] = useState([]);
  const [members, setMembers] = useState([]);
  const [offices, setOffices] = useState([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    setFields(team ? {
      name: team.name,
      department_id: team.department_id || '',
      lead_membership_id: team.lead_membership_id || '',
      manager_membership_id: team.manager_membership_id || '',
      open_positions: team.open_positions ?? 0,
      sort_order: team.sort_order ?? 0,
      projects_per_resource: team.projects_per_resource ?? '',
      openings: Object.fromEntries((team.office_openings || []).map((o) => [o.location_id, o.positions])),
    } : EMPTY_TEAM);
    apiClient.get('/orgs/locations').then(({ data }) => setOffices(data.data || [])).catch(() => setOffices([]));
    apiClient.get('/departments').then(({ data }) => setDepartments(data.data || [])).catch(() => setDepartments([]));
    apiClient.get('/orgs/memberships').then(({ data }) => setMembers(data.data || [])).catch(() => setMembers([]));
  }, [open, team]);
  function set(key, value) { setFields((current) => ({ ...current, [key]: value })); }
  const placed = Object.values(fields.openings).reduce((sum, v) => sum + (Number(v) || 0), 0);
  const overPlaced = placed > (Number(fields.open_positions) || 0);
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({
        name: fields.name.trim(),
        department_id: fields.department_id || null,
        lead_membership_id: fields.lead_membership_id || null,
        manager_membership_id: fields.manager_membership_id || null,
        open_positions: Number(fields.open_positions) || 0,
        // Not sent until the offices are loaded, so a slow or failed load cannot wipe the split.
        ...(offices.length ? { office_openings: offices.map((o) => ({ location_id: o.id, positions: Number(fields.openings[o.id]) || 0 })).filter((o) => o.positions > 0) } : {}),
        sort_order: Number(fields.sort_order) || 0,
        // Blank = the company default (People → Capacity & Allocation).
        projects_per_resource: fields.projects_per_resource === '' ? null : Number(fields.projects_per_resource),
      });
      onClose();
    } catch {
      // onSubmit already showed the error; keep the drawer open to fix it.
    } finally {
      setSaving(false);
    }
  }
  const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
  const label = 'block text-xs font-medium text-tertiary-600';
  const people = members.map((m) => <option key={m.id} value={m.id}>{m.person?.name}</option>);
  return (
    <Drawer
      open={open}
      title={team ? `Edit ${team.name}` : 'Add team'}
      onClose={onClose}
      size="sm"
      tone={team ? 'edit' : 'create'}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="team-form" className="btn-primary" disabled={saving || !fields.name.trim() || overPlaced}>{saving ? 'Saving...' : team ? 'Save team' : 'Add team'}</button></>}
    >
      <form id="team-form" onSubmit={submit} className="space-y-3">
        <label className={label}>Name<input required value={fields.name} onChange={(event) => set('name', event.target.value)} className={input} /></label>
        <label className={label}>Department<select value={fields.department_id} onChange={(event) => set('department_id', event.target.value)} className={input}><option value="">No department</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className={label}>Team lead<select value={fields.lead_membership_id} onChange={(event) => set('lead_membership_id', event.target.value)} className={input}><option value="">No lead</option>{people}</select></label>
        <fieldset className="space-y-3 rounded-xl border border-tertiary-100 p-3">
          <legend className="px-1 text-xs font-semibold text-tertiary-700">Org chart</legend>
          <label className={label}>
            Reports to
            <select value={fields.manager_membership_id} onChange={(event) => set('manager_membership_id', event.target.value)} className={input}><option value="">The team lead&apos;s manager</option>{people}</select>
            <span className="mt-1 block font-normal text-tertiary-400">Used when the team has no lead yet. With neither, the team shows on its own above the chart.</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={label}>Open positions<input type="number" min="0" max="50" value={fields.open_positions} onChange={(event) => set('open_positions', event.target.value)} className={input} /></label>
            <label className={label}>Display order<input type="number" min="0" max="9999" value={fields.sort_order} onChange={(event) => set('sort_order', event.target.value)} className={input} /></label>
            <label className={label}>
              Projects per resource <span className="font-normal text-tertiary-400">(optional)</span>
              <input type="number" min="0.1" max="20" step="0.1" value={fields.projects_per_resource} onChange={(event) => set('projects_per_resource', event.target.value)} placeholder="Company default" className={input} />
              <span className="mt-1 block font-normal text-tertiary-400">Team capacity = members × this. Blank uses the company default.</span>
            </label>
          </div>
          {offices.length > 0 && Number(fields.open_positions) > 0 && (
            <div data-testid="team-office-openings">
              <p className={label}>Open positions by office</p>
              <div className="mt-1 grid grid-cols-2 gap-3">
                {offices.map((o) => <label key={o.id} className={label}>{o.name}<input type="number" min="0" max="50" value={fields.openings[o.id] ?? ''} placeholder="0" onChange={(event) => set('openings', { ...fields.openings, [o.id]: event.target.value })} className={input} /></label>)}
              </div>
              <p className={`mt-1 text-xs ${overPlaced ? 'text-danger-600' : 'text-tertiary-400'}`}>{overPlaced ? `The offices add up to ${placed}, more than the ${Number(fields.open_positions) || 0} open positions.` : `${(Number(fields.open_positions) || 0) - placed} not given to an office yet.`}</p>
            </div>
          )}
          <p className="text-xs text-tertiary-400">Open positions show as vacant (purple) circles — the lead&apos;s seat first when there is no lead. Lower order numbers sit further left.</p>
        </fieldset>
      </form>
    </Drawer>
  );
}

// Add (no `location`) or edit (`location` set) one office location. "Default
// location" is exclusive: ticking it moves the default here.
function LocationDrawer({ open, location = null, onClose, onSubmit }) {
  const isEditing = Boolean(location);
  const [fields, setFields] = useState({ name: '', city: '', country: '', address: '', legal_name: '', letter_prefix: '', registration_info: '', is_default: false });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setFields(location ? { name: location.name, city: location.city || '', country: location.country || '', address: location.address || '', legal_name: location.legal_name || '', letter_prefix: location.letter_prefix || '', registration_info: location.registration_info || '', is_default: location.is_default } : { name: '', city: '', country: '', address: '', legal_name: '', letter_prefix: '', registration_info: '', is_default: false });
  }, [open, location]);
  function set(key, value) { setFields((current) => ({ ...current, [key]: value })); }
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSubmit({ name: fields.name.trim(), city: fields.city.trim() || (isEditing ? null : undefined), country: fields.country.trim() || (isEditing ? null : undefined), address: fields.address.trim() || (isEditing ? null : undefined), legal_name: fields.legal_name.trim() || (isEditing ? null : undefined), letter_prefix: fields.letter_prefix.trim() || (isEditing ? null : undefined), registration_info: fields.registration_info.trim() || (isEditing ? null : undefined), is_default: fields.is_default });
      onClose();
    } finally { setSaving(false); }
  }
  const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
  return (
    <Drawer open={open} title={isEditing ? `Edit ${location.name}` : 'Add location'} onClose={onClose} size="sm" tone={isEditing ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="location-form" className="btn-primary" disabled={saving || !fields.name.trim()}>{saving ? 'Saving...' : isEditing ? 'Save changes' : 'Add location'}</button></>}>
      <form id="location-form" onSubmit={submit} className="space-y-4">
        <label className="block text-xs font-medium text-tertiary-600">Location name<input required value={fields.name} onChange={(event) => set('name', event.target.value)} className={input} /></label>
        <label className="block text-xs font-medium text-tertiary-600">City<input value={fields.city} onChange={(event) => set('city', event.target.value)} className={input} /></label>
        <label className="block text-xs font-medium text-tertiary-600">Country<input value={fields.country} onChange={(event) => set('country', event.target.value)} className={input} /></label>
        <label className="block text-xs font-medium text-tertiary-600">Complete address<textarea rows={3} maxLength={500} value={fields.address} onChange={(event) => set('address', event.target.value)} placeholder="Building, street, area, city, state, PIN code" className={input} /></label>
        <fieldset className="space-y-3 rounded-xl border border-primary-100 bg-primary-50/30 p-3" data-testid="letterhead-fields">
          <legend className="px-1 text-xs font-semibold text-tertiary-700">On letters and documents</legend>
          <label className="block text-xs font-medium text-tertiary-600">Company name for this office<input value={fields.legal_name} onChange={(event) => set('legal_name', event.target.value)} className={input} placeholder="e.g. Delphic Global Private Limited (India), Delphic Global LLC (Dubai)" maxLength={150} /></label>
          <label className="block text-xs font-medium text-tertiary-600">Letter number prefix<input value={fields.letter_prefix} onChange={(event) => set('letter_prefix', event.target.value)} className={input} placeholder="e.g. DGPL" maxLength={12} /><span className="mt-0.5 block text-[11px] text-tertiary-500">Used instead of the template prefix in the letter number, e.g. DGPL/Appo/ahmedabad/0001.</span></label>
          <label className="block text-xs font-medium text-tertiary-600">Registration line (printed at the foot of the page)<input value={fields.registration_info} onChange={(event) => set('registration_info', event.target.value)} className={input} placeholder="e.g. CIN U72900MP2020PTC000000 | GSTIN 23AABCD1234E1Z5" maxLength={300} /></label>
          <p className="text-[11px] text-tertiary-500">A letter issued for this office shows this name, the office at the top, and every office at the foot of each page. Leave the company name empty to use the company&apos;s own name.</p>
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" checked={fields.is_default} onChange={(event) => set('is_default', event.target.checked)} /> Default location <span className="text-xs text-tertiary-400">(only one — replaces the current default)</span></label>
      </form>
    </Drawer>
  );
}

function ShiftDrawer({ open, shift = null, onClose, onSubmit }) {
  const [fields, setFields] = useState({ name: '', start: '09:00', end: '18:00', grace_minutes: 15 });
  const [saving, setSaving] = useState(false);
  // a shift being edited fills the form with its own times
  useEffect(() => {
    if (!open) return;
    setFields(shift ? { name: shift.name, start: minutesToTime(shift.start_minutes), end: minutesToTime(shift.end_minutes), grace_minutes: shift.grace_minutes } : { name: '', start: '09:00', end: '18:00', grace_minutes: 15 });
  }, [open, shift]);
  function set(key, value) { setFields((current) => ({ ...current, [key]: value })); }
  async function submit(event) { event.preventDefault(); setSaving(true); try { await onSubmit({ name: fields.name.trim(), start_minutes: timeToMinutes(fields.start), end_minutes: timeToMinutes(fields.end), grace_minutes: Number(fields.grace_minutes) }); onClose(); } finally { setSaving(false); } }
  return <Drawer open={open} title={shift ? `Edit ${shift.name}` : 'Add shift'} onClose={onClose} size="sm" tone={shift ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="shift-form" className="btn-primary" disabled={saving || !fields.name.trim()}>{saving ? 'Saving...' : shift ? 'Save shift' : 'Add shift'}</button></>}><form id="shift-form" onSubmit={submit} className="space-y-3"><label className="block text-xs font-medium text-tertiary-600">Name<input required value={fields.name} onChange={(event) => set('name', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><div className="grid grid-cols-2 gap-3"><label className="text-xs font-medium text-tertiary-600">Start<input type="time" value={fields.start} onChange={(event) => set('start', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><label className="text-xs font-medium text-tertiary-600">End<input type="time" value={fields.end} onChange={(event) => set('end', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label></div><label className="block text-xs font-medium text-tertiary-600">Grace period in minutes<input type="number" min="0" max="120" value={fields.grace_minutes} onChange={(event) => set('grace_minutes', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label></form></Drawer>;
}

// Handles both create (calendar prop absent) and edit (calendar prop set) —
// same fields either way, only the title/submit label and create-vs-update
// call differ.
export function CalendarDrawer({ open, calendar, onClose, onSubmit }) {
  const isEditing = Boolean(calendar);
  const [fields, setFields] = useState({ name: '', kind: 'internal', is_default: false, location_id: '', department_id: '' });
  const [locations, setLocations] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [saving, setSaving] = useState(false);
  function set(key, value) { setFields((current) => ({ ...current, [key]: value })); }
  useEffect(() => {
    if (!open) return;
    apiClient.get('/orgs/locations').then(({ data }) => setLocations(data.data || [])).catch(() => setLocations([]));
    apiClient.get('/departments').then(({ data }) => setDepartments(data.data || [])).catch(() => setDepartments([]));
    setFields(calendar
      ? { name: calendar.name, kind: calendar.kind, is_default: calendar.is_default, location_id: calendar.location?.id || '', department_id: calendar.department?.id || '' }
      : { name: '', kind: 'internal', is_default: false, location_id: '', department_id: '' });
  }, [open, calendar]);
  async function submit(event) { event.preventDefault(); setSaving(true); try { await onSubmit({ ...fields, location_id: fields.location_id || null, department_id: fields.department_id || null }); onClose(); } finally { setSaving(false); } }
  return <Drawer open={open} title={isEditing ? `Edit ${calendar?.name || 'calendar'}` : 'Add calendar'} onClose={onClose} size="sm" tone={isEditing ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="calendar-form" className="btn-primary" disabled={saving || !fields.name.trim()}>{saving ? 'Saving...' : isEditing ? 'Save changes' : 'Add calendar'}</button></>}><form id="calendar-form" onSubmit={submit} className="space-y-3"><label className="block text-xs font-medium text-tertiary-600">Name<input required value={fields.name} onChange={(event) => set('name', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><label className="block text-xs font-medium text-tertiary-600">Kind<select value={fields.kind} onChange={(event) => set('kind', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm"><option value="internal">Internal</option><option value="client">Client</option><option value="custom">Custom</option></select></label><label className="block text-xs font-medium text-tertiary-600">Office location / zone <span className="font-normal text-tertiary-400">(optional - leave empty for a client calendar)</span><select value={fields.location_id} onChange={(event) => set('location_id', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm"><option value="">No location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label><label className="block text-xs font-medium text-tertiary-600">Standard calendar for department <span className="font-normal text-tertiary-400">(optional - e.g. non-IT staff)</span><select value={fields.department_id} onChange={(event) => set('department_id', event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm"><option value="">No department</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label><label className="flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" checked={fields.is_default} onChange={(event) => set('is_default', event.target.checked)} /> Standard holiday calendar <span className="text-xs text-tertiary-400">(the one calendar everyone follows unless a department, office or personal calendar applies — replaces the current standard)</span></label></form></Drawer>;
}

// Same create/edit dual-purpose pattern as CalendarDrawer above.
function HolidayFormDrawer({ open, holiday, calendarName, onClose, onSubmit }) {
  const isEditing = Boolean(holiday);
  const [date, setDate] = useState('');
  const [label, setLabel] = useState('');
  const [workingDay, setWorkingDay] = useState(false);
  const [shareAll, setShareAll] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    setShareAll(false);
    setDate(holiday ? String(holiday.date).slice(0, 10) : '');
    setLabel(holiday?.label || '');
    setWorkingDay(Boolean(holiday?.is_working_day));
  }, [open, holiday]);
  async function submit(event) { event.preventDefault(); setSaving(true); try { await onSubmit({ date, label, is_working_day: workingDay, ...(!isEditing && shareAll && !workingDay ? { applies_to_all: true } : {}) }); onClose(); } finally { setSaving(false); } }
  return <Drawer open={open} title={isEditing ? 'Edit holiday' : `Add holiday to ${calendarName || 'calendar'}`} onClose={onClose} size="sm" tone={isEditing ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="holiday-form" className="btn-primary" disabled={saving || !date || !label.trim()}>{saving ? 'Saving...' : isEditing ? 'Save changes' : 'Add holiday'}</button></>}><form id="holiday-form" onSubmit={submit} className="space-y-3"><label className="block text-xs font-medium text-tertiary-600">Date<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><label className="block text-xs font-medium text-tertiary-600">Label<input required value={label} onChange={(event) => setLabel(event.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" /></label><label className="flex items-start gap-2 text-sm text-tertiary-700"><input type="checkbox" className="mt-1" checked={workingDay} onChange={(event) => setWorkingDay(event.target.checked)} /><span>Working day exception<span className="block text-xs text-tertiary-500">This date is a WORKING day on this calendar although it would normally be off — e.g. a client that works this Saturday / Sunday. Use it on client/project calendars; the employee&apos;s company calendar is unchanged, and their hours that day go to overtime / comp off.</span></span></label>{!isEditing && !workingDay && <label className="flex items-start gap-2 text-sm text-tertiary-700"><input type="checkbox" className="mt-1" checked={shareAll} onChange={(event) => setShareAll(event.target.checked)} /><span>Applies to all calendars<span className="block text-xs text-tertiary-500">Also put this holiday on every other holiday calendar of the company (every office), so it shows in attendance, leave and the project calendars alike.</span></span></label>}</form></Drawer>;
}

/**
 * Full holiday list for one calendar — grouped by month so "which date is a
 * holiday, in which month" is readable at a glance, with edit/delete per
 * holiday. Replaces the old bottom-corner popup, which only ever showed a
 * bare list with no way to change anything once added.
 */
export function HolidaysDrawer({ calendar, holidays, onClose, onAdd, onUpdate, onDelete, onExport, onShare }) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState(null);

  const grouped = useMemo(() => {
    const byMonth = new Map();
    for (const h of holidays) {
      const key = new Date(`${String(h.date).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      if (!byMonth.has(key)) byMonth.set(key, []);
      byMonth.get(key).push(h);
    }
    return byMonth;
  }, [holidays]);

  return (
    <Drawer open={Boolean(calendar)} title={calendar ? `${calendar.name} — holidays` : 'Holidays'} onClose={onClose} size="lg">
      {calendar && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-tertiary-500">
              <span className="capitalize">{calendar.kind}</span> · {calendar.location?.name || 'Not tied to a location'}
            </p>
            <span className="flex gap-2">
              <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-xs" onClick={() => onExport(calendar)} disabled={holidays.length === 0}>
                <Download className="h-3.5 w-3.5" /> Export to Excel
              </button>
              <button type="button" className="btn-primary inline-flex items-center gap-1.5 text-xs" onClick={() => setFormOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add holiday
              </button>
            </span>
          </div>

          {holidays.length === 0 ? (
            <EmptyState icon={CalendarDays} title="No holidays configured" description="Add the first holiday for this calendar above." />
          ) : (
            Array.from(grouped.entries()).map(([month, rows]) => (
              <div key={month}>
                <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tertiary-400">{month}</h4>
                <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 bg-white shadow-card">
                  {rows.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
                      <span className="text-tertiary-700">
                        <span className="font-medium text-tertiary-900">
                          {new Date(`${String(h.date).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' })}
                        </span>
                        {' — '}{h.label}
                        {h.is_working_day && <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">Working day</span>}
                        {h.applies_to_all && <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700" title={h.copy_of_id ? 'A copy of a holiday shared from another calendar' : 'Shared with every calendar'}>{h.copy_of_id ? 'Shared (copy)' : 'All calendars'}</span>}
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {onShare && !h.is_working_day && !h.copy_of_id && (
                          <button type="button" aria-label={h.applies_to_all ? 'Stop sharing holiday' : 'Share holiday with all calendars'} title={h.applies_to_all ? 'Stop sharing with the other calendars' : 'Share with all calendars'} className={`rounded-lg p-1.5 hover:bg-tertiary-50 ${h.applies_to_all ? 'text-green-600' : 'text-tertiary-400 hover:text-tertiary-700'}`} onClick={() => onShare(h, !h.applies_to_all)}>
                            <Share2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button type="button" aria-label="Edit holiday" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-tertiary-50 hover:text-tertiary-700" onClick={() => setEditingHoliday(h)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" aria-label="Delete holiday" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => onDelete(h)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
      <HolidayFormDrawer
        open={formOpen || Boolean(editingHoliday)}
        holiday={editingHoliday}
        calendarName={calendar?.name}
        onClose={() => { setFormOpen(false); setEditingHoliday(null); }}
        onSubmit={(payload) => (editingHoliday ? onUpdate(editingHoliday, payload) : onAdd(payload))}
      />
    </Drawer>
  );
}

/** `only` (optional): show just these tabs and keep the tab in local state, so the page can sit inside another screen (a company's own settings). */
export default function HrSettingsPage({ only = null, onChanged = null } = {}) {
  const { user } = useAuth();
  const { pushError, pushInfo } = useAlerts();
  const [params, setParams] = useSearchParams();
  const tabList = only ? only.map((key) => TABS.find((item) => item.key === key)).filter(Boolean) : TABS;
  const [localTab, setLocalTab] = useState(tabList[0]?.key || 'departments');
  const requestedTab = only ? localTab : params.get('tab') || 'departments';
  const tab = tabList.some((item) => item.key === requestedTab) ? requestedTab : tabList[0]?.key || 'departments';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawer, setDrawer] = useState(null);
  const [editingCalendar, setEditingCalendar] = useState(null);
  const [holidayCalendar, setHolidayCalendar] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [projectsRefresh, setProjectsRefresh] = useState(0);

  async function load() {
    setLoading(true);
    try {
      const { data } = await apiClient.get(ENDPOINTS[tab]);
      setRows(data.data || []);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load HR settings'), 'Something went wrong');
    } finally { setLoading(false); }
  }

  useEffect(() => { load(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // lets a screen that embeds this page (a company's Teams & reporting) refresh what depends on the list
  useEffect(() => { onChanged?.(); }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  // Departments, designations and shifts: edit one in place
  const [editingRow, setEditingRow] = useState(null);
  async function saveEdit(payload) {
    try {
      const { data } = await apiClient.patch(`${ENDPOINTS[tab]}/${editingRow.id}`, payload);
      setRows((current) => current.map((r) => (r.id === data.data.id ? { ...r, ...data.data } : r)));
      pushInfo(`${data.data.name} saved`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to save the change'), 'Something went wrong');
      throw err;
    }
  }
  // delete: refused by the server (with the reason) while the department / designation / shift is still in use
  async function deleteRow(row) {
    if (!await confirmAction(`Delete ${row.name}?`)) return;
    try {
      await apiClient.delete(`${ENDPOINTS[tab]}/${row.id}`);
      setRows((current) => current.filter((r) => r.id !== row.id));
      pushInfo(`${row.name} deleted`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not delete it'), 'Not deleted');
    }
  }
  const deleteButton = (row, label) => <button type="button" aria-label={label} data-testid="hr-setting-delete" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => deleteRow(row)}><Trash2 className="h-3.5 w-3.5" /></button>;
  const editButton = (row, label) => <button type="button" aria-label={label} data-testid="hr-setting-edit" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditingRow(row)}><Pencil className="h-3.5 w-3.5" /></button>;

  const [editingTeam, setEditingTeam] = useState(null);
  async function updateTeam(payload) {
    try {
      const { data } = await apiClient.patch(`/teams/${editingTeam.id}`, payload);
      setRows((current) => current.map((r) => (r.id === data.data.id ? data.data : r)));
      pushInfo(`${data.data.name} saved`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update team'), 'Something went wrong');
      throw err;
    }
  }
  async function createResource(payload) {
    try { const { data } = await apiClient.post(ENDPOINTS[tab], payload); setRows((current) => [...current, data.data]); setDrawer(null); pushInfo('HR setting created'); } catch (err) { pushError(apiErrorMessage(err, 'Failed to create HR setting'), 'Something went wrong'); }
  }

  // Locations: the default is exclusive, so reload after a change to show where it moved.
  const [editingLocation, setEditingLocation] = useState(null);
  async function saveLocation(location, payload) {
    try {
      await apiClient.patch(`/orgs/locations/${location.id}`, payload);
      pushInfo(payload.is_default && Object.keys(payload).length === 1 ? `${location.name} is now the default location` : 'Location updated');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the location'), 'Something went wrong');
      throw err;
    }
  }
  async function deleteLocation(location) {
    if (!await confirmAction(`Delete ${location.name}?`)) return;
    try {
      await apiClient.delete(`/orgs/locations/${location.id}`);
      pushInfo(`${location.name} deleted`);
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete the location'), 'Could not delete');
    }
  }

  async function saveCalendarEdit(payload) {
    try {
      const { data } = await apiClient.patch(`/calendars/${editingCalendar.id}`, payload);
      setRows((current) => current.map((r) => (r.id === data.data.id ? { ...r, ...data.data } : r)));
      setEditingCalendar(null);
      pushInfo('Calendar updated');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update calendar'), 'Something went wrong');
    }
  }

  async function deleteTeam(team) {
    try {
      await apiClient.delete(`/teams/${team.id}`);
      setRows((current) => current.filter((r) => r.id !== team.id));
      pushInfo(`${team.name} deleted`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete team'), 'Something went wrong');
    }
  }

  async function deleteCalendar(calendar) {
    try {
      await apiClient.delete(`/calendars/${calendar.id}`);
      setRows((current) => current.filter((r) => r.id !== calendar.id));
      pushInfo(`${calendar.name} deleted`);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete calendar'), 'Something went wrong');
    }
  }

  async function openHolidays(calendar) {
    setHolidayCalendar(calendar);
    try { const { data } = await apiClient.get(`/calendars/${calendar.id}/holidays`); setHolidays(data.data || []); } catch (err) { pushError(apiErrorMessage(err, 'Failed to load holidays'), 'Something went wrong'); }
  }

  async function shareHoliday(holiday, share) {
    try {
      const { data } = await apiClient.post(`/calendars/${holidayCalendar.id}/holidays/${holiday.id}/share`, { share });
      pushInfo(share ? `Shared with ${data.copied} other calendar${data.copied === 1 ? '' : 's'}${data.kept ? ` (${data.kept} already had something that day)` : ''}` : 'Not shared any more');
      await openHolidays(holidayCalendar);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not change sharing'), 'Something went wrong');
    }
  }

  async function addHoliday(payload) {
    try {
      const { data } = await apiClient.post(`/calendars/${holidayCalendar.id}/holidays`, payload);
      if (payload.applies_to_all) await openHolidays(holidayCalendar);
      setHolidays((current) => [...current, data.data].sort((a, b) => (a.date < b.date ? -1 : 1)));
      setRows((current) => current.map((r) => (r.id === holidayCalendar.id ? { ...r, _count: { ...r._count, holidays: (r._count?.holidays || 0) + 1 } } : r)));
      pushInfo('Holiday added');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to add holiday'), 'Something went wrong');
    }
  }

  async function updateHoliday(holiday, payload) {
    try {
      const { data } = await apiClient.patch(`/calendars/${holidayCalendar.id}/holidays/${holiday.id}`, payload);
      setHolidays((current) => current.map((h) => (h.id === holiday.id ? data.data : h)).sort((a, b) => (a.date < b.date ? -1 : 1)));
      pushInfo('Holiday updated');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update holiday'), 'Something went wrong');
    }
  }

  async function exportHolidays(calendar) {
    try {
      const { data: blob } = await apiClient.get(`/calendars/${calendar.id}/holidays/export`, { responseType: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${calendar.name.replace(/[^\w.-]+/g, '-').toLowerCase()}-holidays.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to export holidays'), 'Export failed');
    }
  }

  async function deleteHoliday(holiday) {
    try {
      await apiClient.delete(`/calendars/${holidayCalendar.id}/holidays/${holiday.id}`);
      setHolidays((current) => current.filter((h) => h.id !== holiday.id));
      setRows((current) => current.map((r) => (r.id === holidayCalendar.id ? { ...r, _count: { ...r._count, holidays: Math.max(0, (r._count?.holidays || 1) - 1) } } : r)));
      pushInfo('Holiday deleted');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to delete holiday'), 'Something went wrong');
    }
  }

  const canManage = adminFor(user, 'hr_settings.update');
  const names = { departments: 'department', designations: 'designation' };
  const columns = tab === 'departments' || tab === 'designations'
    ? [{ key: 'name', header: 'Name' }, { key: 'created', header: 'Created', render: (row) => new Date(row.created_at).toLocaleDateString() }, ...(canManage ? [{ key: 'actions', header: '', render: (row) => <span className="flex justify-end gap-1">{editButton(row, `Edit ${names[tab]}`)}{deleteButton(row, `Delete ${names[tab]}`)}</span> }] : [])]
    : tab === 'teams'
    ? [
        { key: 'name', header: 'Team' },
        { key: 'department', header: 'Department', render: (row) => row.department?.name || 'Not set' },
        { key: 'lead', header: 'Team lead', render: (row) => row.lead?.person?.name || 'Not set' },
        { key: 'members', header: 'Members', render: (row) => row.member_count ?? 0 },
        { key: 'manager', header: 'Reports to', render: (row) => row.manager?.person?.name || <span className="text-tertiary-400">Lead&apos;s manager</span> },
        { key: 'open', header: 'Open positions', render: (row) => <>{row.open_positions || 0}{row.office_openings?.length > 0 && <span className="block text-xs text-tertiary-500">{row.office_openings.map((o) => `${o.location_name} ${o.positions}`).join(', ')}</span>}</> },
        { key: 'order', header: 'Order', render: (row) => row.sort_order ?? 0 },
        { key: 'capacity', header: 'Projects / resource', render: (row) => (row.projects_per_resource ?? <span className="text-tertiary-400">default</span>) },
        ...(canManage ? [{ key: 'actions', header: '', render: (row) => <span className="flex justify-end gap-1"><button type="button" aria-label="Edit team" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditingTeam(row)}><Pencil className="h-3.5 w-3.5" /></button><button type="button" aria-label="Delete team" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => deleteTeam(row)}><Trash2 className="h-3.5 w-3.5" /></button></span> }] : []),
      ]
    : tab === 'locations'
    ? [
        { key: 'name', header: 'Location' },
        { key: 'city', header: 'City', render: (row) => row.city || 'Not set' },
        { key: 'country', header: 'Country', render: (row) => row.country || 'Not set' },
        { key: 'address', header: 'Address', render: (row) => row.address || <span className="text-tertiary-400">Not set</span> },
        { key: 'default', header: 'Default', render: (row) => (row.is_default ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700">Default</span> : <span className="text-tertiary-400">—</span>) },
        ...(canManage ? [{ key: 'actions', header: '', render: (row) => (
          <span className="flex justify-end gap-1">
            {!row.is_default && <button type="button" className="btn-ghost text-xs" onClick={() => saveLocation(row, { is_default: true })}>Make default</button>}
            <button type="button" aria-label="Edit location" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditingLocation(row)}><Pencil className="h-3.5 w-3.5" /></button>
            <button type="button" aria-label="Delete location" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => deleteLocation(row)}><Trash2 className="h-3.5 w-3.5" /></button>
          </span>
        ) }] : []),
      ]
    : tab === 'shifts'
    ? [{ key: 'name', header: 'Shift' }, { key: 'hours', header: 'Hours', render: (row) => `${minutesToTime(row.start_minutes)} - ${minutesToTime(row.end_minutes)}` }, { key: 'grace', header: 'Grace', render: (row) => `${row.grace_minutes}m` }, ...(canManage ? [{ key: 'actions', header: '', render: (row) => <span className="flex justify-end gap-1">{editButton(row, 'Edit shift')}{deleteButton(row, 'Delete shift')}</span> }] : [])]
    : [
        { key: 'name', header: 'Calendar', render: (row) => <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => openHolidays(row)}>{row.name}</button> },
        { key: 'kind', header: 'Kind', render: (row) => <span className="capitalize">{row.kind}</span> },
        { key: 'location', header: 'Zone / Location', render: (row) => row.location?.name || 'Not tied to a location' },
        { key: 'department', header: 'Department', render: (row) => row.department?.name || '-' },
        { key: 'default', header: 'Standard', render: (row) => (row.is_default ? <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700">Standard</span> : '—') },
        { key: 'holidays', header: 'Holidays', render: (row) => <button type="button" className="text-primary-700 hover:underline" onClick={() => openHolidays(row)}>{row._count?.holidays ?? 0}</button> },
        {
          key: 'actions',
          header: 'Actions',
          render: (row) => (
            <div className="flex items-center gap-1">
              <button type="button" className="btn-ghost text-xs" onClick={() => openHolidays(row)}>View holidays</button>
              {canManage && (
                <>
                  <button type="button" aria-label="Edit calendar" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-tertiary-50 hover:text-tertiary-700" onClick={() => setEditingCalendar(row)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" aria-label="Delete calendar" className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => deleteCalendar(row)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          ),
        },
      ];

  return <div className="space-y-4">
    <div className="flex flex-wrap gap-1 border-b border-tertiary-200">{tabList.map(({ key, label, icon: Icon }) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-tertiary-500'}`} onClick={() => (only ? setLocalTab(key) : setParams({ section: 'hr-settings', tab: key }))}><Icon className="h-4 w-4" />{label}</button>)}</div>
    <div className="flex flex-wrap justify-end gap-2">{canManage && <button type="button" className={tab === 'calendars' ? 'btn-secondary inline-flex items-center gap-2' : 'btn-primary inline-flex items-center gap-2'} onClick={() => setDrawer(tab)}><Plus className="h-4 w-4" /> Add {names[tab] || tab.slice(0, -1)}</button>}{canManage && tab === 'calendars' && <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setAddProjectOpen(true)}><FolderPlus className="h-4 w-4" /> Add Project</button>}</div>
    {!loading && rows.length === 0 ? <EmptyState icon={Settings2} title={`No ${tab} configured`} description="Create the first setting when your organization is ready." action={canManage ? <button type="button" className="btn-secondary" onClick={() => setDrawer(tab)}>Add {names[tab] || tab.slice(0, -1)}</button> : null} /> : <DataTable columns={columns} rows={rows} loading={loading} emptyLabel={`No ${tab} configured`} />}
    <NameDrawer open={drawer === 'departments' || drawer === 'designations'} title={`Add ${names[tab] || 'setting'}`} onClose={() => setDrawer(null)} value="" onSubmit={(name) => createResource({ name })} />
    <TeamDrawer open={drawer === 'teams'} team={null} onClose={() => setDrawer(null)} onSubmit={createResource} />
    <TeamDrawer open={Boolean(editingTeam)} team={editingTeam} onClose={() => setEditingTeam(null)} onSubmit={updateTeam} />
    <LocationDrawer open={drawer === 'locations'} onClose={() => setDrawer(null)} onSubmit={async (payload) => { await createResource(payload); load(); }} />
    <LocationDrawer open={Boolean(editingLocation)} location={editingLocation} onClose={() => setEditingLocation(null)} onSubmit={(payload) => saveLocation(editingLocation, payload)} />
    <ShiftDrawer open={drawer === 'shifts'} onClose={() => setDrawer(null)} onSubmit={createResource} />
    <ShiftDrawer open={Boolean(editingRow) && tab === 'shifts'} shift={tab === 'shifts' ? editingRow : null} onClose={() => setEditingRow(null)} onSubmit={saveEdit} />
    <NameDrawer open={Boolean(editingRow) && (tab === 'departments' || tab === 'designations')} editing title={`Edit ${names[tab] || 'setting'}`} value={editingRow?.name || ''} onClose={() => setEditingRow(null)} onSubmit={(name) => saveEdit({ name })} />
    {tab === 'calendars' && <ProjectCalendarPanel refreshKey={projectsRefresh} canManage={canManage} onAdd={() => setAddProjectOpen(true)} />}
    <AddProjectModal open={addProjectOpen} onClose={() => setAddProjectOpen(false)} onCreated={() => setProjectsRefresh((n) => n + 1)} />
    <CalendarDrawer open={drawer === 'calendars'} onClose={() => setDrawer(null)} onSubmit={createResource} />
    <CalendarDrawer open={Boolean(editingCalendar)} calendar={editingCalendar} onClose={() => setEditingCalendar(null)} onSubmit={saveCalendarEdit} />
    <HolidaysDrawer
      calendar={holidayCalendar}
      holidays={holidays}
      onClose={() => setHolidayCalendar(null)}
      onAdd={addHoliday}
      onUpdate={updateHoliday}
      onDelete={deleteHoliday}
      onShare={shareHoliday}
      onExport={exportHolidays}
    />
  </div>;
}
