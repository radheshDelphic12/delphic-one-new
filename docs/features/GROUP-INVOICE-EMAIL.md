# Email a Book Keeping invoice

Group Dashboard > Finance > Book Keeping > Invoices > open an invoice > **Email invoice**.

- One email with the invoice PDF attached; To and CC are chosen in the popup, with an optional greeting and signature.
- Contacts come from the group's account with the buyer's name, or the client of the linked project. Otherwise type the address.
- Earlier emails of the invoice are listed in the popup. A cancelled invoice cannot be emailed.
- Group super admin only.

API: `GET` / `POST /group-cash/invoices/:id/email`.
