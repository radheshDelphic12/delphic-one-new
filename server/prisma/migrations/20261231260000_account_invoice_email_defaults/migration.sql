-- Default recipients of a customer's invoice emails: [{ email, name }], ticked in the To list (optional, the sender can change it for each email).
ALTER TABLE "accounts" ADD COLUMN "invoice_email_defaults" JSONB NOT NULL DEFAULT '[]';
