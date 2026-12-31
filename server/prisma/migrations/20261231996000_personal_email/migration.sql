-- A person's own email address, for letters that must reach them outside the company mailbox. Additive.
ALTER TABLE "users" ADD COLUMN "personal_email" TEXT;
