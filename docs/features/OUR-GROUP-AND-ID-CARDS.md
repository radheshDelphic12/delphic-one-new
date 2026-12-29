# Our Group and ID cards (2026-12-29)

## Our Group (sidebar, `/our-group`)
- Every employee of every company of the group sees the chart: the holding group and each **operational** company with its name and industry
  (from Group Dashboard > Companies & Stakes). No ownership, money or people figures. Contractors and SaaS customer workspaces do not see it.
- **Description** per company (up to 2000 characters): everyone reads it; the same people who manage a company's documents edit it.
  Migration `20261231880000_group_company_description`.
- **Group documents** (common) and documents per company: PDF, PowerPoint, Word, Excel or image, up to 40 MB.
- Access per document: **Everyone**, **Selected people**, **Nobody (hidden)**. "View only" means they cannot change or remove it; they open it
  by downloading it.
- Who uploads and sets access: group super admin and Delphic Global admins (all); a company's admin (that company only).
- Server `modules/groupShare`, tables `group_share_docs`, `group_share_viewers`; `client/nginx.conf` allows 45 MB on this path.

## ID cards (People > ID cards)
- Admin, or People > Edit. Employees and contractors come from the company; **staff without a portal account** are added by name.
- Per card: photo, designation, type, office, ID number, blood group, emergency contact, valid until, door access card number (kept for the
  door access work, not printed).
- Per office: card colour and the text on the back. Legal name and address come from the office (HR Settings > Locations).
- Print one or many (54 x 86 mm, front and back); "Save as PDF" in the print window. Server `modules/idCards`, tables `id_cards`,
  `id_card_office_settings`.

Migration `20261231830000_group_share_and_id_cards` (additive).

- **Own card**: everyone, contractors too, sees and prints their own card under Settings > My ID card (read only).

## Door access (People > Door access)
- Admin, or People > Edit. Any number of doors per office: name, entry / exit / both, in use or not, notes.
- Who may use a door: everyone of that office, or selected people (employees, contractors, staff). Card numbers come from ID cards.
- **No door device is connected yet**: nothing opens or blocks a door and no punches are recorded. Third-party integration comes later.
- Server `modules/doorAccess`, tables `access_doors`, `access_door_people`, migration `20261231840000_access_doors` (additive).
