/**
 * middleware/auth.js — JWT authentication, cookie session support, CSRF & RBAC guards
 */

'use strict';

const crypto = require('crypto');
const { verifyToken } = require('../utils/jwt');
const User = require('../models/User');
const TokenBlacklist = require('../models/TokenBlacklist');
const { parseCookies } = require('../utils/securityUtils');
const { recordAudit } = require('../utils/auditLogger');

const AUTH_COOKIE_NAME = 'fwms_auth';
const CSRF_COOKIE_NAME = 'fwms_csrf';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Extract JWT from Authorization Bearer header first, with HttpOnly cookie fallback.
 */
const extractTokenFromRequest = (req) => {
  const header = req.headers?.authorization || '';
  if (header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer && bearer !== 'null' && bearer !== 'undefined') {
      return { token: bearer, source: 'bearer' };
    }
  }
  const cookies = parseCookies(req.headers?.cookie || '');
  if (cookies[AUTH_COOKIE_NAME]) {
    return { token: cookies[AUTH_COOKIE_NAME], source: 'cookie' };
  }
  return { token: null, source: null };
};

/**
 * Require a valid Bearer or HttpOnly cookie JWT.
 * Attaches `req.user` and `req.token` on success.
 */
const requireAuth = async (req, res, next) => {
  const { token, source } = extractTokenFromRequest(req);

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication token required.' });
  }

  try {
    req.user = verifyToken(token);
    req.token = token;
    req.authSource = source;

    // Check if the token is blacklisted (revoked via logout / security change)
    const blacklisted = await TokenBlacklist.findOne({ token }).lean();
    if (blacklisted) {
      return res.status(401).json({ success: false, message: 'Session expired (logged out).' });
    }

    const Faculty = require('../models/Faculty');
    const [user, facultyDoc] = await Promise.all([
      User.findOne({ empId: req.user.id })
        .select('role canAccessAdmin tokenVersion relievingDate isDeleted lockUntil permissions chaniEnabled allowedDepartments allowedPrograms')
        .lean(),
      Faculty.findOne({ empId: req.user.id }).select('relievingDate isDeleted').lean()
    ]);
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found.' });
    }

    if (user.isDeleted || facultyDoc?.isDeleted) {
      return res.status(403).json({ success: false, message: 'Account deactivated.' });
    }

    if (user.lockUntil && new Date(user.lockUntil) > new Date()) {
      return res.status(403).json({ success: false, message: 'Account temporarily locked. Please contact administrator.' });
    }

    const relDateVal = user.relievingDate || facultyDoc?.relievingDate;
    if (relDateVal) {
      const relievingDate = new Date(relDateVal);
      relievingDate.setHours(23, 59, 59, 999);
      if (new Date() > relievingDate) {
        return res.status(403).json({ success: false, message: 'Account deactivated: relieving date has passed.' });
      }
    }

    const tokenVer = req.user.tokenVersion || 0;
    if (tokenVer < (user.tokenVersion || 0)) {
      return res.status(401).json({ success: false, message: 'Session expired due to security update.' });
    }

    // Dynamic role, RBAC permissions & academic data scope synchronization from trusted DB & bootstrap config
    const { isBootstrapAdmin } = require('../config/adminConfig');
    const isBootstrap = isBootstrapAdmin(req.user.id);
    req.user.role = isBootstrap ? 'admin' : (user.role || req.user.role || 'faculty');
    req.user.canAccessAdmin = isBootstrap || Boolean(user.canAccessAdmin || String(user.role).toLowerCase() === 'admin');
    req.user.isBootstrapAdmin = isBootstrap;
    req.user.permissions = Array.isArray(user.permissions) ? user.permissions.map(String) : [];
    req.user.chaniEnabled = user.chaniEnabled !== false;
    req.user.dataScope = {
      departments: Array.isArray(user.allowedDepartments) ? user.allowedDepartments.filter(Boolean).map(String) : [],
      programs: Array.isArray(user.allowedPrograms) ? user.allowedPrograms.filter(Boolean).map(String) : [],
    };

    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token.' });
  }
};

/**
 * Defense-in-depth CSRF + Origin guard for state-changing requests:
 * - Blocks mutating requests carrying a rogue cross-site Origin header.
 * - When authenticated purely via cookie (no Bearer token), requires double-submit X-CSRF-Token.
 */
