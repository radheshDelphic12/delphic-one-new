import { useCallback, useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Modal from '../../components/ui/Modal.jsx';

// People without a personal email whose address is on a candidate profile. Nothing is saved until HR ticks and confirms.
export default function PersonalEmailsModal({ open, onClose }) {
  const { pushError, pushSuccess } = useAlerts();
  const [rows, setRows] = useState(null);
  const [choice, setChoice] = useState({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiClient.get('/orgs/personal-email-suggestions')
      .then(({ data }) => {
        setRows(data.data);
        // only a phone match is ticked to begin with: the same name can be another person
        setChoice(Object.fromEntries(data.data.filter((r) => r.suggestions[0].match === 'phone').map((r) => [r.org_membership_id, r.suggestions[0].email])));
      })
      .catch((err) => { pushError(apiErrorMessage(err, 'Could not look up the profiles'), 'Something went wrong'); onClose(); });
  }, [pushError, onClose]);
  useEffect(() => { if (open) { setRows(null); load(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = Object.keys(choice).length;
  const toggle = (id, email) => setChoice((c) => {
    const next = { ...c };
    if (next[id] === email) delete next[id];
    else next[id] = email;
    return next;
  });

  async function save() {
    setBusy(true);
    let saved = 0;
    try {
      for (const [id, email] of Object.entries(choice)) {
        await apiClient.put(`/orgs/memberships/${id}/details`, { personal_email: email });
        saved += 1;
      }
      pushSuccess(`${saved} personal email${saved === 1 ? '' : 's'} saved`);
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, `Saved ${saved}; the rest were not saved`), 'Something went wrong');
      load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      wide
      title="Personal emails from Profiles"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy || !count}>{busy ? 'Saving…' : `Save ${count} selected`}</button>
        </>
      )}
    >
      {!rows ? <p className="text-sm text-tertiary-500">Looking up the profiles…</p> : rows.length === 0 ? (
        <p className="text-sm text-tertiary-500">No candidate profile matches anyone who is missing a personal email. Add it on the person&apos;s page.</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-tertiary-500">Matches by phone number are ticked. A match by name only can be a different person: check it before ticking.</p>
          <ul className="divide-y divide-tertiary-100">
            {rows.map((r) => (
              <li key={r.org_membership_id} className="py-2">
                <p className="text-sm font-medium text-tertiary-900">{r.name} <span className="text-xs font-normal text-tertiary-500">{r.employee_code}</span></p>
                {r.suggestions.map((s) => (
                  <label key={s.email} className="mt-1 flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={choice[r.org_membership_id] === s.email} onChange={() => toggle(r.org_membership_id, s.email)} />
                    <span className="min-w-0 break-all">{s.email}</span>
                    <span className="shrink-0 text-xs text-tertiary-500">{s.match === 'phone' ? 'same phone' : 'same name only'}</span>
                  </label>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
