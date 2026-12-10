import { useEffect, useRef, useState } from 'react';
import { Info, X } from 'lucide-react';

/**
 * Small presentation pieces shared by the Adoption dashboard: status colours, percentage bars, the "i" popover that explains
 * why a feature is used little, and date wording. Nothing here fetches data.
 */

export const STATUS = {
  healthy: { label: 'Well used', bar: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  low: { label: 'Partly used', bar: 'bg-amber-400', badge: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-400' },
  under: { label: 'Under-used', bar: 'bg-orange-500', badge: 'bg-orange-50 text-orange-700 ring-orange-200', dot: 'bg-orange-500' },
  unused: { label: 'Not used', bar: 'bg-rose-500', badge: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
  occasional: { label: 'Occasional', bar: 'bg-sky-400', badge: 'bg-sky-50 text-sky-700 ring-sky-200', dot: 'bg-sky-400' },
  measuring: { label: 'Measuring', bar: 'bg-tertiary-300', badge: 'bg-tertiary-100 text-tertiary-600 ring-tertiary-200', dot: 'bg-tertiary-300' },
  no_audience: { label: 'No audience', bar: 'bg-tertiary-300', badge: 'bg-tertiary-100 text-tertiary-600 ring-tertiary-200', dot: 'bg-tertiary-300' },
  external: { label: 'External', bar: 'bg-violet-400', badge: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-400' },
};

export const USE_LABEL = { D: 'Daily', W: 'Weekly', M: 'Monthly', O: 'Occasional' };

export function StatusBadge({ status }) {
  const s = STATUS[status] || STATUS.measuring;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden="true" />
      {s.label}
    </span>
  );
}

export function UseTag({ use }) {
  return <span className="whitespace-nowrap rounded-md bg-tertiary-100 px-1.5 py-0.5 text-[11px] font-medium text-tertiary-600">{USE_LABEL[use] || use}</span>;
}

/** One horizontal bar for a percentage, coloured by the status of the feature. */
export function PctBar({ value, status, className = '' }) {
  const s = STATUS[status] || STATUS.measuring;
  return (
    <div className={`h-2 w-full overflow-hidden rounded-full bg-tertiary-100 ${className}`} role="img" aria-label={value === null ? 'no figure' : `${value} percent`}>
      <div className={`h-full rounded-full transition-all duration-500 ${s.bar}`} style={{ width: `${Math.max(0, Math.min(100, value || 0))}%` }} />
    </div>
  );
}

/** Used / opened but saved nothing / never opened, as one bar that adds up to everyone who should use the feature. */
export function StackBar({ used, openedNotUsed, notOpened, className = 'h-2.5' }) {
  const total = used + openedNotUsed + notOpened;
  if (!total) return <div className={`w-full rounded-full bg-tertiary-100 ${className}`} />;
  const w = (n) => `${(n / total) * 100}%`;
  return (
    <div className={`flex w-full overflow-hidden rounded-full bg-tertiary-100 ${className}`} role="img" aria-label={`${used} used, ${openedNotUsed} opened only, ${notOpened} not opened`}>
      <div className="bg-emerald-500" style={{ width: w(used) }} />
      <div className="bg-amber-400" style={{ width: w(openedNotUsed) }} />
      <div className="bg-rose-300" style={{ width: w(notOpened) }} />
    </div>
  );
}

export function StackLegend({ used, openedNotUsed, notOpened, onPick }) {
  const total = used + openedNotUsed + notOpened;
  const items = [
    ['used', 'Used it', used, 'bg-emerald-500'],
    ['opened', 'Opened, saved nothing', openedNotUsed, 'bg-amber-400'],
    ['not_opened', 'Never opened', notOpened, 'bg-rose-300'],
  ];
  return (
    <ul className="space-y-1.5 text-sm">
      {items.map(([key, label, n, dot]) => (
        <li key={key}>
          <button type="button" disabled={!onPick || !n} onClick={() => onPick?.(key)} className="flex w-full items-center justify-between gap-3 rounded-md px-1.5 py-1 text-left enabled:hover:bg-tertiary-50 disabled:cursor-default">
            <span className="inline-flex items-center gap-2 text-tertiary-700"><span className={`h-2.5 w-2.5 rounded-full ${dot}`} />{label}</span>
            <span className="whitespace-nowrap font-semibold text-tertiary-900">{n}<span className="ml-1.5 font-normal text-tertiary-500">{total ? `${Math.round((n / total) * 100)}%` : ''}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The "i" next to a feature: click for why it is used (or not), with the percentages. Closes on outside click or Escape. */
export function InfoPopover({ feature, onOpenPeople }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const r = feature.reason;
  return (
    <span ref={box} className="relative inline-flex">
      <button type="button" aria-label={`Why is ${feature.name} used this much`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${open ? 'border-primary-300 bg-primary-50 text-primary-700' : 'border-tertiary-200 text-tertiary-500 hover:border-primary-300 hover:text-primary-700'}`}>
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div role="dialog" aria-label="Why" onClick={(e) => e.stopPropagation()}
          className="z-40 rounded-2xl border border-tertiary-200 bg-white p-4 text-left shadow-xl max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 sm:absolute sm:right-0 sm:top-8 sm:w-[22rem]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-tertiary-900">{r.headline}</p>
              <p className="mt-0.5 text-xs text-tertiary-500">{feature.name}</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded-md p-1 text-tertiary-400 hover:bg-tertiary-100 hover:text-tertiary-700"><X className="h-4 w-4" /></button>
          </div>
          {feature.eligible > 0 && !['measuring', 'external', 'no_audience'].includes(feature.status) && (
            <div className="mt-3">
              <StackBar used={feature.used} openedNotUsed={feature.opened_not_used} notOpened={feature.not_opened} />
              <div className="mt-2"><StackLegend used={feature.used} openedNotUsed={feature.opened_not_used} notOpened={feature.not_opened} onPick={(b) => { setOpen(false); onOpenPeople(b); }} /></div>
            </div>
          )}
          <ul className="mt-3 space-y-1.5 text-[13px] leading-snug text-tertiary-700">
            {r.lines.map((line) => <li key={line} className="flex gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-tertiary-400" />{line}</li>)}
          </ul>
          <button type="button" onClick={() => { setOpen(false); onOpenPeople(); }} className="mt-3 text-xs font-semibold text-primary-700 hover:underline">See the people</button>
        </div>
      )}
    </span>
  );
}

export function Card({ title, hint, action, children, className = '', pad = true }) {
  return (
    <section className={`rounded-2xl border border-tertiary-200 bg-white shadow-card ${className}`}>
      {(title || action) && (
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-tertiary-100 px-4 py-3 sm:px-5">
          <div>
            <h3 className="font-heading text-[15px] font-semibold tracking-tight text-tertiary-900">{title}</h3>
            {hint && <p className="text-xs text-tertiary-500">{hint}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={pad ? 'p-4 sm:p-5' : ''}>{children}</div>
    </section>
  );
}

export function Segmented({ value, options, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-xl border border-tertiary-200 bg-tertiary-50 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={`rounded-[10px] px-3 py-1.5 text-sm font-medium transition-colors ${value === o.value ? 'bg-white text-primary-700 shadow-sm' : 'text-tertiary-600 hover:text-tertiary-900'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }) {
  return <p className="rounded-xl border border-dashed border-tertiary-200 px-4 py-8 text-center text-sm text-tertiary-500">{children}</p>;
}

export function Spinner({ label = 'Loading' }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label={label}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-tertiary-100" />)}</div>
      <div className="h-64 animate-pulse rounded-2xl bg-tertiary-100" />
    </div>
  );
}

const DAY = 86400000;
export function ago(value) {
  if (!value) return 'Never';
  const days = Math.floor((Date.now() - new Date(value).getTime()) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 31) return `${days} days ago`;
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function whenText(value) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}
