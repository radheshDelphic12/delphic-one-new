import { useEffect, useState } from 'react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { ABOUT_TYPES, duration, escalationApi, LINK_KINDS, LINK_KIND_LABEL, LINK_TYPE_LABEL } from '../../lib/escalations.js';
import Drawer from '../../components/ui/Drawer.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';

const INPUT = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const LABEL = 'block text-xs font-medium text-tertiary-600';
const BLANK = { title: '', description: '', impact: '', priority: 'P2', category: '', link_type: 'general', link_id: '', owner_id: '', extra_user_ids: [], notify_everyone: false };
const NO_LINKS = { client: [], project: [], contract: [], resource: [] };

export default function RaiseEscalation({ meta, onClose, onCreated }) {
  const { pushError, pushSuccess } = useAlerts();
  const [f, setF] = useState(BLANK);
  const [picked, setPicked] = useState(NO_LINKS);
  const [links, setLinks] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (key, value) => setF((cur) => ({ ...cur, [key]: value }));
  useEffect(() => {
    escalationApi.links().then(setLinks).catch((e) => pushError(apiErrorMessage(e, 'Could not load the project list'), 'Something went wrong'));
  }, [pushError]);

  const rule = meta.priorities.find((p) => p.key === f.priority);
  const hours = rule.business_hours ? ' (working hours)' : '';
  const ready = f.title.trim().length >= 3 && f.description.trim().length >= 3 && f.category && (f.link_type === 'general' || f.link_id);

  async function submit(event) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    try {
      const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length)));
      const chosen = LINK_KINDS.flatMap((kind) => picked[kind].map((id) => ({ kind, id })));
      if (chosen.length) body.links = chosen;
      const created = await escalationApi.create(body);
      pushSuccess(`${created.code} is raised and the team is being emailed`, 'Raised');
      onCreated(created);
    } catch (e) {
      pushError(apiErrorMessage(e, 'Could not raise the escalation'), 'Not raised');
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      title="Raise escalation"
      onClose={onClose}
      size="xl"
      tone="create"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="raise-escalation" className="btn-primary" disabled={!ready || saving} data-testid="escalation-submit">{saving ? 'Raising…' : 'Raise and email'}</button>
        </>
      }
    >
      <form id="raise-escalation" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className={`${LABEL} sm:col-span-2`}>Title *
          <input className={INPUT} value={f.title} maxLength={160} onChange={(e) => set('title', e.target.value)} placeholder="One line: what needs attention" data-testid="escalation-title" />
        </label>
        <label className={`${LABEL} sm:col-span-2`}>What happened *
          <textarea className={`${INPUT} h-24`} value={f.description} maxLength={5000} onChange={(e) => set('description', e.target.value)} data-testid="escalation-description" />
        </label>
        <label className={LABEL}>Priority *
          <select className={INPUT} value={f.priority} onChange={(e) => set('priority', e.target.value)}>
            {meta.priorities.map((p) => <option key={p.key} value={p.key}>{p.key} {p.name}</option>)}
          </select>
          <span className="mt-1 block font-normal text-tertiary-500">Respond within {duration(rule.ack_minutes * 60000)}, resolve within {rule.business_hours ? `${Math.round(rule.resolve_minutes / 540)} working days` : duration(rule.resolve_minutes * 60000)}{hours}.</span>
        </label>
        <label className={LABEL}>Category *
          <select className={INPUT} value={f.category} onChange={(e) => set('category', e.target.value)} data-testid="escalation-category">
            <option value="">Choose…</option>
            {meta.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <fieldset className="grid gap-3 rounded-xl border border-tertiary-100 p-3 sm:col-span-2 sm:grid-cols-2" data-testid="escalation-links">
          <legend className="px-1 text-xs font-medium text-tertiary-600">Linked to (pick as many as apply)</legend>
          {LINK_KINDS.map((kind) => (
            <div key={kind} className={LABEL}>{LINK_KIND_LABEL[kind]}
              <div className="mt-1 font-normal">
                <MultiSelectDropdown
                  value={picked[kind]}
                  onChange={(v) => setPicked((cur) => ({ ...cur, [kind]: v }))}
                  options={(links?.[kind] || []).map((o) => ({ id: o.id, label: o.label }))}
                  placeholder={links ? `Add ${LINK_KIND_LABEL[kind].toLowerCase()}` : 'Loading…'}
                  emptyMessage="Nothing to pick yet."
                />
              </div>
            </div>
          ))}
        </fieldset>
        <label className={LABEL}>Also about
          <select className={INPUT} value={f.link_type} onChange={(e) => setF((cur) => ({ ...cur, link_type: e.target.value, link_id: '' }))}>
            {ABOUT_TYPES.map((value) => <option key={value} value={value}>{LINK_TYPE_LABEL[value]}</option>)}
          </select>
        </label>
        {f.link_type !== 'general' ? (
          <div className={LABEL}>Which one *
            <SearchableSelect className="mt-1" value={f.link_id} onChange={(v) => set('link_id', v)} options={(links?.[f.link_type] || []).map((o) => ({ value: o.id, label: o.label }))} placeholder={links ? 'Choose…' : 'Loading…'} ariaLabel="Which one" />
          </div>
        ) : <div />}
        <label className={`${LABEL} sm:col-span-2`}>Impact (who or what is affected)
          <input className={INPUT} value={f.impact} maxLength={1000} onChange={(e) => set('impact', e.target.value)} />
        </label>
        <div className={LABEL}>Owner (optional)
          <SearchableSelect className="mt-1" value={f.owner_id} onChange={(v) => set('owner_id', v)} allowClear options={meta.people.map((p) => ({ value: p.user_id, label: p.name }))} placeholder="Whoever takes it" ariaLabel="Owner" />
        </div>
        <div className={LABEL}>Also email
          <div className="mt-1 font-normal">
            <MultiSelectDropdown value={f.extra_user_ids} onChange={(v) => set('extra_user_ids', v)} options={meta.people.map((p) => ({ id: p.user_id, label: p.name }))} placeholder="Add people from the team" />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-tertiary-700 sm:col-span-2">
          <input type="checkbox" checked={f.notify_everyone} onChange={(e) => set('notify_everyone', e.target.checked)} />
          Email everyone in the company ({meta.people.length} people)
        </label>
        <p className="text-xs text-tertiary-500 sm:col-span-2">Emails go to our team only, never to clients. You can attach files after raising it.</p>
      </form>
    </Drawer>
  );
}
