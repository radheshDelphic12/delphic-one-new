import { useEffect, useState } from 'react';
import { UserPlus, UserX } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { LEVEL, day, input, message, select, today } from './vaultShared.js';

const STATUS = { active: ['green', 'Has access'], revoked: ['gray', 'Removed'], expired: ['gray', 'Ended'], left: ['amber', 'No longer working'] };

/** The people of one company's group, for the pickers. */
function usePeople(orgId, onError) {
  const [people, setPeople] = useState([]);
  useEffect(() => {
    setPeople([]);
    if (orgId) apiClient.get('/vault/people', { params: { org_id: orgId } }).then(({ data }) => setPeople(data.data.people)).catch((err) => onError(message(err)));
  }, [orgId, onError]);
  return people;
}

const options = (people) => people.map((p) => ({ id: p.id, label: p.name, hint: `${p.companies.join(', ')}${p.contractor ? ', contractor' : ''}` }));

function ShareFields({ people, chosen, setChosen, level, setLevel, until, setUntil, onShare, busy }) {
  return (
    <div className="space-y-2">
      <MultiSelectDropdown value={chosen} onChange={setChosen} options={options(people)} placeholder="Choose people" searchPlaceholder="Search by name" />
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-xs font-medium text-tertiary-600">
          What they can do
          <select value={level} onChange={(e) => setLevel(e.target.value)} className={input}>
            {Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="block text-xs font-medium text-tertiary-600">Last day of access (empty = until removed)<input type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} className={input} /></label>
        <button type="button" className="btn-primary" disabled={!chosen.length || busy} onClick={onShare}><UserPlus className="mr-1 inline h-4 w-4" aria-hidden="true" />Give access</button>
      </div>
    </div>
  );
}

