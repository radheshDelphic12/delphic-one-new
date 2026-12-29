import { useCallback, useEffect, useState } from 'react';
import { DoorOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import DashCard, { DashCardHeader } from '../dashboard/DashCard.jsx';

// People > Door access: the entry and exit doors of each office and who may use each. Door devices are not connected yet.

const DIRECTION = { entry: 'Entry', exit: 'Exit', both: 'Entry and exit' };
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';

function DoorForm({ door, offices, people, onClose, onSaved }) {
  const [form, setForm] = useState({
    location_id: door.location_id || offices[0].id, name: door.name || '', direction: door.direction || 'both', access_mode: door.access_mode || 'office',
    active: door.active ?? true, notes: door.notes || '', person_ids: door.person_ids || [],
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (form.access_mode === 'selected' && !form.person_ids.length) return setError('Choose at least one person, or allow the whole office.');
    setBusy(true);
    setError('');
    try {
      if (door.id) await apiClient.put(`/door-access/doors/${door.id}`, form);
      else await apiClient.post('/door-access/doors', form);
      onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
    return undefined;
  };

  return (
    <Modal open title={door.id ? `Door: ${door.name}` : 'Add a door'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-xs font-medium text-tertiary-600">
          Office
          <select value={form.location_id} onChange={(e) => set('location_id', e.target.value)} className={input}>
            {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">
          Door name
          <input required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Main gate, Server room…" className={input} />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">
          Used for
          <select value={form.direction} onChange={(e) => set('direction', e.target.value)} className={input}>
            {Object.entries(DIRECTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">
          Who may use it
          <select value={form.access_mode} onChange={(e) => set('access_mode', e.target.value)} className={input}>
            <option value="office">Everyone of this office</option>
            <option value="selected">Selected people</option>
          </select>
        </label>
        {form.access_mode === 'selected' && (
          <MultiSelectDropdown value={form.person_ids} onChange={(ids) => set('person_ids', ids)} options={people.map((p) => ({ id: p.id, label: p.name }))} placeholder="Choose people" searchPlaceholder="Search by name" />
        )}
        <label className="block text-xs font-medium text-tertiary-600">
          Notes
          <input maxLength={300} value={form.notes} onChange={(e) => set('notes', e.target.value)} className={input} />
        </label>
        <label className="flex items-center gap-2 text-sm text-tertiary-700">
          <input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />
          Door is in use
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function DoorAccessPage() {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get('/door-access');
      setData(res.data.data);
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <Skeleton className="h-64" rounded="xl" />;
  if (!data.offices.length) return <p className="text-sm text-tertiary-500">Add an office first (People → HR Settings → Locations), then add its doors here.</p>;

  const remove = async (door) => {
    if (!(await confirmAction(`Delete the door "${door.name}"?`))) return;
    try {
      await apiClient.delete(`/door-access/doors/${door.id}`);
      await load();
    } catch (err) {
      setError(message(err));
    }
  };

  // who is let through: the listed people, or everyone of the office
  const allowedAt = (door) => (door.access_mode === 'selected' ? data.people.filter((p) => door.person_ids.includes(p.id)) : data.people.filter((p) => p.location_id === door.location_id));

  return (
    <div className="space-y-4" data-testid="door-access">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-tertiary-500">Door devices are not connected yet: this records the doors and who may use them.</p>
        <button type="button" className="btn-primary" onClick={() => setEditing({})}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Add door</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {data.offices.map((office) => {
        const doors = data.doors.filter((d) => d.location_id === office.id);
        return (
          <DashCard key={office.id}>
            <DashCardHeader icon={DoorOpen} title={office.name} hint={`${doors.length} door${doors.length === 1 ? '' : 's'}`}>
              <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => setEditing({ location_id: office.id })}>Add door here</button>
            </DashCardHeader>
            <ul className="divide-y divide-tertiary-100">
              {doors.map((d) => {
                const allowed = allowedAt(d);
                const noCard = allowed.filter((p) => !p.access_card_no).length;
                return (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-tertiary-900">{d.name}</span>
                      <span className="block text-xs text-tertiary-500">
                        {d.access_mode === 'office' ? 'Everyone of this office' : 'Selected people'} · {allowed.length} {allowed.length === 1 ? 'person' : 'people'}
                        {noCard > 0 && ` · ${noCard} without an access card number`}
                        {d.notes && ` · ${d.notes}`}
                      </span>
                    </span>
                    <Pill tone="blue">{DIRECTION[d.direction]}</Pill>
                    {!d.active && <Pill tone="gray">Not in use</Pill>}
                    <button type="button" className="btn-ghost !px-2 !py-1" title="Edit" aria-label={`Edit ${d.name}`} onClick={() => setEditing(d)}><Pencil className="h-4 w-4" /></button>
                    <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Delete" aria-label={`Delete ${d.name}`} onClick={() => remove(d)}><Trash2 className="h-4 w-4" /></button>
                  </li>
                );
              })}
              {doors.length === 0 && <li className="px-5 py-4 text-sm text-tertiary-500">No doors added yet.</li>}
            </ul>
          </DashCard>
        );
      })}
      {editing && <DoorForm door={editing} offices={data.offices} people={data.people} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}
