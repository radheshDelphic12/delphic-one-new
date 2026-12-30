# Payslip and salary credited emails

Payroll > Payroll Runs > View payslips (a processed run). Two buttons mail the employees at their own email address:
- **Email payslips**: the salary slip as a PDF.
- **Send salary credited mail**: amount, date, mode and reference, only for people whose salary is marked paid (Payroll > Salary Payments).

Tick people to send to some, or tick nobody to send to everyone in the run. The table shows per person: salary paid, payslip mail sent on, credit mail sent on. A person who already got a mail is skipped unless the admin agrees to send again. People with no email address are listed as skipped.

## Technical
- API `GET /payroll/runs/:id/mail-status`, `POST /payroll/runs/:id/email` `{kind: payslip|salary_credit, membership_ids?, resend?}`. Rule: `payroll.view` to read, `payroll.approve` to send.
- Table `payslip_emails` (migration `20261231930000_payslip_emails`, additive). Mail kinds `payslip`, `salary_credit` through `lib/email/outbox.js`; each send is audited.
- Service `server/src/modules/payroll/payslipMail.service.js`; tests `server/tests/payroll-payslip-mail.test.js`.
