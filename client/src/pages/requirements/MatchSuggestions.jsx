import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, EyeOff, Loader2, RotateCcw, Search, SkipForward, Sparkles, Store, UserRound, X } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import Drawer from '../../components/ui/Drawer.jsx';

const STATUS_LABEL = { checked: 'Checked', skipped: 'Skipped', ignored: 'Ignored' };
const ACTIONS = [
  { status: 'checked', label: 'Checked', icon: Check },
  { status: 'skipped', label: 'Skip', icon: SkipForward },
  { status: 'ignored', label: 'Ignore', icon: EyeOff },
];

const FROM_TEXT = { stack: "the requirement's tech stack", stack_title: 'the tech stack and the title', title: 'the requirement title', description: 'the job description', search: 'your search' };

const barTone = (p) => (p >= 75 ? 'bg-emerald-500' : p >= 50 ? 'bg-amber-500' : 'bg-tertiary-400');

function PercentBar({ percent }) {
  return (
    <div className="w-full sm:w-28">
      <p className="text-lg font-semibold leading-none text-tertiary-900">{percent}%</p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tertiary-100">
        <div className={`h-full rounded-full ${barTone(percent)}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function SkillChips({ item }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {item.matched.map((m) => (
        <span key={m.label} title={m.via === 'direct' ? 'Has this skill' : 'Likely has it (implied by another skill)'} className={`rounded-full px-2 py-0.5 text-xs ${m.via === 'direct' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}>
          {m.label}{m.via === 'direct' ? '' : ' (implied)'}
        </span>
      ))}
      {item.missing.map((m) => (
        <span key={m.label} title="Not found" className="rounded-full bg-tertiary-100 px-2 py-0.5 text-xs text-tertiary-500 line-through">{m.label}</span>
      ))}
    </div>
  );
}

