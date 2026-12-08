# Payroll: people appointed late in the month

People appointed in the last 7 working days of a payroll month are highlighted while that month's payroll is run, so their pay gets checked.

## Where it shows

- Payroll > Payroll Runs: a notice under the table for a run that is not processed yet, and the same names in the Process confirmation.
- Payroll > Payroll Runs > View payslips: highlighted row and an "Appointed DD Mon" badge.
- Payroll > Attendance Salary: highlighted row, badge and notice.

## Rule

- Uses the appointment date, or the joining date when no appointment date is set.
- "Last 7 working days" follows the person's own work calendar, including holidays.
- Contractors are left out.
- It is a highlight only. Pay is calculated as before.

API: `GET /payroll/late-appointments?period_month=&period_year=`.
