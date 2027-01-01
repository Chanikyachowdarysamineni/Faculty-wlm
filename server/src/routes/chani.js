'use strict';

/**
 * routes/chani.js
 *
 * Zero-trust, strictly read-only, administrator-authenticated API endpoints for CHANI.
 *
 * Hardened Security & Privacy Controls:
 * - requireAuth + requireChaniAccess (chani:read, active session, non-locked account, RBAC) on EVERY endpoint.
 * - Emergency backend kill switch (CHANI_ENABLED=false) enforced across all agent endpoints.
 * - Cache-Control: no-store + Pragma: no-cache + Vary headers prevent proxy/browser caching.
 * - Tight JSON payload limits (16kb), Content-Type validation, per-admin rate limiting,
 *   analytics throttling, and per-admin concurrency bounds.
 * - Enforces admin department/program scope and restricted-PII authorization on all queries.
 * - Operational security audit logging without chat prompts, answers, credentials, or faculty PII.
 */

const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
const { body, param, query, validationResult } = require('express-validator');
const { requireAuth, requireChaniAccess } = require('../middleware/auth');
const { sendSuccess, sendError, sendValidationError } = require('../utils/response');
const logger = require('../utils/logger');
const { recordAudit } = require('../utils/auditLogger');
const { getChaniConfig } = require('../config/chaniConfig');
const chaniTools = require('../services/chaniTools');
const { runChaniAgentQuery } = require('../services/chaniAiProvider');

const router = express.Router();

// Security response headers on ALL CHANI routes (no caching of academic/faculty data)
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Vary', 'Authorization, Cookie');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// Tight body size limit for CHANI queries (enforced even when global app parser ran first)
router.use((req, res, next) => {
  const len = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(len) && len > 16384) {
    return sendError(res, 'Request payload exceeds maximum allowed size for CHANI.', 413);
  }
  if (req.body && typeof req.body === 'object') {
    try {
      if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > 16384) {
        return sendError(res, 'Request payload exceeds maximum allowed size for CHANI.', 413);
      }
    } catch {}
  }
  return next();
});
router.use(express.json({ limit: '16kb' }));

const safeIpKey = (req) =>
  ipKeyGenerator(String(req?.ip || req?.socket?.remoteAddress || '0.0.0.0'));

const chaniLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: () => getChaniConfig().rateLimitPerMin,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.DISABLE_RATE_LIMIT === 'true' || process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `${req.user?.id || 'anon'}:${safeIpKey(req)}`,
  message: { success: false, message: 'Too many CHANI requests. Please wait a moment and try again.' },
});

const chaniAnalyticsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: () => getChaniConfig().analyticsRateLimitPerMin,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.DISABLE_RATE_LIMIT === 'true' || process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `analytics:${req.user?.id || 'anon'}:${safeIpKey(req)}`,
  message: { success: false, message: 'Analytical query rate limit reached. Please wait briefly before retrying.' },
});

const activeRequestsByAdmin = new Map();

const concurrencyGuard = (req, res, next) => {
  const adminKey = String(req.user?.id || 'anon');
  const maxConcurrent = getChaniConfig().concurrencyLimit;
  const active = activeRequestsByAdmin.get(adminKey) || 0;
  if (active >= maxConcurrent) {
    res.setHeader('Retry-After', '2');
    return sendError(res, 'Too many concurrent CHANI requests in progress. Please wait.', 429);
  }
  activeRequestsByAdmin.set(adminKey, active + 1);
  let cleaned = false;
  const release = () => {
    if (cleaned) return;
    cleaned = true;
    const cur = activeRequestsByAdmin.get(adminKey) || 1;
    if (cur <= 1) activeRequestsByAdmin.delete(adminKey);
    else activeRequestsByAdmin.set(adminKey, cur - 1);
  };
  res.on('finish', release);
  res.on('close', release);
  return next();
};

const requireChaniEnabled = (req, res, next) => {
  if (!getChaniConfig().enabled) {
    recordAudit({
      req,
      action: 'CHANI_DISABLED_ACCESS_BLOCKED',
      resourceType: 'ChaniAgent',
      resourceId: req.originalUrl || req.path,
      summary: `Blocked CHANI call while CHANI_ENABLED=false`,
    });
    return sendError(res, 'CHANI assistant is currently disabled by administrator configuration.', 503);
  }
  return next();
};

