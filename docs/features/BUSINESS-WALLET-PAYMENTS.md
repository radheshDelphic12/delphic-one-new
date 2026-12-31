# Business wallet and payment management (Delphic One x Axis Bank): assessment and plan

Status: **Phase 1 built and pushed** (2026-12-30): Finance > Payments. Phases 2 and 3 are not built. Original assessment 2026-12-29.

**Decision (2026-12-30):** all payments go out of Delphic Global's Axis Bank account. The paying account is a setting (Payments > Levels and account) and is written on every bank file as the debit account.

### Phase 1 as built
- **Queue:** `pay_requests` (migration 20261231930000, additive). Ready to queue lists approved reimbursements, approved vendor payments (what is still pending) and unpaid salaries of a chosen month. Salary and reimbursement bank details come from the employee profile, vendor details from the vendor account.
- **Approval levels:** `pay_tiers`, admin editable. Default: up to INR 50,000 one approver, above that two. Foreign-currency payments take the top level. The person who queued a payment can never approve it, and nobody approves twice. Every step is in the audit log.
- **Bank file:** only approved INR payments with account number and IFSC; one Excel per batch (NEFT, RTGS from INR 2,00,000), batch reference PB-YYYYMMDD-n, can be downloaded again. Anything that cannot go in is named and nothing is exported.
- **Paid:** UTR is required; the payment is recorded through the module's own code (reimburse claim, vendor payment, salary payment), so payment records, wallet (optional, default no) and accounts update as before. The UTR is on the payment record notes and the salary transaction id.
- **Access:** company admin only (`/api/v1/payment-queue`, route rule `admin`). Maker is not checker needs at least two admins in the company.
- **Not in phase 1:** bank statement matching (phase 2), Axis API (phase 3), foreign-currency bank files, undoing a paid queue item (undo the underlying payment where it lives), salary queue is covered by the same code path but not by an automated test.
- Code: server/src/modules/paymentQueue/, client/src/pages/finance/PaymentQueueTab.jsx, tests/payment-queue.test.js.
 Request: customers manage vendor payments, salaries, reimbursements, expenses, balances,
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

## 6. Plan for the remaining phases (saved 2026-12-30)

All payments go out of Delphic Global's Axis account (decision 2026-12-30). Each phase ends with tests, a staging check and a deploy; migrations are additive; nothing goes live for customers before the "Open decisions" below are answered.

### Step 1b: due dates, named approvers, alerts and mails (built locally, 2026-12-31)
- **Due date** on every queued payment (chosen when queueing, admin can move it while open). "Due now" view and card; Overdue / Due today marks.
- **Named approvers** (Payments > Levels and account > Who approves): they need not be admins and use the Payment Approvals menu. With nobody named, any admin approves as before.
- **Management approval** above a chosen INR amount (and for any foreign currency while it is on): a second stage, `pending_final`, by the people named for it.
- **Alerts:** 09:00 IST each day, approvers get one notice for what is due or overdue and still waiting.
- **Paid mail:** the payee and the person who queued it are mailed, ending "Paid by <company> using Delphic One". Vendors are mailed at the account's contact email. Salary credited mails from Payroll still exist, so a salary paid from the queue should not be mailed again from there.
- **Expense or other payment:** entered by hand under Ready to queue (payee, bank details, due date), approved like the rest. It is recorded in the queue only, not under Finance > Expenses.
- **Company wallet (INR), off by default:** a platform administrator switches it on per company and writes where to transfer. The company reports a transfer (amount + UTR); it counts only after a platform administrator (not the reporter) confirms it. The approval that releases a payment needs enough available balance and holds it; marking paid deducts it. **Turning it on for a customer's money needs the legal and bank approval in section 1.**
- **Screen:** clickable summary cards, a side panel with the payment's timeline, Wallet and All company wallets tabs.
- **Subscription:** no new billing; prices are set in the existing Platform price book.
- **Not included:** Axis template and API, virtual account numbers, office expense requests feeding the queue by themselves.
- Migrations 20261231980000, 981000, 982000, 983000 (additive).

