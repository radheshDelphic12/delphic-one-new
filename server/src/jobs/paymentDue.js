const cron = require('node-cron');
const logger = require('../config/logger');
const orgContext = require('../lib/orgContext');
const queue = require('../modules/paymentQueue/paymentQueue.service');

/** Every morning (09:00 IST): tell the approvers about payments that are due today or overdue and still waiting. Once per person per day. */
async function run() {
  const result = await orgContext.runAs('Nightly job: payments due for approval', () => queue.notifyDue());
  if (result.sent) logger.info('payment_due_alerts', result);
  return result;
}

function schedule() {
  return cron.schedule('0 9 * * *', () => {
    run().catch((err) => logger.error('payment_due_alerts_failed', { err }));
  }, { timezone: 'Asia/Kolkata' });
}

module.exports = { run, schedule };
