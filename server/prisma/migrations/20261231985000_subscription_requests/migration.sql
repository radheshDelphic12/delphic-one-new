-- People > Subscriptions: an employee asks for a tool subscription (with the dates and whether they will claim it back); an admin approves or rejects. Additive only.
CREATE TABLE "subscription_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "requester_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "tool_name" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "needed_from" DATE NOT NULL,
  "needed_until" DATE NOT NULL,
  "will_claim" BOOLEAN NOT NULL,
  "est_cost" DECIMAL(14,2),
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "decided_by" UUID,
  "decided_at" TIMESTAMP(3),
  "decision_note" TEXT,
  "subscription_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "subscription_requests_org_id_status_idx" ON "subscription_requests"("org_id", "status");
CREATE INDEX "subscription_requests_requester_id_idx" ON "subscription_requests"("requester_id");
