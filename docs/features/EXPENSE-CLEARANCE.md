# Expense clearance date and project date filter (2026-12-14)

## Expense clearance date

An approved expense claim has a **clearance date**: the day it is due to be cleared (paid).

- **Set automatically** when the claim gets its final approval (also when a rejected claim is approved back): the approval day (India time) plus the days of the **clearance policy**.
- **Policy** (admin, Finance > Expenses > Reimbursements > "Clearance policy"): a company default (30 unless changed; quick choices 30 / 45 / 60, or any 1-365) and, optionally, days per expense category (a category can follow the default). Stored in `expense_clearance_policy` and `finance_categories.clearance_days`. A policy change applies to claims approved from then on.
- **Change one claim** (admin, Reimbursements, pencil in the Clearance date column of an approved claim): days from approval or a date. A date picked by hand leaves `clearance_days` empty. Only an approved claim can be changed (not pending, rejected or already reimbursed).
- **Shown**: Reimbursements and My claims (a Clearance date column: the date, "Due in N days" / "Overdue by N days", amber within 7 days, red when overdue; a paid claim shows "Cleared <date>") and the employee Dashboard > **My expenses** card (own claims, approved first, soonest to clear on top).
- Migration `20261231490000_expense_clearance_date` also gives claims that were already approved and not yet paid a clearance date of 30 days from their approval, so some old ones show as overdue.

Code: `server/src/modules/expenses/expenses.clearance.js` (policy, date, change), hooks in `decideClaim` / `reapproveClaim`; routes `GET/PUT /expenses/clearance-policy`, `PATCH /expenses/claims/:id/clearance`; client `lib/expenseClearance.js`, `pages/finance/ExpenseClearance.jsx`, `pages/dashboard/MyExpensesCard.jsx`. Tests: `server/tests/expense-clearance.test.js`.

## Finance > Projects: start and end date filter

Next to the search box: a selector (**Running during**, **Starting between**, **Ending between**) and a from / to date. Running during keeps projects whose agreement is in force at some point of the range (an open start or end counts as unbounded); Starting / Ending between match the agreement start or end date. With a range set, a project without the date asked about (or without any date) is left out, and the type and contract pill counts follow the filter. Code: `matchesAgreementDates` in `pages/finance/projectFilters.jsx`.
