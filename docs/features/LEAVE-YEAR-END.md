# Leave: year-end decisions and the yearly balance for a new year

Asked 2026-12-07: (1) at year end the admin should decide whether the unused leave is **paid in salary** or **carried forward**;
(2) an option to **add the yearly leave balance for the new year**. Admin only. Leave > Balances (People / Attendance > Leave).

## 1. Year-end (Leave > Balances > Year-end)
For every employee and every paid leave type that has a balance (not Unpaid, not Comp Off), the screen lists the **unused** days of the chosen
year (allotment + comp off + carried in, minus leave taken, minus approved leave still ahead). For each row the admin enters:

| Column | Meaning |
|---|---|
| Carry forward | days added to the **next year's** balance (shows as "+N carried" on the balance and as "Carried forward from 2026" in the leave history) |
| Pay in salary | days paid as a salary addition in the payroll month chosen at the top (default January of the next year) |
| Amount | worked out as days x monthly CTC / 30 (the CTC of the latest salary structure up to 31 Dec of that year); typed amounts win; a person with no salary structure needs the amount typed |
| Lapses | whatever is left; goes nowhere |

Carry + pay can be any mix up to the unused days (halves allowed). **Fill the undecided rows** applies one rule to everyone not yet decided:
unused days carry / are paid / lapse, optionally "at most N days per type, the rest paid / carried / lapsing". It only fills the table; **Save decisions** stores it.
Nothing happens by itself, and a saved decision can be changed any time:

- a pay decision creates one **Other addition** salary adjustment (Payroll > Adjustments) for that person and month, note "Leave encashment: N days of Casual Leave 2026 (unused at year end)";
  changing the decision changes that same adjustment (amount, month); setting pay to 0 removes it. A processed payroll month is brought up to date with
  Payroll > Update payroll, as for any adjustment; a locked month is refused by the month lock.
- a carry decision raises next year's `allocated` by the days (it is a credit, like comp off: it is not a hand-set figure and shows separately).
- every saved row is audited (`leave_year_end_decide`: employee, type, before / after).
- Checked as a whole before anything is written: more than unused, a day count that is not a half, no salary to work the amount from, a salary month before the year ended
  (December of that year or later is allowed), or a leave type with no balance are refused and nothing is stored.
- If the year is not over yet the screen says so; leave taken after saving is not taken off a decision, so check again once the year has ended.

## 2. New year (Leave > Balances > New year balance)
Choose the year (default next year) and the days per paid leave type (prefilled with each type's yearly quota; leave a type empty to skip it), then **Add balances**.
A preview is counted first ("N balances will be set for M employees; K already set by hand stay") and has to be confirmed.
- every active employee (contractors do not earn leave) gets `allocated` for that year; each one is written to the person's leave history ("New year 2027 balance");
- **New joiners pro-rata** (on by default): someone who joined during the year gets the joiner rule of the balances (one leave for every month left, shared by the types);
  off = everyone gets the full days;
- **Replace balances already set by hand** (off by default): otherwise a balance already set for that year stays;
- **Also make these days the yearly quota** updates the leave types, so later years start from the same days;
- carried-forward days from section 1 are added on top automatically.

## Code
- `server/src/modules/leave/leaveYearEnd.service.js` (view, save, addNewYear); routes in `leave.routes.js`: `GET /leave/year-end?year=`, `PUT /leave/year-end`, `POST /leave/new-year` (`dry_run`), all `authorize('admin')`.
- `leave.service.js`: `carriedForward()` added to `listMyBalances`, `balancesOverview`, `remainingPaidDays` (so carried days can be taken); `balanceRow` returns `carried_forward`. `leaveHistory.service.js`: "Carried forward from <year>".
- Migration `20261231280000_leave_year_end` (additive): `leave_year_end_decisions` (employee, type, year, unused / carry / pay days, amount, pay month, linked salary adjustment).
- Client: `pages/leave/LeaveYearEndDrawer.jsx`, `LeaveNewYearDrawer.jsx`, buttons in `LeaveBalancesPanel.jsx`.
- Test: `server/tests/leave-year-end.test.js` (4), existing leave suites re-run.

## Open
- Per-day pay is CTC / 30. If the company pays leave on Basic only, type the amount (it is editable per row) or tell us and the rate becomes a setting.
- No automatic year-end run and no maximum-carry policy setting: the "at most N days" rule is in the Fill step only.
