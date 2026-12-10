# Adoption dashboard

Group Dashboard > Admin > **Adoption**. Shows how much each company and person uses Delphic One, which features are under-used and why, stuck tickets, and who is not checking in.

## Access
- Group super admin: all companies. Company Admin: own company only (API supports it; no separate UI yet).
- Employee names are visible to admins only. Wording is "adoption", not performance.

## Tabs
- **Feature utilisation**: KPI tiles, heatmap (areas x companies), area groups with every feature, status chips, (i) popover with used / opened-not-saved / never-opened percentages and "See the people", FeatureDrawer with company split and people lists (Copy emails).
- **Tickets and approvals**: state split, age buckets, blocked/on hold, stuck over N days, waiting requests. Counts are clickable and switch to the company.
- **Check-in / out**: today per company, 14-day bars, who has not checked in (leave excluded).
- **People**: features used vs features meant for the person, last active.

## How usage is measured
- **Records (R)**: from the feature's own saved rows (works on past data).
- **Visits (V)**: screen visits stored in `feature_visits` (client `trackScreen`, 30 s dedupe). Starts at deploy; features measured only this way show "Measuring" for about 3 days.
- Occasional features (leave, comp off) are never flagged unused. Healthy thresholds: Daily 60 / Weekly 40 / Monthly 25 percent.

## Code
- Server: `server/src/modules/adoption/` (registry, probes, screens, service, ops service, routes). Routes `/api/v1/adoption/*` (admin); `POST /visit` is open to any signed-in user. 2-minute cache per period.
- Client: `client/src/pages/groupOverview/adoption/`, `client/src/lib/trackScreen.js`.
- Migration `20261231370000_feature_visits`. Test: `server/tests/adoption.test.js`.
- Add a feature: one line in `registry.js`, then regenerate `ADOPTION-FEATURE-CATALOGUE.md`.
