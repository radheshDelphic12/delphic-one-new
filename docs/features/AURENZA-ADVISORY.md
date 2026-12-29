# Aurenza Advisory workspace

Aurenza Advisory is a consulting company of the group. It offers these services:

- Management Consulting (`management_consulting`)
- Strategy Consulting (`strategy_consulting`)
- Operations Consulting (`operations_consulting`)
- Statutory Compliance (`statutory_compliance`)
- Finance & Accounting (`finance_accounting`)
- Tax & Regulatory Compliance (`tax_regulatory_compliance`)

## How it is built

Aurenza runs on the same workspace as Acconcy Finance. Its company row has `enabled_modules = ['acconcy', 'aurenza']`:

- `acconcy` gives it the whole workspace at `/acconcy`. All data is per company (`ax_*` tables, `org_id`), so Aurenza and Acconcy never see each other's records.
- `aurenza` marks it as the consulting company.

What the `aurenza` marker changes:

| Area | Acconcy Finance | Aurenza Advisory |
|---|---|---|
| Services (leads, deals, reports, filters) | Six (gold and silver, VC, ...) | Its own consulting and compliance services |
| Lead or deal with a service of the other company | Refused (422) | Refused (422) |
| Investments, portfolio companies, funds | Yes (`investments` capability) | No: capability removed, routes answer 403, menu hidden |
| Assets (count in the valuation) | Inside Investments & assets | Own page **Assets** (`/acconcy/assets`) |
| Investment settings (prefix, "count investments as assets") | Shown | Hidden |
| Logo / theme | `acconcy-logo.png`, plum | `aurenza-logo.svg` / `aurenza-mark.svg`, navy and teal (`.theme-aurenza`) |

Where the code lives:

- **Server:** `server/src/modules/acconcy/serviceTypes.js`, which provides `serviceTypesFor(orgId)`, `hasInvestments`, `serviceError`. `access.js` drops `investments` for a company with no investment service. `/acconcy/me` returns `service_types` and `brand`.
- **Client:**
  - `lib/acconcy/meta.js`: `applyServiceSet`, called in `RequireAcconcy`.
  - `lib/acconcy/useAcconcy.js`: `isAurenzaOrg`.
  - `lib/acconcy/sections.js`: the Assets entry, shown only without `investments`.
  - `AcconcyInvestmentsPage.jsx`: `AcconcyAssetsPage`.
  - `AppLayout.jsx`: theme and logo.

The Group Dashboard counts Aurenza like Acconcy (`groupFinance.service.js` `kindOf` sees `acconcy`). Valuation = profit x 240 + asset value x 3 (editable in Company setup).

## Release

Migration `20261231200000_aurenza_company_registration` creates **only** the company row and admin access for the group Super Admin(s). It is idempotent and adds no data; never seed data on production. Before anyone else can sign in, add people in Employee / Contractor.

Tests: `server/tests/aurenza-workspace.test.js` (Aurenza and Acconcy side by side), plus the existing `acconcy-*` suites.
