# Client invoices for some days of a month, and "days not invoiced" on the dashboard

Asked 2026-12-07: "while generating an invoice for a client, choose the billable start date to end date; the dashboard should highlight the days for which an invoice is not generated."

## Generating (Live Analytics > Billing & Sales > Generate invoice)
- New block **Billable days** under the billing month: **From** / **To** (inside the month; empty = the whole month, exactly as before) and a **Whole month** reset.
- Under it: the days **already invoiced** (invoice number and days) and the billable days **not invoiced yet** as chips; one click fills From / To with that stretch.
- The amount is the contract amount of those days only: a monthly contract = the day rate of each billable day in the range (two halves add up to the month, to the paisa); hourly = approved hours of those days x rate; overtime only where the project bills it. The invoice shows the billing period of the range.
- Several invoices of one project and month are allowed **while their days do not overlap**. The same days again refresh that draft (no second invoice). Overlapping days, or a whole-month invoice on top of a part-month one, are refused with the number of the invoice that already covers them. A sent / paid invoice is never rewritten (unchanged).
- The month's admin **adjustments** (Billing adjustments) go on the invoice that reaches the last day of the month.
- Fixed-bid projects are invoiced by amount, not by days (the range is refused). Combined (consolidated) invoices stay whole month.
- Changing the currency of a draft keeps its days. Month lock / financial lock rules are unchanged.

## What the dashboard shows
- **Billing & Sales list**, column "Invoice status": a project invoiced for only some days says "N days not invoiced" in amber (several invoices of a month show as one: numbers joined, "Paid"/"Sent" only when all are).
- **Open a project month** (the right-hand drawer): a band says which days are invoiced and which are not, with one-click "Invoice 17 Aug - 31 Aug" buttons; in the day table every **billable day that is already past and not on any invoice** is tinted and marked "Not invoiced".
- A billable day = a working day inside the agreement (and any other day with approved hours or an amount). Weekends / holidays with nothing to bill are never flagged; today and later days are not due yet.
- The existing Generated / Not generated filters and counts are unchanged (a project with at least one invoice counts as generated); `invoice_summary.partial` counts the part-invoiced ones.

## Code
- `client_invoices.billable_from / billable_to` (date, null = whole month). Migration `20261231300000_invoice_billable_range` (additive).
- `invoices.service.js`: `normalizeRange`, `narrowRaw` (cuts the month to the days), overlap rules in `generateClientInvoice` / `previewClientInvoice` (preview returns `coverage` and `conflict`). Errors `range_overlap`, `bad_range`, `range_fixed_bid`.
- `calculations/invoiceStatus.js`: several invoices of a month as one state, `billableDates`, `uncoveredRuns`, `annotate`; `live.service.js`: `invoice.partial / uncovered_days / uncovered_ranges` on the list, `invoice_coverage` and per-day `billable / invoiced / uninvoiced` on the project month.
- Client: `ClientInvoices.jsx` (Billable days block), `BillingSalesTab.jsx` (coverage band, tinted days), `DataTable` got an optional `rowClassName`.
- Test: `server/tests/invoice-billable-range.test.js` (2).

## Open
- Collection / payment screens list each invoice on its own, so two part invoices of a month are two rows there (correct: they are two invoices to collect).
- No automatic "invoice the rest of the month" reminder yet; the amber marks are the signal.
