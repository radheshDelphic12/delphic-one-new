import FilterPill from '../../components/ui/FilterPill.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, MoreVertical, Plus, Search, SlidersHorizontal, Sparkles, Wand2, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import Badge from '../../components/ui/Badge.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import { PeekActions, PeekField } from '../../components/ui/PeekFields.jsx';
import { accountAccent } from '../../lib/accountAccent.js';
import AccountFormPage from './AccountFormPage.jsx';
import StandardiseTechDrawer from './StandardiseTechDrawer.jsx';
import AccountStageMoveDrawer from './AccountStageMoveDrawer.jsx';
import AccountStageOverrideDrawer from './AccountStageOverrideDrawer.jsx';
import {
  ACCOUNT_TRANSITIONS,
  accountKey,
  apiErrorMessage,
  canCreateAccount,
  canEditAccountDetails,
  canMutateAccount,
  canOverrideStage,
  VENDOR_TYPES,
  vendorTypeLabel,
} from './accountUtils.js';
import EmailLink from '../../components/ui/EmailLink.jsx';

const initialsOf = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function AccountPeek({ row, onClose, onChanged, onRequestStageMove, onRequestStageOverride }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [detail, setDetail] = useState(row);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiClient
      .get(`/accounts/${row.id}`)
      .then(({ data }) => setDetail(data.data || row))
      .catch(() => setDetail(row))
      .finally(() => setLoading(false));
  }, [row]);

  const canEdit = canMutateAccount(detail, user) && !detail.is_locked;
  const canEditDetails = canEditAccountDetails(detail, user) && !detail.is_locked;
  const nextStages = ACCOUNT_TRANSITIONS[detail.stage] || [];
  const canOverride = canOverrideStage(user);

  return (
    <div className="space-y-4">
      {loading && <p className="text-xs text-tertiary-400">Loading details…</p>}
      <dl className="grid gap-4 sm:grid-cols-2">
        <PeekField label="Key">
          <Link to={`/accounts/${detail.id}`} className="text-primary-700 hover:underline">
            {accountKey(detail.id)}
          </Link>
        </PeekField>
        <PeekField label="Name">{detail.name}</PeekField>
        <PeekField label="Type"><span className="capitalize">{detail.type || 'Unclassified'}</span></PeekField>
        <PeekField label="Stage"><Badge value={detail.stage} /></PeekField>
        <PeekField label="Industry">{detail.industry || '—'}</PeekField>
        {detail.type === 'vendor' && (
          <>
            <PeekField label="Vendor type">{vendorTypeLabel(detail.vendor_type) || '—'}</PeekField>
            <PeekField label="Specializations">
              {(detail.vendor_specializations || []).join(', ') || '—'}
            </PeekField>
            <PeekField label="Rate range">
              {detail.vendor_rate_range
                ? `${detail.vendor_rate_range.currency} ${detail.vendor_rate_range.min}–${detail.vendor_rate_range.max}`
                : '—'}
            </PeekField>
            <PeekField label="Payment terms">{detail.vendor_payment_terms || '—'}</PeekField>
          </>
        )}
        <PeekField label="Owner">{detail.owner?.name || '—'}</PeekField>
        <PeekField label="Brought by">{detail.origin_owner?.name || '—'}</PeekField>
        <PeekField label="POC">{detail.poc_name || '—'}</PeekField>
        <PeekField label="POC email"><EmailLink email={detail.poc_email} fallback="—" /></PeekField>
        <PeekField label="City">{detail.location_city || '—'}</PeekField>
        <PeekField label="Created">
          {detail.created_at ? new Date(detail.created_at).toLocaleDateString() : '—'}
        </PeekField>
      </dl>
      <PeekActions>
        <Link to={`/accounts/${detail.id}`} className="btn-secondary">
          Open details
        </Link>
        {canEditDetails && (
          <button type="button" className="btn-secondary" onClick={() => navigate(`/accounts/${detail.id}?edit=1`)}>
            Edit account
          </button>
        )}
        {canEdit && nextStages.length > 0 && (
          <button type="button" className="btn-primary" onClick={() => onRequestStageMove(detail)}>
            Move stage
          </button>
        )}
        {canOverride && (
          <button type="button" className="btn-ghost" onClick={() => onRequestStageOverride(detail)}>
            Override stage
          </button>
        )}
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            onClose();
            onChanged?.();
          }}
        >
          Close
        </button>
      </PeekActions>
    </div>
  );
}

