# Invoice tracker, and billing earlier months' days on a later invoice

Asked 2026-12-07: "it should give option to invoice previous month uninvoiced days as well in the later months; need a dashboard to monitor invoiced and uninvoiced days for each project and each month." Decision: the earlier days go on the **same** invoice, one line per month.

## Generate invoice
- New block **Not invoiced from earlier months** (last 12 months): tick the stretches to add; "Tick all" adds every one.
- Each stretch is worked out from its own month's contract (locked version when that month's billing is locked) and prints as its own line with its dates. GST / TDS are worked out once on the total.
- The days then count as invoiced in their own month and cannot be billed again. Cancelling or deleting the invoice frees them.
- Updating a draft keeps its earlier days unless they are unticked.
- A month whose books are locked (Financials) can still have its pending days billed on a later invoice: the invoice belongs to the later month.
- Not offered for fixed-bid projects or combined invoices.

## Live Analytics > Invoice tracker
- One row per project, one column per month (3 / 6 / 12), filters for client, project and "only with pending days".
- Each box: invoiced days of billable days, invoice numbers, or the pending days and their value; clicking a pending box opens the invoice form for them.

## Code
- `line_items.has_arrears` / `line_items.arrears[]` on `client_invoices` (no migration).
- `invoiceStatus.arrearsClaims`; `invoices.service.js` (`arrearsSources`, `withArrears`); `invoices.pdf.js` prints the lines.
- `GET /analytics/invoice-coverage?period_month&period_year&months&account_id&client_account_id` (`live.invoiceCoverage`).
- `InvoiceTrackerTab.jsx`, `ClientInvoices.jsx`. Test: `server/tests/invoice-arrears.test.js`.

## Open
- Month-wise lists of invoices (Billing & Sales table, collections) show the whole invoice under its own billing month, earlier days included.

## Benchmark hours on Generate invoice (2026-12-07)
Overtime on a monthly rate is `rate / benchmark hours x multiplier`. The project's own benchmark (Finance > Projects, default 160) stays the default; Generate invoice can change it for the billing month, with one click for `working days x day hours`.
- Saved per project and month (`project_month_benchmarks`, migration `20261231320000`) only when the invoice is generated, so Billing & sales shows the same amount. Choosing the project's own value removes it. Cancelling the invoice keeps it.
- **Edit invoice** has the same box: it recalculates the invoice for the same days (sent / paid ones need a reason).
- Shown only for monthly rates with billable overtime. A locked billing month keeps its benchmark.
- Earlier days added to an invoice use their own month's value. Vendor payouts are unchanged (project benchmark).
- Test: `server/tests/invoice-benchmark-hours.test.js`.
