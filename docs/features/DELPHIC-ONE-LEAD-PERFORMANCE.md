# Delphic One: lead pipeline, BDA / Sales roles and the Performance report

Built 2026-12-22, local only (not pushed). Migration `20261231690000_dox_lead_pipeline` (additive). It is the Delphic One version of what
Reports > Monthly performance review does in Delphic Global: who brought how many leads, what was done on each, by person and by day.
Overview of the workspace: [DELPHIC-ONE-WORKSPACE.md](DELPHIC-ONE-WORKSPACE.md).

## Who does what
* **BDA** is responsible for bringing leads. A lead a BDA adds is theirs (`bda_user_id`). They log the work on it (calls, meetings, follow-ups)
  and can hand it to a Sales person.
* **Sales** works the leads assigned to them (`sales_user_id`), moves them through the pipeline, turns a lead into a customer and manages that
  customer (`dox_customers.owner_user_id`).
* **Admin** sees everything and assigns both the BDA and the Sales person (one lead or many at once: tick leads, then Assign).
* A lead that arrives through the public lead form has nobody yet; the admin assigns it (filter Leads by BDA = Not assigned).
* Sales who adds a lead themselves works it themselves and counts as the one who brought it.

## Pipeline
New, Contacted, 1st meeting, 2nd meeting, Follow-up, Demo, Trial, then **Active** (the lead became a customer; stored as `won`) or
**Not active** (stored as `lost`). Stored stage values: `new, contacted, first_meeting, second_meeting, follow_up, demo, trial, won, lost`.
Winning is only through **Convert to customer** (starts as Active, or on a trial with days). The customer is managed by the lead's Sales person.

## Work log on a lead (the follow-up history)
Each entry has a type (note, call, meeting, follow-up, demo, trial, email), a status for meetings, demos, calls and follow-ups
(**done** or **planned for later**), a date (`on_date`: the day it took place or is planned for), a note, an optional move to another stage and
the next follow-up date. Stage moves and assignments are written automatically (types `stage`, `assign`). Everything shows in the lead's
History with who did it. Picking a type pre-selects the usual stage (meeting -> 1st meeting, follow-up -> Follow-up, demo -> Demo, trial -> Trial);
the person can change or clear it.

## Performance (Delphic One > Performance)
Filters: From / To (Today, Last 7 days, This month, Last month, Last 3 months, Last 6 months, This year), Person (admin), Excel download. Three tabs: **By person**, **By month** and **By day**.

**By month** is the monthly performance report, laid out like Delphic Global's monthly review: one card per person (BDAs first, then Sales, then admins), one row per month the range touches (newest first), each metric a pill with its count. Opening the tab widens a one-month range to the last 3 months. A month at the edge of the range counts only the days inside it and shows its dates. Every count opens the records of that person and month. The Excel has a **By month** sheet. The admin and super admin see everyone; a BDA or Sales person sees only their own row.
Every number opens the records behind it. Days are Indian calendar days.

| Column | Counts |
|---|---|
| Leads brought | Leads created in the range, for the BDA (or whoever added it) |
| Meetings scheduled | Meetings logged as planned, on the day they were planned |
| Meetings held | Meetings logged as done, on the day they took place |
| Follow-ups & calls | Follow-ups, calls and emails logged as done |
| Demos scheduled / Demos done | Same idea as meetings |
| Trials started | Moves to Trial |
| Became Active | Leads converted to customers |
| Not active | Leads marked Not active |
| Open leads now, Customers managed | Where things stand today (not tied to the dates) |

Opening **Leads brought** lists each lead with its BDA, Sales, stage, and the work done on it (meetings, follow-ups, demos, last activity), or
"No work yet" in amber, so work per lead is visible. A BDA or Sales person sees only their own row; the admin sees everyone.
The Overview shows Leads today / last 7 days / this month and links to Performance.

## Access (server: `delphicone.routes.js` CAPS, `leadScope` and `customerScope` in `delphicone.service.js`)
| | Admin | Sales | BDA |
|---|---|---|---|
| Leads they see | all | assigned to them | brought by them |
| Add / edit leads, log work | yes | yes | yes |
| Assign | BDA and Sales | no | Sales, on leads they brought |
| Convert to customer | yes | yes | no |
| Customers | all, edit, name who manages | the ones they manage, edit | read only, those that came from their leads |
| Invoices | yes | read | no (removed) |
| Performance | everyone | own row | own row |
| Delete lead, Team | yes | no | no |

## Notes
* Existing leads were back-filled by the migration: BDA = the person who created it, Sales = the old owner. `owner_user_id` is kept equal to the Sales person.
* Old stage labels changed: Won is shown as Active, Lost as Not active.
* The Overview tiles, customer counts and invoices are still company-wide for everyone who can open them (only the lists above are scoped).
* Not built: import of past leads from a sheet, targets per person, a daily e-mail digest.

Code: `server/src/modules/delphicone/performance.service.js`, `delphicone.service.js`, `delphicone.routes.js`; client `pages/delphicone/DelphicOnePerformancePage.jsx`,
`DelphicOneLeadsPage.jsx`, `lib/delphicone/leadStages.js`. Tests: `server/tests/delphic-one-lead-performance.test.js`.
