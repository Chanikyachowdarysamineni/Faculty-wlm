'use strict';

/**
 * utils/cache.js
 *
 * Serverless-safe read-through cache backed by Redis (when REDIS_URL is set)
 * with a bounded in-memory TTL fallback so semi-static reads remain fast
 * even in local development or single-instance environments.
 */

const logger = require('./logger');
const { getRedisClient, initializeRedis } = require('../middleware/rateLimiters');

const MAX_MEMORY_ENTRIES = 200;
const memoryStore = new Map(); // key -> { value, expiresAt }

const evictExpiredMemory = () => {
  const now = Date.now();
  for (const [k, entry] of memoryStore.entries()) {
    if (!entry || entry.expiresAt <= now) {
      memoryStore.delete(k);
    }
  }
  while (memoryStore.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryStore.keys().next().value;
    if (oldestKey === undefined) break;
    memoryStore.delete(oldestKey);
  }
};

const getActiveRedis = async () => {
  if (!process.env.REDIS_URL) return null;
  let client = getRedisClient();
  if (!client || !client.isOpen) {
    try {
      await initializeRedis();
      client = getRedisClient();
    } catch {
      return null;
    }
  }
  return client && client.isOpen ? client : null;
};

/**
 * Read JSON-serializable data from cache, or compute via fetcherFn and store.
 * @param {string} key Cache key
 * @param {number} ttlSeconds Time to live in seconds (default 300)
 * @param {Function} fetcherFn Async function computing fresh value on cache miss
 */
const getOrSet = async (key, ttlSeconds = 300, fetcherFn) => {
  const fullKey = `fwms:cache:${key}`;
  const ttlMs = Math.max(1, Number(ttlSeconds) || 300) * 1000;

  try {
    const client = await getActiveRedis();
    if (client) {
      const cachedRaw = await client.get(fullKey);
      if (cachedRaw !== null && cachedRaw !== undefined) {
        return JSON.parse(cachedRaw);
      }
      const fresh = await fetcherFn();
      if (fresh !== undefined) {
        await client.setEx(fullKey, Math.max(1, Number(ttlSeconds) || 300), JSON.stringify(fresh)).catch(() => {});
      }
      return fresh;
    }
  } catch (err) {
    logger.warn('Redis cache read/write fallback to memory', { key, error: err.message });
  }

  // Fallback in-memory TTL store
  const mem = memoryStore.get(fullKey);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value;
  }

  const fresh = await fetcherFn();
  if (fresh !== undefined) {
    memoryStore.set(fullKey, { value: fresh, expiresAt: Date.now() + ttlMs });
    if (memoryStore.size > MAX_MEMORY_ENTRIES) evictExpiredMemory();
  }
  return fresh;
};

/**
 * Delete one or more cache keys.
 */
const del = async (...keys) => {
  const flatKeys = keys.flat().filter(Boolean).map((k) => `fwms:cache:${k}`);
  if (flatKeys.length === 0) return;

  for (const k of flatKeys) {
    memoryStore.delete(k);
  }

  try {
    const client = await getActiveRedis();
    if (client) {
      await client.del(flatKeys);
    }
  } catch (err) {
    logger.warn('Redis cache delete warning', { keys: flatKeys, error: err.message });
  }
};

/**
 * Delete all keys matching a prefix (e.g., "sections_config:").
 */
const delPrefix = async (prefix) => {
  const fullPrefix = `fwms:cache:${prefix}`;
  for (const k of Array.from(memoryStore.keys())) {
    if (k.startsWith(fullPrefix)) {
      memoryStore.delete(k);
    }
  }

  try {
    const client = await getActiveRedis();
    if (client) {
      const matched = [];
      for await (const key of client.scanIterator({ MATCH: `${fullPrefix}*`, COUNT: 100 })) {
        matched.push(key);
      }
      if (matched.length > 0) {
        await client.del(matched);
      }
    }
  } catch (err) {
    logger.warn('Redis cache prefix delete warning', { prefix, error: err.message });
  }
};

module.exports = {
  getOrSet,
  del,
  delPrefix,
};
