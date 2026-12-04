import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import apiClient from '../../lib/apiClient.js';
import Badge from '../../components/ui/Badge.jsx';
import ProgressRing from '../../components/ui/ProgressRing.jsx';
import ScreeningRoundChips from './ScreeningRoundChips.jsx';
import { groupBoard, stageColumnStats, BOARD_COLUMNS } from '../../lib/accountBoard.js';
import { shortKey } from './pipelineBoardUtils.js';
import PipelineFilters from './PipelineFilters.jsx';
import { PremiumBadge } from '../../components/ui/PremiumBadge.jsx';

// Each stage keeps its colour as a thin line on top of its column header (the header itself stays neutral).
const STAGE_ACCENT = {
  sourced: 'border-t-slate-400',
  internal_screening: 'border-t-indigo-400',
  submitted_to_client: 'border-t-blue-500',
  interview_scheduled: 'border-t-violet-500',
  interview_result: 'border-t-fuchsia-500',
  offer_sent: 'border-t-purple-500',
  bgv: 'border-t-cyan-500',
  closed: 'border-t-green-500',
  backout: 'border-t-orange-400',
  rejected: 'border-t-red-400',
};

const MATRIX_FIELDS = [
  'search',
  'account_ids',
  'premium',
  'profile_source',
  'vendor_ids',
  'req_type',
  'bda_id',
  'sales_id',
  'admin_id',
  'recruiter_ids',
  'submitted_by_ids',
  'status',
  'priority',
  'submission_stage',
  'stuck',
  'date_range',
];

function CandidateCard({ submission }) {
  return (
    <Link
      to={`/submissions/${submission.id}`}
      className="block w-full rounded-lg border border-tertiary-200 bg-white p-2.5 text-left shadow-sm transition hover:border-primary-300 hover:shadow"
    >
      <div className="flex items-start justify-between gap-1.5">
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-primary-700">{submission.profile?.name || 'Candidate'}</p>
        <ProgressRing percent={submission.progress?.percent ?? null} size="sm" />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {submission.profile?.source && <Badge value={submission.profile.source} />}
      </div>
      {submission.profile?.source === 'vendor' && submission.profile?.vendor_account?.name && (
        <p className="mt-1 truncate text-[11px] text-tertiary-500">
          via {submission.profile.vendor_account.name}
        </p>
      )}
      <p className="mt-1 truncate text-[11px] text-tertiary-500">
        Recruiter: {submission.submitted_by?.name || '—'}
      </p>
      <ScreeningRoundChips rounds={submission.internal_rounds} className="mt-1" />
    </Link>
  );
}