### Phase 2: bank statement import and matching
- **Goal:** the bank statement proves what was paid. Every queue item marked paid is matched to a statement line; what does not match is listed.
- **Build:** upload a statement (Excel/CSV, Axis format) on Payments > Reconciliation; new tables `bank_statements` and `bank_statement_lines` (date, narration, debit, credit, balance, reference, matched payment id); match by UTR first, then by amount + date window + payee name; manual match and "ignore" with a reason; unmatched debits and unmatched paid items shown with counts that open the list; a paid item with no statement line after N days is flagged.
- **Needs:** a real Axis statement sample. Without it the parser is a guess.
- **Done when:** a month's statement uploads, matches the paid items by UTR, and the unmatched view is empty or explained.

### Phase 3: Axis connected banking (sandbox first, then live)
- **Goal:** an approved payment is sent to the bank from Delphic One and its status comes back by itself.
- **Build:** `lib/axis/` client (auth, signing, retries) behind a switch that is off by default; send single and bulk payouts (NEFT/RTGS/IMPS) from approved items; status polling and webhook into the queue (`sent`, `bank_processing`, `paid` with UTR, `failed` with the bank's reason); balance and statement read replace the upload of phase 2; the second factor (OTP or bank approval) follows what Axis requires; failed items return to Approved so they can be retried or paid outside.
- **Needs from Axis:** sandbox access, API list (single and bulk payout, status, balance, statement, webhooks), who gives the OTP, charges and limits, any security audit Delphic must pass, the bulk file sample, and for foreign currency the SWIFT/forex route.
- **Done when:** a sandbox payment goes from Approved to Paid with no manual UTR entry, and a rejected one comes back with its reason.

### Phase 3b: foreign-currency payments
- Bank file or API route for USD/AED payouts, exchange rate at payment time (the payment popup already asks it), charges in the bank's currency. Waits for the Axis forex answer.

### Phase 4: customer-wise wallets for SaaS customers (only after legal and bank approval)
- **Goal:** each customer workspace has its own fund balance, payment records and transaction history, with Delphic Global paying from the shared Axis arrangement.
- **Build (after approval):** a per-customer ledger separate from Book Keeping, top-up and refund entries, a per-customer balance that a payment cannot exceed, monthly subscription billing from the same ledger, statements per customer.
- **Blocked on:** a lawyer and Axis confirming the structure. Holding customers' money may fall under the RBI Payment Aggregator rules (15 Sep 2025) and need an authorisation or a bank-approved escrow/nodal structure. Option A (customer's own Axis account, Delphic sends instructions) avoids this and is the recommendation.

### Smaller follow-ups
- A salary test in tests/payment-queue.test.js (the code path exists; only reimbursement and vendor payment are tested).
- Let Finance-permission holders (not only company admins) use the queue, once the owner agrees who may approve.
- Undo of a paid queue item from the queue itself (today: undo the underlying payment where it was recorded).
- Bank file in Axis's real column layout once the sample arrives.
- Notifications: tell approvers when a payment waits for them, and the maker when it is approved or rejected.

### Open decisions (owner)
1. Customer money: option A (customer's own Axis account) or B (pooled through Delphic Global)? Lawyer and Axis to confirm B.
2. Default approval levels for customers (now: up to INR 50,000 one approver, above that two).
3. Who may approve besides company admins.
4. Price of the module in the plans and packs.

### Bank payout template and subscription price

- Admins upload the bank's bulk payment file (.xlsx or .csv) under Payments > Approvals and account and match its columns. The bank file is then produced in that format.
- The platform admin sets each company's subscription (per employee per month, or fixed) under All company wallets, and can charge it from the wallet once per month.
- Migration: 20261231984000_payment_template_subscription (additive).
