import { useEffect, useState } from 'react';
import { Loader2, Wand2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import Drawer from '../../components/ui/Drawer.jsx';

/**
 * Admin tool: rewrites every vendor's tech stack in the standard names. Opens with a preview
 * (nothing is saved) so the admin can see each before/after, then applies it on request.
 */
export default function StandardiseTechDrawer({ open, onClose, onApplied }) {
  const { pushError, pushSuccess } = useAlerts();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setReport(null);
    setLoading(true);
    apiClient
      .post('/match-suggestions/standardise-vendor-tech', { apply: false })
      .then((res) => live && setReport(res.data?.data || null))
      .catch((err) => live && pushError(err.response?.data?.message || 'Could not read the vendor tech stacks'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function apply() {
    setApplying(true);
    try {
      const res = await apiClient.post('/match-suggestions/standardise-vendor-tech', { apply: true });
      pushSuccess(`${res.data?.data?.changed ?? 0} vendors updated to the standard tech stack names`);
      onApplied?.();
      onClose();
    } catch (err) {
      pushError(err.response?.data?.message || 'Could not update the vendors');
    } finally {
      setApplying(false);
    }
  }

  const footer = (
    <div className="flex justify-end gap-2">
      <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
      <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={!report?.changed || applying} onClick={apply}>
        {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
        Update {report?.changed || 0} vendors
      </button>
    </div>
  );

  return (
    <Drawer open={open} title="Standardise vendor tech stacks" onClose={onClose} size="xl" tone="edit" footer={footer}>
      {loading && <p className="flex items-center gap-2 text-sm text-tertiary-600"><Loader2 className="h-4 w-4 animate-spin" /> Checking every vendor…</p>}
      {report && (
        <div className="space-y-4">
          <p className="text-sm text-tertiary-700">
            {report.changed} of {report.total_vendors} vendors have a tech stack that is not in the standard names (different spelling or capital letters, notes like “(Remote)”, or several names in one entry).
            Nothing is saved until you press Update.
          </p>
          {report.changes.length > 0 && (
            <ul className="divide-y rounded-lg border border-tertiary-200 bg-white">
              {report.changes.map((c) => (
                <li key={c.id} className="space-y-1 p-3 text-sm">
                  <p className="font-medium text-tertiary-900">{c.name}</p>
                  <p className="text-tertiary-500 line-through">{c.before.join(', ') || '—'}</p>
                  <p className="text-emerald-700">{c.after.join(', ') || '—'}</p>
                </li>
              ))}
            </ul>
          )}
          {report.unknown.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="mb-1 font-medium">Names not on the standard list (kept, but tidied)</p>
              <p>{report.unknown.map((u) => `${u.label} (${u.count})`).join(', ')}</p>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
