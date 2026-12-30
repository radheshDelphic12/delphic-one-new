import { useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Modal from '../../components/ui/Modal.jsx';
import TaskTagSelect from '../../components/finance/TaskTagSelect.jsx';
import { MarkupPreview } from '../../components/NoteText.jsx';

const LABEL = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-tertiary-500';
const FIELD = 'w-full rounded-lg border border-tertiary-200 bg-white px-3 py-2 text-sm text-tertiary-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';

/** Edit one of your own pending logs: hours, overtime and description. A wrong date or project is deleted and logged again. */
export default function EditLogModal({ entry, dayLabel, usesTickets, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [hours, setHours] = useState(String(entry.hours));
  const [overtime, setOvertime] = useState(String(entry.overtime_hours || ''));
  const [notes, setNotes] = useState(entry.notes || '');
  const [taskId, setTaskId] = useState(entry.pm_ticket?.id || '');
  const [saving, setSaving] = useState(false);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await apiClient.patch(`/timesheets/entries/${entry.id}`, {
        hours: Number(hours),
        ...(usesTickets ? {} : { overtime_hours: Number(overtime) || 0 }),
        notes: notes.trim() || null,
        ...(taskId === (entry.pm_ticket?.id || '') ? {} : { pm_ticket_id: taskId || null }),
      });
      pushSuccess('Log updated');
      onSaved();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to update the log'), 'Not saved');
      setSaving(false);
    }
  }

  return (
    <Modal open wide title="Edit log" onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <p className="text-xs text-tertiary-500">
          <span className="font-semibold text-tertiary-800">{entry.account?.name || 'Project'}</span> · {dayLabel}. Wrong date or project? Delete this log and add it again.
        </p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="edit-hours" className={LABEL}>Hours</label>
            <input id="edit-hours" required type="number" min="0.1" max="24" step="any" value={hours} onChange={(e) => setHours(e.target.value)} className={`${FIELD} tabular-nums`} />
          </div>
          {!usesTickets && (
            <div>
              <label htmlFor="edit-ot" className={LABEL}>Overtime</label>
              <input id="edit-ot" type="number" min="0" max="24" step="any" placeholder="0.0" value={overtime} onChange={(e) => setOvertime(e.target.value)} className={`${FIELD} tabular-nums`} />
            </div>
          )}
        </div>
        <TaskTagSelect accountId={entry.account?.id} date={entry.date} value={taskId} onChange={setTaskId} labelClass={LABEL} />
        <div>
          <label htmlFor="edit-notes" className={LABEL}>Description</label>
          <textarea id="edit-notes" rows={8} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${FIELD} resize-y`} />
          {/(\*|`|\[.+\]\(|https?:\/\/|^\s*-\s)/m.test(notes) && (
            <div className="mt-2 rounded-lg border border-dashed border-primary-200 bg-white px-3 py-2 text-sm text-tertiary-700">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-primary-600">Preview</span>
              <MarkupPreview text={notes} />
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}
