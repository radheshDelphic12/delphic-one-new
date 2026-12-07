# Challans: wallet deduction and mapping

Group Dashboard > GST & TDS > Challans (also "Record challan" on GST payable and TDS payable). Group superadmin only.
Builds on [GROUP-TAX-TRACKING.md](GROUP-TAX-TRACKING.md).

## Amounts

- **Tax amount** - the tax deposited. Only this counts as "GST paid" / "TDS deposited".
- **Interest** and **Late fee / penalty** - paid with the challan, never counted as tax.
- **Total paid** = tax + interest + late fee.

## Paid from wallet

A new challan asks where the money came from: an INR wallet of the group, or "Do not deduct from a wallet".

- With a wallet, Book Keeping gets one "out" entry for the total paid (`reference_type = tax_challan`).
- Editing the challan updates that same entry. Choosing "Do not deduct" or removing the challan removes it.
- A "GST credit set off" entry moves no money and never asks.
- Challans saved before this change have no wallet entry; edit one and pick a wallet to add it.

## What this challan pays (mapping)

| Challan | Can be ticked | Amount suggested |
| --- | --- | --- |
| GST payment | Sales invoices (Finance + Book Keeping) and vendor invoices / purchases | Sales GST - vendor GST |
| TDS on vendor / contractor payments | Vendor invoices / purchases with TDS | TDS of the ticked invoices |
| TDS on salaries | Salary TDS adjustments | TDS of the ticked salaries |

- The list shows the records of the challan's month (or quarter) and company, by invoice date. INR only.
- Ticking sets the tax amount; it can be typed over. A difference is shown on the challan list.
- One record can sit on one challan only (per tax). Removing a challan frees its records.
- Vendor GST ticked on a GST challan counts as **credit set off** on GST payable, so do not also record a
  separate "GST credit" for the same invoices.

## Code

`server/src/modules/groupTax/groupTax.service.js` (mapping), `challanWallet.js` (wallet),
`client/src/pages/groupOverview/ChallanMapping.jsx`. Migration `20261231310000_tax_challan_mapping` (additive).
Test: `server/tests/group-tax-challan-mapping.test.js`.
