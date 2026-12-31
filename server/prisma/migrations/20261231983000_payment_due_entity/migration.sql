-- The payments-due alert links to the payment queue.
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'pay_queue';
