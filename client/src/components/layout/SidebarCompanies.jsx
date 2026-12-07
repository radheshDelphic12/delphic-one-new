import { useState } from 'react';
import { ChevronRight, Pin, Search } from 'lucide-react';
import WorkspaceLogo from '../ui/WorkspaceLogo.jsx';
import { orgLogo } from '../../lib/orgLogo.js';
import useSavedState from '../../lib/useSavedState.js';

/**
 * Group Dashboard sidebar: the companies, in one white card. Searchable, with the pinned ones first - the same pins as the company
 * table on Group Finance. Only the list scrolls, so the menu above and the account box below stay in place.
 */
export default function SidebarCompanies({ memberships, onOpen }) {
  const [query, setQuery] = useState('');
  const [pinned, setPinned] = useSavedState('group.finance.pinned', [], { perCompany: false });
  const togglePin = (id) => setPinned((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const needle = query.trim().toLowerCase();
  const found = memberships.filter((m) => !needle || m.org.name.toLowerCase().includes(needle));
  const top = found.filter((m) => pinned.includes(m.org.id));
  const others = found.filter((m) => !pinned.includes(m.org.id));

  const row = (m) => {
    const isPinned = pinned.includes(m.org.id);
    const soon = m.org.enabled_modules?.includes('coming_soon');
    const logo = orgLogo(m.org);
    return (
      <li key={m.org.id} className="group relative">
        <button type="button" onClick={() => onOpen(m.org)} title={m.org.name} className="flex w-full items-center gap-2.5 border-l-2 border-transparent py-1.5 pl-2.5 pr-8 text-left text-[13px] font-medium text-tertiary-700 transition-colors hover:border-primary-600 hover:bg-primary-50/70 hover:text-primary-900 focus:outline-none focus-visible:border-primary-600 focus-visible:bg-primary-50">
          {/* companies without a logo share one calm initial tile instead of a different colour each */}
          <WorkspaceLogo name={m.org.name} logoUrl={logo} size="sm" className={logo ? '' : '!bg-primary-100 !text-primary-800'} />
          <span className="min-w-0 flex-1 truncate">{m.org.name}</span>
          {soon && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700">Soon</span>}
          {!isPinned && <ChevronRight className="absolute right-2.5 h-3.5 w-3.5 text-tertiary-300 group-hover:hidden [@media(hover:none)]:hidden" aria-hidden="true" />}
        </button>
        <button type="button" onClick={() => togglePin(m.org.id)} aria-pressed={isPinned} aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${m.org.name}`} title={isPinned ? 'Unpin' : 'Pin to top'}
          className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 focus:opacity-100 ${isPinned ? 'text-primary-700' : 'text-tertiary-400 opacity-0 hover:text-primary-700 group-hover:opacity-100 [@media(hover:none)]:opacity-100'}`}>
          <Pin className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>
      </li>
    );
  };
  const heading = (text) => <p className="bg-tertiary-50/70 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-tertiary-400">{text}</p>;

  return (
    <div className="mx-2 mb-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-tertiary-200 border-t-2 border-t-primary-600 bg-white shadow-sm">
      <div className="border-b border-tertiary-100 px-2.5 pb-2.5 pt-2">
        <p className="flex items-center justify-between pb-2 text-[11px] font-semibold uppercase tracking-wider text-tertiary-500">
          Companies<span className="rounded-md bg-primary-50 px-1.5 text-[11px] font-bold tabular-nums text-primary-800">{memberships.length}</span>
        </p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-tertiary-400" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Find a company" className="w-full rounded-lg border border-tertiary-200 bg-tertiary-50/60 py-1.5 pl-8 pr-2 text-[13px] focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]" data-testid="sidebar-companies">
        {top.length > 0 && <>{heading('Pinned')}<ul className="divide-y divide-tertiary-50">{top.map(row)}</ul></>}
        {others.length > 0 && <>{top.length > 0 && heading('All companies')}<ul className="divide-y divide-tertiary-50">{others.map(row)}</ul></>}
        {found.length === 0 && <p className="px-2 py-4 text-center text-xs text-tertiary-500">No company matches.</p>}
      </div>
    </div>
  );
}
