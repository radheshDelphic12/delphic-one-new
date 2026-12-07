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
