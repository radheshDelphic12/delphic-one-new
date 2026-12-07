-- A client invoice can cover part of a month: the billable start and end day (additive). Null = the whole month, as before.
ALTER TABLE "client_invoices" ADD COLUMN "billable_from" DATE;
ALTER TABLE "client_invoices" ADD COLUMN "billable_to" DATE;
