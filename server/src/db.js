/**
 * db.js — MongoDB connection via Mongoose
 */

'use strict';

const dns = require('dns');
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

const path = require('path');
const fs = require('fs');

// Try loading server/.env, then fallback to root .env if present
const serverEnvPath = path.join(__dirname, '..', '.env');
const rootEnvPath = path.join(__dirname, '..', '..', '.env');

if (fs.existsSync(serverEnvPath)) {
  require('dotenv').config({ path: serverEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  require('dotenv').config({ path: rootEnvPath });
}
require('dotenv').config();

// Auto-default NODE_ENV to 'production' if not explicitly set (e.g. in PM2/Docker) and not in tests
if (!process.env.NODE_ENV || process.env.NODE_ENV === 'undefined') {
  const isTest = process.argv.some(arg => arg.includes('jest') || arg.includes('mocha'));
  process.env.NODE_ENV = isTest ? 'test' : 'production';
}

const mongoose = require('mongoose');

const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.VERCEL_ENV ||
  process.env.NOW_REGION ||
  process.env.AWS_LAMBDA_FUNCTION_NAME
);

const buildMongoOptions = () => {
  const maxPool = parseInt(process.env.DB_MAX_POOL, 10) || (isServerless ? 5 : 20);
  const minPool = parseInt(process.env.DB_MIN_POOL, 10) || (isServerless ? 0 : 1);

  return {
    // Bounded selection/connect timeouts so unreachable DB fails cleanly with 503 or retries fast
    serverSelectionTimeoutMS: parseInt(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS, 10) || (isServerless ? 8000 : 12000),
    connectTimeoutMS: parseInt(process.env.MONGO_CONNECT_TIMEOUT_MS, 10) || (isServerless ? 10000 : 15000),
    socketTimeoutMS: parseInt(process.env.MONGO_SOCKET_TIMEOUT_MS, 10) || (isServerless ? 25000 : 45000),
    heartbeatFrequencyMS: parseInt(process.env.MONGO_HEARTBEAT_MS, 10) || 15000,
    maxPoolSize: maxPool,
    minPoolSize: minPool,
    family: 4, // Force IPv4 to avoid IPv6 connection timeout issues on Linux/Docker
    autoSelectFamily: false, // Disable Node 20+ Happy Eyeballs dual-stack stalling during TLS secureConnect
    retryWrites: true,
    retryReads: true,
  };
};

let dnsFallbackApplied = false;
const applyDnsFallbackIfNeeded = (errMessage = '') => {
  if (dnsFallbackApplied) return false;
  if (!/EAI_AGAIN|ETIMEOUT|ESERVFAIL|EREFUSED|querySrv|queryTxt/i.test(String(errMessage || ''))) {
    return false;
  }
  const customServers = String(process.env.MONGO_DNS_SERVERS || '8.8.8.8,1.1.1.1,8.8.4.4')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (customServers.length > 0 && typeof dns.setServers === 'function') {
    try {
      dns.setServers(customServers);
      dnsFallbackApplied = true;
      console.warn(`⚠️   [MongoDB] DNS lookup issue detected; switched Node DNS resolvers to: ${customServers.join(', ')}`);
      return true;
    } catch {}
  }
  return false;
};

let listenersAttached = false;

const attachConnectionListeners = () => {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    console.log(`✅  [MongoDB] Connected to database: ${mongoose.connection.host}`);
  });

  mongoose.connection.on('error', (err) => {
    console.error('❌  [MongoDB] Connection error:', err?.message || err);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('⚠️   [MongoDB] Disconnected — Mongoose will auto-reconnect');
  });

  mongoose.connection.on('reconnected', () => {
    console.log('✅  [MongoDB] Successfully reconnected to database');
  });

  mongoose.connection.on('close', () => {
    console.log('ℹ️   [MongoDB] Connection closed');
  });
};

let connectPromise = null;

/**
 * Connect to MongoDB with automatic retry and exponential backoff.
 * @param {number} maxRetries Maximum connection attempts before throwing (default 5 locally, 2 in serverless)
 * @param {number} retryDelayMs Base delay between retries in ms (default 3000 locally, 500 in serverless)
 */
const connect = async (
  maxRetries = isServerless ? 1 : 5,
  retryDelayMs = isServerless ? 500 : 3000
) => {
  const MONGO_URI = process.env.MONGO_URI;

  if (!MONGO_URI && process.env.NODE_ENV !== 'test') {
    console.error('❌  MONGO_URI is not defined in environment variables');
    if (isServerless) {
      throw new Error('MONGO_URI is not defined in environment variables');
    }
    process.exit(1);
  }

  // If already connected, return existing connection
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // Deduplicate concurrent connection attempts during cold start
  if (connectPromise) {
    return connectPromise;
  }

  attachConnectionListeners();

  const options = buildMongoOptions();
  const fallbackUri = String(process.env.MONGO_URI_FALLBACK || '').trim();
  connectPromise = (async () => {
    let attempt = 0;

    while (attempt < maxRetries) {
      attempt++;
      const targetUri = (attempt >= 2 && fallbackUri && attempt % 2 === 0) ? fallbackUri : MONGO_URI;
      try {
        if (attempt > 1) {
          console.log(`🔄  [MongoDB] Connecting to database (attempt ${attempt}/${maxRetries})...`);
        }
        await mongoose.connect(targetUri, options);
        return mongoose.connection;
      } catch (err) {
        const isLastAttempt = attempt >= maxRetries;
        console.error(`⚠️   [MongoDB] Connection attempt ${attempt}/${maxRetries} failed: ${err.message}`);
        applyDnsFallbackIfNeeded(err.message);

        if (isLastAttempt) {
          console.error(`❌  [MongoDB] Could not establish connection after ${maxRetries} attempts.`);
          throw err;
        }

        const backoff = retryDelayMs * Math.pow(1.5, attempt - 1);
        const jitter = Math.floor(Math.random() * 1000);
        const delay = Math.round(backoff + jitter);
        console.log(`⏳  [MongoDB] Retrying in ${(delay / 1000).toFixed(1)}s...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  })().finally(() => {
    connectPromise = null;
  });

  return connectPromise;
};

module.exports = { connect, mongoose, buildMongoOptions };

