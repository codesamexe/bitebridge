'use strict';

/**
 * Simple sliding-window in-memory rate limiter per IP + bucket key.
 * Protects auth endpoints and API routes from brute-force and abuse.
 */
function createRateLimiter({ windowMs = 60 * 1000, max = 60 } = {}) {
  const hits = new Map();

  // Periodic cleanup to avoid unbounded memory growth
  const cleaner = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }, Math.max(30000, windowMs));
  cleaner.unref();

  return function checkRateLimit(req, res, bucket = 'api') {
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const cutoff = now - windowMs;

    const list = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((list[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      const err = new Error('Too many requests. Please wait before trying again.');
      err.status = 429;
      throw err;
    }

    list.push(now);
    hits.set(key, list);
  };
}

module.exports = { createRateLimiter };
