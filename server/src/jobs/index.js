const logger = require('../config/logger');
const interviewReminders = require('./interviewReminders');
const profitabilityCompute = require('./profitabilityCompute');
const payrollDraft = require('./payrollDraft');
const emailOutbox = require('./emailOutbox');
const timesheetWeeklyLock = require('./timesheetWeeklyLock');
const autoAttendance = require('./autoAttendance');
const websiteSync = require('./websiteSync');
const lwdExit = require('./lwdExit');
const incrementReminders = require('./incrementReminders');
const benchCountdown = require('./benchCountdown');
const pmDueSoon = require('./pmDueSoon');
const escalations = require('./escalations');
const aiInterviewRecordings = require('./aiInterviewRecordings');
const saasCounter = require('./saasCounter');
const paymentDue = require('./paymentDue');
const celebrationWishCleanup = require('./celebrationWishCleanup');

/**
 * Start in-process background jobs. Called once from src/index.js after app.listen,
 * guarded by env.jobs.enabled (off in tests; opt out with ENABLE_JOBS=false).
 *
 * Single-instance caveat: the deploy is one server container, so a plain in-process
 * cron is safe. If the API is scaled horizontally, move this to a single-runner.
 */
function startJobs() {
  const tasks = [];
  tasks.push(interviewReminders.schedule());
  tasks.push(profitabilityCompute.schedule());
  tasks.push(payrollDraft.schedule());
  tasks.push(emailOutbox.schedule());
  tasks.push(timesheetWeeklyLock.schedule());
  tasks.push(autoAttendance.schedule());
  tasks.push(websiteSync.schedule());
  tasks.push(lwdExit.schedule());
  tasks.push(incrementReminders.schedule());
  tasks.push(benchCountdown.schedule());
  tasks.push(celebrationWishCleanup.schedule());
  tasks.push(pmDueSoon.schedule());
  tasks.push(escalations.schedule());
  tasks.push(aiInterviewRecordings.schedule());
  tasks.push(saasCounter.schedule()); // inert unless SAAS_COUNTER_ENABLED=true
  tasks.push(paymentDue.schedule());
  logger.info('jobs_started', { count: tasks.length, jobs: ['interviewReminders', 'profitabilityCompute', 'payrollDraft', 'emailOutbox', 'timesheetWeeklyLock', 'autoAttendance', 'websiteSync', 'lwdExit', 'incrementReminders', 'benchCountdown', 'celebrationWishCleanup','pmDueSoon', 'escalations', 'aiInterviewRecordings', 'saasCounter', 'paymentDue'] });
  return tasks;
}

module.exports = { startJobs };
