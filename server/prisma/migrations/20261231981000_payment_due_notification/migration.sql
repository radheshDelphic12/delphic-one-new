-- Alert to payment approvers: payments due today or overdue.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'payments_due_approval';
