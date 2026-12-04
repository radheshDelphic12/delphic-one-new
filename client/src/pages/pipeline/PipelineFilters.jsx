import FilterPill from '../../components/ui/FilterPill.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { fetchAllPages } from '../../lib/fetchAllPages.js';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import {
  applyFiltersToSearchParams,
  emptyPipelineFilters,
  filtersFromSearchParams,
  filtersToApiParams,
} from './usePipelineFilters.js';

const SELECT_CLASS = 'h-9 w-full rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-700 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100';

// The filters kept in the bar when a board has many (the first three this board has, in this order).
const PRIMARY_ORDER = ['account_id', 'account_ids', 'status', 'submission_stage', 'stuck', 'recruiter_id', 'premium'];
const PRIMARY_WIDTH = { stuck: 'w-36', premium: 'w-40', past_sla_only: '' };

const STATUS_OPTIONS = [
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'on_hold', label: 'On hold' },
  { id: 'closed', label: 'Closed' },
  { id: 'dropped', label: 'Dropped' },
];

const PRIORITY_OPTIONS = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'urgent', label: 'Urgent' },
];

// Profile.source values; labels match the Badge (direct = Bench, linkedin = Market).
const PROFILE_SOURCE_OPTIONS = [
  { id: 'linkedin', label: 'Market' },
  { id: 'vendor', label: 'Vendor' },
  { id: 'direct', label: 'Bench' },
];

const REQ_TYPE_OPTIONS = [
  { id: 'managed_services', label: 'Managed Services' },
  { id: 'recruitment', label: 'Recruitment' },
  { id: 'project', label: 'Project' },
  { id: 'internal_hiring', label: 'Internal Hiring' },
];

const STAGE_OPTIONS = [
  { id: 'sourced', label: 'Sourced' },
  { id: 'internal_screening', label: 'Internal screening' },
  { id: 'submitted_to_client', label: 'Submitted to client' },
  { id: 'interview_scheduled', label: 'Interview scheduled' },
  { id: 'interview_result', label: 'Interview result' },
  { id: 'offer_sent', label: 'Offer sent' },
  { id: 'bgv', label: 'BGV' },
  { id: 'closed', label: 'Closed' },
  { id: 'backout', label: 'Backout' },
  { id: 'rejected', label: 'Rejected' },
];

/**
 * Shared pipeline filter bar. Controlled through URL search params.
 *
 * Args:
 *   fields: string[] of filter keys to show for the current board.
 *   onChange: optional callback receiving API params when filters change.
 */