export default function AccountsListPage() {
  const { user } = useAuth();
  const { pushError } = useAlerts();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [type, setType] = useState(() => searchParams.get('type') || '');
  const [stage, setStage] = useState(() => searchParams.get('stage') || '');
  // URL-only convenience filter (set by the dashboard "Stuck leads" tile); no dropdown.
  const [stuck, setStuck] = useState(() => searchParams.get('stuck') || '');
  const [ownerId, setOwnerId] = useState(() => searchParams.get('owner_id') || '');
  const [broughtById, setBroughtById] = useState(() => searchParams.get('origin_owner_id') || '');
  const [premium, setPremium] = useState(() => searchParams.get('premium') || '');
  const [vendorType, setVendorType] = useState(() => searchParams.get('vendor_type') || '');
  const [specialization, setSpecialization] = useState(() => searchParams.get('specialization') || '');
  const [location, setLocation] = useState(() => searchParams.get('location') || '');
  const [appliedLocation, setAppliedLocation] = useState(() => searchParams.get('location') || '');
  const [people, setPeople] = useState([]);
  const [specializationOptions, setSpecializationOptions] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [createOpen, setCreateOpen] = useState(searchParams.get('create') === '1');
  const [peek, setPeek] = useState(null);
  const [techOpen, setTechOpen] = useState(false);
  const [stageTarget, setStageTarget] = useState(null);
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [movingStage, setMovingStage] = useState(false);
  // "More filters" opens on its own when one of those filters is already in use (e.g. from a shared link).
  const [moreOpen, setMoreOpen] = useState(() => ['location', 'vendor_type', 'specialization', 'owner_id', 'origin_owner_id', 'premium'].some((k) => searchParams.get(k)));

  function reload() {
    setLoading(true);
    const params = { page, limit: 20 };
    if (type) params.type = type;
    if (stage) params.stage = stage;
    if (stuck) params.stuck = stuck;
    if (ownerId) params.owner_id = ownerId;
    if (broughtById) params.origin_owner_id = broughtById;
    if (premium) params.premium = premium;
    if (vendorType) params.vendor_type = vendorType;
    if (specialization) params.specialization = specialization;
    if (appliedLocation) params.location = appliedLocation;
    if (appliedSearch) params.search = appliedSearch;
    apiClient
      .get('/accounts', { params })
      .then(({ data }) => {
        setRows(data.data || []);
        setPagination(data.pagination || { page, total: data.data?.length || 0, totalPages: 1 });
      })
      .catch((requestError) => pushError(apiErrorMessage(requestError, 'Failed to load accounts'), 'Something went wrong'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedSearch, page, stage, stuck, type, ownerId, broughtById, premium, vendorType, specialization, appliedLocation]);

  useEffect(() => {
    // /users/directory is readable by every role and includes inactive users, so
    // the Owner / Brought-by filters show the whole roster (BDAs included) no
    // matter who is signed in.
    apiClient
      .get('/users/directory', { params: { include_former: true } })
      .then(({ data }) =>
        setPeople(
          (data.data || []).map((u) => ({
            value: u.id,
            label: u.active === false ? `${u.name} (inactive)` : u.name,
            hint: u.role,
          }))
        )
      )
      .catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    apiClient
      .get('/accounts/specializations')
      .then(({ data }) =>
        setSpecializationOptions((data.data || []).map((tag) => ({ value: tag, label: tag })))
      )
      .catch(() => setSpecializationOptions([]));
  }, []);

  useEffect(() => {
    if (searchParams.get('create') === '1') setCreateOpen(true);
    setStage(searchParams.get('stage') || '');
    setStuck(searchParams.get('stuck') || '');
    setType(searchParams.get('type') || '');
    setOwnerId(searchParams.get('owner_id') || '');
    setBroughtById(searchParams.get('origin_owner_id') || '');
    setSpecialization(searchParams.get('specialization') || '');
    setPremium(searchParams.get('premium') || '');
    setVendorType(searchParams.get('vendor_type') || '');
  }, [searchParams]);

  // Keep the active filters shareable via the URL.
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    const sync = (key, value) => {
      if (value) next.set(key, value);
      else next.delete(key);
    };
    sync('type', type);
    sync('stage', stage);
    sync('stuck', stuck);
    sync('owner_id', ownerId);
    sync('origin_owner_id', broughtById);
    sync('specialization', specialization);
    sync('premium', premium);
    sync('vendor_type', vendorType);
    if (searchParams.get('create') === '1') next.set('create', '1');
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, stage, stuck, ownerId, broughtById, premium, vendorType, specialization]);

  const hasActiveFilters = Boolean(
    type || stage || stuck || ownerId || broughtById || premium || vendorType || specialization || appliedSearch || appliedLocation
  );

  function clearAllFilters() {
    setPage(1);
    setType('');
    setStage('');
    setStuck('');
    setOwnerId('');
    setBroughtById('');
    setSpecialization('');
    setPremium('');
    setVendorType('');
    setSearch('');
    setAppliedSearch('');
    setLocation('');
    setAppliedLocation('');
    const kept = new URLSearchParams();
    if (searchParams.get('create')) kept.set('create', searchParams.get('create'));
    setSearchParams(kept, { replace: true });
  }

  function closeCreate() {
    setCreateOpen(false);
    if (searchParams.get('create')) {
      searchParams.delete('create');
      setSearchParams(searchParams, { replace: true });
    }
  }

  async function moveStage(body) {
    if (!stageTarget) return;
    setMovingStage(true);
    try {
      const { data } = await apiClient.post(`/accounts/${stageTarget.id}/stage`, body);
      setStageTarget(null);
      setPeek(data.data || stageTarget);
      reload();
    } catch (requestError) {
      pushError(apiErrorMessage(requestError, 'Failed to move account stage'), 'Something went wrong');
    } finally {
      setMovingStage(false);
    }
  }

  async function moveStageOverride(body) {
    if (!overrideTarget) return;
    setMovingStage(true);
    try {
      const { data } = await apiClient.post(`/accounts/${overrideTarget.id}/stage/override`, body);
      setOverrideTarget(null);
      setPeek(data.data || overrideTarget);
      reload();
    } catch (requestError) {
      pushError(apiErrorMessage(requestError, 'Failed to override account stage'), 'Something went wrong');
    } finally {
      setMovingStage(false);
    }
  }

  const columns = useMemo(
    () => [
      {
        key: 'account',
        header: 'Account',
        render: (row) => (
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-tertiary-100 text-xs font-semibold text-tertiary-600" aria-hidden="true">
              {initialsOf(row.name)}
            </span>
            <div className="min-w-0 leading-snug">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-tertiary-900">{row.name}</span>
                {row.is_premium && <span className="rounded bg-amber-50 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-700">Premium</span>}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-tertiary-500">
                <span className={`h-2 w-2 shrink-0 rounded-full ${accountAccent(row.id).dot}`} title="Account color" aria-hidden="true" />
                <span className="font-medium text-primary-700">{accountKey(row.id)}</span>
                {row.poc_name && <span className="truncate">· {row.poc_name}</span>}
              </div>
            </div>
          </div>
        ),
      },
      {
        key: 'type',
        header: 'Type',
        render: (row) => (
          <div className="leading-snug">
            <span className="capitalize text-tertiary-800">{row.type || 'Unclassified'}</span>
            {row.type === 'vendor' && vendorTypeLabel(row.vendor_type) && <div className="text-xs text-tertiary-500">{vendorTypeLabel(row.vendor_type)}</div>}
          </div>
        ),
      },
      {
        key: 'industry',
        header: 'Industry & location',
        render: (row) => {
          const place = [row.location, row.location_city, row.location_country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
          if (!row.industry && !place) return <span className="text-tertiary-400">—</span>;
          return (
            <div className="max-w-[14rem] leading-snug">
              <div className="text-tertiary-800">{row.industry || <span className="text-tertiary-400">No industry</span>}</div>
              {place && <div className="truncate text-xs text-tertiary-500" title={place}>{place}</div>}
            </div>
          );
        },
      },
      {
        key: 'specialization',
        header: 'Specialization',
        render: (row) => {
          const tags = row.type === 'vendor' ? row.vendor_specializations || [] : [];
          if (tags.length === 0) return <span className="text-tertiary-400">—</span>;
          return (
            <div className="flex max-w-[15rem] flex-wrap gap-1" title={tags.join(', ')}>
              {tags.slice(0, 3).map((tag) => (
                <span key={tag} className="rounded border border-tertiary-200 bg-white px-1.5 py-0.5 text-xs text-tertiary-700">{tag}</span>
              ))}
              {tags.length > 3 && <span className="px-1 py-0.5 text-xs text-tertiary-500">+{tags.length - 3}</span>}
            </div>
          );
        },
      },
      { key: 'stage', header: 'Stage', render: (row) => <Badge value={row.stage} /> },
      {
        key: 'owner',
        header: 'Owner',
        render: (row) => (
          <div className="leading-snug">
            <div className="text-tertiary-800">{row.owner?.name || <span className="text-tertiary-400">—</span>}</div>
            {row.origin_owner?.name && row.origin_owner.name !== row.owner?.name && <div className="text-xs text-tertiary-500">Brought by {row.origin_owner.name}</div>}
          </div>
        ),
      },
      {
        key: 'created',
        header: 'Created',
        render: (row) => <span className="whitespace-nowrap text-tertiary-600">{new Date(row.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>,
      },
      {
        key: 'actions',
        header: '',
        render: (row) => (
          <button
            type="button"
            className="rounded-lg p-1.5 text-tertiary-400 transition-colors hover:bg-tertiary-50 hover:text-tertiary-700"
            aria-label={`Actions for ${row.name}`}
            onClick={(event) => {
              event.stopPropagation();
              setPeek(row);
            }}
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        ),
      },
    ],
    []
  );

  const nameOf = (id) => people.find((p) => p.value === id)?.label || 'Selected';
  const STAGE_LABEL = { lead: 'Lead', meeting_scheduled: 'Meeting scheduled', active: 'Active', rescheduled: 'Rescheduled', dropped: 'Dropped' };
  // The filters in use, as removable chips under the toolbar.
  const chips = [
    stage && { key: 'stage', label: `Stage: ${STAGE_LABEL[stage] || stage}`, clear: () => setStage('') },
    stuck && { key: 'stuck', label: 'Stuck leads', clear: () => setStuck('') },
    appliedLocation && { key: 'location', label: `Location: ${appliedLocation}`, clear: () => { setLocation(''); setAppliedLocation(''); } },
    vendorType && { key: 'vendor_type', label: `Vendor type: ${vendorTypeLabel(vendorType) || vendorType}`, clear: () => setVendorType('') },
    specialization && { key: 'specialization', label: `Specialization: ${specialization}`, clear: () => setSpecialization('') },
    ownerId && { key: 'owner', label: `Owner: ${nameOf(ownerId)}`, clear: () => setOwnerId('') },
    broughtById && { key: 'brought', label: `Brought by: ${nameOf(broughtById)}`, clear: () => setBroughtById('') },
    premium && { key: 'premium', label: premium === 'yes' ? 'Premium only' : 'Not premium', clear: () => setPremium('') },
    appliedSearch && { key: 'search', label: `Search: "${appliedSearch}"`, clear: () => { setSearch(''); setAppliedSearch(''); } },
  ].filter(Boolean);
  const moreActive = [appliedLocation, vendorType, specialization, ownerId, broughtById, premium].filter(Boolean).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-tertiary-500">
          <span className="font-semibold text-tertiary-900">{loading && !rows.length ? '…' : pagination.total}</span> {pagination.total === 1 ? 'account' : 'accounts'}{hasActiveFilters ? ' match the filters' : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary inline-flex shrink-0 items-center gap-1.5" data-testid="ai-suggestions-link" onClick={() => navigate('/accounts/suggestions')}>
            <Sparkles className="h-4 w-4" /> AI suggestions
          </button>
          {user?.role === 'admin' && (
            <button type="button" className="btn-secondary inline-flex shrink-0 items-center gap-1.5" onClick={() => setTechOpen(true)}>
              <Wand2 className="h-4 w-4" /> Standardise tech stacks
            </button>
          )}
          {canCreateAccount(user) && (
            <button type="button" className="btn-primary shrink-0" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> Create client / vendor account
            </button>
          )}
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-tertiary-200 bg-white shadow-card">
        <div data-filter-root className="space-y-3 border-b border-tertiary-100 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <FilterPill />
            <form data-filter-keep
              onSubmit={(event) => {
                event.preventDefault();
                setPage(1);
                setAppliedSearch(search.trim());
              }}
              className="relative"
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  if (!event.target.value && appliedSearch) { setPage(1); setAppliedSearch(''); }
                }}
                placeholder="Search name or contact"
                aria-label="Search accounts"
                className="h-9 w-72 rounded-lg border border-tertiary-200 bg-white pl-9 pr-3 text-sm text-tertiary-800 placeholder:text-tertiary-400 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
              />
            </form>
            <div className="inline-flex rounded-lg border border-tertiary-200 bg-white p-0.5 text-sm" role="group" aria-label="Type">
              {[['', 'All'], ['client', 'Clients'], ['vendor', 'Vendors'], ['unclassified', 'Unclassified']].map(([value, label]) => (
                <button
                  key={value || 'all'}
                  type="button"
                  aria-pressed={type === value}
                  onClick={() => { setPage(1); setType(value); }}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${type === value ? 'bg-primary-50 text-primary-700' : 'text-tertiary-600 hover:bg-tertiary-50'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <SearchableSelect
              size="toolbar"
              className="w-48"
              allowClear
              ariaLabel="Filter by stage"
              value={stage}
              onChange={(next) => {
                setPage(1);
                setStage(next);
              }}
              placeholder="Stage: All"
              searchPlaceholder="Search stage…"
              options={Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))}
            />
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors ${moreOpen || moreActive ? 'border-primary-200 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-700 hover:bg-tertiary-50'}`}
              data-testid="accounts-more-filters"
            >
              <SlidersHorizontal className="h-4 w-4" /> More filters{moreActive ? ` (${moreActive})` : ''}
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          </div>

          {moreOpen && (
            <div className="grid gap-2 rounded-lg bg-tertiary-50/60 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <label className="text-xs font-medium text-tertiary-500">
                Location
                <input
                  type="search"
                  value={location}
                  onChange={(event) => {
                    setLocation(event.target.value);
                    if (!event.target.value) { setPage(1); setAppliedLocation(''); }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { setPage(1); setAppliedLocation(location.trim()); }
                  }}
                  onBlur={() => { if (location.trim() !== appliedLocation) { setPage(1); setAppliedLocation(location.trim()); } }}
                  placeholder="Any city or country"
                  aria-label="Filter by location"
                  className="mt-1 h-9 w-full rounded-lg border border-tertiary-200 bg-white px-3 text-sm font-normal text-tertiary-800"
                />
              </label>
              <label className="text-xs font-medium text-tertiary-500">
                Vendor type
                <SearchableSelect size="toolbar" className="mt-1" allowClear ariaLabel="Filter by vendor type" value={vendorType} onChange={(next) => { setPage(1); setVendorType(next); }} placeholder="All" searchPlaceholder="Search…" options={VENDOR_TYPES} />
              </label>
              <label className="text-xs font-medium text-tertiary-500">
                Specialization
                <SearchableSelect size="toolbar" className="mt-1" allowClear ariaLabel="Filter by vendor specialization" value={specialization} onChange={(next) => { setPage(1); setSpecialization(next); }} placeholder="All" searchPlaceholder="Search specialization…" options={specializationOptions} />
              </label>
              <label className="text-xs font-medium text-tertiary-500">
                Owner
                <SearchableSelect size="toolbar" className="mt-1" allowClear ariaLabel="Filter by owner" value={ownerId} onChange={(next) => { setPage(1); setOwnerId(next); }} placeholder="Anyone" searchPlaceholder="Search people…" options={people} />
              </label>
              <label className="text-xs font-medium text-tertiary-500">
                Brought by
                <SearchableSelect size="toolbar" className="mt-1" allowClear ariaLabel="Filter by brought by" value={broughtById} onChange={(next) => { setPage(1); setBroughtById(next); }} placeholder="Anyone" searchPlaceholder="Search people…" options={people} />
              </label>
              <label className="text-xs font-medium text-tertiary-500">
                Premium
                <SearchableSelect size="toolbar" className="mt-1" allowClear ariaLabel="Filter by premium" value={premium} onChange={(next) => { setPage(1); setPremium(next); }} placeholder="All" searchPlaceholder="Search…" options={[{ value: 'yes', label: 'Premium only' }, { value: 'no', label: 'Not premium' }]} />
              </label>
            </div>
          )}

          {chips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="accounts-active-filters">
              {chips.map((chip) => (
                <span key={chip.key} className="inline-flex items-center gap-1 rounded-md border border-tertiary-200 bg-white py-0.5 pl-2 pr-1 text-xs text-tertiary-700">
                  {chip.label}
                  <button type="button" className="rounded p-0.5 text-tertiary-400 hover:bg-tertiary-100 hover:text-tertiary-700" aria-label={`Remove ${chip.label}`} onClick={() => { setPage(1); chip.clear(); }}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <button type="button" className="ml-1 text-xs font-medium text-primary-700 hover:underline" onClick={clearAllFilters}>Clear all</button>
            </div>
          )}
        </div>

        <DataTable
          columns={columns}
          rows={rows}
          loading={loading}
          emptyLabel="No accounts match these filters."
          onRowClick={setPeek}
          headerClassName="bg-[#F9FAFB]"
          embedded
          maxHeight="calc(100dvh - 19rem)"
        />
      </section>

      <div className="flex items-center justify-between px-1 text-xs text-tertiary-500">
        <span>
          {rows.length} of {pagination.total}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((c) => c - 1)}
            className="rounded-lg border border-tertiary-100 bg-white px-2.5 py-1 shadow-soft disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {pagination.page} of {Math.max(pagination.totalPages, 1)}
          </span>
          <button
            type="button"
            disabled={page >= pagination.totalPages}
            onClick={() => setPage((c) => c + 1)}
            className="rounded-lg border border-tertiary-100 bg-white px-2.5 py-1 shadow-soft disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      <Drawer open={Boolean(peek)} title={peek?.name || 'Account'} onClose={() => setPeek(null)} size="md" tone="info">
        {peek && (
          <AccountPeek
            row={peek}
            onClose={() => setPeek(null)}
            onChanged={reload}
            onRequestStageMove={(account) => {
              setStageTarget(account);
            }}
            onRequestStageOverride={(account) => {
              setOverrideTarget(account);
            }}
          />
        )}
      </Drawer>

      <AccountStageMoveDrawer
        account={stageTarget}
        open={Boolean(stageTarget)}
        saving={movingStage}
        onClose={() => setStageTarget(null)}
        onMove={moveStage}
      />

      <AccountStageOverrideDrawer
        account={overrideTarget}
        open={Boolean(overrideTarget)}
        saving={movingStage}
        onClose={() => setOverrideTarget(null)}
        onMove={moveStageOverride}
      />

      <StandardiseTechDrawer open={techOpen} onClose={() => setTechOpen(false)} onApplied={reload} />

      <Drawer open={createOpen} title="Create client or vendor" onClose={closeCreate} size="xl" tone="create">
        {createOpen && (
          <AccountFormPage
            asPanel
            onCancel={closeCreate}
            onDone={(newId) => {
              closeCreate();
              reload();
              if (newId) setPeek({ id: newId, name: 'Account' });
            }}
          />
        )}
      </Drawer>
    </div>
  );
}
