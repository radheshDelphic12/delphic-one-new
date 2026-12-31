/**
 * The one card shell every home-dashboard panel uses, so they all read the same: white card, a header row with an icon, the title,
 * an optional muted hint and the panel's own controls on the right, then the body.
 */
// Each panel has its own colour: a line along the top, a soft wash behind the header and a solid icon tile. The washes are
// see-through, so they sit well on the light and the dark theme.
const TONES = {
  blue: ['border-t-blue-500 from-blue-500/10', 'from-blue-500 to-blue-700'],
  emerald: ['border-t-emerald-500 from-emerald-500/10', 'from-emerald-500 to-emerald-700'],
  violet: ['border-t-violet-500 from-violet-500/10', 'from-violet-500 to-violet-700'],
  amber: ['border-t-amber-500 from-amber-500/10', 'from-amber-500 to-amber-600'],
  rose: ['border-t-rose-500 from-rose-500/10', 'from-rose-500 to-rose-700'],
  teal: ['border-t-teal-500 from-teal-500/10', 'from-teal-500 to-teal-700'],
};

export function DashCardHeader({ icon: Icon, title, hint, children, tone = 'blue' }) {
  const [wash, tile] = TONES[tone] || TONES.blue;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-t-2xl border-b border-t-[3px] border-b-tertiary-100 bg-gradient-to-r via-transparent to-transparent px-4 py-3.5 sm:px-5 sm:py-4 ${wash}`}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm ${tile}`}><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h2 className="truncate font-heading text-[15px] font-semibold leading-tight text-tertiary-900">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-tertiary-500 sm:truncate">{hint}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 max-sm:w-full">{children}</div>}
    </div>
  );
}

// The period / view switch in a card header: a grey track, the chosen option raised in white.
export const SEGMENT_TRACK = 'inline-flex rounded-lg bg-tertiary-100/80 p-0.5 max-sm:w-full';
export const segment = (on) => `rounded-md px-3 py-1 text-xs font-medium transition-colors max-sm:flex-1 max-sm:py-1.5 ${on ? 'bg-white text-primary-800 shadow-sm' : 'text-tertiary-500 hover:text-tertiary-900'}`;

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
