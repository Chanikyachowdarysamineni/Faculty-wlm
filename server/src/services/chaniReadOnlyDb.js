'use strict';

/**
 * services/chaniReadOnlyDb.js
 *
 * Enforces read-only database isolation and bounded query execution timeouts for CHANI:
 * 1) When CHANI_READONLY_MONGO_URI is configured, creates a dedicated Mongoose connection
 *    with TLS enabled (for remote URIs), readPreference='secondaryPreferred', and blocks
 *    any write operation at both connection model wrappers and the MongoDB user privilege layer.
 * 2) When CHANI_READONLY_MONGO_URI is omitted (single-URI deployments / isolated tests),
 *    falls back to the restricted service layer while still enforcing query maxTimeMS limits
 *    and blocking non-read model methods on CHANI-wrapped models.
 */

const mongoose = require('mongoose');
const { getChaniConfig } = require('../config/chaniConfig');

let roConnection = null;
let roConnectPromise = null;
const roModelsCache = new Map();

const WRITE_METHOD_NAMES = [
  'create',
  'insertMany',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'findByIdAndUpdate',
  'findByIdAndDelete',
  'bulkWrite',
  'aggregate',
];

const ensureReadOnlyConnection = () => {
  const { readOnlyMongoUri, queryTimeoutMs } = getChaniConfig();
  if (!readOnlyMongoUri) return null;
  if (roConnection && roConnection.readyState === 1) return roConnection;
  if (roConnection && roConnection.readyState === 2) return roConnection;

  const isLocalUri = /^mongodb:\/\/(localhost|127\.0\.0\.1)/i.test(readOnlyMongoUri);
  roConnection = mongoose.createConnection(readOnlyMongoUri, {
    maxPoolSize: 5,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: Math.max(queryTimeoutMs + 2000, 10000),
    connectTimeoutMS: 10000,
    readPreference: 'secondaryPreferred',
    retryWrites: false,
    ...(isLocalUri ? {} : { tls: true }),
    family: 4,
  });

  roConnection.on('error', () => {
    // Keep failure diagnostics private; never log credentials or connection strings
  });

  if (!roConnectPromise) {
    roConnectPromise = roConnection.asPromise().catch(() => null);
  }
  return roConnection;
};

/**
 * Bind a schema onto the dedicated read-only connection when active, or wrap the primary model
 * so all write/DDL methods throw immediately if ever invoked by CHANI code.
 */
const wrapReadOnlyModel = (primaryModel) => {
  if (!primaryModel) return primaryModel;
  const conn = ensureReadOnlyConnection();
  const modelName = primaryModel.modelName;

  if (conn && conn.readyState === 1 && primaryModel.schema) {
    if (!roModelsCache.has(modelName)) {
      const boundModel = conn.models[modelName] || conn.model(modelName, primaryModel.schema);
      roModelsCache.set(modelName, createSafeReadProxy(boundModel));
    }
    return roModelsCache.get(modelName);
  }

  return createSafeReadProxy(primaryModel);
};

const createSafeReadProxy = (targetModel) => {
  return new Proxy(targetModel, {
    get(target, prop, receiver) {
      if (WRITE_METHOD_NAMES.includes(String(prop))) {
        return () => {
          throw Object.assign(
            new Error(`Security policy violation: "${String(prop)}" is prohibited on CHANI read-only models.`),
            { status: 403, code: 'CHANI_READONLY_DB_BLOCK' }
          );
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
};

/**
 * Apply Mongoose maxTimeMS timeout safely (supports both real Mongoose Query instances
 * and unit-test mock queries that may not implement maxTimeMS).
 */
const withQueryTimeout = (queryObj, overrideMs = null) => {
  if (!queryObj) return queryObj;
  const ms = Number(overrideMs || getChaniConfig().queryTimeoutMs || 5000);
  if (typeof queryObj.maxTimeMS === 'function') {
    return queryObj.maxTimeMS(ms);
  }
  return queryObj;
};

const closeReadOnlyConnection = async () => {
  if (roConnection) {
    try {
      await roConnection.close();
    } catch {}
    roConnection = null;
    roConnectPromise = null;
    roModelsCache.clear();
  }
};

module.exports = {
  ensureReadOnlyConnection,
  wrapReadOnlyModel,
  withQueryTimeout,
  closeReadOnlyConnection,
};
