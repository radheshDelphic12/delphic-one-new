# OT & hours, and latest invoice numbers

## Payroll > OT & Hours

Normal hours paid and extra (overtime) hours paid, by employee, by month and by project (up to 12 months).
Filters: employee / department / team (the Payroll filter bar), months, project.

- Per person, the figures are payroll's own: the payslip once the month is processed, otherwise the live salary
  calculation (tagged "payroll not processed").
- Overtime by project comes from approved OT tickets (or approved day overtime for timesheet-paid months) and is
  scaled so the projects add up to the OT hours paid.
- Normal hours by project are the approved timesheet hours. Salary is paid from attendance, so these can differ
  from the "normal hours paid" of the person.
- Contractors are paid through their vendor and are not listed.

API: `GET /payroll/ot-dashboard?from=YYYY-MM&to=YYYY-MM`. Test: `server/tests/ot-dashboard.test.js`.

## Group Dashboard > Invoice numbers

One row per company with the latest invoice number **by invoice date**. Opening a company shows the latest number
of every series (Finance, and each Book Keeping series) and the ten newest invoices.

- Counts invoices the group raised (Finance client invoices and Book Keeping invoices), not vendor bills.
- A cancelled invoice stays in the list, marked, because its number is used.
- A Book Keeping legal entity with no company workspace gets its own row.

API: `GET /super-dashboard/group/invoice-numbers`. Test: `server/tests/group-invoice-numbers.test.js`.