const requireJsonContentType = (req, res, next) => {
  if (!req.is('application/json')) {
    return sendError(res, 'Content-Type application/json is required.', 415);
  }
  return next();
};

const buildAdminScope = (req) => {
  const cfg = getChaniConfig();
  const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  return {
    departments: req.user?.dataScope?.departments || [],
    programs: req.user?.dataScope?.programs || [],
    includeRestrictedPii: cfg.allowRestrictedPii && (req.user?.isBootstrapAdmin || perms.includes('chani:pii') || perms.includes('*')),
  };
};

const resolveRequestPeriod = (req) => ({
  academicYearId: req.body?.academicYearId || req.query?.academicYearId || req.headers['x-academic-year-id'] || '',
  academicYear: req.body?.academicYear || req.query?.academicYear || req.headers['x-academic-year'] || '',
  semester: req.body?.semester || req.query?.semester || req.headers['x-semester'] || '',
  scope: buildAdminScope(req),
});

/**
 * GET /deva/chani/status
 * Read-only health & non-secret configuration metadata (never exposes AI API keys or DB URIs).
 */
router.get('/status', requireAuth, requireChaniAccess, async (req, res, next) => {
  try {
    const cfg = getChaniConfig();
    let period = null;
    if (cfg.enabled) {
      try {
        period = await chaniTools.resolveValidatedPeriod(resolveRequestPeriod(req));
      } catch {
        period = null;
      }
    }

    return sendSuccess(res, {
      enabled: cfg.enabled,
      agentName: cfg.agentName,
      subtitle: cfg.subtitle,
      provider: cfg.isExternalAiActive ? cfg.provider : 'deterministic-nlu',
      historyTtlHours: cfg.historyTtlHours,
      readOnlyDbMode: cfg.readOnlyDbMode,
      activePeriod: period ? {
        academicYearId: period.academicYearId,
        academicYear: period.academicYear,
        semester: period.semester,
        label: period.label,
      } : null,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /deva/chani/query
 * Execute a read-only natural-language query or analytical request.
 */
router.post(
  '/query',
  requireChaniEnabled,
  requireAuth,
  requireChaniAccess,
  requireJsonContentType,
  chaniLimiter,
  chaniAnalyticsLimiter,
  concurrencyGuard,
  [
    body('query')
      .isString()
      .withMessage('Query must be text.')
      .trim()
      .isLength({ min: 1, max: 600 })
      .withMessage('Query must be between 1 and 600 characters.'),
    body('academicYear').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 40 }),
    body('academicYearId').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 64 }),
    body('semester').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 16 }),
    body('context').optional().isObject(),
    body('context.lastFacultyEmpId').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 40 }),
    body('context.lastCourseQuery').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 100 }),
    body('context.lastProgram').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 50 }),
    body('context.lastStudentYear').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 30 }),
    body('context.lastSection').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 30 }),
    body('context.lastCourseType').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 30 }),
    body('context.lastFacultyListEmpIds').optional({ nullable: true }).isArray({ max: 150 }),
  ],
  async (req, res, next) => {
    const requestId = req.headers['x-correlation-id'] || crypto.randomUUID().slice(0, 12);
    const startMs = Date.now();
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.on('close', onClose);

    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return sendValidationError(res, errors.array());
      }

      const { query: rawQuery, context = {} } = req.body;
      const scope = buildAdminScope(req);
      const globalPeriod = resolveRequestPeriod(req);

      const result = await runChaniAgentQuery({
        query: rawQuery,
        context: {
          lastFacultyEmpId: context?.lastFacultyEmpId || '',
          lastFacultyName: context?.lastFacultyName || '',
          lastCourseQuery: context?.lastCourseQuery || '',
          lastProgram: context?.lastProgram || '',
          lastStudentYear: context?.lastStudentYear || '',
          lastSection: context?.lastSection || '',
          lastCourseType: context?.lastCourseType || '',
          lastFacultyListEmpIds: Array.isArray(context?.lastFacultyListEmpIds) ? context.lastFacultyListEmpIds.slice(0, 150).map(String) : null,
        },
        globalPeriod,
        scope,
        signal: abortController.signal,
      });

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      const isSecurityRefusal = result.intent === 'SECURITY_REFUSAL';
      const durationMs = Date.now() - startMs;

      // Operational metadata ONLY — NEVER logs user prompt, AI answer, tokens, or faculty PII
      logger.info('CHANI query executed', {
        requestId,
        userId: req.user?.id,
        intent: result.intent,
        status: isSecurityRefusal ? 'blocked' : 'success',
        providerUsed: result.providerUsed,
        durationMs,
        academicYear: result.period?.academicYear || '',
        semester: result.period?.semester || '',
        widgetCount: Array.isArray(result.widgets) ? result.widgets.length : 0,
      });

      if (isSecurityRefusal) {
        recordAudit({
          req,
          action: 'CHANI_SECURITY_REFUSAL',
          resourceType: 'ChaniAgent',
          resourceId: requestId,
          summary: `Blocked unsafe CHANI prompt intent for ${req.user?.id}`,
        });
      }

      return sendSuccess(res, {
        agent: 'CHANI',
        requestId,
        intent: result.intent,
        answer: result.answer,
        widgets: result.widgets,
        nextContext: result.nextContext,
        providerUsed: result.providerUsed,
        aiEnhanced: Boolean(result.aiEnhanced),
        period: result.period ? {
          academicYearId: result.period.academicYearId,
          academicYear: result.period.academicYear,
          semester: result.period.semester,
          label: result.period.label,
        } : null,
        retrievedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      logger.warn('CHANI query failed', {
        requestId,
        userId: req.user?.id,
        status: err?.status || 500,
        code: err?.code || 'CHANI_ERROR',
        durationMs: Date.now() - startMs,
      });
      if (err?.status && err.status >= 400 && err.status < 500) {
        return sendError(res, err.message || 'Invalid request.', err.status);
      }
      if (err?.status === 503) {
        return sendError(res, err.message || 'CHANI service unavailable.', 503);
      }
      return next(err);
    } finally {
      req.off('close', onClose);
    }
  }
);

