'use strict';

/**
 * routes/snapshots.js
 * Read-only backup export & immutable historical snapshot endpoints (Admin only).
 * Never mutates or deletes live faculty, course, capacity, or workload records.
 */

const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const HistoricalSnapshot = require('../models/HistoricalSnapshot');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const Faculty = require('../models/Faculty');
const Course = require('../models/Course');
const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const FacultyCapacity = require('../models/FacultyCapacity');
const Submission = require('../models/Submission');
const Designation = require('../models/Designation');
const Setting = require('../models/Setting');
const SystemConfig = require('../models/SystemConfig');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { sendSuccess, sendCreated, sendError, sendNotFound } = require('../utils/response');
const { recordAudit } = require('../utils/auditLogger');
const { encryptBackupPayload } = require('../utils/securityUtils');

const router = express.Router();

const computeChecksum = (payload) =>
  crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

// GET /api/snapshots/backup/download — read-only full or period-scoped JSON backup
router.get('/backup/download', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const academicYear = req.query.academicYear && req.query.academicYear !== 'All'
      ? String(req.query.academicYear).trim()
      : null;
    const semester = req.query.semester && req.query.semester !== 'All'
      ? String(req.query.semester).trim().toUpperCase()
      : null;

    const periodFilter = {};
    if (academicYear) periodFilter.academicYear = academicYear;
    if (semester) periodFilter.semester = semester;

    const [
      academicYears,
      semesters,
      faculty,
      courses,
      workloads,
      allocations,
      capacities,
      submissions,
      designations,
      settings,
      systemConfig,
    ] = await Promise.all([
      AcademicYear.find(academicYear ? { name: academicYear } : {}).lean(),
      AcademicYearSemester.find(semester ? { semesterType: semester } : {}).lean(),
      Faculty.find().lean(),
      Course.find(periodFilter).lean(),
      Workload.find(periodFilter).lean(),
      CourseAllocation.find(periodFilter).lean(),
      FacultyCapacity.find(periodFilter).lean(),
      Submission.find(periodFilter).lean(),
      Designation.find().lean(),
      Setting.find().lean(),
      SystemConfig.find().lean(),
    ]);

    const collections = {
      academicYears,
      semesters,
      faculty,
      courses,
      workloads,
      allocations,
      capacities,
      submissions,
      designations,
      settings,
      systemConfig,
    };

    const backupPayload = {
      schemaVersion: '1.0',
      generatedAt: new Date().toISOString(),
      generatedBy: req.user?.empId || req.user?.id || 'Admin',
      scope: { academicYear: academicYear || 'All', semester: semester || 'All' },
      counts: Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])),
      checksum: computeChecksum(collections),
      collections,
    };

    const jsonText = JSON.stringify(backupPayload, null, 2);
    const encKey = process.env.BACKUP_ENCRYPTION_KEY;
    const shouldEncrypt = Boolean(encKey && req.query.plain !== 'true');
    const outputBody = shouldEncrypt
      ? JSON.stringify(encryptBackupPayload(jsonText, encKey), null, 2)
      : jsonText;

    recordAudit({
      req,
      action: 'BACKUP_DOWNLOADED',
      resourceType: 'Backup',
      resourceId: `${academicYear || 'All'}_${semester || 'All'}`,
      academicYear: academicYear || '',
      semester: semester || '',
      summary: `Admin downloaded ${shouldEncrypt ? 'encrypted ' : ''}JSON backup`,
    });

    const fileSuffix = `${academicYear || 'all'}_${semester || 'all'}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const ext = shouldEncrypt ? 'enc.json' : 'json';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="fwms-backup-${fileSuffix}-${Date.now()}.${ext}"`);
    return res.status(200).send(outputBody);
  } catch (err) {
    next(err);
  }
});

// GET /api/snapshots — list historical snapshots
router.get('/', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.academicYear) filter.academicYear = String(req.query.academicYear).trim();
    if (req.query.semester) filter.semester = String(req.query.semester).trim().toUpperCase();

    const docs = await HistoricalSnapshot.find(filter)
      .select('academicYear semester label createdBy checksum stats createdAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    sendSuccess(res, docs.map(d => ({ ...d, id: String(d._id) })), 200);
  } catch (err) {
    next(err);
  }
});

// POST /api/snapshots — freeze a point-in-time historical snapshot for (academicYear, semester)
router.post('/', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const academicYear = String(req.body?.academicYear || '').trim();
    const semester = String(req.body?.semester || 'ODD').trim().toUpperCase();
    const label = String(req.body?.label || '').trim();

    if (!academicYear || !['ODD', 'EVEN'].includes(semester)) {
      return sendError(res, 'academicYear and semester (ODD/EVEN) are required.', 400);
    }

    const periodFilter = { academicYear, semester, isDeleted: { $ne: true } };
    const [courses, facultyCapacities, workloads, allocations] = await Promise.all([
      Course.find(periodFilter).lean(),
      FacultyCapacity.find({ academicYear, semester }).lean(),
      Workload.find(periodFilter).lean(),
      CourseAllocation.find(periodFilter).lean(),
    ]);

    const snapshotBody = { courses, facultyCapacities, workloads, allocations };
    const checksum = computeChecksum(snapshotBody);
    const stats = {
      courseCount: courses.length,
      capacityCount: facultyCapacities.length,
      workloadCount: workloads.length,
      allocationCount: allocations.length,
    };

    const doc = await HistoricalSnapshot.create({
      academicYear,
      semester,
      label: label || `Snapshot ${academicYear} ${semester}`,
      createdBy: req.user?.empId || req.user?.id || 'Admin',
      checksum,
      stats,
      courses,
      facultyCapacities,
      workloads,
      allocations,
    });

    recordAudit({
      req,
      action: 'HISTORICAL_SNAPSHOT_CREATE',
      resourceType: 'HistoricalSnapshot',
      resourceId: String(doc._id),
      academicYear,
      semester,
      summary: `Created historical snapshot (${academicYear} ${semester}): ${stats.workloadCount} workloads, ${stats.allocationCount} allocations`,
      changes: stats,
    });

    sendCreated(res, {
      id: String(doc._id),
      academicYear: doc.academicYear,
      semester: doc.semester,
      label: doc.label,
      checksum: doc.checksum,
      stats: doc.stats,
      createdAt: doc.createdAt,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/snapshots/:id — retrieve full historical snapshot
router.get('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return sendError(res, 'Invalid snapshot ID.', 400);
    }
    const doc = await HistoricalSnapshot.findById(req.params.id).lean();
    if (!doc) return sendNotFound(res, 'Snapshot not found.');
    sendSuccess(res, { ...doc, id: String(doc._id) }, 200);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
