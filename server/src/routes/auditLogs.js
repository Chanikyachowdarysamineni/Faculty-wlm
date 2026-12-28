'use strict';

/**
 * routes/auditLogs.js
 * Read-only Admin endpoint for inspecting change audit logs.
 */

const express = require('express');
const AuditLog = require('../models/AuditLog');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { parsePagination } = require('../utils/pagination');
const { sendPaginated } = require('../utils/response');

const router = express.Router();

// GET /api/audit-logs (Admin only, read-only)
router.get('/', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    if (req.query.action) filter.action = String(req.query.action).trim();
    if (req.query.resourceType) filter.resourceType = String(req.query.resourceType).trim();
    if (req.query.actorEmpId) filter.actorEmpId = String(req.query.actorEmpId).trim();
    if (req.query.academicYear) filter.academicYear = String(req.query.academicYear).trim();
    if (req.query.semester) filter.semester = String(req.query.semester).trim().toUpperCase();

    const [total, docs] = await Promise.all([
      AuditLog.countDocuments(filter),
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    sendPaginated(res, docs, { total, page, limit }, 200);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
