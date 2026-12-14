import { useEffect, useState } from 'react';
import { CalendarClock, Pencil } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Modal from '../../components/ui/Modal.jsx';
import { CLEARANCE_CHOICES, CLEARANCE_TONE, clearanceInfo, formatClearanceDay } from '../../lib/expenseClearance.js';

const LABEL = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-tertiary-500';
const FIELD = 'rounded-lg border border-tertiary-200 bg-white px-3 py-2 text-sm text-tertiary-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

function DaysChips({ value, onPick, allowDefault }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {allowDefault && (
        <button type="button" aria-pressed={value == null} onClick={() => onPick(null)} className={`rounded-full border px-3 py-1 text-xs font-medium ${value == null ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-600 hover:border-tertiary-300'}`}>Company default</button>
      )}
      {CLEARANCE_CHOICES.map((d) => (
        <button key={d} type="button" aria-pressed={value === d} onClick={() => onPick(d)} className={`rounded-full border px-3 py-1 text-xs font-medium ${value === d ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-600 hover:border-tertiary-300'}`}>{d} days</button>
      ))}
    </div>
  );
}

/** The clearance column of the claims table: the date, how far it is, and (for Finance, on an approved claim) a pencil to change it. */
export function ClearanceCell({ claim, canChange, onChange }) {
  const info = clearanceInfo(claim);
  return (
    <span className="inline-flex items-start gap-1.5" data-testid="clearance-cell" title={info.policy || undefined}>
      <span>
        <span className={`whitespace-nowrap font-medium tabular-nums ${CLEARANCE_TONE[info.tone]}`}>{info.text}</span>
        {info.note && <span className={`block whitespace-nowrap text-[11px] ${info.tone === 'overdue' || info.tone === 'soon' ? CLEARANCE_TONE[info.tone] : 'text-tertiary-500'}`}>{info.note}</span>}
      </span>
      {canChange && claim.status === 'approved' && (
        <button type="button" aria-label="Change clearance date" title="Change clearance date" onClick={() => onChange(claim)} className="rounded-md p-1 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" data-testid="clearance-edit">
          <Pencil className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

/** Finance changes when an approved claim is due to be cleared: 30 / 45 / 60 days from its approval, other days, or a date. */
export function ClearanceModal({ claim, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [mode, setMode] = useState(claim.clearance_days ? 'days' : 'date');
  const [days, setDays] = useState(claim.clearance_days || 30);
  const [date, setDate] = useState(claim.clearance_date ? String(claim.clearance_date).slice(0, 10) : '');
  const [saving, setSaving] = useState(false);
  const approvedOn = claim.decided_at ? new Date(claim.decided_at).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : null;

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await apiClient.patch(`/expenses/claims/${claim.id}/clearance`, mode === 'days' ? { days: Number(days) } : { date });
      pushSuccess?.(`Clearance date set to ${formatClearanceDay(data.data.clearance_date)}`);
      onSaved(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not change the clearance date'), 'Not saved');
      setSaving(false);
    }
  }

  return (
    <Modal open title="Clearance date" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" data-testid="clearance-modal">
        <p className="text-xs text-tertiary-500">
          {claim.org_membership?.person?.name ? <span className="font-semibold text-tertiary-800">{claim.org_membership.person.name} · </span> : null}
          {claim.currency} {Number(claim.amount).toLocaleString()}{approvedOn ? ` · approved ${approvedOn}` : ''}. The employee sees this date on their dashboard.
        </p>
        <div className="inline-flex gap-1 rounded-xl bg-tertiary-50 p-1" role="group" aria-label="Set by">
          {[['days', 'Days from approval'], ['date', 'A date']].map(([k, text]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${mode === k ? 'bg-white text-primary-700 shadow-soft ring-1 ring-primary-200' : 'text-tertiary-600 hover:bg-white/70'}`}>{text}</button>
          ))}
        </div>
        {mode === 'days' ? (
          <div className="space-y-2">
            <span className={LABEL}>After approval</span>
            <DaysChips value={Number(days)} onPick={setDays} />
            <label className="flex items-center gap-2 text-xs text-tertiary-600">Other number of days
              <input type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} className={`${FIELD} w-24 tabular-nums`} aria-label="Days from approval" />
            </label>
          </div>
        ) : (
          <label className="block">
            <span className={LABEL}>Clearance date</span>
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={`${FIELD} w-48`} aria-label="Clearance date" />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving || (mode === 'date' && !date) || (mode === 'days' && !(Number(days) >= 1))}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Admin: the clearance policy. Days from approval to clearance, for the whole company and per expense category. */
export function ClearancePolicyPanel() {
  const { pushError, pushSuccess } = useAlerts();
  const [policy, setPolicy] = useState(null);
  const [defaultDays, setDefaultDays] = useState(30);
  const [own, setOwn] = useState({});
  const [saving, setSaving] = useState(false);

  const load = (p) => { setPolicy(p); setDefaultDays(p.default_days); setOwn(Object.fromEntries(p.categories.map((c) => [c.id, c.clearance_days]))); };
  useEffect(() => {
    let live = true;
    apiClient.get('/expenses/clearance-policy').then(({ data }) => { if (live) load(data.data); }).catch((err) => pushError(apiErrorMessage(err, 'Could not load the clearance policy')));
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!policy) return null;
  const dirty = Number(defaultDays) !== policy.default_days || policy.categories.some((c) => (own[c.id] ?? null) !== (c.clearance_days ?? null));

  async function save() {
    setSaving(true);
    try {
      const { data } = await apiClient.put('/expenses/clearance-policy', {
        default_days: Number(defaultDays),
        categories: policy.categories.map((c) => ({ category_id: c.id, clearance_days: own[c.id] ?? null })),
      });
      load(data.data);
      pushSuccess?.('Clearance policy saved');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the clearance policy'), 'Not saved');
    } finally { setSaving(false); }
  }

  return (
    <details className="rounded-xl border border-tertiary-100 bg-white shadow-card" data-testid="clearance-policy">
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-medium text-tertiary-900">
        <CalendarClock className="h-4 w-4 text-primary-700" /> Clearance policy
        <span className="text-xs font-normal text-tertiary-500">Approved claims are due to be cleared {policy.default_days} days after approval unless the category says otherwise</span>
      </summary>
      <div className="space-y-4 border-t border-tertiary-100 px-4 py-4">
        <div>
          <span className={LABEL}>Company default, days from approval</span>
          <div className="flex flex-wrap items-center gap-3">
            <DaysChips value={Number(defaultDays)} onPick={setDefaultDays} />
            <input type="number" min="1" max="365" value={defaultDays} onChange={(e) => setDefaultDays(e.target.value)} className={`${FIELD} w-24 tabular-nums`} aria-label="Default days" data-testid="clearance-default-days" />
          </div>
        </div>
        {policy.categories.length > 0 && (
          <div>
            <span className={LABEL}>By category (optional)</span>
            <ul className="divide-y divide-tertiary-100 rounded-lg border border-tertiary-100">
              {policy.categories.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-sm text-tertiary-900">{c.name}</span>
                  <DaysChips value={own[c.id] ?? null} onPick={(d) => setOwn((o) => ({ ...o, [c.id]: d }))} allowDefault />
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-tertiary-500">Applies to claims approved from now on. Change a single claim with the pencil in its Clearance column.</p>
          <button type="button" className="btn-primary" disabled={!dirty || saving || !(Number(defaultDays) >= 1)} onClick={save} data-testid="clearance-policy-save">{saving ? 'Saving…' : 'Save policy'}</button>
        </div>
      </div>
    </details>
  );
}
