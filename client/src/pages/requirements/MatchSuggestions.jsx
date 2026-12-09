import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Check, EyeOff, Loader2, RotateCcw, SkipForward, Sparkles, Store, UserRound } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';

const STATUS_LABEL = { checked: 'Checked', skipped: 'Skipped', ignored: 'Ignored' };
const ACTIONS = [
  { status: 'checked', label: 'Checked', icon: Check },
  { status: 'skipped', label: 'Skip', icon: SkipForward },
  { status: 'ignored', label: 'Ignore', icon: EyeOff },
];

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

/** Profiles we already hold, and vendors that likely have the skills, ranked for a requirement. Recruiters clear a row with Checked / Skip / Ignore. */
export default function MatchSuggestions({ requirementId, canMark = true }) {
  const { pushError } = useAlerts();
  const [tab, setTab] = useState('profiles');
  const [showMarked, setShowMarked] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get(`/match-suggestions/requirements/${requirementId}`, { params: { include_marked: showMarked } });
      setData(res.data?.data || null);
    } catch (err) {
      pushError(err.response?.data?.message || 'Could not load the suggestions');
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requirementId, showMarked]);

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
    <section className="rounded-lg border bg-white p-4" aria-label="Suggestions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-tertiary-800"><Sparkles className="h-4 w-4 text-primary-600" /> Suggestions for this requirement</h2>
        <label className="inline-flex items-center gap-1.5 text-xs text-tertiary-600">
          <input type="checkbox" checked={showMarked} onChange={(e) => setShowMarked(e.target.checked)} /> Show marked
          {data && (data.profiles.hidden + data.vendors.hidden > 0) && !showMarked && <span className="text-tertiary-400">({data.profiles.hidden + data.vendors.hidden} hidden)</span>}
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={`rounded-full border px-3 py-1 text-sm ${tab === t.id ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 text-tertiary-600'}`}>
            {t.label}{t.count != null ? ` (${t.count})` : ''}
          </button>
        ))}
      </div>
      <div className="mt-3">
        {loading && <p className="flex items-center gap-2 text-sm text-tertiary-500"><Loader2 className="h-4 w-4 animate-spin" /> Finding matches…</p>}
        {!loading && data?.no_tech_stack && <p className="text-sm text-tertiary-500">Add a primary or secondary tech stack to this requirement to see matching profiles and vendors.</p>}
        {!loading && data && !data.no_tech_stack && list.items.length === 0 && (
          <p className="text-sm text-tertiary-500">{list.hidden > 0 ? 'Everything here has been marked. Tick “Show marked” to see it again.' : tab === 'profiles' ? 'No profile in our database matches this stack yet.' : 'No vendor lists this stack yet.'}</p>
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
