-- Timesheet hours can be tagged with the Project Management task (ticket) they were worked on. Optional.
ALTER TABLE "timesheet_entries" ADD COLUMN "pm_ticket_id" UUID;
CREATE INDEX "timesheet_entries_pm_ticket_id_idx" ON "timesheet_entries"("pm_ticket_id");
ALTER TABLE "timesheet_entries" ADD CONSTRAINT "timesheet_entries_pm_ticket_id_fkey" FOREIGN KEY ("pm_ticket_id") REFERENCES "pm_tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
