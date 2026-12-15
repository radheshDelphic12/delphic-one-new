# Salary cost and TDS

TDS deducted from a salary (the month's **TDS** salary adjustment) is still the company's money going out: it is deposited with the government.

- **Profit** (Financials, Live Analytics > Financials, Group Finance) counts a salary as **net payable + TDS**. Every other deduction stays deducted.
- **Payslip, payroll adjustments and the bank payment** stay at the net payable.
- **Payroll > Salary Payments** shows Net payable, TDS, Salary amount (net + TDS) and Amount paid (paid to the employee + TDS). The stored payment is the net, so a wallet is not debited twice when the TDS challan is paid.
- **Vendors** need no change: vendor cost in profit is the contractor's rate for the days worked, before any TDS.
- Locked salary records keep the TDS separately, so locked months show the right figure without locking again. A locked whole-month "Financials" snapshot keeps the figures it was locked with.

Code: `server/src/lib/salaryCost.js`.
