/**
 * The one card shell every home-dashboard panel uses, so they all read the same: white card, a header row with an icon, the title,
 * an optional muted hint and the panel's own controls on the right, then the body.
 */
export function DashCardHeader({ icon: Icon, title, hint, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-tertiary-100 px-4 py-3.5 sm:px-5 sm:py-4">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700 ring-1 ring-inset ring-primary-100"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h2 className="truncate font-heading text-[15px] font-semibold leading-tight text-tertiary-900">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-tertiary-500 sm:truncate">{hint}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 max-sm:w-full">{children}</div>}
    </div>
  );
}

// One calm tone for every avatar (projects, teams, people), so the page reads as one system rather than a rainbow.
export const toneFor = () => 'bg-primary-50 text-primary-700 ring-1 ring-inset ring-primary-100';
export const initialsOf = (name = '') => String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export default function DashCard({ id, className = '', testId, clip = true, children }) {
  return (
    <section id={id} data-testid={testId} className={`flex scroll-mt-4 flex-col ${clip ? 'overflow-hidden' : 'overflow-visible'} rounded-2xl border border-tertiary-100 bg-white shadow-card ${className}`}>
      {children}
    </section>
  );
}