/**
 * GET /deva/chani/faculty/:empId/bundle
 * Retrieve complete authorized profile + workload + allocations + preferences + timetable.
 */
router.get(
  '/faculty/:empId/bundle',
  requireChaniEnabled,
  requireAuth,
  requireChaniAccess,
  chaniLimiter,
  concurrencyGuard,
  [
    param('empId').trim().isLength({ min: 1, max: 40 }).withMessage('Valid Employee ID required.'),
    query('academicYear').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 40 }),
    query('semester').optional({ nullable: true, checkFalsy: true }).isString().trim().isLength({ max: 16 }),
  ],
  async (req, res, next) => {
    const requestId = req.headers['x-correlation-id'] || crypto.randomUUID().slice(0, 12);
    const startMs = Date.now();
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return sendValidationError(res, errors.array());
      }

      const period = await chaniTools.resolveValidatedPeriod(resolveRequestPeriod(req));
      const bundle = await chaniTools.getFacultyFullBundle({ empId: req.params.empId }, period);

      logger.info('CHANI bundle retrieved', {
        requestId,
        userId: req.user?.id,
        status: 'success',
        durationMs: Date.now() - startMs,
        academicYear: period.academicYear,
        semester: period.semester,
      });

      return sendSuccess(res, {
        agent: 'CHANI',
        requestId,
        intent: 'FACULTY_BUNDLE',
        answer: `Retrieved complete details for **${bundle.profile.name} (${bundle.profile.empId})** — ${bundle.profile.designation}, ${bundle.profile.department}.\nWorkload: **${bundle.workload.assignedHours}h / ${bundle.workload.targetCapacity}h** (${bundle.workload.utilizationPercent}% · **${bundle.workload.status}**, ${bundle.workload.remainingHours}h remaining).`,
        widgets: [{ type: 'faculty_bundle', bundle }],
        nextContext: { lastFacultyEmpId: bundle.profile.empId, lastFacultyName: bundle.profile.name },
        period: {
          academicYearId: period.academicYearId,
          academicYear: period.academicYear,
          semester: period.semester,
          label: period.label,
        },
        retrievedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err?.status && err.status >= 400 && err.status < 500) {
        return sendError(res, err.message || 'Faculty bundle lookup failed.', err.status);
      }
      return next(err);
    }
  }
);

/**
 * Explicitly reject any non-read-only HTTP methods on /deva/chani/*
 */
router.all('*', (_req, res) => {
  return sendError(res, 'CHANI is strictly read-only. Requested operation is not permitted.', 405);
});

module.exports = router;