export default function RequirementMatrixBoard() {
  const [requirements, setRequirements] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filterParams, setFilterParams] = useState({});

  const handleFiltersChange = useCallback((params) => {
    setFilterParams(params);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    apiClient
      .get('/pipeline/board', { params: filterParams })
      .then(({ data }) => {
        if (cancelled) return;
        setRequirements(data.data?.requirements || []);
        setSubmissions(data.data?.submissions || []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.response?.data?.message || 'Failed to load pipeline board');
        setRequirements([]);
        setSubmissions([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filterParams]);

  const { rows } = useMemo(() => groupBoard(requirements, submissions), [requirements, submissions]);
  const columnStats = useMemo(() => stageColumnStats(rows), [rows]);

  return (
    <div className="space-y-3">
      <div className="relative z-40 rounded-xl border border-tertiary-200 bg-white px-4 py-3 shadow-card">
        <PipelineFilters fields={MATRIX_FIELDS} onChange={handleFiltersChange} />
      </div>
      <p className="px-1 text-sm text-tertiary-500">
        <span className="font-semibold text-tertiary-900">{loading ? '…' : requirements.length}</span> {requirements.length === 1 ? 'requirement' : 'requirements'}
        <span className="mx-2 text-tertiary-300">·</span>
        <span className="font-semibold text-tertiary-900">{loading ? '…' : submissions.length}</span> {submissions.length === 1 ? 'candidate' : 'candidates'}
      </p>

      {error && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="text-sm text-tertiary-500">Loading pipeline map…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-tertiary-200 bg-white px-4 py-8 text-center text-sm text-tertiary-500">
          No requirements match these filters.
        </div>
      ) : (
        <div className="max-h-[calc(100dvh-16rem)] overflow-auto rounded-xl border border-tertiary-200 bg-white shadow-card">
          <div
            className="inline-grid min-w-full"
            style={{
              gridTemplateColumns: `minmax(220px, 260px) repeat(${BOARD_COLUMNS.length}, minmax(180px, 1fr))`,
            }}
          >
            <div className="sticky left-0 top-0 z-30 border-b border-r border-t-2 border-tertiary-200 border-t-transparent bg-tertiary-50 px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-tertiary-500">
              Requirement
            </div>
            {BOARD_COLUMNS.map((stage) => (
              <div
                key={stage}
                className={`sticky top-0 z-20 border-b border-r border-t-2 border-tertiary-200 bg-tertiary-50 px-3 py-2.5 ${STAGE_ACCENT[stage] || 'border-t-tertiary-300'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-tertiary-700 first-letter:uppercase">{stage.replace(/_/g, ' ')}</span>
                  <span className={`min-w-[1.5rem] rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums ${columnStats[stage] ? 'bg-white text-tertiary-800 ring-1 ring-tertiary-200' : 'text-tertiary-400'}`}>
                    {columnStats[stage] || 0}
                  </span>
                </div>
              </div>
            ))}

            {rows.map((row) => {
              const req = row.requirement;
              return (
                <div key={req.id} className="contents">
                  <div
                    className={`sticky left-0 z-10 border-b border-r border-l-[3px] border-tertiary-200 bg-white p-3 ${
                      req.is_stuck ? 'border-l-danger-400' : 'border-l-transparent'
                    }`}
                  >
                    <Link to={`/requirements/${req.id}`} className="text-sm font-semibold leading-snug text-tertiary-900 hover:text-primary-700 hover:underline">
                      {req.title}
                    </Link>
                    <p className="mt-0.5 truncate text-[11px] text-tertiary-500">
                      <span className="font-medium text-primary-700">{shortKey('REQ', req.id)}</span>
                      {req.account?.name && <span> · {req.account.name}</span>}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge value={req.status || 'open'} />
                      {req.is_stuck && (
                        <span className="rounded-full bg-danger-50 px-2 py-0.5 text-[10px] font-medium text-danger-700">
                          Stuck
                        </span>
                      )}
                      {req.past_sla && (
                        <span className="rounded-full bg-warning-50 px-2 py-0.5 text-[10px] font-medium text-warning-800">
                          Past SLA
                        </span>
                      )}
                    </div>
                    {req.account?.is_premium && <div className="mt-1"><PremiumBadge /></div>}
                    <dl className="mt-2 space-y-0.5 text-[11px]">
                      <div className="flex gap-1.5"><dt className="w-16 shrink-0 text-tertiary-400">BDA</dt><dd className="truncate text-tertiary-700">{req.account?.owner?.name || '—'}</dd></div>
                      <div className="flex gap-1.5"><dt className="w-16 shrink-0 text-tertiary-400">Sales</dt><dd className="truncate text-tertiary-700">{req.sales_owner?.name || '—'}</dd></div>
                      <div className="flex gap-1.5"><dt className="w-16 shrink-0 text-tertiary-400">Recruiters</dt><dd className="truncate text-tertiary-700" title={(req.recruiters || []).map((person) => person.name).join(', ')}>{(req.recruiters || []).map((person) => person.name).join(', ') || '—'}</dd></div>
                    </dl>
                    <Link to={`/requirements/${req.id}/board`} className="mt-2 inline-block text-[11px] font-medium text-primary-700 hover:underline">
                      Open job board →
                    </Link>
                  </div>
                  {BOARD_COLUMNS.map((stage) => {
                    const cards = row.cells[stage] || [];
                    return (
                      <div key={`${req.id}::${stage}`} className={`min-h-[88px] space-y-2 border-b border-r border-tertiary-100 p-2 ${cards.length ? 'bg-tertiary-50/50' : 'bg-white'}`}>
                        {cards.map((sub) => (
                          <CandidateCard key={sub.id} submission={sub} />
                        ))}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
