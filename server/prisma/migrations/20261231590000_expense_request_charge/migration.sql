-- An approved office expense request becomes a Group Charge of the requester's company (Finance > Group Charges), not a Group Dashboard group expense.
ALTER TABLE "group_expense_requests" ADD COLUMN "org_id" UUID;
ALTER TABLE "group_expense_requests" ADD COLUMN "charge_id" UUID;
CREATE INDEX "group_expense_requests_charge_id_idx" ON "group_expense_requests"("charge_id");
