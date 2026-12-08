# Public holidays on a project, challan status, billed-to name

## Public holidays on a project

- Mark: Time & Attendance > Project Timesheets (choose the project), or Project Team. Admin only. A mark changes only that project;
  the calendar it follows is not touched. The calendar's own holidays are listed there too.
- Setting: Finance > Projects > open the project > Public holidays. Stored in `accounts.public_holidays_billable`.

| Setting | Monthly rate | Hourly rate |
| --- | --- | --- |
| Not set (default, as before) | The rate is spread over the working days; a holiday changes nothing | Logged hours only |
| Billable | The holiday is one of the month's days and is billed without a timesheet | Each assigned person who logged nothing is billed the day's hours |
| Not billable | The holiday is one of the month's days and is deducted | Logged hours only |

- The setting applies to calendar holidays and project-marked ones, on Monday to Friday.
- Live Analytics, invoices and locks all read `billing.engine`, so they follow it. A month already locked keeps its snapshot.
- A marked holiday is also a non-working day for that project's vendor payout and timesheet download. Salary (attendance) is unaffected.
- Table `project_holidays`, migration `20261231330000_project_public_holidays` (additive).

## Which records a challan pays

Group Dashboard > GST & TDS: Invoices & tax, GST payable and TDS payable show "In challan ..." or "Not in a challan" (highlighted)
per record, with an All / Not in a challan / In a challan filter. Only rupee amounts. A challan recorded without ticking anything
marks nothing: edit it and tick what it paid.

## Billed to

Group Dashboard > Invoice numbers (and the GST & TDS lists) name the project's client, with the project underneath.

## Delete a project (Finance > Projects)

Open a project > Delete project. Superadmin only, password and reason, restorable from Settings > Deleted records.

- The project leaves project lists, timesheet pickers, capacity and vendor payouts. Time already logged is kept.
- Refused while the project has invoices or locked billing months: set its contract status to Completed instead.
- A row that is the client account itself (older projects not made with Add project) has no Delete button.
