import { useCallback, useEffect, useState } from 'react';
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { confirmAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';
import { apiErrorMessage } from './accountUtils.js';

const EMPTY = { label: '', city: '', address: '', latitude: '', longitude: '' };
const field = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';

/** The offices of a client or vendor: add as many as they have, each with its latitude and longitude for the Group map. */
export default function AccountOffices({ account, canEdit }) {
  const { pushError, pushSuccess } = useAlerts();
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null); // null = closed; { id? , ...fields }
  const [busy, setBusy] = useState(false);
  const base = `/accounts/${account.id}/offices`;
  const load = useCallback(() => apiClient.get(base).then(({ data }) => setRows(data.data || [])).catch(() => setRows([])), [base]);
  useEffect(() => { load(); }, [load]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  // a "28.5355, 77.3910" copied from Google Maps fills both boxes
  const pastePair = (e) => {
    const pair = e.clipboardData.getData('text').match(/^\s*\(?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/);
    if (!pair) return;
    e.preventDefault();
    setForm((f) => ({ ...f, latitude: pair[1], longitude: pair[2] }));
  };

  async function save(e) {
    e.preventDefault();
    const { id, ...body } = form;
    setBusy(true);
    try {
      await (id ? apiClient.patch(`${base}/${id}`, body) : apiClient.post(base, body));
      pushSuccess(id ? 'Office saved' : 'Office added');
      setForm(null);
      load();
    } catch (err) { pushError(apiErrorMessage(err, 'Could not save the office'), 'Not saved'); } finally { setBusy(false); }
  }
  async function remove(o) {
    if (!await confirmAction(`Remove the office "${o.label}"?`)) return;
    try { await apiClient.delete(`${base}/${o.id}`); pushSuccess('Office removed'); load(); } catch (err) { pushError(apiErrorMessage(err, 'Could not remove it'), 'Not removed'); }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-tertiary-200 bg-white" data-testid="account-offices">
      <div className="flex items-center justify-between gap-2 border-b border-tertiary-100 bg-tertiary-50/60 px-3.5 py-2">
        <h2 className="font-heading text-sm font-semibold tracking-tight text-tertiary-900">Offices{rows?.length ? ` (${rows.length})` : ''}</h2>
        {canEdit && <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" data-testid="add-account-office" onClick={() => setForm({ ...EMPTY })}><Plus className="h-3.5 w-3.5" />Add office</button>}
      </div>
      <div className="px-3.5 py-2.5 text-sm">
        {rows && rows.length === 0 && <p className="text-xs text-tertiary-500">No offices added yet. Add each office with its latitude and longitude to show it on the map.</p>}
        <ul className="divide-y divide-tertiary-100">
          {(rows || []).map((o) => (
            <li key={o.id} className="flex items-start justify-between gap-2 py-2" data-testid="account-office-row">
              <div className="min-w-0">
                <p className="font-medium text-tertiary-900">{o.label}</p>
                {(o.city || o.address) && <p className="text-xs text-tertiary-600">{[o.city, o.address].filter(Boolean).join(' · ')}</p>}
                {o.latitude !== null
                  ? <a className="inline-flex items-center gap-1 text-xs text-primary-700 hover:underline" href={`https://www.google.com/maps?q=${o.latitude},${o.longitude}`} target="_blank" rel="noreferrer"><MapPin className="h-3 w-3" />{o.latitude}, {o.longitude}</a>
                  : <p className="text-xs text-warning-700">Not on the map: no latitude / longitude</p>}
              </div>
              {canEdit && (
                <span className="flex shrink-0 gap-1">
                  <button type="button" aria-label={`Edit ${o.label}`} className="rounded p-1 text-tertiary-500 hover:bg-tertiary-50 hover:text-primary-700" onClick={() => setForm({ id: o.id, label: o.label, city: o.city || '', address: o.address || '', latitude: o.latitude ?? '', longitude: o.longitude ?? '' })}><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label={`Remove ${o.label}`} className="rounded p-1 text-tertiary-500 hover:bg-tertiary-50 hover:text-danger-600" onClick={() => remove(o)}><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <Drawer open={Boolean(form)} onClose={() => setForm(null)} size="sm" tone={form?.id ? 'edit' : 'create'} title={form?.id ? 'Edit office' : `Add an office of ${account.name}`} footer={<><button type="button" className="btn-secondary" onClick={() => setForm(null)}>Cancel</button><button type="submit" form="account-office-form" className="btn-primary" disabled={busy || !form?.label?.trim()}>{busy ? 'Saving...' : 'Save office'}</button></>}>
        {form && (
          <form id="account-office-form" onSubmit={save} className="space-y-3">
            <label className={label}>Office name<input className={field} value={form.label} maxLength={80} onChange={set('label')} placeholder="e.g. Pune office" /></label>
            <label className={label}>City<input className={field} value={form.city} maxLength={80} onChange={set('city')} /></label>
            <label className={label}>Address<textarea className={field} rows={2} value={form.address} maxLength={300} onChange={set('address')} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>Latitude<input className={field} inputMode="decimal" value={form.latitude} onChange={set('latitude')} onPaste={pastePair} placeholder="18.5204" /></label>
              <label className={label}>Longitude<input className={field} inputMode="decimal" value={form.longitude} onChange={set('longitude')} onPaste={pastePair} placeholder="73.8567" /></label>
            </div>
            <p className="text-[11px] text-tertiary-500">In Google Maps, right-click the building and click the two numbers to copy them, then paste into either box.</p>
          </form>
        )}
      </Drawer>
    </section>
  );
}
