'use strict';

/**
 * utils/circuitBreaker.js
 * Lightweight 3-state circuit breaker (CLOSED -> OPEN -> HALF_OPEN)
 * for protecting downstream dependencies and degrading gracefully.
 */

class CircuitBreaker {
  constructor(name = 'default', options = {}) {
    this.name = name;
    this.failureThreshold = options.failureThreshold || 5;
    this.resetTimeoutMs = options.resetTimeoutMs || 30000;
    this.state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
    this.failureCount = 0;
    this.nextAttemptAt = 0;
  }

  async execute(fn, fallbackFn = null) {
    const now = Date.now();
    if (this.state === 'OPEN') {
      if (now < this.nextAttemptAt) {
        if (typeof fallbackFn === 'function') return fallbackFn();
        const err = new Error(`Circuit breaker "${this.name}" is OPEN.`);
        err.code = 'ECIRCUITOPEN';
        throw err;
      }
      this.state = 'HALF_OPEN';
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      if (typeof fallbackFn === 'function') return fallbackFn(err);
      throw err;
    }
  }

  onSuccess() {
    this.failureCount = 0;
    this.state = 'CLOSED';
  }

  onFailure() {
    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold || this.state === 'HALF_OPEN') {
      this.state = 'OPEN';
      this.nextAttemptAt = Date.now() + this.resetTimeoutMs;
    }
  }

  getStatus() {
    return {
      name: this.name,
      state: this.state,
      failureCount: this.failureCount,
      retryAfterMs: this.state === 'OPEN' ? Math.max(0, this.nextAttemptAt - Date.now()) : 0,
    };
  }
}

module.exports = { CircuitBreaker };
