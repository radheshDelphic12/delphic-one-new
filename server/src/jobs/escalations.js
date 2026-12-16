const cron = require('node-cron');
const logger = require('../config/logger');
const service = require('../modules/escalations/escalations.service');

/** Every minute: move up escalations nobody answered in time, flag overdue ones, ask for P1 updates. */
function schedule() {
  let running = false;
  return cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;
    try {
      const result = await service.tick();
      if (result.escalated || result.overdue || result.reminded) logger.info('escalations_tick', result);
    } catch (err) {
      logger.error('escalations_tick_failed', { err });
    } finally {
      running = false;
    }
  });
}

module.exports = { schedule };
