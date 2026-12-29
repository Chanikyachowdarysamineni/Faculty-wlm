'use strict';

const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const { sendSuccess, sendError, sendNotFound } = require('../utils/response');
const wsHandler = require('../websocket');
const cache = require('../utils/cache');
const { recordAudit } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/academic-years
// Returns all academic years and their semesters
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const result = await cache.getOrSet('academic_years:all', 300, async () => {
      const [years, semesters] = await Promise.all([
        AcademicYear.find().sort({ startDate: -1 }).lean(),
        AcademicYearSemester.find().lean(),
      ]);
      return years.map(year => ({
        ...year,
        id: year._id,
        semesters: semesters
          .filter(s => s.academicYearId.toString() === year._id.toString())
          .map(s => ({ ...s, id: s._id }))
      }));
    });
    sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
});

// POST /api/academic-years (Admin only)
router.post('/', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { name, startDate, endDate } = req.body;
    
    if (!name) return sendError(res, 'Academic year name is required', 400);
    
    const existing = await AcademicYear.findOne({ name: name.trim() });
    if (existing) return sendError(res, 'Academic year already exists', 409);
    
    const isFirst = (await AcademicYear.countDocuments()) === 0;
    
    const newYear = await AcademicYear.create({
      name: name.trim(),
      startDate,
      endDate,
      isCurrent: isFirst,
      status: 'ACTIVE'
    });
    
    // Auto-create semesters
    await AcademicYearSemester.create([
      { academicYearId: newYear._id, semesterType: 'ODD', status: 'NOT_STARTED', formEnabled: false, editEnabled: false },
      { academicYearId: newYear._id, semesterType: 'EVEN', status: 'NOT_STARTED', formEnabled: false, editEnabled: false }
    ]);
    
    const semesters = await AcademicYearSemester.find({ academicYearId: newYear._id }).lean();
    await cache.del('academic_years:all');
    wsHandler.broadcast({ type: 'academic_period_updated' });
    sendSuccess(res, { ...newYear.toObject(), semesters }, 201);
  } catch (err) {
    next(err);
  }
});

// PUT /api/academic-years/:id/status (Admin only)
router.put('/:id/status', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { status, isCurrent } = req.body;
    const year = await AcademicYear.findById(req.params.id);
    
    if (!year) return sendNotFound(res, 'Academic year not found');

    const prevStatus = year.status;
    if (status) {
      const normalizedStatus = String(status).trim().toUpperCase();
      if (!['ACTIVE', 'CLOSED', 'ARCHIVED'].includes(normalizedStatus)) {
        return sendError(res, 'Invalid status. Allowed values: ACTIVE, CLOSED, ARCHIVED.', 400);
      }
      if (normalizedStatus === 'ARCHIVED' && (year.isCurrent || isCurrent === true)) {
        return sendError(res, 'Cannot archive the currently active academic year. Set another year as current first.', 400);
      }
      year.status = normalizedStatus;
    }
    if (isCurrent !== undefined) {
      if (isCurrent === true && year.status === 'ARCHIVED') {
        return sendError(res, 'Archived academic year cannot be set as current. Restore it to ACTIVE first.', 400);
      }
      year.isCurrent = Boolean(isCurrent); // pre-save hook handles setting others to false
    }
    
    await year.save();
    await cache.del('academic_years:all');
    recordAudit({
      req,
      action: 'ACADEMIC_YEAR_STATUS_UPDATE',
      resourceType: 'AcademicYear',
      resourceId: String(year._id),
      academicYear: year.name,
      summary: `Updated academic year ${year.name} status (${prevStatus} -> ${year.status}, isCurrent=${year.isCurrent})`,
      changes: { before: { status: prevStatus }, after: { status: year.status, isCurrent: year.isCurrent } },
    });
    wsHandler.broadcast({ type: 'academic_period_updated' });
    sendSuccess(res, year, 200);
  } catch (err) {
    next(err);
  }
});

