'use strict';

/**
 * middleware/resilience.js
 *
 * Cross-cutting production reliability middlewares:
 *  - Correlation ID tracking (links client errors to server logs)
 *  - Bounded request timeout management (prevents stalled sockets)
 */

const crypto = require('crypto');
const logger = require('../utils/logger');

const DEFAULT_API_TIMEOUT_MS = parseInt(process.env.API_TIMEOUT_MS || '25000', 10);

const correlationMiddleware = (req, res, next) => {
  const existing = String(req.headers['x-correlation-id'] || '').trim();
  const cid = existing && existing.length <= 64 ? existing : crypto.randomUUID().slice(0, 12);
  req.correlationId = cid;
  res.setHeader('X-Correlation-ID', cid);
  next();
};

const requestTimeoutMiddleware = (timeoutMs = DEFAULT_API_TIMEOUT_MS) => (req, res, next) => {
  // Allow larger timeout for export downloads or batch imports
  const effectiveTimeout = req.path.includes('/export') || req.path.includes('/import') || req.path.includes('/bulk')
    ? Math.max(timeoutMs, 55000)
    : timeoutMs;

  let timedOut = false;
  const timer = setTimeout(() => {
    if (res.headersSent || res.writableEnded) return;
    timedOut = true;
    logger.error('Request timeout exceeded', {
      correlationId: req.correlationId,
      method: req.method,
      path: req.originalUrl,
      timeoutMs: effectiveTimeout,
      userId: req.user?.id || 'anonymous',
    });
    res.status(504).json({
      success: false,
      message: 'The request took too long to process. Please try again.',
      correlationId: req.correlationId,
    });
  }, effectiveTimeout);

  if (typeof timer.unref === 'function') timer.unref();

  const clear = () => clearTimeout(timer);
  res.on('finish', clear);
  res.on('close', clear);

  // Guard next handlers from trying to send after timeout
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (timedOut || res.headersSent) return res;
    return origJson(body);
  };

  next();
};

module.exports = {
  correlationMiddleware,
  requestTimeoutMiddleware,
};
