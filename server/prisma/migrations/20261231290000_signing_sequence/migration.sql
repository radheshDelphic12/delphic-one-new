-- Document signing in a sequence: the people who sign (or only view and confirm) a document, in the order the sender set (additive).
ALTER TABLE "signature_requests" ADD COLUMN "steps" JSONB;
ALTER TABLE "signature_requests" ADD COLUMN "step_index" INTEGER NOT NULL DEFAULT 0;