// PUT /api/academic-years/:id/semesters/:type (Admin only)
router.put('/:id/semesters/:type', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { status, formEnabled, editEnabled } = req.body;
    const semester = await AcademicYearSemester.findOne({
      academicYearId: req.params.id,
      semesterType: req.params.type.toUpperCase()
    });
    
    if (!semester) return sendNotFound(res, 'Semester not found');

    const prevState = { status: semester.status, formEnabled: semester.formEnabled, editEnabled: semester.editEnabled };
    if (status) {
      const normalizedSemStatus = String(status).trim().toUpperCase();
      if (!['NOT_STARTED', 'ACTIVE', 'CLOSED'].includes(normalizedSemStatus)) {
        return sendError(res, 'Invalid semester status. Allowed values: NOT_STARTED, ACTIVE, CLOSED.', 400);
      }
      semester.status = normalizedSemStatus;
      if (normalizedSemStatus === 'CLOSED') {
        semester.formEnabled = false;
        semester.editEnabled = false;
      }
    }
    if (formEnabled !== undefined) semester.formEnabled = Boolean(formEnabled);
    if (editEnabled !== undefined) semester.editEnabled = Boolean(editEnabled);
    
    await semester.save();
    await cache.del('academic_years:all');
    const yearDoc = await AcademicYear.findById(req.params.id).select('name').lean();
    recordAudit({
      req,
      action: 'SEMESTER_STATUS_UPDATE',
      resourceType: 'AcademicYearSemester',
      resourceId: String(semester._id),
      academicYear: yearDoc?.name || '',
      semester: semester.semesterType,
      summary: `Updated ${yearDoc?.name || ''} ${semester.semesterType} semester status to ${semester.status}`,
      changes: { before: prevState, after: { status: semester.status, formEnabled: semester.formEnabled, editEnabled: semester.editEnabled } },
    });
    wsHandler.broadcast({ type: 'academic_period_updated' });
    sendSuccess(res, semester, 200);
  } catch (err) {
    next(err);
  }
});

// PUT /api/academic-years/:id (Admin only)
router.put('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { name, startDate, endDate } = req.body;
    const year = await AcademicYear.findById(req.params.id);
    
    if (!year) return sendNotFound(res, 'Academic year not found');
    if (year.status === 'ARCHIVED') {
      return sendError(res, 'Archived academic year cannot be modified. Restore it to ACTIVE first.', 403);
    }

    if (name && name.trim() !== year.name) {
      const existing = await AcademicYear.findOne({ name: name.trim(), _id: { $ne: year._id } }).lean();
      if (existing) {
        return sendError(res, `Academic year "${name.trim()}" already exists.`, 409);
      }
      year.name = name.trim();
    }
    if (startDate) year.startDate = startDate;
    if (endDate) year.endDate = endDate;
    
    await year.save();
    await cache.del('academic_years:all');
    recordAudit({
      req,
      action: 'ACADEMIC_YEAR_UPDATE',
      resourceType: 'AcademicYear',
      resourceId: String(year._id),
      academicYear: year.name,
      summary: `Updated academic year ${year.name}`,
    });
    wsHandler.broadcast({ type: 'academic_period_updated' });
    sendSuccess(res, year, 200);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/academic-years/:id (Admin only)
router.delete('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const year = await AcademicYear.findById(req.params.id);
    if (!year) return sendNotFound(res, 'Academic year not found');
    
    if (year.isCurrent) {
      return sendError(res, 'Cannot delete the current active academic year', 400);
    }

    const Course = require('../models/Course');
    const Workload = require('../models/Workload');
    const CourseAllocation = require('../models/CourseAllocation');
    const HistoricalSnapshot = require('../models/HistoricalSnapshot');
    const [hasCourses, hasWorkloads, hasAllocations, hasSnapshots] = await Promise.all([
      Course.exists({ academicYear: year.name }),
      Workload.exists({ academicYear: year.name }),
      CourseAllocation.exists({ academicYear: year.name }),
      HistoricalSnapshot.exists({ academicYear: year.name }),
    ]);

    if (hasCourses || hasWorkloads || hasAllocations || hasSnapshots) {
      return sendError(
        res,
        `Cannot delete academic year "${year.name}" because historical courses, workloads, allocations, or snapshots exist. Archive it instead.`,
        409
      );
    }
    
    await AcademicYearSemester.deleteMany({ academicYearId: year._id });
    await AcademicYear.deleteOne({ _id: year._id });
    
    await cache.del('academic_years:all');
    recordAudit({
      req,
      action: 'ACADEMIC_YEAR_DELETE',
      resourceType: 'AcademicYear',
      resourceId: String(year._id),
      academicYear: year.name,
      summary: `Deleted empty academic year ${year.name}`,
    });
    wsHandler.broadcast({ type: 'academic_period_updated' });
    sendSuccess(res, { message: 'Academic year deleted successfully' }, 200);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
