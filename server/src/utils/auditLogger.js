'use strict';

/**
 * utils/auditLogger.js
 * Safe non-blocking audit log writer with automatic PII/credential redaction.
 */

const AuditLog = require('../models/AuditLog');
const logger = require('./logger');

const SENSITIVE_KEYS = new Set([
  'password',
  'newpassword',
  'currentpassword',
  'passwordhash',
  'token',
  'jwttoken',
  'otp',
  'resetcode',
  'secret',
  'authorization',
]);

const redactSensitive = (obj, depth = 0) => {
  if (obj === null || obj === undefined) return obj;
  if (depth > 4) return '[TRUNCATED]';
  if (Array.isArray(obj)) return obj.slice(0, 50).map((item) => redactSensitive(item, depth + 1));
  if (typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj.toISOString();

  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(String(k).toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitive(v, depth + 1);
    }
  }
  return out;
};

/**
 * Record an immutable audit trail entry. Never throws or blocks user operations.
 */
const recordAudit = ({
  req = null,
  action,
  resourceType,
  resourceId = '',
  academicYear = '',
  semester = '',
  summary = '',
  changes = null,
} = {}) => {
  if (!action || !resourceType) return;

  const actorEmpId = String(req?.user?.empId || req?.user?.id || 'system').trim();
  const actorName = String(req?.user?.name || '').trim();
  const actorRole = String(req?.user?.role || '').trim();
  const ip = String(req?.headers?.['x-forwarded-for'] || req?.ip || req?.socket?.remoteAddress || '').split(',')[0].trim();
  const correlationId = String(req?.correlationId || req?.headers?.['x-correlation-id'] || '').trim();
  const effAcYear = String(academicYear || req?.academicPeriod?.academicYear?.name || '').trim();
  const effSem = String(semester || req?.academicPeriod?.academicYearSemester?.semesterType || '').trim();

  // Fire-and-forget write so mutations remain responsive
  AuditLog.create({
    actorEmpId,
    actorName,
    actorRole,
    action: String(action).trim(),
    resourceType: String(resourceType).trim(),
    resourceId: String(resourceId || '').trim(),
    academicYear: effAcYear,
    semester: effSem,
    summary: String(summary || '').slice(0, 500),
    changes: changes ? redactSensitive(changes) : null,
    ip,
    correlationId,
  }).catch((err) => {
    logger.warn('Non-fatal audit log write failure', { action, resourceType, error: err.message });
  });
};

module.exports = {
  recordAudit,
  redactSensitive,
};
