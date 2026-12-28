# Delphic One: audit and improvement plan

Date: 2026-12-28. Written for: the Delphic Global IT team (and the owner) to pick what to build next.
Status: review only. No code was changed.

## 1. What was reviewed (and what was not)

Reviewed:
* The Delphic One workspace (module `delphic_one`): all 7 client pages, shared drawers, `server/src/modules/delphicone/*` (routes, service, performance, team, lead form, invoice PDF), and the related Platform (SaaS) code that Delphic One drives (provisioning, orders, trial request, deletion).
* Screenshots of every section on the local app (1440 px wide; Leads also at phone width 390 px), logged in as the demo admin. Local data is small (1 customer, 5 leads, 0 invoices), so tables look emptier than they will in real use.
* The docs: DELPHIC-ONE-WORKSPACE.md, DELPHIC-ONE-LEAD-PERFORMANCE.md, SAAS-LAUNCH-BUILD-PLAN.md, the product booklet data.

Not done: the Delphic One test suites were not run; dark theme, the Team / Invoices / Schedule pages on a phone, the public lead form page, the Platform admin screens and the live (production) data were not visually checked; email behaviour was not tested. Items marked **[verify]** below are suspicions from reading code, to be confirmed before building.

## 2. Overall verdict

The workspace is **functionally mature for a small sales team**: lead pipeline with stages, work log, meetings/demos, BDA/Sales roles, assignment, performance report with drill-down, GST invoices with part payments and PDF, collections follow-ups, customer soft-delete with preview and typed confirmation, workspace provisioning, password reset, a shareable lead form. Permission scoping (who sees which leads/customers) is thought through.

What is weak is **everything around the pipeline**: the Overview is a wall of numbers with no trends, nothing reaches people outside the bell (no email, no reminders), customer data is typed by hand instead of coming from the real workspace, lists have no paging/export, and the phone layout is poor. These are the best places to spend time.

## 3. Look and feel

| # | Finding | Where | Suggested fix | Effort |
|---|---|---|---|---|
| L1 | **Overview is 12 equal tiles + a stage table.** No chart, no trend, no "vs last month". The right half of the bottom row is a big empty box when no trial is ending. | Overview | Lead funnel (bars) with conversion %, MRR trend line (6 months), new customers / churn per month, "needs attention today" list (follow-ups due, meetings today, overdue invoices, trials ending) in place of 4 of the tiles. | M |
| L2 | **Page header is cramped**: filters sit directly under the subtitle with no gap (Customers, Performance). | Customers, Performance, Invoices | Add spacing below the header; put filters in a consistent toolbar bar. | S |
| L3 | **Names wrap to 3 lines** in narrow columns ("Demo Bda Bharat" in Leads BDA/Sales; first column of Performance). | Leads list, Performance | Give person columns a min width, use avatar/initials + single line, truncate with tooltip. | S |
| L4 | **Phone layout is poor on Leads**: four stacked dropdowns fill the first screen, the table scrolls sideways and the Stage column is clipped. | Leads (and probably Customers, Invoices) | Collapse filters behind a "Filters" button; on phones show each lead as a card (company, stage pill, BDA to Sales, next follow-up) instead of a table. | M |
| L5 | **Customers row has up to 6 text buttons** (Modules & orders, Reset admin password, Delete, Restore, Create workspace, Edit). Crowded and easy to mis-click, a destructive action sits next to Edit. | Customers | Row opens a **customer detail page/drawer** (Customer 360); dangerous actions live in a "..." menu there. | M |
| L6 | **Table rows are clickable but not keyboard-accessible** (`tr onClick`, no `tabIndex` / Enter handling, found in the folder with a search). | Leads list | Make the company name a real link/button; add focus style. | S |
| L7 | **Dense hand-written JSX**: many lines are 300+ characters (Customers action cell, Invoices form). Hard to edit, easy to break. | all pages | Split big pages (Leads has 5 components in one 357-line file) and format. Not user-visible, but slows every later change. | M |
| L8 | Dark theme: pages use `bg-white` on 13 files. The global dark theme maps palette colours; **[verify]** that cards, tables and drawers here are readable in dark mode. | all | Open each page in dark mode once. | S |
| L9 | Sidebar of a sales company still carries Hiring and Escalations next to its own six sections. | Sidebar | Confirm with the owner whether these should show; if not, hide per company. | S |

