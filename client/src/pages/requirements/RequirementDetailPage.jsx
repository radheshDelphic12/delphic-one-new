import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ShareWithVendors } from '../vendorPortal/VendorPortalInternal.jsx';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Badge from '../../components/ui/Badge.jsx';
import TatTag from '../../components/ui/TatTag.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Modal from '../../components/ui/Modal.jsx';
import DetailSkeleton from '../../components/ui/DetailSkeleton.jsx';
import Breadcrumbs from '../../components/ui/Breadcrumbs.jsx';
import Tooltip from '../../components/ui/Tooltip.jsx';
import NotesPanel from '../../components/NotesPanel.jsx';
import FilesPanel from '../../components/FilesPanel.jsx';
import UnlockButton from '../../components/UnlockButton.jsx';
import DeleteRecordButton from '../../components/DeleteRecordButton.jsx';
import { userCan } from '../../lib/permissions.js';
import RequirementFormPage from './RequirementFormPage.jsx';
import MatchSuggestions from './MatchSuggestions.jsx';
import AssignRecruiterDrawer from './AssignRecruiterDrawer.jsx';
import { canAssignRecruiters } from '../profiles/profileUtils.js';
import {
  canChangeSeatStage,
  canMutateRequirement,
  canOverrideRequirementStatus,
  nextRequirementStatuses,
  nextSeatStatuses,
  requiresDropReason,
  requiresJoinedAt,
} from '../../lib/requirementStages.js';
import RequirementStatusOverrideDrawer from './RequirementStatusOverrideDrawer.jsx';
import WebsitePublishPanel from '../website/WebsitePublishPanel.jsx';
import { promptAction } from '../../lib/confirmAction.js';
import { canMoveSubmissionBackward, canMutateSubmission } from '../../lib/submissionStages.js';

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString();
}

