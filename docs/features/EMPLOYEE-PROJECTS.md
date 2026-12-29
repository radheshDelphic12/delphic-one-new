# Employee projects

People > Employee projects. Shows which employee is on which project, since when and until when, with team and department. View only: no salary, cost, billing, profit; projects are plain text, not clickable.

## Use
- By employee: filters for search, team (incl. no team), department (incl. no department), project, client, status (Running now by default / Starts later / Ended / All), show With / Without / Everyone, allocated from-to dates, include people who left. Rows expand to the project list with start, end, status.
- By team: each team with its projects and members.
- Who can view (managers only): the admin names who else may read it. Viewers: admins, group super admin, named people.

## Technical
- Reads `project_member_assignment` live, selecting only safe fields (never cost rate, allocation %, billable hours).
- API `/api/v1/employee-projects` (`/meta`, `/employees`, `/teams`, `/viewers`). Table `employee_project_viewer` (migration `20261231790000_employee_project_viewers`, additive). Permission module `employee_projects` (view, manage).
- Tests `server/tests/employee-projects.test.js`.

## Closed projects (2026-12-29)

A project that is Completed or Handover Completed (by status, or because its agreement end date has passed) no longer shows as running
here: its allocations show as ended, on the earlier of the allocation and project end dates. **Handover Completed** is set by an admin in
Finance > Projects, only on a completed project.
