import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Printer, Settings2, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { DEFAULT_COLOR, TYPE_LABEL, printCards } from './idCardPrint.js';

// People > ID cards: cards for employees, contractors and staff, office by office. Choose people, print (or save as PDF from the print
// window). Staff without a portal account are added here by name.

const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';
const keyOf = (p) => p.membership_id || p.id;

const photoData = async (id) => {
  const { data } = await apiClient.get(`/id-cards/${id}/photo`, { responseType: 'blob' });
  return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(data); });
};

function Field({ label, value, onChange, ...props }) {
  return (
    <label className="block text-xs font-medium text-tertiary-600">
      {label}
      <input value={value || ''} onChange={(e) => onChange(e.target.value)} className={input} {...props} />
    </label>
  );
}

function CardForm({ person, offices, onClose, onSaved }) {
  const member = Boolean(person.membership_id);
  const [form, setForm] = useState({
    name: person.name || '', designation: person.designation || '', holder_type: person.holder_type || 'staff', location_id: person.location_id || offices[0]?.id || '',
    card_code: person.code || '', access_card_no: person.access_card_no || '', blood_group: person.blood_group || '', emergency_phone: person.emergency_phone || '', valid_until: person.valid_until || '',
  });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { name, ...rest } = form;
      const { data } = await apiClient.put('/id-cards', {
        ...rest, ...(member ? { membership_id: person.membership_id } : { name, ...(person.id ? { id: person.id } : {}) }),
        location_id: form.location_id || null, valid_until: form.valid_until || null,
      });
      if (file) {
        const body = new FormData();
        body.append('photo', file);
        await apiClient.post(`/id-cards/${data.data.id}/photo`, body);
      }
      onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Modal open wide title={person.name ? `ID card: ${person.name}` : 'Add a staff member'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" value={form.name} onChange={set('name')} disabled={member} required={!member} maxLength={120} />
          <Field label="Designation" value={form.designation} onChange={set('designation')} maxLength={120} />
          <label className="block text-xs font-medium text-tertiary-600">
            Type
            <select value={form.holder_type} onChange={(e) => set('holder_type')(e.target.value)} className={input}>
              {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-tertiary-600">
            Office
            <select value={form.location_id} onChange={(e) => set('location_id')(e.target.value)} className={input}>
              <option value="">No office</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <Field label="ID number printed on the card" value={form.card_code} onChange={set('card_code')} maxLength={40} />
          <Field label="Door access card number (not printed)" value={form.access_card_no} onChange={set('access_card_no')} maxLength={60} />
          <Field label="Blood group" value={form.blood_group} onChange={set('blood_group')} maxLength={8} />
          <Field label="Emergency contact number" value={form.emergency_phone} onChange={set('emergency_phone')} maxLength={30} />
          <Field label="Valid until" type="date" value={form.valid_until} onChange={set('valid_until')} />
          <label className="block text-xs font-medium text-tertiary-600">
            Photo (JPG or PNG, up to 3 MB){person.photo_source === 'card' ? ': one is on file' : person.photo_source === 'profile' ? ': the profile picture is used unless you add one here' : ''}
            <input type="file" accept=".jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files[0] || null)} className={input} />
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function OfficeForm({ office, onClose, onSaved }) {
  const [color, setColor] = useState(office.color || DEFAULT_COLOR);
  const [instructions, setInstructions] = useState(office.instructions || '');
  const [contact, setContact] = useState({ tagline: office.tagline || '', website: office.website || '', email: office.email || '', phone: office.phone || '' });
  const setC = (k) => (v) => setContact((c) => ({ ...c, [k]: v }));
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      await apiClient.put(`/id-cards/offices/${office.id}`, { color, instructions, ...contact });
      onSaved();
    } catch (err) {
      setError(message(err));
    }
  };
  return (
    <Modal open title={`Card design: ${office.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-xs text-tertiary-500">The legal name and address on the card come from this office (People → HR Settings → Locations).</p>
        <label className="block text-xs font-medium text-tertiary-600">
          Card colour
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="mt-1 block h-10 w-20 rounded-lg border border-tertiary-200" />
        </label>
        <label className="block text-xs font-medium text-tertiary-600">
          Text on the back
          <textarea rows={3} maxLength={400} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="This card is the property of the company. If found, please return it to the office." className={input} />
        </label>
        <Field label="Line under the company name" value={contact.tagline} onChange={setC('tagline')} maxLength={60} placeholder="Learn | Grow | Achieve" />
        <Field label="Website printed on the back (the QR opens it)" value={contact.website} onChange={setC('website')} maxLength={80} placeholder="www.delphic.in" />
        <Field label="Email printed on the back" value={contact.email} onChange={setC('email')} maxLength={80} placeholder="info@example.com" />
        <Field label="Phone on the contact page (cards printed earlier)" value={contact.phone} onChange={setC('phone')} maxLength={30} placeholder="+91 ..." />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}

export default function IdCardsPage() {
  const [data, setData] = useState(null);
  const [office, setOffice] = useState('all');
  const [type, setType] = useState('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [editing, setEditing] = useState(null);
  const [designing, setDesigning] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get('/id-cards');
      setData(res.data.data);
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <Skeleton className="h-64" rounded="xl" />;

  const officeOf = (id) => data.offices.find((o) => o.id === id) || null;
  const rows = data.people.filter((p) => (office === 'all' || (office === 'none' ? !p.location_id : p.location_id === office))
    && (type === 'all' || p.holder_type === type)
    && p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const chosen = rows.filter((p) => picked.has(keyOf(p)));
  const toggle = (k) => setPicked((s) => { const next = new Set(s); if (next.has(k)) next.delete(k); else next.add(k); return next; });
  const allPicked = rows.length > 0 && chosen.length === rows.length;
  const saved = () => { setEditing(null); setDesigning(null); load(); };

  const print = async (list) => {
    setError('');
    const win = window.open('', '_blank');
    if (!win) return setError('Allow pop-ups for this site to print the cards.');
    win.document.write('<p>Preparing the cards…</p>');
    const cards = await Promise.all(list.map(async (person) => ({ person, office: officeOf(person.location_id), company: data.company, photo: person.has_photo ? await photoData(person.id || person.membership_id).catch(() => null) : null })));
    win.document.open();
    return printCards(win, cards);
  };

  const remove = async (p) => {
    if (!(await confirmAction(p.membership_id ? `Remove the card details and photo of ${p.name}?` : `Delete ${p.name} from ID cards?`))) return;
    try {
      await apiClient.delete(`/id-cards/${p.id}`);
      await load();
    } catch (err) {
      setError(message(err));
    }
  };

  return (
    <div className="space-y-3" data-testid="id-cards">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Office" value={office} onChange={(e) => setOffice(e.target.value)} className="rounded-xl border border-tertiary-200 px-3 py-2 text-sm">
          <option value="all">All offices</option>
          {data.offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          <option value="none">No office set</option>
        </select>
        <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="rounded-xl border border-tertiary-200 px-3 py-2 text-sm">
          <option value="all">Everyone</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input aria-label="Search by name" placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} className="rounded-xl border border-tertiary-200 px-3 py-2 text-sm" />
        <span className="ml-auto flex flex-wrap gap-2">
          {officeOf(office) && <button type="button" className="btn-secondary" onClick={() => setDesigning(officeOf(office))}><Settings2 className="mr-1 inline h-4 w-4" aria-hidden="true" />Card design</button>}
          <button type="button" className="btn-secondary" onClick={() => setEditing({})}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Add staff</button>
          <button type="button" className="btn-primary" disabled={!chosen.length} onClick={() => print(chosen)}><Printer className="mr-1 inline h-4 w-4" aria-hidden="true" />Print {chosen.length || ''} card{chosen.length === 1 ? '' : 's'}</button>
        </span>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-muted text-xs uppercase tracking-wide text-tertiary-500">
            <tr>
              <th className="px-3 py-2"><input type="checkbox" aria-label="Select all shown" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(keyOf)))} /></th>
              {['Name', 'Type', 'Office', 'ID number', 'Photo'].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
              <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={keyOf(p)} className="border-t border-tertiary-100">
                <td className="px-3 py-2 text-center"><input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.has(keyOf(p))} onChange={() => toggle(keyOf(p))} /></td>
                <td className="px-3 py-2"><span className="block font-medium text-tertiary-900">{p.name}</span><span className="block text-xs text-tertiary-500">{p.designation || p.department || ''}</span></td>
                <td className="px-3 py-2">{TYPE_LABEL[p.holder_type]}</td>
                <td className="px-3 py-2">{officeOf(p.location_id)?.name || <span className="text-tertiary-400">Not set</span>}</td>
                <td className="px-3 py-2">{p.code || <span className="text-tertiary-400">Not set</span>}</td>
                <td className="px-3 py-2"><Pill tone={p.has_photo ? 'green' : 'gray'}>{p.has_photo ? 'Added' : 'Missing'}</Pill></td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button type="button" className="btn-ghost !px-2 !py-1" title="Edit card" aria-label={`Edit card of ${p.name}`} onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></button>
                  <button type="button" className="btn-ghost !px-2 !py-1" title="Print card" aria-label={`Print card of ${p.name}`} onClick={() => print([p])}><Printer className="h-4 w-4" /></button>
                  {p.id && <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Delete card details" aria-label={`Delete card details of ${p.name}`} onClick={() => remove(p)}><Trash2 className="h-4 w-4" /></button>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-tertiary-500">No one matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <CardForm person={editing} offices={data.offices} onClose={() => setEditing(null)} onSaved={saved} />}
      {designing && <OfficeForm office={designing} onClose={() => setDesigning(null)} onSaved={saved} />}
    </div>
  );
}
