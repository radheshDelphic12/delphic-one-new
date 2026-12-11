# Reports > Closure rate

Asked 2026-12-09: closure rate in percent for each month = seats closed / total seats of the requirements created, with filters for
month, recruiter, sales POC and BDA POC.

## How it works
- **Reports > Closure rate** (admin, sales, BDA; a recruiter sees only the requirements they are assigned to).
- **Rate = seats closed in the month / total seats of the requirements created in the month x 100** (creation date in IST).
- **Seats closed** is the same count as Reports > Client-wise closures (`wonSeats` in `closureMatrix.service.js`), in the month the seat
  closed, whenever the requirement was created (changed 2026-12-11: the two reports did not match). A month can be above 100%, and shows
  no rate when no requirement was created in it.
- **Show by**: All requirements, Recruiter, Sales POC or BDA POC. Each row has one cell per month (rate, "x of y seats") and an
  "All months" column; the last row is the total of every requirement once.
- **Filters**: from / to month, Recruiter, Sales POC, BDA POC, requirement type. The people lists hold everyone who appears on the
  requirements of the period.
- **Every number opens the requirements behind it** (title, client, created, sales POC, BDA POC, recruiters, seats closed of total).
  Export CSV exports the table.

## Who is who
- Sales POC = the requirement's sales owner.
- BDA POC = who brought the client (`account.origin_owner`, else the account owner), as in the BDA reports.
- Recruiter = anyone assigned to the requirement as a recruiter. A requirement with two recruiters counts for each, so the recruiter rows
  can add up to more than the total row (the total row counts each requirement once). A requirement with nobody assigned is under
  "No recruiter assigned".
- The company comes from the client account (older requirements have no `org_id` of their own), as in the other reports.

## Code
`server/src/modules/reports/closureRate.service.js` (`GET /reports/closure-rate`, `GET /reports/closure-rate/records`),
`client/src/pages/reports/ClosureRate.jsx`, report key `closure-rate` in `reportViews.js`. Test: `server/tests/reports-closure-rate.test.js`.
No migration.

# People: delete an employee (2026-12-09)
People > Directory > click a person > **Delete** (needs `people.delete`; admins in a company not on permissions). A reason of at least
3 characters is required. It is a soft delete: the person is hidden everywhere and a Super Admin restores them from **Group Dashboard >
Logs > Deleted records** (that list now shows the person's name, not only an id). A person with locked attendance months or a processed
payroll cannot be deleted (reopen those first), and you cannot delete yourself. Letting someone go is the Terminated status, not this.
