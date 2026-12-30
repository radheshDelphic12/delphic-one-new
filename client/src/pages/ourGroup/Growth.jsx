// Headcount month by month as a line: for the whole group, or small under one company.
const label = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
const W = 100;
const H = 40;

export default function Growth({ name, months, values, compact = false }) {
  if (!values?.length) return null;
  const first = values[0];
  const last = values[values.length - 1];
  const change = last - first;
  const max = Math.max(...values, 1);
  const x = (i) => (values.length === 1 ? W / 2 : (i / (values.length - 1)) * W);
  const y = (v) => H - 3 - (v / max) * (H - 6);
  const points = values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  return (
    <figure aria-label={`Headcount growth of ${name}`}>
      <figcaption className="flex flex-wrap items-baseline gap-x-2">
        <span className={`font-heading font-semibold text-tertiary-900 ${compact ? 'text-base' : 'text-2xl'}`}>{last}</span>
        <span className="text-xs text-tertiary-500">{last === 1 ? 'person' : 'people'} now</span>
        <span className={`text-xs font-semibold ${change > 0 ? 'text-emerald-600' : change < 0 ? 'text-red-600' : 'text-tertiary-500'}`}>
          {change > 0 ? `+${change}` : change} in 12 months
        </span>
      </figcaption>
      <div className={`relative mt-1 ${compact ? 'h-12' : 'h-32'}`}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full" aria-hidden="true">
          <polygon points={`0,${H} ${points} ${W},${H}`} className="fill-primary-600/10" />
          <polyline points={points} fill="none" className="stroke-primary-600" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
        {/* one hover strip per month, with its figure */}
        <div className="absolute inset-0 flex">
          {values.map((v, i) => <span key={months[i]} className="flex-1 hover:bg-primary-600/5" title={`${label(months[i])}: ${v}`} />)}
        </div>
      </div>
      <div className="flex justify-between text-[0.65rem] text-tertiary-500">
        <span>{label(months[0])} ({first})</span>
        <span>{label(months[months.length - 1])} ({last})</span>
      </div>
    </figure>
  );
}
