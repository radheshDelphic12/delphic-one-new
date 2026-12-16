import { useEffect, useState } from 'react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { duration, escalationApi, GROUP_LABEL } from '../../lib/escalations.js';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

const INPUT = 'rounded-lg border border-tertiary-200 px-2 py-1.5 text-sm';
const CARD = 'rounded-2xl border border-tertiary-100 bg-white p-5 shadow-card';

/** Admin: switch the module on, say who is the IT team and management, and set the time limits, recipients and categories. */
export default function EscalationSettings({ meta, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [s, setS] = useState(null);
  const [categories, setCategories] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    escalationApi.settings().then((data) => { setS(data); setCategories(data.categories.join('\n')); }).catch((e) => pushError(apiErrorMessage(e, 'Could not load the settings'), 'Something went wrong'));
  }, [pushError]);
  if (!s) return <Skeleton className="h-40 w-full" />;

  const options = meta.people.map((p) => ({ id: p.membership_id, label: p.name }));
  const rule = (key, patch) => setS((cur) => ({ ...cur, priorities: { ...cur.priorities, [key]: { ...cur.priorities[key], ...patch } } }));
  const nameList = (test) => meta.people.filter(test).map((p) => p.name).join(', ') || 'nobody yet';

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const list = categories.split('\n').map((c) => c.trim()).filter(Boolean);
      const next = await escalationApi.saveSettings({ enabled: s.enabled, it_team: s.it_team, management: s.management, priorities: s.priorities, ...(list.length ? { categories: list } : {}) });
      setS(next);
      setCategories(next.categories.join('\n'));
      pushSuccess('Escalation settings are saved', 'Saved');
      onSaved();
    } catch (e) {
      pushError(apiErrorMessage(e, 'Could not save the settings'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4" data-testid="escalation-settings">
      <section className={CARD}>
        <label className="flex items-center gap-2 text-sm font-medium text-tertiary-900">
          <input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
          Escalations are switched on for this company
        </label>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="text-xs font-medium text-tertiary-600">IT team
            <div className="mt-1 font-normal"><MultiSelectDropdown value={s.it_team} onChange={(v) => setS({ ...s, it_team: v })} options={options} placeholder="Choose the IT team" /></div>
          </div>
          <div className="text-xs font-medium text-tertiary-600">Management (admins are always included)
            <div className="mt-1 font-normal"><MultiSelectDropdown value={s.management} onChange={(v) => setS({ ...s, management: v })} options={options} placeholder="Add other people" /></div>
          </div>
        </div>
        <p className="mt-3 text-xs text-tertiary-500">Management now: {nameList((p) => p.role === 'admin' || s.management.includes(p.membership_id))}. IT team now: {nameList((p) => s.it_team.includes(p.membership_id))}.</p>
      </section>

      <section className={`${CARD} overflow-x-auto`}>
        <h2 className="font-heading text-sm font-semibold text-tertiary-900">Time limits and who is emailed</h2>
        <p className="mt-0.5 text-xs text-tertiary-500">Times are in minutes. Working time is Monday to Friday, 9:30 am to 6:30 pm India time. New limits apply to escalations raised from now on.</p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-xs text-tertiary-500">
            <tr>{['Priority', 'Respond within', 'Resolve within', 'Working time only', 'Ask for update every (0 = never)', 'Emailed'].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {meta.priorities.map((p) => {
              const r = s.priorities[p.key];
              // the same figure in hours under the box (a working day is 9 hours)
              const readable = (minutes) => (!minutes ? '' : r.business_hours && minutes >= 540 ? `${Math.round((minutes / 540) * 10) / 10} working days` : duration(minutes * 60000));
              const number = (field, min) => (
                <>
                  <input type="number" min={min} className={`${INPUT} w-24`} value={r[field]} aria-label={`${p.key} ${field}`} onChange={(e) => rule(p.key, { [field]: Number(e.target.value) })} />
                  <span className="mt-0.5 block text-xs text-tertiary-500">{readable(r[field])}</span>
                </>
              );
              return (
                <tr key={p.key} className="border-t align-top">
                  <td className="py-2 pr-3 font-medium text-tertiary-900">{p.key} {p.name}</td>
                  <td className="py-2 pr-3">{number('ack_minutes', 5)}</td>
                  <td className="py-2 pr-3">{number('resolve_minutes', 15)}</td>
                  <td className="py-2 pr-3"><input type="checkbox" checked={r.business_hours} aria-label={`${p.key} working time only`} onChange={(e) => rule(p.key, { business_hours: e.target.checked })} /></td>
                  <td className="py-2 pr-3">{number('update_minutes', 0)}</td>
                  <td className="py-2">
                    {Object.entries(GROUP_LABEL).map(([value, label]) => (
                      <label key={value} className="mr-3 inline-flex items-center gap-1 whitespace-nowrap text-xs text-tertiary-700">
                        <input type="checkbox" checked={r.notify.includes(value)} onChange={(e) => rule(p.key, { notify: e.target.checked ? [...r.notify, value] : r.notify.filter((v) => v !== value) })} />{label}
                      </label>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className={CARD}>
        <label className="block text-xs font-medium text-tertiary-600">Categories (one per line)
          <textarea className={`${INPUT} mt-1 block h-40 w-full max-w-md`} value={categories} onChange={(e) => setCategories(e.target.value)} />
        </label>
      </section>

      <button type="submit" className="btn-primary" disabled={saving} data-testid="escalation-settings-save">{saving ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