function Row({ kind, item, busy, onMark, onClear }) {
  const marked = item.mark?.status;
  const isProfile = kind === 'profile';
  const contact = isProfile ? item.vendor : item.contact;
  return (
    <li className={`rounded-lg border bg-white p-3 ${marked ? 'opacity-70' : ''}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <PercentBar percent={item.percent} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {isProfile ? (
              <Link to={`/profiles/${item.id}`} className="font-medium text-primary-700 hover:underline">{item.name}</Link>
            ) : (
              <Link to={`/accounts/${item.id}`} className="font-medium text-primary-700 hover:underline">{item.name}</Link>
            )}
            {isProfile && (
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${item.source_group === 'vendor' ? 'bg-violet-50 text-violet-700' : 'bg-orange-50 text-orange-700'}`}>
                {item.source_group === 'vendor' ? <Building2 className="h-3 w-3" /> : <Store className="h-3 w-3" />} {item.source_label}
              </span>
            )}
            {item.ai_interview && (
              <span className={`rounded-full px-2 py-0.5 text-xs ${item.ai_interview.result === 'pass' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                AI interview: {item.ai_interview.result === 'pass' ? 'passed' : 'borderline'}{item.ai_interview.percent != null ? ` ${item.ai_interview.percent}%` : ''}
              </span>
            )}
            {item.already_submitted && <span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs text-primary-700">Already submitted</span>}
            {item.already_shared && <span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs text-primary-700">Requirement already shared</span>}
            {marked && <span className="rounded-full bg-tertiary-100 px-2 py-0.5 text-xs text-tertiary-700">{STATUS_LABEL[marked]}</span>}
          </div>
          {isProfile && (
            <p className="mt-0.5 text-sm text-tertiary-600">
              {[item.current_designation, item.current_company, item.current_location].filter(Boolean).join(' · ') || '—'}
              {item.total_experience_years != null && ` · ${item.total_experience_years} yrs`}
              {item.notice_period_days != null && ` · notice ${item.notice_period_days}d`}
              {item.on_bench && ' · on bench'}
            </p>
          )}
          {item.earlier_requirement && (
            <p className="mt-0.5 text-xs text-amber-700">Submitted earlier to <Link to={`/requirements/${item.earlier_requirement.id}`} className="font-medium underline">{item.earlier_requirement.title}</Link>, which is {item.earlier_requirement.status}</p>
          )}
          {!isProfile && item.rate_range && <p className="mt-0.5 text-sm text-tertiary-600">Rate: {item.rate_range}</p>}
          <SkillChips item={item} />
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-tertiary-600">
            <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3" /> Our POC: <b className="font-medium text-tertiary-800">{item.our_poc?.name || 'Not assigned'}</b>{item.our_poc && <span className="text-tertiary-400">({item.our_poc.role})</span>}</span>
            {contact && (contact.name || contact.contact_name || contact.email || contact.contact_email) && (
              <span>Vendor contact: {[contact.name || contact.contact_name, contact.email || contact.contact_email, contact.phone || contact.contact_phone].filter(Boolean).join(' · ')}</span>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5 sm:flex-col">
          {marked ? (
            <button type="button" disabled={busy} className="btn-secondary inline-flex items-center gap-1 !px-2 !py-1 text-xs" onClick={() => onClear(kind, item.id)}>
              <RotateCcw className="h-3 w-3" /> Undo
            </button>
          ) : ACTIONS.map(({ status, label, icon: Icon }) => (
            <button key={status} type="button" disabled={busy} className="btn-secondary inline-flex items-center gap-1 !px-2 !py-1 text-xs" onClick={() => onMark(kind, item.id, status)}>
              <Icon className="h-3 w-3" /> {label}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}

function SuggestionList({ requirementId, canMark }) {
  const { pushError } = useAlerts();
  const [tab, setTab] = useState('profiles');
  const [showMarked, setShowMarked] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState(''); // the search as sent: waits a moment after typing

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get(`/match-suggestions/requirements/${requirementId}`, { params: { include_marked: showMarked, ...(q ? { q } : {}) } });
      setData(res.data?.data || null);
    } catch (err) {
      pushError(err.response?.data?.message || 'Could not load the suggestions');
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requirementId, showMarked, q]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  async function mark(kind, targetId, status) {
    setBusy(true);
    try {
      await apiClient.put(`/match-suggestions/requirements/${requirementId}/marks`, { kind, target_id: targetId, status });
      await load();
    } catch (err) {
      pushError(err.response?.data?.message || 'Could not save the status');
    } finally { setBusy(false); }
  }
  async function clear(kind, targetId) {
    setBusy(true);
    try {
      await apiClient.delete(`/match-suggestions/requirements/${requirementId}/marks`, { params: { kind, target_id: targetId } });
      await load();
    } catch (err) {
      pushError(err.response?.data?.message || 'Could not undo');
    } finally { setBusy(false); }
  }

  const list = data ? (tab === 'profiles' ? data.profiles : data.vendors) : null;
  const kind = tab === 'profiles' ? 'profile' : 'vendor';
  const tabs = [
    { id: 'profiles', label: 'Profiles in our database', count: data?.profiles?.total },
    { id: 'vendors', label: 'Vendors likely to have it', count: data?.vendors?.total },
  ];

  return (
    <section aria-label="Suggestions">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label className="inline-flex items-center gap-1.5 text-xs text-tertiary-600">
          <input type="checkbox" checked={showMarked} onChange={(e) => setShowMarked(e.target.checked)} /> Show marked
          {data && (data.profiles.hidden + data.vendors.hidden > 0) && !showMarked && <span className="text-tertiary-400">({data.profiles.hidden + data.vendors.hidden} hidden)</span>}
        </label>
      </div>
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
        <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by tech stack or title, for example Python or Data Engineer" aria-label="Search suggestions" data-testid="suggestion-search" className="w-full rounded-xl border border-tertiary-200 py-2 pl-9 pr-9 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-tertiary-400 hover:bg-tertiary-50 hover:text-tertiary-700"><X className="h-4 w-4" /></button>}
      </div>
      {data?.requirement && (
        <p className="mt-2 text-xs text-tertiary-500" data-testid="suggestion-basis">
          {data.requirement.primary.length + data.requirement.secondary.length > 0
            ? <>Matched on {FROM_TEXT[data.requirement.skills_from] || 'the requirement'}: {[...data.requirement.primary, ...data.requirement.secondary].map((k) => <span key={k} className="mr-1 rounded-full bg-primary-50 px-2 py-0.5 text-primary-700">{k}</span>)}</>
            : q ? <>Looking for “{q}” in names, titles and skills.</> : null}
          {data.requirement.scope === 'mine' && <span className="ml-1">Showing the profiles you added or submitted.</span>}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={`rounded-full border px-3 py-1 text-sm ${tab === t.id ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 text-tertiary-600'}`}>
            {t.label}{t.count != null ? ` (${t.count})` : ''}
          </button>
        ))}
      </div>
      <div className="mt-3">
        {loading && <p className="flex items-center gap-2 text-sm text-tertiary-500"><Loader2 className="h-4 w-4 animate-spin" /> Finding matches…</p>}
        {!loading && data?.no_tech_stack && <p className="text-sm text-tertiary-500">Nothing to match on yet: the tech stack is empty and no skill is named in the title. Type a tech stack or title in the search box above, or add a primary or secondary tech stack to this requirement.</p>}
        {!loading && data && !data.no_tech_stack && list.items.length === 0 && (
          <p className="text-sm text-tertiary-500">{list.hidden > 0 ? 'Everything here has been marked. Tick “Show marked” to see it again.' : tab === 'profiles' ? (data.requirement?.scope === 'mine' ? 'None of the profiles you added or submitted match yet. Try another word in the search box.' : 'No profile in our database matches yet. Try another word in the search box.') : 'No vendor matches yet. Try another word in the search box.'}</p>
        )}
        {!loading && list?.items?.length > 0 && (
          <ul className="space-y-2">
            {list.items.map((item) => (
              <Row key={item.id} kind={kind} item={item} busy={busy || !canMark} onMark={mark} onClear={clear} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Profiles we already hold, and vendors that likely have the skills, ranked for a requirement. A short card on the page (so the job
 * description stays near the top) opens the list in a panel on the right. Recruiters clear a row with Checked / Skip / Ignore.
 */
export default function MatchSuggestions({ requirementId, canMark = true }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-4">
        <div className="min-w-0">
          <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-tertiary-800"><Sparkles className="h-4 w-4 text-primary-600" /> Suggestions for this requirement</h2>
          <p className="mt-0.5 text-xs text-tertiary-500">Matching profiles and vendors, best match first.</p>
        </div>
        <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => setOpen(true)} data-testid="suggestions-open">View suggestions</button>
      </div>
      <Drawer open={open} onClose={() => setOpen(false)} size="xl" tone="info" title="Suggestions for this requirement">
        {open && <SuggestionList requirementId={requirementId} canMark={canMark} />}
      </Drawer>
    </>
  );
}
