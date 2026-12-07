// The "+7 / +15 / +30 / +45 / +60 days" quick picks beside due-date and follow-up-date inputs (components/ui/DateShortcuts.jsx).

export const DATE_SHORTCUT_DAYS = [7, 15, 30, 45, 60];

const pad = (n) => String(n).padStart(2, '0');

/** `base` (YYYY-MM-DD, default today) plus `days`, as YYYY-MM-DD, in the browser's own calendar (no UTC shift). */
export function addDaysIso(days, base, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(base || ''));
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(now);
  d.setHours(12, 0, 0, 0); // noon: a daylight-saving change can never move the date
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
