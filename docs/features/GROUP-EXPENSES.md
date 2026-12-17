# Group Expenses, group earning rate and the group money check

Group Dashboard > Finance > **Group Expenses**, and a new block in **Group Finance** ("Group earning and group expenses").
Visible to group superadmins only (route `/api/v1/group-expenses`, routeRules `admin`, the route itself checks `authorizeGroupSuperadmin`).

## What it is
What the group itself spends (the marketing of the whole group, group travel, the salary the owners withdraw as a group ...), as opposed to the
expenses of one company. A group expense counts once, as the group's own spending; it is never added to a company's expenses or to a company's
profit/valuation. The optional "paid through a company" field is informational.

## Parts
- **Expenses**: date, category, what for, amount + currency, paid to, company, notes. Soft delete. Totals by category, INR headline; other currencies are listed apart and never added.
- **Categories** (customizable): add, rename, hide/show, delete only when unused (past months keep their names). Default set is seeded lazily (Office & rent, Travel, Software & tools, Legal & professional fees, Marketing, Salaries (group team), Other). A category can carry its own cap (% of group revenue or profit).
- **Caps & daily targets** (`group_expense_settings`): overall cap in % of group revenue (or profit); daily profit target (profit after group expenses) and daily expense limit, per calendar day. 80% of a cap = warning, above 100% = alert.
- **Money check**: opening month + opening balance; where the money sits (`group_fund_locations`: bank, cash, TDS to get back, money to receive, invested, TDS/tax to pay, money to pay, others). Should hold = opening balance + group profit (opening month to now) - group expenses. Found in = held or due - to pay. The difference is money not found / not recorded.
- **Group Finance block**: earning per day / hour / minute / second (revenue, profit, profit after group expenses; client helper `client/src/lib/earningRate.js`, India time, an unfinished period is counted up to now), group expenses, profit after group expenses, expense % of revenue and profit, cap bars, daily targets, alerts. Data: `group_money` in the Group Finance overview (`groupMoney.service.js: forOverview`).

## Rules
- Group figures are compared only when the companies report in INR (one currency). Otherwise the block says so and the money check is unavailable.
- Daily figures divide by the calendar days of the selected months (30 for November), weekends and holidays included.
- Tables: `group_expense_categories` (+ `cap_pct`), `group_expenses`, `group_expense_settings`, `group_fund_locations`. Migrations 20261231450000, 20261231460000 (additive).

## Month-wise profit and Balance match (added 2026-12-14)
- Group Finance > Group earning: a **Month-wise profit, before and after group expenses** table (revenue, profit before, group expenses, TDS counted as profit, profit after, with a total). It follows the period picked on the card.
- Group Expenses > **Balance match**: all wallets + client receivable - vendor payable + client GST receivable - vendor GST payable - government GST payable - vendor TDS payable + client's TDS receivable must equal the **Reports balance** (opening balance + group profit from the opening month - group expenses + TDS counted as profit). Client / vendor receivable and payable are split into the part without GST and the GST so nothing counts twice. Every amount links to where it comes from.
- Month on month: each visit stores the books side of the current month (`group_balance_snapshots`), so the history of the books side starts from the first visit; the Reports balance is computed for every month from the opening month.
- Needs Book Keeping > Receivables switched on, an opening month and balance (Money check tab), and INR-only companies. Salary TDS payable is part of the formula (changed 2026-12-15, see below).
- API: `GET /group-expenses/balance-match`. Migration 20261231480000.

## Caps month by month (added 2026-12-14)

A cap is a share (%) of revenue or profit, so one month can be over it while the whole period averages below it. Group Dashboard > Finance > Group Finance has an **Overall | Month by month** switch under the figures. Month by month shows, for the period chosen on the page: a revenue / profit line chart, a bar chart of each month's cap use against 100% and the whole-period average, a "Caps by month" matrix (all group expenses and every capped category, each month plus a Whole period column, red over the cap, amber near it, amounts on hover) and a month table with the change against the previous month. A change % is left empty when the month before had no profit (or a loss).

Server: `monthlyCaps()` in `groupMoney.service.js` builds it from the monthly table and `by_category_month` (INR, from `summarise()`), returned as `group_money.month_caps`. A month or category over its cap while the whole period is not adds a `month_cap_over` warning naming the months. Tests: "caps month by month" in `server/tests/group-expenses.test.js`.

## Start date, currencies, clickable lines and wallets (added 2026-12-15)
- The money check starts from a **date** (`group_expense_settings.opening_date`), not a month; the first month is pro-rated. Migration 20261231520000.
- Balance match counts every currency (USD, AED and others are converted at the saved rates and listed separately), includes salary TDS payable, and every line opens its records (`GET /group-expenses/balance-match/records?part=`). Wallets named "Receivable" are left out.
- Month by month shows the actual group expense as a % of revenue / profit for each month and the whole period.
- A group expense can be **paid from a wallet**; the wallet entry follows edits and deletion (`groupExpenseWallet.js`, `GET /group-expenses/wallets`). Wallets can be **hidden** from pickers and lists (`wallets.hidden`, migration 20261231540000).

## Not built yet
- TDS receivable/payable taken from GST & TDS automatically for the money check (today they are typed in under "Where the money sits").
- Monthly/yearly targets (only daily today).

## Tests
`server/tests/group-expenses.test.js` (pure position + API), `client/src/lib/earningRate.test.mjs`.

## Office expense requests (added 2026-12-16)
Office costs (electricity, internet, supplies ...) are not an employee reimbursement. The group superadmin lists people by login email
(Group Dashboard > Group Expenses > **Requests** > "Who can request office expenses"). Those people get **Finance > Expenses > Office expense request**:
title, category, amount, date, company, and at least one document (up to 5). Nothing counts until a group superadmin **approves** it (optionally paid
from a wallet), which books one **Group Charge** in the requester's company (Finance > Group Charges, not a Group Dashboard group expense; a wallet payment is recorded as reference `group_charge`, and deleting the charge gives the money back); **reject** needs a reason; the requester can cancel while it waits.
API `/group-expenses/requests` (access, options, list, create, cancel, decide, files, people). Tables `group_expense_requests`,
`group_expense_requesters` (migrations 20261231560000, and 20261231590000 which adds org_id + charge_id). Tests `server/tests/group-expense-requests.test.js`. No email / in-app notification yet: approvers see a count on the Requests tab.
**Categories (changed 2026-12-17):** the form offers the company's active **Group Charge categories** (Finance > Categories, the same list as Group Charges). On approval the expense is filed under the group's category of the same name, which is created (no cap) the first time that name is used, and re-activated if it had been switched off.
