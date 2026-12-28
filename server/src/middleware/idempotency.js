'use strict';

/**
 * middleware/idempotency.js
 *
 * Prevents duplicate writes from double-clicks or mobile network retries when the client
 * includes an `Idempotency-Key` header on POST/PUT/PATCH/DELETE requests.
 * Reuses Redis (or bounded in-memory TTL store via utils/cache) for zero-setup operation.
 */

const crypto = require('crypto');
const cache = require('../utils/cache');

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PENDING_TTL_SEC = 30;
const COMPLETED_TTL_SEC = 120;

const hashKey = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex').slice(0, 32);

const idempotencyGuard = async (req, res, next) => {
  if (!WRITE_METHODS.has(req.method)) return next();

  const rawIdemKey = req.headers['idempotency-key'] || req.headers['x-idempotency-key'];
  if (!rawIdemKey || typeof rawIdemKey !== 'string') return next();

  const cleaned = rawIdemKey.trim();
  if (!cleaned || cleaned.length > 128) return next();

  const actor = req.user?.empId || req.user?.id || req.ip || 'anon';
  const cacheKey = `idemp:${actor}:${req.method}:${hashKey(req.originalUrl.split('?')[0])}:${hashKey(cleaned)}`;

  try {
    let isFresh = false;
    const existing = await cache.getOrSet(cacheKey, PENDING_TTL_SEC, async () => {
      isFresh = true;
      return { state: 'PENDING', createdAt: Date.now() };
    });

    if (!isFresh && existing) {
      if (existing.state === 'COMPLETED') {
        res.setHeader('X-Idempotent-Replayed', 'true');
        return res.status(existing.status || 200).json(existing.body);
      }
      if (existing.state === 'PENDING') {
        return res.status(409).json({
          success: false,
          message: 'A request with the same Idempotency-Key is already in progress.',
        });
      }
    }

    // Intercept res.json so successful/4xx responses are cached and 5xx clears lock
    const origJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode || 200;
      if (status >= 200 && status < 500) {
        void cache.del(cacheKey).then(() =>
          cache.getOrSet(cacheKey, COMPLETED_TTL_SEC, async () => ({
            state: 'COMPLETED',
            status,
            body,
          }))
        );
      } else {
        void cache.del(cacheKey);
      }
      return origJson(body);
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        void cache.del(cacheKey);
      }
    });
  } catch {
    // Graceful degradation: never block requests if cache store fails
  }

  return next();
};

module.exports = {
  idempotencyGuard,
};
