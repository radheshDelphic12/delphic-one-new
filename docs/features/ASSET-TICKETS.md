# Asset tickets

Employees raise a ticket to request a new asset or to report a problem with an asset issued to them. The people who manage assets work the ticket.

## Where

- **People > My assets** (everyone):
  - the assets issued to you, or used by you
  - **Raise a ticket**: *Request a new asset* (type, title, details, priority) or *Problem with my asset* (pick one of your assets)
  - your tickets, with their status and the handler's note
  - **Withdraw** while a ticket is still open
- **People > Asset requests** (Assets > Edit on a company with permissions, otherwise an admin):
  - every ticket, filtered by status
  - **Update** sets a ticket to *In progress*, *Resolved* or *Rejected*, with a note the employee sees (a rejection needs a reason)

## Rules

- A problem ticket must name an asset issued to or used by the person. Someone else's asset is refused (422).
- Numbers run per company: AT-1, AT-2, ... They are taken under an advisory lock, so no two tickets share one.
- Notifications:
  - a new ticket goes to the asset managers and the admins (`asset_ticket_raised`)
  - a status change goes to the employee (`asset_ticket_updated`)
  - the links open Asset requests or My assets
- A withdrawn ticket cannot be changed.

## API (`/api/v1/asset-tickets`, route rule `open`; the service checks who may manage)

| Method | Path | Who |
|---|---|---|
| GET | `/mine` | everyone: own assets + tickets |
| POST | `/` | everyone: raise |
| POST | `/:id/cancel` | the raiser (or a manager), only while open |
| GET | `/?status=active\|open\|in_progress\|resolved\|rejected\|all` | managers |
| PATCH | `/:id` | managers: status, priority, resolution_note |

Migration `20261231190000_asset_tickets` (table `asset_tickets` + 3 enum values). Test: `server/tests/asset-tickets.test.js`.
