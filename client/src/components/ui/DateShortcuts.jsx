import { addDaysIso, DATE_SHORTCUT_DAYS } from '../../lib/dateShortcuts.js';

// Quick picks for a due date / follow-up date: +7, +15, +30, +45 and +60 days from today (or from `base`), one click each.
// Put it right under the date input and pass the same setter: <DateShortcuts value={v} onPick={(d) => set(d)} />.
// The chip that matches the date in the input is highlighted, so it is clear which one was used.

const pretty = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export default function DateShortcuts({ onPick, value, base, days = DATE_SHORTCUT_DAYS, disabled = false, className = '' }) {
  const current = String(value || '').slice(0, 10);
  return (
    <span className={`mt-1 flex flex-wrap items-center gap-1 ${className}`} data-testid="date-shortcuts">
      {days.map((n) => {
        const iso = addDaysIso(n, base);
        const active = current === iso;
        return (
          <button
            key={n}
            type="button"
            disabled={disabled}
            title={`${n} days ${base ? 'after the start' : 'from today'}: ${pretty(iso)}`}
            aria-label={`Set ${n} days from ${base ? 'the start date' : 'today'}`}
            aria-pressed={active}
            onClick={() => onPick(iso)}
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${active ? 'border-primary-600 bg-primary-600 text-white' : 'border-tertiary-200 bg-white text-tertiary-600 hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700'}`}
          >
            +{n} days
          </button>
        );
      })}
    </span>
  );
}
