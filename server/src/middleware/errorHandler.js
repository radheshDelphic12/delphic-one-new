const { ZodError } = require('zod');
const { fail } = require('../utils/response');
const logger = require('../config/logger');

module.exports = function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err instanceof ZodError) {
    logger.warn('validation_failed', {
      method: req.method,
      path: req.originalUrl || req.url,
      issues: err.errors?.length,
    });
    return fail(res, 422, 'Validation failed', err.errors);
  }

  const status = err.status || 500;
  const meta = {
    method: req.method,
    path: req.originalUrl || req.url,
    status,
    err,
  };
  // Speak Up (confidential reporting): never log who made the request
  if (req.user?.id && !/^\/api\/v1\/(public\/)?(whistleblower|employee-feedback)(\/|\?|$)/.test(meta.path)) meta.user_id = req.user.id;

  if (status >= 500) logger.error('unhandled_error', meta);
  else logger.warn('request_error', meta);

  // the body parser's own wording ("request entity too large") means nothing to the person saving
  if (err.type === 'entity.too.large') return fail(res, status, 'This is too large to save. Remove pictures or shorten the text and try again');

  return fail(res, status, err.message || 'Internal server error');
};
