// The Christmas look of the home dashboard banner. It shows only in a fixed window (20 to 25 December 2026, to 23:59 on the 25th, the
// computer's local time, which is Indian time for the team) and the normal banner is back by itself from the 26th: nothing to switch off.
// To run it again another year, change the two dates below.
export const CHRISTMAS_FROM = new Date(2026, 11, 20, 0, 0, 0, 0);
export const CHRISTMAS_TO = new Date(2026, 11, 25, 23, 59, 59, 999);

export const isChristmasSeason = (now = new Date()) => now >= CHRISTMAS_FROM && now <= CHRISTMAS_TO;

/** The festive look is for Delphic Global only (the other companies keep their own screens). */
export const isDelphicGlobalOrg = (user) => user?.active_org?.slug === 'delphic';
export const showChristmas = (user, now = new Date()) => isChristmasSeason(now) && isDelphicGlobalOrg(user);