const createCsrfAndOriginGuard = (allowedOrigins = [], isPrivateLanOrigin = () => false) => (req, res, next) => {
  if (!MUTATING_METHODS.has(req.method)) return next();

  const origin = req.headers?.origin;
  if (origin) {
    const isAllowed =
      allowedOrigins.includes(origin) ||
      isPrivateLanOrigin(origin);
    if (!isAllowed) {
      return res.status(403).json({ success: false, message: 'Cross-origin request rejected.' });
    }
  }

  const hasBearer = String(req.headers?.authorization || '').startsWith('Bearer ');
  if (!hasBearer) {
    const cookies = parseCookies(req.headers?.cookie || '');
    if (cookies[AUTH_COOKIE_NAME]) {
      const csrfCookie = String(cookies[CSRF_COOKIE_NAME] || '');
      const csrfHeader = String(req.headers?.['x-csrf-token'] || '');
      const bufA = Buffer.from(csrfCookie, 'utf8');
      const bufB = Buffer.from(csrfHeader, 'utf8');
      if (!csrfCookie || bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
        return res.status(403).json({ success: false, message: 'Invalid or missing CSRF token.' });
      }
    }
  }

  next();
};

/**
 * Validate that the user exists.
 */
const validateActiveSession = async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ success: false, message: 'User not authenticated.' });
    }

    const user = await User.findOne({ empId: req.user.id }).select('empId').lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    next();
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Session validation error.' });
  }
};

/**
 * Require the authenticated user to have the 'admin' role OR canAccessAdmin flag.
 * Must be used after requireAuth.
 */
const requireAdmin = (req, res, next) => {
  const { role, canAccessAdmin } = req.user || {};
  const normalizedRole = String(role || '').toLowerCase();
  if (normalizedRole === 'admin' || canAccessAdmin === true) {
    return next();
  }
  recordAudit({
    req,
    action: 'ACCESS_DENIED_ADMIN',
    resourceType: 'Authorization',
    resourceId: req.originalUrl || req.path,
    summary: `Non-admin ${req.user?.id || 'unknown'} blocked from admin endpoint`,
  });
  return res.status(403).json({ success: false, message: 'Admin access required.' });
};

/**
 * Require the authenticated user to be either an admin OR the same faculty member referenced by `req.params.empId`.
 */
const requireSelfOrAdmin = (req, res, next) => {
  const { role, id, canAccessAdmin } = req.user || {};
  const normalizedRole = String(role || '').toLowerCase();
  if (normalizedRole === 'admin' || canAccessAdmin === true || String(id || '').trim() === String(req.params.empId || '').trim()) {
    return next();
  }
  recordAudit({
    req,
    action: 'ACCESS_DENIED_IDOR',
    resourceType: 'Authorization',
    resourceId: String(req.params.empId || req.originalUrl || ''),
    summary: `IDOR blocked: ${id || 'unknown'} attempted access to ${req.params.empId}`,
  });
  return res.status(403).json({ success: false, message: 'Access denied.' });
};

/**
 * Enforce strict zero-trust CHANI access (`chani:read`) for verified administrators only.
 * Blocks non-admins, deactivated CHANI accounts (`chaniEnabled === false`), and admins
 * with explicit `-chani:read` revocation or restrictive permission sets omitting `chani:read`.
 */
const requireChaniAccess = (req, res, next) => {
  const user = req.user || {};
  const normalizedRole = String(user.role || '').toLowerCase();
  const isAdmin = normalizedRole === 'admin' || user.canAccessAdmin === true;

  if (!isAdmin) {
    recordAudit({
      req,
      action: 'CHANI_ACCESS_DENIED',
      resourceType: 'ChaniAgent',
      resourceId: req.originalUrl || req.path,
      summary: `Non-admin ${user.id || 'unknown'} denied access to CHANI`,
    });
    return res.status(403).json({ success: false, message: 'CHANI access requires administrator authorization.' });
  }

  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  const explicitlyDenied = perms.includes('-chani:read') || user.chaniEnabled === false;
  // If an explicit RBAC allowlist is populated on the account, require 'chani:read' or '*' unless bootstrap admin
  const hasExplicitAllowlist = perms.some(p => !p.startsWith('-'));
  const missingAllowlistPerm = !user.isBootstrapAdmin && hasExplicitAllowlist && !perms.includes('chani:read') && !perms.includes('*');

  if (explicitlyDenied || missingAllowlistPerm) {
    recordAudit({
      req,
      action: 'CHANI_PERMISSION_DENIED',
      resourceType: 'ChaniAgent',
      resourceId: req.originalUrl || req.path,
      summary: `Admin ${user.id || 'unknown'} lacks chani:read permission`,
    });
    return res.status(403).json({ success: false, message: 'CHANI access permission (chani:read) is not granted for this account.' });
  }

  req.chaniPermission = 'chani:read';
  return next();
};

module.exports = {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  extractTokenFromRequest,
  createCsrfAndOriginGuard,
  requireAuth,
  validateActiveSession,
  requireAdmin,
  requireSelfOrAdmin,
  requireChaniAccess,
};
