// The New Year look of the home dashboard banner. It follows the Christmas look (christmas.js) and shows only in a fixed window
// (26 December 2026 to 23:59 on 4 January 2027, the computer's local time, which is Indian time for the team). The normal banner is back
// by itself from 5 January: nothing to switch off. To run it again another year, change the two dates below.
export const NEWYEAR_FROM = new Date(2026, 11, 26, 0, 0, 0, 0);
export const NEWYEAR_TO = new Date(2027, 0, 4, 23, 59, 59, 999);
/** The year the banner wishes. */
export const NEWYEAR_YEAR = 2027;

export const isNewYearSeason = (now = new Date()) => now >= NEWYEAR_FROM && now <= NEWYEAR_TO;

/** The festive look is for Delphic Global only (the other companies keep their own screens). */
export const showNewYear = (user, now = new Date()) => isNewYearSeason(now) && user?.active_org?.slug === 'delphic';
