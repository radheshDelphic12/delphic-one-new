# Email a Book Keeping invoice

Group Dashboard > Finance > Book Keeping > Invoices > open an invoice > **Email invoice**.

- One email with the invoice PDF attached; To and CC are chosen in the popup, with an optional greeting and signature.
- Contacts come from the group's account with the buyer's name, or the client of the linked project. Otherwise type the address.
- Earlier emails of the invoice are listed in the popup. A cancelled invoice cannot be emailed.
- Group super admin only.

API: `GET` / `POST /group-cash/invoices/:id/email`.

## Several invoices in one email

Tick invoices in **Book Keeping > Invoices** or **Finance > Invoicing** and choose **Email N in one mail**.

- One email to one To/CC list, listing every invoice with its amount and due date, and a total per currency.
- Attach as separate PDFs (default) or one combined PDF.
- One customer only (in Book Keeping: one buyer and one issuing company), 10 invoices and 3 MB at most.
- Each invoice's email history shows the mail. In Finance, draft invoices can be marked sent in the same step.

API: `GET /…/invoices-email?ids=` and `POST /…/invoices-email` under `/billing` and `/group-cash`. Migration `20261231340000` (`email_outbox.attachments`).
