-- Document Centre > Sign: a request can be soft deleted (hidden, nothing removed) (additive).
ALTER TABLE "signature_requests" ADD COLUMN "deleted_at" TIMESTAMP(3), ADD COLUMN "deleted_by" UUID;