export default function RequirementDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editOpen, setEditOpen] = useState(searchParams.get('edit') === '1');
  const [requirement, setRequirement] = useState(null);
  const [seats, setSeats] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [taggedProfiles, setTaggedProfiles] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [statusModal, setStatusModal] = useState(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [seatModal, setSeatModal] = useState(null);
  // Edit a seat (Sales / Admin): name, any status (also back from Closed / Dropped), joined date; a status change asks a reason.
  const [seatEdit, setSeatEdit] = useState(null);
  const [reason, setReason] = useState('');
  const [joinedAt, setJoinedAt] = useState('');
  const [addSeatOpen, setAddSeatOpen] = useState(false);
  const [seatLabel, setSeatLabel] = useState('');
  const [assignRole, setAssignRole] = useState(null);
  const [activity, setActivity] = useState([]);
  const [budgetHistory, setBudgetHistory] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [reqRes, seatsRes, assignRes, histRes, subsRes] = await Promise.all([
        apiClient.get(`/requirements/${id}`),
        apiClient.get(`/requirements/${id}/seats`),
        apiClient.get(`/requirements/${id}/assignments`),
        apiClient.get(`/requirements/${id}/history`),
        apiClient.get('/submissions', { params: { requirement_id: id, limit: 100, sort_by: 'created_at', sort_order: 'desc' } }),
      ]);
      setRequirement(reqRes.data.data);
      setSeats(seatsRes.data.data || []);
      setAssignments(assignRes.data.data || []);
      setHistory(histRes.data.data || []);
      apiClient.get(`/requirements/${id}/rate-changes`).then((r) => setBudgetHistory(r.data.data || [])).catch(() => setBudgetHistory([]));
      apiClient.get(`/requirements/${id}/activity`).then((r) => setActivity(r.data.data || [])).catch(() => setActivity([]));
      setTaggedProfiles(subsRes.data.data || []);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to load requirement'), 'Something went wrong');
      setRequirement(null);
    } finally {
      setLoading(false);
    }
  }, [id, pushError]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (searchParams.get('edit') === '1') setEditOpen(true);
  }, [searchParams]);

  async function extendTat(hours) {
    setBusy(true);
    try {
      const { data } = await apiClient.post(`/requirements/${id}/tat/extend`, { hours });
      setRequirement((prev) => ({ ...prev, ...data.data }));
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to extend the TAT'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  function closeEdit() {
    setEditOpen(false);
    if (searchParams.get('edit')) {
      searchParams.delete('edit');
      setSearchParams(searchParams, { replace: true });
    }
  }

  const canEdit = canMutateRequirement(requirement, user);
  const canSeat = canChangeSeatStage(user);
  const canEditSeat = Boolean(user && (['sales', 'admin'].includes(user.role) || user.is_superadmin || user.permissions?.['requirements.update']));
  const canOverrideStatus = canOverrideRequirementStatus(user);
  const locked = Boolean(requirement?.is_locked);

  async function applyStatusOverride(body) {
    setBusy(true);
    try {
      await apiClient.post(`/requirements/${id}/status/override`, body);
      setOverrideOpen(false);
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Status override failed'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function confirmRequirementStatus() {
    if (!statusModal) return;
    setBusy(true);
    try {
      const body = { to_status: statusModal };
      if (statusNeedsReason(statusModal)) body.reason = reason.trim();
      await apiClient.post(`/requirements/${id}/status`, body);
      setStatusModal(null);
      setReason('');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Status change failed'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function saveSeatEdit() {
    if (!seatEdit) return;
    setBusy(true);
    try {
      const body = { seat_label: seatEdit.label };
      if (seatEdit.status !== seatEdit.from) Object.assign(body, { seat_status: seatEdit.status, reason: seatEdit.reason.trim() });
      if (seatEdit.status === 'closed' && seatEdit.joined) body.joined_at = seatEdit.joined;
      await apiClient.patch(`/seats/${seatEdit.id}`, body);
      setSeatEdit(null);
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the seat'), 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  async function confirmSeatStage() {
    if (!seatModal) return;
    setBusy(true);
    try {
      const body = { to_status: seatModal.toStatus };
      if (requiresDropReason(seatModal.toStatus)) body.reason = reason.trim();
      if (requiresJoinedAt(seatModal.toStatus)) body.joined_at = joinedAt || new Date().toISOString();
      await apiClient.post(`/seats/${seatModal.seatId}/stage`, body);
      setSeatModal(null);
      setReason('');
      setJoinedAt('');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Seat stage change failed'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function confirmAddSeat() {
    setBusy(true);
    try {
      await apiClient.post(`/requirements/${id}/seats`, {
        seat_label: seatLabel.trim() || undefined,
      });
      setAddSeatOpen(false);
      setSeatLabel('');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Failed to add seat'), 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  function openStatus(toStatus) {
    setReason('');
    setStatusModal(toStatus);
  }

  function openSeat(seat, toStatus) {
    setReason('');
    setJoinedAt(new Date().toISOString().slice(0, 10));
    setSeatModal({ seatId: seat.id, seatLabel: seat.seat_label || seat.id.slice(0, 8), toStatus });
  }

  if (loading) return <DetailSkeleton />;
  if (!requirement) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-tertiary-600">Requirement not found or could not be loaded.</p>
        <Link to="/requirements" className="text-sm text-primary-600 hover:underline">
          ← Back to requirements
        </Link>
      </div>
    );
  }

  const nextStatuses = nextRequirementStatuses(requirement.status);
  // A dropped requirement is locked, but can be reactivated (back to open) with a reason.
  const dropped = requirement.status === 'dropped';
  const reactivatable = locked && dropped && canEdit;
  const statusNeedsReason = (to) => requiresDropReason(to) || dropped;
  const activeAssignments = assignments.filter((a) => !a.unassigned_at);

  const seatColumns = [
    {
      key: 'seat_label',
      header: 'Seat',
      render: (s) => s.seat_label || s.id.slice(0, 8),
    },
    {
      key: 'seat_status',
      header: 'Status',
      render: (s) => <Badge value={s.seat_status} />,
    },
    {
      key: 'subs',
      header: 'Submissions',
      render: (s) => `${s.active_submissions_count || 0} active / ${s.submissions_count || 0} total`,
    },
    {
      key: 'joined_at',
      header: 'Joined',
      render: (s) => formatDate(s.joined_at),
    },
    {
      key: 'actions',
      header: 'Move stage',
      render: (s) => {
        const editBtn = canEditSeat ? (
          <button
            type="button"
            className="btn-secondary px-2 py-1 text-xs"
            data-testid="seat-edit"
            onClick={() => setSeatEdit({ id: s.id, label: s.seat_label || '', from: s.seat_status, status: s.seat_status, joined: s.joined_at ? String(s.joined_at).slice(0, 10) : '', reason: '' })}
          >
            Edit
          </button>
        ) : null;
        return <div className="flex flex-wrap items-center gap-2">{editBtn}{seatStageCell(s)}</div>;
      },
    },
  ];

  /** The stage buttons of one seat (or Locked / Unlock for a closed one). */
  function seatStageCell(s) {
    if (s.is_locked) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-tertiary-400">Locked</span>
          {user?.role === 'admin' && (
            <UnlockButton entityType="seat" entityId={s.id} onUnlocked={load} label="Unlock seat" />
          )}
        </div>
      );
    }
    if (!canSeat) {
      return <span className="text-xs text-tertiary-400">—</span>;
    }
    const next = nextSeatStatuses(s.seat_status);
    if (!next.length) return <span className="text-xs text-tertiary-400">—</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {next.map((to) => (
          <Tooltip
            key={to}
            label={
              requiresDropReason(to)
                ? 'Requires a reason'
                : requiresJoinedAt(to)
                  ? 'Requires a joined date'
                  : `Move this seat to ${to.replace(/_/g, ' ')}`
            }
          >
            <button
              type="button"
              className={`text-xs ${to === 'dropped' ? 'btn-danger px-2 py-1' : 'btn-secondary px-2 py-1'}`}
              onClick={() => openSeat(s, to)}
            >
              → {to.replace(/_/g, ' ')}
            </button>
          </Tooltip>
        ))}
      </div>
    );
  }

  // Tagged profiles: change the seat a candidate is tagged to (another open seat of this requirement). A reason is asked and goes to the
  // submission's history. A closed (locked) candidate: admin / superadmin only; its old seat opens again and the new seat closes.
  const openSeats = seats.filter((s) => !s.is_locked && !['closed', 'dropped'].includes(s.seat_status));
  const canRetag = (row) => canMutateSubmission(user) && (!row.is_locked || canMoveSubmissionBackward(user));
  async function retagSeat(row, seatId) {
    if (!seatId || seatId === row.seat?.id) return;
    const target = seats.find((s) => s.id === seatId);
    const reason = await promptAction(`Move ${row.profile?.name || 'this candidate'} from ${row.seat?.seat_label || 'the current seat'} to ${target?.seat_label || 'the new seat'}? Reason (required):`, '', { title: 'Change seat', confirmLabel: 'Change seat' });
    if (!reason || reason.trim().length < 3) return;
    try {
      await apiClient.post(`/submissions/${row.id}/seat`, { requirement_seat_id: seatId, reason: reason.trim() });
      pushSuccess('Seat updated');
      await load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not change the seat'), 'Not saved');
    }
  }

  const taggedColumns = [
    {
      key: 'profile',
      header: 'Candidate',
      render: (row) =>
        row.profile?.id ? (
          <Link to={`/profiles/${row.profile.id}`} className="font-medium text-primary-700 hover:underline">
            {row.profile.name}
          </Link>
        ) : (
          row.profile?.name || '—'
        ),
    },
    { key: 'stage', header: 'Stage', render: (row) => <Badge value={row.stage} /> },
    {
      key: 'seat',
      header: 'Seat',
      render: (row) => {
        const choices = openSeats.filter((s) => s.id !== row.seat?.id);
        if (!canRetag(row) || choices.length === 0) return row.seat?.seat_label || '—';
        return (
          <select
            value={row.seat?.id || ''}
            onChange={(e) => retagSeat(row, e.target.value)}
            aria-label={`Seat of ${row.profile?.name || 'candidate'}`}
            data-testid="tagged-seat-select"
            className="rounded-lg border border-tertiary-200 bg-white px-2 py-1 text-sm"
          >
            <option value={row.seat?.id || ''}>{row.seat?.seat_label || 'Current seat'}</option>
            {choices.map((s) => <option key={s.id} value={s.id}>{s.seat_label || s.id.slice(0, 8)} ({s.seat_status})</option>)}
          </select>
        );
      },
    },
    { key: 'submitted_by', header: 'Recruiter', render: (row) => row.submitted_by?.name || '—' },
    { key: 'created_at', header: 'Tagged on', render: (row) => formatDate(row.created_at) },
    {
      key: 'open',
      header: '',
      render: (row) => (
        <Link to={`/submissions/${row.id}`} className="text-xs font-medium text-primary-700 hover:underline">
          Open submission
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Breadcrumbs
            items={[
              { label: 'Requirements', to: '/requirements' },
              { label: requirement.title },
            ]}
          />
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-xl font-semibold text-tertiary-900">{requirement.title}</h1>
            <Badge value={requirement.status} />
            <Badge value={requirement.priority} />
            {locked && <span className="rounded bg-tertiary-100 px-2 py-0.5 text-xs text-tertiary-600">Locked</span>}
          </div>
          <p className="mt-1 text-sm text-tertiary-500">
            {requirement.account?.name || '—'} · {requirement.req_type?.replace(/_/g, ' ')} · Seats{' '}
            {requirement.seats_closed ?? 0}/{requirement.seats_total}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && !locked && (
            <button type="button" className="btn-secondary" onClick={() => setEditOpen(true)}>
              Edit
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={() => setAssignRole('recruiter')}>
            {canAssignRecruiters(user, requirement) ? 'Assign recruiter team' : 'View recruiter team'}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setAssignRole('vendor_team')}>
            {canAssignRecruiters(user, requirement) ? 'Assign vendor team' : 'View vendor team'}
          </button>
          <ShareWithVendors requirementId={id} />
          <Link to={`/requirements/${id}/board`} className="btn-secondary">
            Pipeline board
          </Link>
          {canEdit && !locked && (
            <button type="button" className="btn-primary" onClick={() => setAddSeatOpen(true)}>
              + Add seat
            </button>
          )}
          {user?.role === 'admin' && locked && (
            <UnlockButton entityType="requirement" entityId={requirement.id} onUnlocked={load} />
          )}
          {!userCan(user, 'deleteRecords') && canEdit && (
            <button
              type="button"
              className="btn-secondary text-danger-600"
              onClick={async () => {
                const reason = await promptAction('Why is this requirement being deleted? (kept in the activity log)');
                if (!reason || reason.trim().length < 3) return;
                try {
                  await apiClient.delete(`/requirements/${requirement.id}`, { data: { reason: reason.trim() } });
                  navigate('/requirements');
                } catch (err) {
                  pushError(apiErrorMessage(err, 'Failed to delete the requirement'), 'Something went wrong');
                }
              }}
            >
              Delete
            </button>
          )}
          {userCan(user, 'deleteRecords') && (
            <DeleteRecordButton
              entityType="requirement"
              entityId={requirement.id}
              entityLabel={`Requirement - ${requirement.title}`}
              onDeleted={() => navigate('/requirements')}
            />
          )}
        </div>
      </div>

      {locked && (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          This requirement is locked. It remains available for viewing.
          {reactivatable ? ' Use Reactivate requirement to bring it back to open.' : user?.role === 'admin' ? ' Use Unlock to allow edits again.' : ''}
        </div>
      )}

      {userCan(user, 'manageWebsite') && <WebsitePublishPanel requirementId={requirement.id} requirementStatus={requirement.status} />}

      {/* Status controls */}
      <section className="rounded-lg border bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold text-tertiary-800">Requirement status</h2>
          {canOverrideStatus && (
            <button type="button" className="btn-secondary text-xs" onClick={() => setOverrideOpen(true)}>
              Override status…
            </button>
          )}
        </div>
        {(locked && !reactivatable) || !canEdit ? (
          <p className="mt-2 text-sm text-tertiary-500">
            {locked ? 'This requirement is locked. Admin unlock is required to change status.' : 'Only the sales owner or admin can change status.'}
          </p>
        ) : nextStatuses.length === 0 ? (
          <p className="mt-2 text-sm text-tertiary-500">No further transitions.</p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {nextStatuses.map((to) => (
              <Tooltip
                key={to}
                label={
                  to === 'closed'
                    ? 'All seats must already be closed or dropped'
                    : statusNeedsReason(to)
                      ? 'Requires a reason'
                      : `Move this requirement to ${to.replace(/_/g, ' ')}`
                }
              >
                <button
                  type="button"
                  className={to === 'dropped' ? 'btn-danger' : 'btn-secondary'}
                  onClick={() => openStatus(to)}
                >
                  {dropped && to === 'open' ? 'Reactivate requirement' : `Move to ${to.replace(/_/g, ' ')}`}
                </button>
              </Tooltip>
            ))}
          </div>
        )}
      </section>

      {canOverrideStatus && (
        <RequirementStatusOverrideDrawer
          requirement={requirement}
          open={overrideOpen}
          saving={busy}
          onClose={() => setOverrideOpen(false)}
          onMove={applyStatusOverride}
        />
      )}

      <MatchSuggestions requirementId={requirement.id} />

      {/* Info panels */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border bg-white p-4">
          <h2 className="text-sm font-semibold text-tertiary-800">Job details</h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <dt className="text-tertiary-500">Type</dt>
            <dd className="capitalize">{requirement.req_type?.replace(/_/g, ' ') || '—'}</dd>
            <dt className="text-tertiary-500">Designation</dt>
            <dd>{requirement.designation || '—'}</dd>
            <dt className="text-tertiary-500">Department</dt>
            <dd>{requirement.department || '—'}</dd>
            <dt className="text-tertiary-500">Experience</dt>
            <dd>
              {requirement.experience_min ?? '—'}–{requirement.experience_max ?? '—'} yrs
            </dd>
            <dt className="text-tertiary-500">Work mode</dt>
            <dd className="capitalize">{requirement.work_mode?.replace(/_/g, ' ') || '—'}</dd>
            <dt className="text-tertiary-500">Location</dt>
            <dd>{requirement.work_location || '—'}</dd>
            <dt className="text-tertiary-500">Time zone</dt>
            <dd>{requirement.time_zone_preference || '—'}</dd>
            <dt className="text-tertiary-500">Engagement</dt>
            <dd className="capitalize">{requirement.engagement_type?.replace(/_/g, ' ') || '—'}</dd>
            <dt className="text-tertiary-500">Contract duration</dt>
            <dd>{requirement.contract_duration_months != null ? `${requirement.contract_duration_months} months` : '—'}</dd>
            <dt className="text-tertiary-500">Budget</dt>
            <dd>
              {requirement.budget_min ?? '—'}–{requirement.budget_max ?? '—'} {requirement.budget_currency || ''}{' '}
              {requirement.budget_type ? `(${requirement.budget_type.replace(/_/g, ' ')})` : ''}
              {budgetHistory.length > 0 && (
                <ul data-testid="budget-history" className="mt-1 space-y-0.5 text-xs text-tertiary-500">
                  {budgetHistory.slice(0, 5).map((h) => (
                    <li key={h.id}>{h.field === 'budget_min' ? 'Min' : 'Max'}: {h.old_value ?? '—'} → {h.new_value ?? '—'} · {h.reason || 'No reason'} · {h.changed_by || 'Unknown'}, {new Date(h.changed_at).toLocaleDateString()}</li>
                  ))}
                </ul>
              )}
            </dd>
            <dt className="text-tertiary-500">TAT</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2">
              {requirement.tat?.hours ? (
                <>
                  <span>{requirement.tat.hours % 24 === 0 ? `${requirement.tat.hours / 24} day(s)` : `${requirement.tat.hours} hours`}</span>
                  {requirement.tat.tag ? <TatTag tat={requirement.tat} /> : <span className="text-xs text-tertiary-500">{requirement.tat.state === 'expired' ? 'TAT ended' : ''}</span>}
                  {canEdit && ['open', 'in_progress'].includes(requirement.status) && [12, 24, 48].map((h) => (
                    <button key={h} type="button" className="rounded-md border border-tertiary-100 px-1.5 py-0.5 text-xs text-primary-700 hover:bg-primary-50" disabled={busy} onClick={() => extendTat(h)}>
                      +{h === 12 ? '12h' : `${h / 24}d`}
                    </button>
                  ))}
                </>
              ) : '—'}
            </dd>
            <dt className="text-tertiary-500">SLA</dt>
            <dd>{requirement.sla_days != null ? `${requirement.sla_days} days` : '—'}</dd>
            <dt className="text-tertiary-500">Start target</dt>
            <dd>{formatDate(requirement.start_date_target)}</dd>
            <dt className="text-tertiary-500">Notice period max</dt>
            <dd>{requirement.notice_period_max_days != null ? `${requirement.notice_period_max_days} days` : '—'}</dd>
            <dt className="text-tertiary-500">Sales owner</dt>
            <dd>{requirement.sales_owner?.name || '—'}</dd>
          </dl>
          {requirement.description && (
            <p className="mt-3 whitespace-pre-wrap border-t pt-3 text-sm text-tertiary-700">{requirement.description}</p>
          )}
          {requirement.billing_notes && (
            <div className="mt-3 border-t pt-3">
              <p className="text-xs font-medium text-tertiary-500">Billing notes</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-tertiary-700">{requirement.billing_notes}</p>
            </div>
          )}
        </section>

        <section className="rounded-lg border bg-white p-4">
          <h2 className="text-sm font-semibold text-tertiary-800">Skills & assignees</h2>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Primary stack</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {(requirement.primary_tech_stack || []).length === 0 && <span className="text-sm text-tertiary-400">—</span>}
              {(requirement.primary_tech_stack || []).map((t) => (
                <span key={t} className="rounded-full bg-primary-50 px-2 py-0.5 text-xs text-primary-700">
                  {t}
                </span>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Secondary stack</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {(requirement.secondary_tech_stack || []).length === 0 && <span className="text-sm text-tertiary-400">—</span>}
              {(requirement.secondary_tech_stack || []).map((t) => (
                <span key={t} className="rounded-full bg-tertiary-100 px-2 py-0.5 text-xs text-tertiary-700">
                  {t}
                </span>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Certifications required</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {(requirement.certifications_required || []).length === 0 && <span className="text-sm text-tertiary-400">—</span>}
              {(requirement.certifications_required || []).map((c) => (
                <span key={c} className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
                  {c}
                </span>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Domain experience</p>
            <p className="mt-1 text-sm text-tertiary-700">{requirement.domain_experience || '—'}</p>
          </div>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Assigned recruiter team</p>
            <ul className="mt-1 space-y-1 text-sm">
              {(requirement.assigned_recruiters || []).length === 0 && (
                <li className="text-tertiary-400">None yet - use Assign recruiter team above</li>
              )}
              {(requirement.assigned_recruiters || []).map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-tertiary-100 text-xs font-medium">
                    {r.name.slice(0, 2).toUpperCase()}
                  </span>
                  {r.name}
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-3">
            <p className="text-xs font-medium text-tertiary-500">Assigned vendor team</p>
            <ul className="mt-1 space-y-1 text-sm">
              {(requirement.assigned_vendor_team || []).length === 0 && (
                <li className="text-tertiary-400">None yet - use Assign vendor team above</li>
              )}
              {(requirement.assigned_vendor_team || []).map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-tertiary-100 text-xs font-medium">
                    {r.name.slice(0, 2).toUpperCase()}
                  </span>
                  {r.name}
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium text-tertiary-500">Assignment history</p>
            <ul className="mt-1 max-h-40 space-y-1 overflow-auto text-xs text-tertiary-600">
              {assignments.length === 0 && <li className="text-tertiary-400">No assignments</li>}
              {assignments.map((a) => (
                <li key={a.id}>
                  {a.user?.name} ({a.role_on_req?.replace(/_/g, ' ')}) - {formatDate(a.assigned_at)}
                  {a.unassigned_at ? ` → ended ${formatDate(a.unassigned_at)}` : ' · active'}
                </li>
              ))}
            </ul>
            {activeAssignments.length > 0 && (
              <p className="mt-1 text-xs text-tertiary-400">{activeAssignments.length} active assignment(s)</p>
            )}
          </div>
        </section>
      </div>

      {requirement.job_description && (
        <section className="rounded-lg border bg-white p-4">
          <h2 className="text-sm font-semibold text-tertiary-800">Job description</h2>
          <p className="mt-3 whitespace-pre-wrap text-sm text-tertiary-700">{requirement.job_description}</p>
        </section>
      )}

      {/* Seats */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-tertiary-800">Seats</h2>
          <span className="text-xs text-tertiary-500">{seats.length} seat(s)</span>
        </div>
        <DataTable columns={seatColumns} rows={seats} emptyLabel="No seats yet" />
        <p className="text-xs text-tertiary-400">
          Seat path: open → interviewing → offer → bgv → closed (joined date required). Drop needs a reason.
        </p>
      </section>

      {/* Tagged profiles */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-tertiary-800">Tagged profiles</h2>
          <span className="text-xs text-tertiary-500">{taggedProfiles.length} candidate(s)</span>
        </div>
        <DataTable
          columns={taggedColumns}
          rows={taggedProfiles}
          emptyLabel="No candidates tagged to this requirement yet"
        />
        {user?.role === 'recruiter' && (
          <p className="text-xs text-tertiary-400">You only see candidates you submitted.</p>
        )}
      </section>

      {/* History */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="text-sm font-semibold text-tertiary-800">Status history</h2>
        <ul className="mt-2 space-y-1 text-sm text-tertiary-700">
          {history.length === 0 && <li className="text-tertiary-400">No status changes yet</li>}
          {history.map((h) => (
            <li key={h.id}>
              <span className="capitalize">{h.from_stage?.replace(/_/g, ' ') || '—'}</span>
              {' → '}
              <span className="capitalize font-medium">{h.to_stage?.replace(/_/g, ' ')}</span>
              <span className="text-tertiary-400"> · {formatDate(h.changed_at)}</span>
              <span className="text-tertiary-500"> · {h.changed_by?.name || 'Unknown'}</span>
              {h.reason && <span className="text-tertiary-500"> - {h.reason}</span>}
            </li>
          ))}
        </ul>
      </section>

      {/* Who did what */}
      <section className="rounded-lg border bg-white p-4" aria-label="Activity">
        <h2 className="text-sm font-semibold text-tertiary-800">Activity - who did what</h2>
        <ul className="mt-2 space-y-2 text-sm text-tertiary-700">
          {activity.length === 0 && <li className="text-tertiary-400">No changes recorded yet</li>}
          {activity.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-2">
              <span className="inline-flex items-center rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-800" title={a.by?.role}>{a.by?.name || 'Unknown'}</span>
              <span>{a.summary}</span>
              <span className="text-tertiary-400">· {formatDate(a.at)}</span>
              {a.kind === 'update' && a.details?.changes && (
                <span className="w-full pl-1 text-xs text-tertiary-500">
                  {Object.entries(a.details.changes).map(([field, c]) => `${field}: ${c.from ?? '-'} → ${c.to ?? '-'}`).join(' · ')}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <NotesPanel entityType="requirement" entityId={requirement.id} />
        <FilesPanel
          entityType="requirement"
          entityId={requirement.id}
          canUpload={canEdit && !locked}
          defaultLabel="Job document"
        />
      </div>

      {/* Requirement status confirmation */}
      <Modal
        open={Boolean(statusModal)}
        title={`Move requirement to ${statusModal?.replace(/_/g, ' ') || ''}`}
        onClose={() => !busy && setStatusModal(null)}
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStatusModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || (statusNeedsReason(statusModal) && !reason.trim())}
              onClick={confirmRequirementStatus}
            >
              Confirm
            </button>
          </>
        }
      >
        {statusModal === 'closed' && (
          <p className="mb-2 text-tertiary-600">All seats must already be closed or dropped.</p>
        )}
        {statusNeedsReason(statusModal) && (
          <div>
            <label className="mb-1 block text-xs font-medium text-tertiary-500">Reason *</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-sm"
              placeholder={dropped ? 'Why is this being reactivated?' : 'Why is this being dropped?'}
            />
          </div>
        )}
        {!statusNeedsReason(statusModal) && statusModal !== 'closed' && (
          <p className="text-tertiary-600">Confirm moving this requirement to {statusModal?.replace(/_/g, ' ')}.</p>
        )}
      </Modal>

      {/* Seat stage confirmation */}
      <Modal
        open={Boolean(seatModal)}
        title={`Move ${seatModal?.seatLabel || 'seat'} → ${seatModal?.toStatus?.replace(/_/g, ' ') || ''}`}
        onClose={() => !busy && setSeatModal(null)}
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setSeatModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={
                busy ||
                (requiresDropReason(seatModal?.toStatus) && !reason.trim()) ||
                (requiresJoinedAt(seatModal?.toStatus) && !joinedAt)
              }
              onClick={confirmSeatStage}
            >
              Confirm
            </button>
          </>
        }
      >
        {requiresDropReason(seatModal?.toStatus) && (
          <div>
            <label className="mb-1 block text-xs font-medium text-tertiary-500">Reason *</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-sm"
            />
          </div>
        )}
        {requiresJoinedAt(seatModal?.toStatus) && (
          <div>
            <label className="mb-1 block text-xs font-medium text-tertiary-500">Joined date *</label>
            <input
              type="date"
              value={joinedAt}
              onChange={(e) => setJoinedAt(e.target.value)}
              className="w-full rounded-md border px-3 py-2 text-sm"
            />
          </div>
        )}
        {!requiresDropReason(seatModal?.toStatus) && !requiresJoinedAt(seatModal?.toStatus) && (
          <p className="text-tertiary-600">Confirm this seat stage change.</p>
        )}
      </Modal>

      {/* Edit a seat: name, status (any, also reopening), joined date */}
      <Modal
        open={Boolean(seatEdit)}
        title={`Edit ${seatEdit?.label || 'seat'}`}
        onClose={() => !busy && setSeatEdit(null)}
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setSeatEdit(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              data-testid="seat-edit-save"
              disabled={busy || (seatEdit && seatEdit.status !== seatEdit.from && !seatEdit.reason.trim()) || (seatEdit?.status === 'closed' && !seatEdit?.joined)}
              onClick={saveSeatEdit}
            >
              Save
            </button>
          </>
        }
      >
        {seatEdit && (
          <div className="grid gap-3">
            <label className="block text-xs font-medium text-tertiary-500">
              Seat name
              <input value={seatEdit.label} maxLength={80} onChange={(e) => setSeatEdit({ ...seatEdit, label: e.target.value })} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" placeholder="e.g. Seat 1" />
            </label>
            <label className="block text-xs font-medium text-tertiary-500">
              Status
              <select value={seatEdit.status} onChange={(e) => setSeatEdit({ ...seatEdit, status: e.target.value })} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" data-testid="seat-edit-status">
                {['open', 'interviewing', 'offer', 'bgv', 'closed', 'dropped'].map((st) => <option key={st} value={st}>{st === 'bgv' ? 'BGV' : st.charAt(0).toUpperCase() + st.slice(1)}</option>)}
              </select>
            </label>
            {seatEdit.status === 'closed' && (
              <label className="block text-xs font-medium text-tertiary-500">
                Joined date *
                <input type="date" value={seatEdit.joined} onChange={(e) => setSeatEdit({ ...seatEdit, joined: e.target.value })} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
              </label>
            )}
            {seatEdit.status !== seatEdit.from && (
              <label className="block text-xs font-medium text-tertiary-500">
                Reason for the status change *
                <textarea rows={2} value={seatEdit.reason} onChange={(e) => setSeatEdit({ ...seatEdit, reason: e.target.value })} className="mt-1 w-full rounded-md border px-3 py-2 text-sm" />
              </label>
            )}
            {['closed', 'dropped'].includes(seatEdit.from) && !['closed', 'dropped'].includes(seatEdit.status) && (
              <p className="text-xs text-tertiary-500">Reopening unlocks the seat and clears its joined date. A closed requirement opens again.</p>
            )}
          </div>
        )}
      </Modal>

      {/* Add seat confirmation */}
      <Modal
        open={addSeatOpen}
        title="Add seat"
        onClose={() => !busy && setAddSeatOpen(false)}
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAddSeatOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={busy} onClick={confirmAddSeat}>
              Add seat
            </button>
          </>
        }
      >
        <label className="mb-1 block text-xs font-medium text-tertiary-500">Label (optional)</label>
        <input
          value={seatLabel}
          onChange={(e) => setSeatLabel(e.target.value)}
          className="w-full rounded-md border px-3 py-2 text-sm"
          placeholder="e.g. Seat 3 - Backend"
        />
      </Modal>

      <Drawer open={editOpen} title="Edit requirement" onClose={closeEdit} size="xl" tone="edit">
        {editOpen && (
          <RequirementFormPage
            asPanel
            onCancel={closeEdit}
            onDone={() => {
              closeEdit();
              load();
            }}
          />
        )}
      </Drawer>

      {assignRole && requirement && (
        <AssignRecruiterDrawer
          requirement={requirement}
          role={assignRole}
          onClose={() => {
            setAssignRole(null);
            load();
          }}
        />
      )}
    </div>
  );
}
