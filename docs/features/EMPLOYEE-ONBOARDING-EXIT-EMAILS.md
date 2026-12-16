# Employee Onboarding & Exit Emails (added 2026-12-16)

HR sends three kinds of email to employees: **welcome** (onboarding), **offboarding** and **FnF date**. Nothing is sent
automatically: HR opens the draft, edits it, previews it (eye button) and presses **Send email**.

## Where

- Settings > **Onboarding & exit emails**: send to people (Leaving or left / New joiners) and edit the templates.
- Settings > Resignations: approving a resignation opens the offboarding draft; approved cards also have "Offboarding email" and "FnF date email".
- Payroll > FnF: "FnF date email" on each row.

Who: company Admin and People > Edit holders.

## FnF date

Last working day + the company's number of days (templates view, default 45, 0 to 180). HR can change the date for one
email; the list then shows the date last sent. It is separate from the FnF register's "FnF date (settled on)", which is
not changed. The FnF documents email (Payroll > FnF > Statement & documents) is unchanged.

## Templates

Placeholders: `{{employee_name}} {{employee_code}} {{designation}} {{department}} {{company_name}} {{joining_date}}
{{last_working_day}} {{fnf_date}} {{manager_name}} {{hr_name}}`. A detail missing on the profile stays as a placeholder
and the email cannot be sent until it is replaced.

## Technical

`server/src/modules/employeeEmails/`, `/api/v1/employee-emails`, tables `employee_email_templates` and
`employee_email_logs`, column `orgs.fnf_days_after_lwd` (migration `20261231580000_employee_emails`).
Test: `server/tests/employee-emails.test.js`.