Good already: consistent drawers (create / edit / info tones), pills for stages, skeleton loading, empty states, clickable counts everywhere, board view with drag and drop.

## 4. Functionality: gaps and risks

Ordered by how much they hurt daily use.

| # | Finding | Evidence | Suggested fix | Effort |
|---|---|---|---|---|
| F1 | **Only bell notifications, and few of them.** Fired today: lead assigned, meeting scheduled, lead became Active, invoice. **Not notified:** follow-up due, new lead from the public form, overdue invoice, trial ending. Nothing goes by email. | `tell(...)` calls in `delphicone.service.js` | Daily digest email per person (today's follow-ups, meetings, overdue). Notify admin on every public-form lead. Trial-ending reminder to Sales (7 / 3 / 1 days). | M |
| F2 | **"Today" is UTC on the server.** Follow-up due, overdue invoices, default invoice/payment dates use `new Date().toISOString()`, so between 00:00 and 05:30 IST they still see yesterday. (Performance and Schedule use IST correctly.) | `todayStr()` in `delphicone.service.js` lines 160, 189, 416, 518, 577, 602 | Use one IST-day helper everywhere. Small, real bug. | S |
| F3 | **Customer numbers are typed by hand.** Users and "per 30 days" are free fields. A customer that has a real workspace (`saas_customer_id`) has real users, modules and orders in Platform, but the Overview "Recurring revenue" and "Users on the product" ignore them. They will drift. | `customerSchema`; Overview summary | For customers with a workspace, show live user count, modules and last order from Platform and compute recurring revenue from active orders; keep manual fields only for customers without one. | M |
| F4 | **No duplicate check.** The same company can be added twice as lead or customer; the public lead form does not merge repeat submissions (the trial-request form does merge by email for 30 days). | no duplicate lookup in `createLead` / `createCustomer`; `leadForm.service.js` | Warn on same email / company name / GSTIN; merge repeat form submissions into the open lead as a note. | S-M |
| F5 | **Lists are unbounded and silently capped.** Leads/customers load everything. Invoices stop at 1000 and Schedule at 500 without telling the user. Fine for now, breaks quietly later. | `take: 1000`, `take: 500` | Server paging + "showing 1000 of N" notice. | M |
| F6 | **No import / export** except Performance Excel/PDF. Cannot load past leads from a sheet, cannot download customers, invoices or leads. | docs "Not built" list; no export routes | CSV/Excel import for leads (with duplicate check) and export for leads, customers, invoices. | M |
| F7 | **Invoices cannot be emailed**, and overdue chasing is manual (log a follow-up note). No recurring invoice: Sales raises each month's invoice by hand even though the customer already has a plan and monthly value. | no mail code in the module; `createInvoice` only | "Send invoice" (PDF by email, logged), overdue reminder emails, and a monthly "raise invoices for active customers" run with review before sending. | M-L |
| F8 | **Public lead form: honeypot only**, no CAPTCHA, no thank-you email to the visitor, new leads land unassigned. | `leadForm.service.js` | Acknowledgement email, optional auto-assignment (round robin among Sales/BDA), basic bot protection beyond the hidden field. | M |
| F9 | **Schedule is a list**, not a calendar; no online-meeting link (Teams is already integrated elsewhere in the product), no reminder to attendees, not shown on the main Calendar. | `DelphicOneSchedulePage.jsx` | Week/month view, create a Teams meeting from a planned meeting, reminder before start, show on the user's calendar. | M |
| F10 | **Customer lifecycle is thin.** No renewal / contract-end date, no churn reason, no customer health (last login, active users), no tasks or notes timeline on the customer (the lead has one; the customer loses it after conversion). | `DoxCustomer` fields | Renewal date and reminders, churn reason when status becomes Churned, customer notes/activity timeline, health from workspace usage. | M |
| F11 | **Lead quality and forecasting missing**: no lead score, no weighted forecast, no time-in-stage, no source-wise conversion or lost-reason report. | Overview and Performance | Add a Pipeline report: conversion by source, lost reasons, average days per stage, weighted forecast (expected value x stage probability). | M |
| F12 | **No targets** per BDA/Sales person (already listed as not built), so Performance shows counts but not "vs goal". | docs | Monthly target per person and a progress bar in Performance. | M |
| F13 | **Audit of customer edits [verify]**: lead stage changes and assignments are written into history, but changes to a customer's status, plan, recurring value or owner do not seem to be recorded. | no audit/log call found in `delphicone.service.js` | Write customer changes to the change log with who and when. | S |
| F14 | **Roles are only admin / sales / bda.** No finance-only role (raises invoices, cannot see pipeline) and no support role. | `CAPS` in `delphicone.routes.js` | Add a `finance` role; decide on `support` once customer tickets exist. | S-M |

Strengths worth keeping: customer delete is two-step with a preview and typed company name, soft-delete and restore; passwords are generated and shown once; every performance number opens its records; leadScope/customerScope are enforced on the server; lead form is rate-limited and can be switched off or replaced.

## 5. Features we can add

**Quick wins (days)**
1. IST-day fix (F2), spacing and wrapping fixes (L2, L3), keyboard access (L6).
2. Duplicate warning on lead/customer (F4).
3. Daily digest email + new-lead alert to admin (F1, part).
4. Export buttons for leads, customers, invoices (F6, part).

**Medium (1 to 2 weeks each)**
5. New Overview with funnel, MRR trend and an "attention today" list (L1).
6. Customer 360 page: profile, workspace status, modules/orders, invoices, notes timeline, actions menu (L5, F10).
7. Live customer data from the workspace (F3).
8. Email the invoice + overdue reminders + recurring invoice run (F7).
9. Phone layout for Leads, Customers, Invoices (L4).
10. Schedule calendar view with Teams link and reminders (F9).
11. Pipeline report and targets (F11, F12).

**Bigger bets**
12. Customer portal: the customer sees their invoices, payments and orders, and can pay online. The billing webhook is already a stub, so a payment gateway is the missing piece.
13. Self-serve trial: public pricing page, the "Request a trial" form (built, closed by default) switched on, auto-created workspace and a first-run checklist, instead of every trial going through Sales.
14. Email and WhatsApp from inside a lead (templates, history logged), click to call.
15. Customer support tickets for paid customers (the product already has a ticket module in Project Management to reuse).
16. Reports for the owner: MRR movement (new, expansion, churn), revenue per plan, sales cycle length, collections ageing.

## 6. Suggested order of work

1. **Round 1 (correctness and polish):** F2, F4, F13, L2, L3, L6, L8, F5 notice.
2. **Round 2 (daily usefulness):** F1 digest/alerts, L1 new Overview, L4 phone layout, F6 export, F9 schedule.
3. **Round 3 (revenue operations):** F3 live customer data, F7 invoice email and recurring run, L5/F10 Customer 360, F11/F12.
4. **Round 4 (growth):** items 12 to 16, after the owner decides on payment gateway and self-serve pricing.

## 7. Questions for the owner

* Is the main goal now **more leads converted** (pipeline, reminders, targets) or **smoother billing and collections** (recurring invoices, email, portal)? This decides round 2 vs round 3.
* Which payment gateway (if any) for online payment?
* Should Sales and BDA staff get daily digest email, or is the bell enough?
* Should Hiring and Escalations stay in the Delphic One sidebar?
