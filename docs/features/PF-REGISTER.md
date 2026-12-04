# PF register (Payroll > PF)

Asked by Paras on 2026-12-04: "a dashboard where admin can see all calculations for all employees... for which employees and how
much we are contributing, and whether we had submitted to government or not, paid and unpaid, with challan details".

## What it shows
- **Months** (default the last 12; months with no payroll are hidden): employees enrolled, employee share, employer share, total
  due, deposited, status, challan numbers. Tiles: PF due, Deposited, Still to deposit.
- **One month** (View): every enrolled employee with PF wage, employee 12%, employer 12%, total and Paid / Unpaid (with the
  challan number); Download (Excel) as CSV; the month's challans (file, Edit, Remove).
- **Record challan**: challan number (TRRN), paid on (not in the future), amount, bank, note, challan file (PDF / image), and
  the employees it covers (ticked by default: everyone not yet deposited).

## Rules
- Contributions come only from **processed** payroll runs: `payslips.breakdown.pf` (frozen when the run is processed or
  updated; see the PF enrolment rule in `payroll.service.js` `pfContribution`). A month whose payroll is not processed shows
  "Payroll not processed" and cannot take a challan from this screen.
- Status: **Paid** when the month's challans add up to at least the total (Rs 1 tolerance; more is fine, admin charges),
  **Partly paid** when less, **Unpaid** when none. An employee is Paid when the month is paid or a challan lists them.
- Challans are rows of the group tax register (`tax_challans`, `kind = 'pf'`, `org_id` = this company), so Group Dashboard >
  GST & TDS lists the same challans. No new table, no migration.

## Code
- Server: `server/src/modules/payroll/pfRegister.service.js`; routes in `payroll.routes.js`: `GET /payroll/pf?from&to`,
  `GET /payroll/pf/months/:YYYY-MM` (employee / department / team filters), `POST /payroll/pf/challans` (multipart),
  `PATCH /payroll/pf/challans/:id`, `DELETE /payroll/pf/challans/:id`, `GET /payroll/pf/challans/:id/file`. Access: same as
  Salary Payments (`financials` admin; permission companies: payroll.view / create / update via the existing `/payroll` rule).
  Audit actions `pf_challan_add / _edit / _remove`.
- Client: `client/src/pages/payroll/PfTab.jsx`, tab `pf` in `PayrollHubPage.jsx`.
- Test: `server/tests/pf-register.test.js` (3).

## Not included
- UAN numbers (there is no UAN field on the employee yet), ECR file export, ESI.
