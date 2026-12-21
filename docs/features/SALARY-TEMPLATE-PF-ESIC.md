# Salary template, PF and ESIC switches (Payroll)

Built 2026-12-21. Migration `20261231650000_payroll_salary_template` (additive: `payroll_salary_templates`, one row per company; no row = defaults).

## What it is
- **Payroll > Salary Template** (admin / finance; read by anyone who can see payroll): the company's split of a monthly CTC into components, a percent of CTC each, adding up to 100. Default: Basic 30, HRA 20, Conveyance 5, Medical 5, Special Allowance 40.
- A new **salary structure** starts from the template ("Apply the company salary template"); a saved structure keeps its own amounts, so editing the template never rewrites a saved salary or a processed payslip.
- **PF switch**: off = payroll takes no PF and the PF tab is hidden. On = the company's employee / employer rates (default 12 / 12 of Basic) and wage ceiling (default 15,000); "For every employee" ignores the per-employee enrolment. Without a template row the old fixed 12% / 15,000 and per-employee enrolment still apply.
- **ESIC switch** (default off): when on, an employee whose monthly gross (CTC) is at or below the ceiling (default 21,000) has the employee rate (0.75% of the earned Basic, rounded up) taken from net pay; the employer rate (3.25%) is the company's cost. An **ESIC tab** (same as the PF register: months, employees, shares, challans) appears only while it is on. Challans are `tax_challans` rows of kind `esi`.
- Payslip (screen, print, PDF) shows the ESIC line and the employer contribution.

## Code
`server/src/modules/payroll/salaryTemplate.service.js`, `payroll.service.js` (`pfContribution` with `rules`, `esiContribution`), `calculations/engines/salary.engine.js` (loads the template per run), `pfRegister.service.js` (factory shared by PF and ESIC), routes `/payroll/salary-template`, `/payroll/salary-template/components?ctc=`, `/payroll/esi/*`. Client: `SalaryTemplateTab.jsx`, `EsiTab.jsx`, `PayrollHubPage.jsx`. Tests: `server/tests/salary-template.test.js`.

## Decisions to confirm with the owner
- ESIC wage = earned Basic (as in the sheet Paras gave); the statutory ESIC wage is the gross. Change the basis if the compliance side wants gross.
- ESIC eligibility is decided on the monthly CTC, not per month's earned gross.
- Employer shares are the company's cost, not deducted from the employee (same as PF).
