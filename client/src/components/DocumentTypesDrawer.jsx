import { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import apiClient from '../lib/apiClient.js';
import { useAlerts } from '../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../lib/confirmAction.js';
import Drawer from './ui/Drawer.jsx';

/**
 * The kinds of document an employee can file (Aadhaar, PAN, Experience certificate ...), edited by the admin. It is the same list as
 * People > Documents > "what must be on file" for employees, so a file uploaded under a kind there counts as on file here too.
 */
export default function DocumentTypesDrawer({ open, onClose, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const [rows, setRows] = useState(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(null); // { id, name }
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => apiClient.get('/document-centre/requirements').then(({ data }) => setRows((data.data || []).filter((r) => r.kind === 'employee'))).catch((err) => { setRows([]); pushError(apiErrorMessage(err, 'Could not load the list'), 'Something went wrong'); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) load(); }, [open, load]);

  async function run(fn, done, failMessage) {
    setBusy(true);
    try { await fn(); await load(); onChanged?.(); if (done) pushSuccess(done, 'Saved'); } catch (err) { pushError(apiErrorMessage(err, failMessage), 'Not saved'); } finally { setBusy(false); }
  }
  const add = () => { const n = name.trim(); if (!n) return; run(async () => { await apiClient.post('/document-centre/requirements', { kind: 'employee', name: n }); setName(''); }, 'Added to the list.', 'Could not add it'); };
  const rename = () => { const n = editing.name.trim(); if (!n) return; run(async () => { await apiClient.patch(`/document-centre/requirements/${editing.id}`, { name: n }); setEditing(null); }, 'Renamed. Files already filed under it follow the new name.', 'Could not rename it'); };
  async function remove(r) {
    if (!(await confirmAction(`Remove "${r.name}" from the list? Files already uploaded under it are kept.`))) return;
    run(() => apiClient.delete(`/document-centre/requirements/${r.id}`), 'Removed from the list.', 'Could not remove it');
  }

  return (
    <Drawer open={open} title="Kinds of employee document" onClose={onClose} size="sm" footer={<button type="button" className="btn-secondary" onClick={onClose}>Done</button>}>
      <div className="space-y-3" data-testid="document-types">
        <p className="text-xs text-tertiary-500">Employees pick from this list when they upload a document, for example Aadhaar, PAN or Experience certificate. People &gt; Documents uses the same list to show who is missing what.</p>
        <div className="flex gap-2">
          <input className="flex-1 rounded-xl border px-3 py-2 text-sm" placeholder="Add a kind, e.g. Experience certificate" aria-label="New kind of document" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <button type="button" className="btn-primary" disabled={busy || !name.trim()} onClick={add}>Add</button>
        </div>
        {rows === null ? <p className="text-sm text-tertiary-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-tertiary-500">No kinds yet. Add the first one above.</p> : (
          <ul className="divide-y divide-tertiary-100 rounded-xl border border-tertiary-100">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                {editing?.id === r.id ? (
                  <input autoFocus className="flex-1 rounded-lg border px-2 py-1 text-sm" aria-label="Rename" value={editing.name} maxLength={80} onChange={(e) => setEditing({ ...editing, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setEditing(null); }} />
                ) : <span className="text-tertiary-900">{r.name}</span>}
                <span className="flex items-center gap-1">
                  {editing?.id === r.id ? (
                    <>
                      <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={rename}>Save</button>
                      <button type="button" className="btn-ghost text-xs" onClick={() => setEditing(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <button type="button" title="Rename" aria-label={`Rename ${r.name}`} className="rounded p-1.5 text-tertiary-500 hover:bg-primary-50" onClick={() => setEditing({ id: r.id, name: r.name })}><Pencil className="h-4 w-4" /></button>
                      <button type="button" title="Remove" aria-label={`Remove ${r.name}`} className="rounded p-1.5 text-danger-600 hover:bg-danger-50" disabled={busy} onClick={() => remove(r)}><Trash2 className="h-4 w-4" /></button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
