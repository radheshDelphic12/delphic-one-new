import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { fetchAllPages } from '../../lib/fetchAllPages.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Modal from '../../components/ui/Modal.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';

/**
 * Submission page > Job / seat > Edit: move the candidate to another requirement and / or seat (for a wrong job or seat picked when
 * the candidate was put forward). Only open seats can be picked. A reason is required; it is written to the stage history.
 * For a closed candidate (admin only) the old seat opens again and the new seat closes.
 */
export default function EditJobSeatModal({ open, submission, onClose, onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [requirements, setRequirements] = useState([]);
  const [requirementId, setRequirementId] = useState('');
  const [seats, setSeats] = useState([]);
  const [seatId, setSeatId] = useState('');
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRequirementId(submission?.requirement?.id || '');
    setSeatId('');
    setReason('');
    fetchAllPages('/requirements', {})
      .then(setRequirements)
      .catch((err) => pushError(apiErrorMessage(err, 'Could not load the jobs'), 'Something went wrong'));
  }, [open, submission?.requirement?.id, pushError]);

  useEffect(() => {
    if (!open || !requirementId) { setSeats([]); return; }
    let live = true;
    setLoadingSeats(true);
    apiClient.get(`/requirements/${requirementId}/seats`)
      .then(({ data }) => {
        if (!live) return;
        const free = (data.data || []).filter((s) => s.id !== submission?.seat?.id && !s.is_locked && !['closed', 'dropped'].includes(s.seat_status));
        setSeats(free);
        setSeatId((cur) => (free.some((s) => s.id === cur) ? cur : free.length === 1 ? free[0].id : ''));
      })
      .catch(() => { if (live) setSeats([]); })
      .finally(() => { if (live) setLoadingSeats(false); });
    return () => { live = false; };
  }, [open, requirementId, submission?.seat?.id]);

  async function save() {
    setBusy(true);
    try {
      await apiClient.post(`/submissions/${submission.id}/seat`, { requirement_seat_id: seatId, reason: reason.trim() });
      pushSuccess('Job / seat updated');
      onSaved();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not change the job / seat'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  const options = requirements.map((r) => ({ value: r.id, label: `${r.title}${r.account?.name ? ` - ${r.account.name}` : ''} (${String(r.status || '').replace(/_/g, ' ')})` }));
  if (submission?.requirement?.id && !options.some((o) => o.value === submission.requirement.id)) {
    options.unshift({ value: submission.requirement.id, label: `${submission.requirement.title}${submission.requirement.account_name ? ` - ${submission.requirement.account_name}` : ''}` });
  }
  return (
    <Modal
      open={open}
      title="Edit job / seat"
      onClose={() => !busy && onClose()}
      footer={(
        <>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={busy || !seatId || reason.trim().length < 3} onClick={save} data-testid="job-seat-save">Save</button>
        </>
      )}
    >
      <div className="space-y-3" data-testid="job-seat-modal">
        <p className="text-xs text-tertiary-500">
          Now: {submission?.requirement?.title || '-'}{submission?.requirement?.account_name ? ` (${submission.requirement.account_name})` : ''} / {submission?.seat?.seat_label || 'seat'}
          {submission?.stage === 'closed' ? '. This candidate is closed: the current seat opens again and the new seat closes with the same joining date.' : ''}
        </p>
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Job requirement *</label>
          <SearchableSelect value={requirementId} onChange={setRequirementId} placeholder="Select job…" searchPlaceholder="Search jobs…" options={options} />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Seat *</label>
          <SearchableSelect
            value={seatId}
            onChange={setSeatId}
            disabled={!requirementId || loadingSeats}
            placeholder={loadingSeats ? 'Loading seats…' : 'Select open seat…'}
            searchPlaceholder="Search seats…"
            options={seats.map((s) => ({ value: s.id, label: `${s.seat_label || s.id.slice(0, 8)} - ${s.seat_status}${s.active_submissions_count ? ` (${s.active_submissions_count} active)` : ''}` }))}
          />
          {requirementId && !loadingSeats && seats.length === 0 && <p className="mt-1 text-xs text-warning-700">No other open seat on this job.</p>}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-tertiary-600">Reason *</label>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Put forward on the wrong job" className="w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm" data-testid="job-seat-reason" />
        </div>
      </div>
    </Modal>
  );
}
