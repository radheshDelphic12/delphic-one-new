-- A mail can carry several files (several invoices in one email): [{ "path": ..., "name": ... }]. The single attachment columns stay.
ALTER TABLE "email_outbox" ADD COLUMN "attachments" JSONB;