export default function PipelineFilters({
  fields = ['search', 'stuck', 'past_sla_only', 'status', 'sales_id', 'bda_id', 'admin_id', 'recruiter_id', 'account_id'],
  onChange,
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => filtersFromSearchParams(searchParams), [searchParams]);
  const [draftSearch, setDraftSearch] = useState(filters.search);
  const [accounts, setAccounts] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [bdas, setBdas] = useState([]);
  const [salesUsers, setSalesUsers] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [recruiters, setRecruiters] = useState([]);
  const lastApiParamsKey = useRef('');

  // Content key so inline fields={[...]} from parents does not retrigger fetches every render.
  const fieldsKey = Array.isArray(fields) ? fields.join(',') : '';
  const fieldList = useMemo(() => (fieldsKey ? fieldsKey.split(',') : []), [fieldsKey]);
  const fieldSet = useMemo(() => new Set(fieldList), [fieldList]);
  const apiParams = useMemo(() => filtersToApiParams(filters, fieldList), [filters, fieldList]);

  useEffect(() => {
    setDraftSearch(filters.search);
  }, [filters.search]);

  useEffect(() => {
    const key = JSON.stringify(apiParams);
    if (key === lastApiParamsKey.current) return;
    lastApiParamsKey.current = key;
    onChange?.(apiParams);
  }, [apiParams, onChange]);

  useEffect(() => {
    let cancelled = false;
    if (fieldSet.has('account_id') || fieldSet.has('account_ids')) {
      fetchAllPages('/accounts', { type: 'client', sort_by: 'name', sort_order: 'asc' })
        .then((rows) => {
          if (!cancelled) setAccounts((rows || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setAccounts([]);
        });
    }
    if (fieldSet.has('vendor_ids')) {
      fetchAllPages('/accounts', { type: 'vendor', sort_by: 'name', sort_order: 'asc' })
        .then((rows) => {
          if (!cancelled) setVendors((rows || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setVendors([]);
        });
    }
    if (fieldSet.has('bda_id')) {
      apiClient
        .get('/users/directory', { params: { role: 'bda' } })
        .then(({ data }) => {
          if (!cancelled) setBdas((data.data || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setBdas([]);
        });
    }
    if (fieldSet.has('sales_id')) {
      apiClient
        .get('/users/directory', { params: { role: 'sales' } })
        .then(({ data }) => {
          if (!cancelled) setSalesUsers((data.data || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setSalesUsers([]);
        });
    }
    if (fieldSet.has('admin_id')) {
      apiClient
        .get('/users/directory', { params: { role: 'admin' } })
        .then(({ data }) => {
          if (!cancelled) setAdmins((data.data || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setAdmins([]);
        });
    }
    if (fieldSet.has('recruiter_id') || fieldSet.has('recruiter_ids') || fieldSet.has('submitted_by_ids')) {
      apiClient
        .get('/users/directory', { params: { role: 'recruiter' } })
        .then(({ data }) => {
          if (!cancelled) setRecruiters((data.data || []).map((row) => ({ id: row.id, label: row.name })));
        })
        .catch(() => {
          if (!cancelled) setRecruiters([]);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [fieldsKey, fieldSet]);

  function patchFilters(patch) {
    const nextFilters = { ...filters, ...patch };
    setSearchParams(applyFiltersToSearchParams(searchParams, nextFilters), { replace: true });
  }

  function clearFilters() {
    setDraftSearch('');
    setSearchParams(applyFiltersToSearchParams(searchParams, emptyPipelineFilters()), { replace: true });
  }

  const hasActiveFilters = Object.keys(apiParams).length > 0 || Boolean(draftSearch.trim());

  // Every filter control of this board, keyed by field; `label` titles it in the "More filters" panel.
  const multi = (key, options, placeholder, searchPlaceholder) => (
    <MultiSelectDropdown size="toolbar" value={filters[key]} onChange={(value) => patchFilters({ [key]: value })} options={options} placeholder={placeholder} searchPlaceholder={searchPlaceholder} />
  );
  const single = (key, options, placeholder, searchPlaceholder, ariaLabel) => (
    <SearchableSelect size="toolbar" allowClear ariaLabel={ariaLabel} value={filters[key]} onChange={(value) => patchFilters({ [key]: value || '' })} placeholder={placeholder} searchPlaceholder={searchPlaceholder} options={options} />
  );
  const people = (list) => list.map((user) => ({ value: user.id, label: user.label }));
  const CONTROLS = {
    account_id: { label: 'Client', active: Boolean(filters.account_id), node: single('account_id', accounts.map((a) => ({ value: a.id, label: a.label })), 'All clients', 'Search clients…', 'Client') },
    account_ids: { label: 'Clients', active: filters.account_ids?.length > 0, node: multi('account_ids', accounts, 'All clients', 'Search clients…') },
    profile_source: { label: 'Candidate source', active: filters.profile_source?.length > 0, node: multi('profile_source', PROFILE_SOURCE_OPTIONS, 'Any source', 'Search source…') },
    vendor_ids: { label: 'Vendors', active: filters.vendor_ids?.length > 0, node: multi('vendor_ids', vendors, 'Any vendor', 'Search vendors…') },
    req_type: { label: 'Requirement type', active: filters.req_type?.length > 0, node: multi('req_type', REQ_TYPE_OPTIONS, 'Any type', 'Search type…') },
    bda_id: { label: 'BDA', active: Boolean(filters.bda_id), node: single('bda_id', people(bdas), 'All BDAs', 'Search BDAs…', 'BDA') },
    sales_id: { label: 'Sales', active: Boolean(filters.sales_id), node: single('sales_id', people(salesUsers), 'All sales', 'Search sales…', 'Sales') },
    admin_id: { label: 'Admin', active: Boolean(filters.admin_id), node: single('admin_id', people(admins), 'All admins', 'Search admins…', 'Admin') },
    recruiter_id: { label: 'Recruiter', active: Boolean(filters.recruiter_id), node: single('recruiter_id', people(recruiters), 'All recruiters', 'Search recruiters…', 'Recruiter') },
    recruiter_ids: { label: 'Assigned recruiters', active: filters.recruiter_ids?.length > 0, node: multi('recruiter_ids', recruiters.map((u) => ({ id: u.id, label: u.label })), 'Anyone', 'Search recruiters…') },
    submitted_by_ids: { label: 'Submitted by', active: filters.submitted_by_ids?.length > 0, node: multi('submitted_by_ids', recruiters.map((u) => ({ id: u.id, label: u.label })), 'Anyone', 'Search recruiters…') },
    premium: { label: 'Premium customer', active: Boolean(filters.premium), node: single('premium', [{ value: 'yes', label: 'Premium only' }, { value: 'no', label: 'Not premium' }], 'Premium: All', 'Search…', 'Premium customer') },
    joining: { label: 'Joining date', active: Boolean(filters.joining), node: single('joining', [{ value: 'pending', label: 'Joining date pending' }, { value: 'set', label: 'Joining date set' }], 'Joining: All', 'Search…', 'Joining date') },
    status: { label: 'Status', active: filters.status?.length > 0, node: multi('status', STATUS_OPTIONS, 'All statuses', 'Search status…') },
    priority: { label: 'Priority', active: filters.priority?.length > 0, node: multi('priority', PRIORITY_OPTIONS, 'Any priority', 'Search priority…') },
    submission_stage: { label: 'Candidate stage', active: filters.submission_stage?.length > 0, node: multi('submission_stage', STAGE_OPTIONS, 'All stages', 'Search stage…') },
    stuck: {
      label: 'Stuck',
      active: Boolean(filters.stuck && filters.stuck !== 'all'),
      node: (
        <select value={filters.stuck} onChange={(event) => patchFilters({ stuck: event.target.value })} className={SELECT_CLASS} aria-label="Stuck">
          <option value="all">Stuck: All</option>
          <option value="stuck">Stuck only</option>
          <option value="not_stuck">Not stuck</option>
        </select>
      ),
    },
    past_sla_only: {
      label: 'SLA',
      active: Boolean(filters.past_sla_only),
      node: (
        <label className="flex h-9 shrink-0 items-center gap-2 rounded-lg border border-tertiary-200 bg-white px-3 text-sm text-tertiary-700">
          <input type="checkbox" checked={filters.past_sla_only} onChange={(event) => patchFilters({ past_sla_only: event.target.checked })} />
          Past SLA only
        </label>
      ),
    },
    date_range: {
      label: 'Created between',
      active: Boolean(filters.date_from || filters.date_to),
      node: (
        <div className="flex items-center gap-1.5">
          <input type="date" value={filters.date_from} max={filters.date_to || undefined} onChange={(event) => patchFilters({ date_from: event.target.value })} className={`${SELECT_CLASS} min-w-0 flex-1`} aria-label="Created from" />
          <span className="text-xs text-tertiary-400">to</span>
          <input type="date" value={filters.date_to} min={filters.date_from || undefined} onChange={(event) => patchFilters({ date_to: event.target.value })} className={`${SELECT_CLASS} min-w-0 flex-1`} aria-label="Created to" />
        </div>
      ),
    },
  };

  const controlKeys = fieldList.filter((key) => CONTROLS[key]);
  // A board with a few filters shows them all in the bar; a bigger one keeps the most used in the bar and the rest under "More filters".
  const primaryKeys = controlKeys.length <= 4 ? controlKeys : PRIMARY_ORDER.filter((key) => fieldSet.has(key)).slice(0, 3);
  const moreKeys = controlKeys.filter((key) => !primaryKeys.includes(key));
  const moreActive = moreKeys.filter((key) => CONTROLS[key].active).length;
  // Opens on its own when one of the hidden filters is already in use (e.g. from a shared link).
  const [showMore, setMoreOpen] = useState(moreActive > 0);

  return (
    <div data-filter-root className="w-full space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <FilterPill />

        {fieldSet.has('search') && (
          <form data-filter-keep
            onSubmit={(event) => {
              event.preventDefault();
              patchFilters({ search: draftSearch.trim() });
            }}
            className="relative"
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
            <input
              type="search"
              value={draftSearch}
              onChange={(event) => {
                setDraftSearch(event.target.value);
                if (!event.target.value && filters.search) patchFilters({ search: '' });
              }}
              placeholder="Search, press Enter"
              aria-label="Search"
              className="h-9 w-64 rounded-lg border border-tertiary-200 bg-white pl-9 pr-3 text-sm text-tertiary-800 placeholder:text-tertiary-400 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
          </form>
        )}

        {primaryKeys.map((key) => (
          <div key={key} className={PRIMARY_WIDTH[key] || 'min-w-[11rem]'}>{CONTROLS[key].node}</div>
        ))}

        {moreKeys.length > 0 && (
          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setMoreOpen((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ${showMore || moreActive ? 'border-primary-200 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-700 hover:bg-tertiary-50'}`}
            data-testid="pipeline-more-filters"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> More filters{moreActive ? ` (${moreActive})` : ''}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showMore ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        )}

        {hasActiveFilters && (
          <button type="button" className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-tertiary-500 hover:bg-tertiary-50 hover:text-tertiary-800" onClick={clearFilters}>
            <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear all
          </button>
        )}
      </div>

      {showMore && moreKeys.length > 0 && (
        <div className="grid gap-x-3 gap-y-2.5 rounded-lg border border-tertiary-100 bg-tertiary-50/60 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="pipeline-more-panel">
          {moreKeys.map((key) => (
            <div key={key} className={key === 'date_range' ? 'sm:col-span-2 lg:col-span-1' : ''}>
              <p className={`mb-1 text-xs font-medium ${CONTROLS[key].active ? 'text-primary-700' : 'text-tertiary-500'}`}>{CONTROLS[key].label}</p>
              {CONTROLS[key].node}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