/** Shares one or several logins with people, and, for one login, shows who has it. */
export function AccessModal({ entries, onClose, onChanged }) {
  const [chosen, setChosen] = useState([]);
  const [level, setLevel] = useState('view');
  const [until, setUntil] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const single = entries.length === 1 ? entries[0] : null;
  // logins of several companies: the people of the first; the server rejects anyone outside a login's group
  const people = usePeople(entries[0].org_id, setError);

  const run = async (call) => {
    setError('');
    setBusy(true);
    try {
      await call();
      await onChanged();
      return true;
    } catch (err) {
      setError(message(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const share = async () => {
    const done = await run(() => apiClient.post('/vault/grants/bulk', { entry_ids: entries.map((e) => e.id), user_ids: chosen, level, expires_at: until || null }));
    if (!done) return;
    setChosen([]);
    if (!single) onClose();
  };
  const remove = async (g) => {
    if (await confirmAction(`Remove ${g.name}'s access to "${single.title}"?`)) await run(() => apiClient.post(`/vault/grants/${g.id}/revoke`, {}));
  };
  const removeOwner = async () => {
    if (await confirmAction(`Stop ${single.owner.name} from seeing, editing and removing "${single.title}"? The login stays.`)) await run(() => apiClient.post(`/vault/${single.id}/owner/revoke`));
  };

  return (
    <Modal open wide title={single ? `Access: ${single.title}` : `Share ${entries.length} logins`} onClose={onClose}>
      <div className="space-y-4">
        {!single && <p className="text-xs text-tertiary-500">{entries.map((e) => e.title).join(', ')}</p>}
        <ShareFields people={people} chosen={chosen} setChosen={setChosen} level={level} setLevel={setLevel} until={until} setUntil={setUntil} onShare={share} busy={busy} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {single && (
          <ul className="divide-y divide-tertiary-100">
            {single.owner && (
              <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-tertiary-900">{single.owner.name}</span>
                  <span className="block text-xs text-tertiary-500">Added this login: can edit and remove it</span>
                </span>
                <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={removeOwner}>Remove</button>
              </li>
            )}
            {single.grants.length === 0 && <li className="py-2 text-sm text-tertiary-500">Not shared with anyone yet. Admins and password managers can always open it.</li>}
            {single.grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-tertiary-900">{g.name}</span>
                  <span className="block text-xs text-tertiary-500">Given {day(g.granted_at)}{g.expires_at && ` · till ${day(g.expires_at)}`}{g.revoked_at && ` · removed ${day(g.revoked_at)}`}{g.revoke_reason && ` (${g.revoke_reason})`}</span>
                </span>
                <Pill tone={STATUS[g.status][0]}>{STATUS[g.status][1]}</Pill>
                {!g.revoked_at && (
                  <>
                    <select aria-label={`What ${g.name} can do`} value={g.level} onChange={(e) => run(() => apiClient.patch(`/vault/grants/${g.id}`, { level: e.target.value }))} className={`${select} !py-1 text-xs`}>
                      {Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => remove(g)}>Remove</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** An admin names the people who manage a company's logins without being its admin. */
export function ManagersModal({ companies, managers, onClose, onChanged }) {
  const [orgId, setOrgId] = useState(companies[0]?.id || '');
  const [userId, setUserId] = useState('');
  const [error, setError] = useState('');
  const people = usePeople(orgId, setError);
  const here = managers.filter((m) => m.org_id === orgId);

  const run = async (call) => {
    setError('');
    try {
      await call();
      setUserId('');
      await onChanged();
    } catch (err) {
      setError(message(err));
    }
  };
  const remove = async (m) => {
    if (await confirmAction(`${m.name} will no longer manage this company's logins. Continue?`)) await run(() => apiClient.delete(`/vault/managers/${orgId}/${m.user_id}`));
  };

  return (
    <Modal open wide title="Password managers" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-tertiary-500">A password manager can add, edit, remove and share every login of the chosen company, and see its history. Only admins can name or remove password managers.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs font-medium text-tertiary-600">
            Company
            <select value={orgId} onChange={(e) => { setOrgId(e.target.value); setUserId(''); }} className={input}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block min-w-[12rem] flex-1 text-xs font-medium text-tertiary-600">
            Person
            <select value={userId} onChange={(e) => setUserId(e.target.value)} className={input}>
              <option value="">Choose a person</option>
              {people.filter((p) => !p.contractor && !here.some((m) => m.user_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.companies.join(', ')})</option>)}
            </select>
          </label>
          <button type="button" className="btn-primary" disabled={!userId} onClick={() => run(() => apiClient.post('/vault/managers', { org_id: orgId, user_id: userId }))}>Add</button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <ul className="divide-y divide-tertiary-100">
          {here.length === 0 && <li className="py-2 text-sm text-tertiary-500">No password managers for this company.</li>}
          {here.map((m) => (
            <li key={m.user_id} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 font-medium text-tertiary-900">{m.name}</span>
              {!m.active && <Pill tone="amber">No longer working</Pill>}
              <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => remove(m)}>Remove</button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

/** Person by person: which logins each one can open, with one step to take all of them back. */
export function PeopleAccess({ entries, onChanged, onError }) {
  const byPerson = new Map();
  const add = (userId, name, title, note) => {
    const row = byPerson.get(userId) || { userId, name, logins: [] };
    row.logins.push({ title, note });
    byPerson.set(userId, row);
  };
  for (const e of entries.filter((x) => x.can_manage)) {
    if (e.owner) add(e.owner.id, e.owner.name, e.title, 'added it');
    for (const g of e.grants.filter((x) => x.status === 'active')) add(g.user_id, g.name, e.title, g.level === 'edit' ? 'view and edit' : 'view');
  }
  const rows = [...byPerson.values()].sort((a, b) => a.name.localeCompare(b.name));

  const removeAll = async (p) => {
    if (!(await confirmAction(`Remove ${p.name}'s access to every login you manage?`))) return;
    try {
      await apiClient.post(`/vault/people/${p.userId}/revoke`, { reason: 'All access removed' });
      await onChanged();
    } catch (err) {
      onError(message(err));
    }
  };

  if (!rows.length) return <p className="rounded-2xl border border-tertiary-100 bg-white px-4 py-10 text-center text-sm text-tertiary-500">No login is shared with anyone yet.</p>;
  return (
    <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 bg-white px-4">
      {rows.map((p) => (
        <li key={p.userId} className="flex flex-wrap items-start gap-2 py-3 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-tertiary-900">{p.name} · {p.logins.length} login(s)</span>
            <span className="block break-words text-xs text-tertiary-500">{p.logins.map((l) => `${l.title} (${l.note})`).join(', ')}</span>
          </span>
          <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs text-red-600" onClick={() => removeAll(p)}><UserX className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Remove all access</button>
        </li>
      ))}
    </ul>
  );
}
