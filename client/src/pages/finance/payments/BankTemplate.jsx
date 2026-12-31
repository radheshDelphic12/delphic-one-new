import { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import apiClient from '../../../lib/apiClient.js';
import { useAlerts } from '../../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../../lib/confirmAction.js';

/** The bank's payout template: upload it, say what goes in each column, and the bank file is made in that format. */
export default function BankTemplate() {
  const { pushError, pushSuccess } = useAlerts();
  const [data, setData] = useState(null);
  const [map, setMap] = useState([]);
  const load = (d) => { setData(d); setMap(d.template?.map || []); };
  const fail = (err, what) => pushError(apiErrorMessage(err, what), 'Not saved');
  useEffect(() => {
    apiClient.get('/payment-queue/template').then(({ data: r }) => load(r.data)).catch((err) => fail(err, 'Could not load the template'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try { const { data: r } = await apiClient.post('/payment-queue/template', form); load(r.data); pushSuccess('Template uploaded. Check what goes in each column, then save'); } catch (err) { fail(err, 'Could not upload the template'); }
  }
  async function save() {
    try { const { data: r } = await apiClient.put('/payment-queue/template', { map }); load(r.data); pushSuccess('Columns saved. Bank files now use this template'); } catch (err) { fail(err, 'Could not save the columns'); }
  }
  async function remove() {
    if (!(await confirmAction('Remove the template? Bank files go back to the standard columns.'))) return;
    try { const { data: r } = await apiClient.delete('/payment-queue/template'); load(r.data); pushSuccess('Template removed'); } catch (err) { fail(err, 'Could not remove it'); }
  }
  const set = (i, patch) => setMap((m) => m.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const t = data.template;

  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card lg:col-span-2" data-testid="pq-template">
      <h3 className="font-heading text-sm font-semibold text-tertiary-900">Bank payout template</h3>
      <p className="mt-1 text-xs text-tertiary-500">Upload the file your bank accepts for bulk payments (.xlsx or .csv). The bank file is then made in exactly that format. Without one, an Axis Bank paying account gets the bulk payment CSV of Axis Bank, and other banks get the standard Excel columns.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="btn-secondary cursor-pointer text-xs"><Upload className="mr-1 inline h-3.5 w-3.5" aria-hidden />{t ? 'Upload a different template' : 'Upload template'}<input type="file" accept=".xlsx,.csv" className="sr-only" onChange={upload} /></label>
        {t && <span className="text-xs text-tertiary-600">In use: <strong>{t.name}</strong></span>}
        {t && <button type="button" className="btn-ghost text-xs text-red-600" onClick={remove}>Remove</button>}
      </div>
      {t && (
        <>
          <ul className="mt-3 divide-y divide-tertiary-100">
            {t.headings.map((h, i) => (
              <li key={`${h}-${i}`} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="w-56 truncate text-sm text-tertiary-900" title={h}>{h || `Column ${i + 1}`}</span>
                <select aria-label={`What goes in ${h || `column ${i + 1}`}`} className="rounded-lg border px-2 py-1 text-xs" value={map[i]?.field || ''} onChange={(e) => set(i, { field: e.target.value })}>
                  <option value="">Leave empty</option>
                  {data.fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
                {map[i]?.field === 'fixed' && <input aria-label={`Fixed value for ${h || `column ${i + 1}`}`} className="rounded-lg border px-2 py-1 text-xs" value={map[i]?.value || ''} onChange={(e) => set(i, { value: e.target.value })} />}
              </li>
            ))}
          </ul>
          <button type="button" className="btn-primary mt-3 text-xs" onClick={save}>Save columns</button>
        </>
      )}
    </section>
  );
}
