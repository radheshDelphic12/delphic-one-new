# Business wallet and payment management (Delphic One x Axis Bank): assessment and plan

Status: **plan only, nothing built** (2026-12-29). Request: customers manage vendor payments, salaries, reimbursements, expenses, balances,
approvals and reconciliation inside Delphic One, on Axis Bank infrastructure, for a monthly subscription.

## 1. The one decision that matters: whose account holds the money

| | A. Customer's own Axis account (connected banking) | B. Pooled through a Delphic Global banking arrangement |
|---|---|---|
| Money | Stays in the customer's own account; Delphic One sends instructions | Delphic Global receives and holds customers' money |
| Regulation | Mostly a bank + software partnership; Axis onboards Delphic and each customer | Holding and moving others' money is regulated by RBI. The Payment Aggregator directions (15 Sep 2025) ask a non-bank for a net worth of Rs 15 crore at application, Rs 25 crore later, plus escrow rules |
| Risk to Delphic | Low: no customer funds | High: safeguarding, KYC/AML, disputes, audits |
| Time to start | Months (bank onboarding) | Much longer; authorisation may be refused |

**Recommendation: A.** The subscription model and the "one place for all payments" experience are the same. "Wallet" in A means a live view of
the customer's bank balance plus a ledger in Delphic One, not money held by Delphic. A lawyer and Axis must confirm which rules apply before B
is considered.

## 2. What the portal already has
| Ask | Today | Gap |
|---|---|---|
| a. Vendor payments | Vendor invoices and purchases, part payments, vendor bank details | Sending the payment to the bank |
| b. Salaries | Payroll, payslips, Salary Payments tab | Bulk bank instruction and status back |
| c. Reimbursements | Claims with approval, bank payout Excel | Same |
| d. Business expenses | Expense requests, group expenses | Same |
| e. Wallets and history | Book Keeping wallets (internal ledger) | Customer-wise separation for SaaS customers, bank balance feed |
| f. Multi-level approvals | Approvals on some records | One payment approval chain: levels, amount limits, maker is not checker |
| g. Accounting and reconciliation | Payment popup linked to wallets, balance match | Bank statement feed and automatic matching |

## 3. Phases
1. **No bank dependency:** payment queue for everything due (vendor, salary, reimbursement, expense), multi-level approval with amount limits
   and audit trail, a bank upload file, then mark paid with the bank reference (UTR). Usable by customers straight away.
2. **Statement import:** upload the bank statement, match it to payments, show what is unmatched.
3. **Axis connected banking (sandbox, then live):** send approved payments by API, read status and statement automatically.
4. **Only with legal and bank approval:** any pooled arrangement.

## 4. Questions for Axis Bank
- Can a software platform send payout instructions on each customer's own Axis account? What onboarding does each customer need?
- Which APIs: single and bulk payout (NEFT/RTGS/IMPS), salary batch, payment status, balance, statement, webhooks? Sandbox access?
- Who gives the second factor (OTP / bank approval) for each payment or batch?
- Charges, limits, security audit and certification expected from Delphic.
- Non-Axis accounts: supported or not?
- If pooling is wanted: which structure would the bank approve, and under whose licence?

## 5. Sources
- RBI Master Direction on Payment Aggregators, 15 Sep 2025: https://website.rbi.org.in/documents/d/rbi/finalconsolidatedpadirection15092025_ann
- Axis Bank Connected Banking: https://apiportal.axisbank.com/portal/connected-banking
- Axis Corporate Payout APIs: https://apiportal.axis.bank.in/portal/product/35409
