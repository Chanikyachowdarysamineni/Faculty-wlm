/**
 * routes/courses.js
 *
 * GET    /api/courses          — list (optional ?program=&courseType=&year=)
 * GET    /api/courses/:id      — get one
 * POST   /api/courses          — create (admin)
 * PUT    /api/courses/:id      — update (admin)
 * DELETE /api/courses/:id      — delete (admin)
 */

'use strict';

const express = require('express');
const { body, validationResult } = require('express-validator');
const { mongoose } = require('../db');
const Course = require('../models/Course');
const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const CourseOffering = require('../models/CourseOffering');
const AcademicYear = require('../models/AcademicYear');
const { recalculateCapacity } = require('../utils/capacityUtils');
const { nextSequence } = require('../utils/counters');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const requireAcademicPeriod = require('../middleware/academicPeriod');
const { sendSuccess, sendError, sendValidationError, sendPaginated, sendCreated, sendConflict, sendNotFound } = require('../utils/response');
const logger = require('../utils/logger');
const { validateCourseCreate, validatePagination } = require('../middleware/validators');
const wsHandler = require('../websocket');

const router = express.Router();

// CRITICAL: Normalize year format (numeric or Roman numeral) to canonical form
const normalizeYear = (year) => {
  const trimmed = String(year || '').trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'I' || upper === '1') return 'I';
  if (upper === 'II' || upper === '2') return 'II';
  if (upper === 'III' || upper === '3') return 'III';
  if (upper === 'IV' || upper === '4') return 'IV';
  if (upper === 'V' || upper === '5') return 'V';
  if (upper === 'VI' || upper === '6') return 'VI';
  if (upper === 'M.TECH_I' || upper === 'MTECH_I' || upper === 'M.TECH-I' || upper === 'MTECH I') return 'M.Tech_I';
  if (upper === 'M.TECH_II' || upper === 'MTECH_II' || upper === 'M.TECH-II' || upper === 'MTECH II') return 'M.Tech_II';
  return trimmed;
};

// HELPER: Derive year from subject code if year field is empty
// Examples: 25CS101 -> Year I (101 third digit), 25CS203 -> Year II (203 third digit), etc.
const deriveYearFromCode = (subjectCode) => {
  if (!subjectCode) return 'I'; // Default fallback

  const code = String(subjectCode).toUpperCase().trim();

  // Pattern: Try to extract year digit from course code
  // Format: [YY][DEPT][XXX] where XXX first digit indicates year
  // Examples: 25CS101 (year I), 25CS203 (year II), 25CS301 (year III), 25CS401 (year IV)
  const match = code.match(/\d{2}[A-Z]+(\d)/);
  if (match && match[1]) {
    const yearDigit = match[1];
    if (yearDigit === '0') return 'I';      // 01-09 → Year I
    if (yearDigit === '1') return 'I';      // 101-109 → Year I
    if (yearDigit === '2') return 'II';     // 201-209 → Year II
    if (yearDigit === '3') return 'III';    // 301-309 → Year III
    if (yearDigit === '4') return 'IV';     // 401-409 → Year IV
  }
  return 'I'; // Default fallback
};


const toClient = (doc) => {
  // Determine year: priority given to explicit year field, fallback to deriving from code
  const year = doc.year && String(doc.year).trim()
    ? normalizeYear(doc.year)
    : deriveYearFromCode(doc.subjectCode);

  return {
    id: String(doc.courseId || 0),
    courseId: Number(doc.courseId || 0),
    program: String(doc.program || '').trim() || 'N/A',
    courseType: String(doc.courseType || '').trim() || 'OTHER',
    year: year,
    subjectCode: String(doc.subjectCode || '').trim(),
    subjectName: String(doc.subjectName || '').trim(),
    shortName: String(doc.shortName || '').trim(),
    L: Number(doc.L || 0),
    T: Number(doc.T || 0),
    P: Number(doc.P || 0),
    C: Number(doc.C || 0),
    allowedSections: Array.isArray(doc.allowedSections) ? doc.allowedSections : [],
    department: String(doc.department || 'CSE'),
    academicYear: String(doc.academicYear || ''),
    semester: String(doc.semester || ''),
    isDeleted: Boolean(doc.isDeleted),
    createdAt: doc.createdAt?.toISOString() || null,
  };
};

// GET /api/courses
router.get('/', requireAuth, requireAcademicPeriod, validatePagination, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    if (req.query.includeDeleted !== 'true') {
      filter.isDeleted = { $ne: true };
    }
    if (req.query.program) filter.program = req.query.program;
    if (req.query.courseType) filter.courseType = req.query.courseType;
    // CRITICAL: Normalize year to canonical format (I/II/III/IV or M.Tech) for consistent filtering
    if (req.query.year) filter.year = normalizeYear(req.query.year);
    // Course model uses string fields (semester, academicYear), not academicYearSemesterId
    const semType = req.academicPeriod?.academicYearSemester?.semesterType || req.query.semester || req.body?.semester ;
    const yearName = req.academicPeriod?.academicYear?.name || req.query.academicYear || req.body?.academicYear;
    if (semType) filter.semester = semType;
    if (yearName) filter.academicYear = yearName;
    if (req.query.search) {
      const q = String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { subjectCode: { $regex: q, $options: 'i' } },
        { subjectName: { $regex: q, $options: 'i' } },
        { shortName: { $regex: q, $options: 'i' } },
      ];
    }
    const [total, docs] = await Promise.all([
      Course.countDocuments(filter),
      Course.find(filter)
        .select('courseId program courseType year subjectCode subjectName shortName L T P C allowedSections department isDeleted createdAt')
        .sort({ courseId: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);
    logger.info('Courses listed', { userId: req.user.id, filter, total, page, limit });
    sendPaginated(res, docs.map(toClient), { total, page, limit }, 200);
  } catch (err) {
    logger.error('Error listing courses', { error: err.message, userId: req.user.id });
    next(err);
  }
});

// GET /api/courses/deleted  (admin)
router.get('/deleted', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const semType2 = req.academicPeriod?.academicYearSemester?.semesterType || req.query.semester || req.body?.semester ;
    const yearName2 = req.academicPeriod?.academicYear?.name || req.query.academicYear || req.body?.academicYear;
    const delFilter = { isDeleted: true };
    if (semType2) delFilter.semester = semType2;
    if (yearName2) delFilter.academicYear = yearName2;
    const docs = await Course.find(delFilter).lean();
    sendSuccess(res, docs.map(toClient), 200);
  } catch (err) { next(err); }
});

// GET /api/courses/:id
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const paramId = req.params.id;
    let findQuery;
    if (mongoose.Types.ObjectId.isValid(paramId)) {
      findQuery = { _id: paramId };
    } else if (!isNaN(Number(paramId))) {
      findQuery = { courseId: Number(paramId) };
    } else {
      findQuery = { courseId: paramId };
    }
    const doc = await Course.findOne(findQuery).lean();
    if (!doc) {
      logger.warn('Course not found', { courseId: req.params.id, userId: req.user.id });
      return sendNotFound(res, 'Course not found.');
    }
    logger.info('Course retrieved', { courseId: doc.courseId, userId: req.user.id });
    sendSuccess(res, toClient(doc), 200);
  } catch (err) {
    logger.error('Error retrieving course', { error: err.message, courseId: req.params.id, userId: req.user.id });
    next(err);
  }
});

// POST /api/courses  (admin)
router.post(
  '/',
  requireAuth, requireAdmin, requireAcademicPeriod,
  validateCourseCreate,
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        logger.warn('Course creation validation failed', { userId: req.user.id, errors: errors.array() });
        return sendValidationError(res, errors.array());
      }

      const maxDoc = await Course.findOne().sort({ courseId: -1 }).lean();
      const courseId = await nextSequence('course_id', Number(maxDoc?.courseId || 0));

      const { program, courseType, year = '', subjectCode, subjectName, shortName, L, T, P, C, department, academicYear: bodyAcademicYear, semester: bodySemester, regulations, status, description, allocationStatus, allowedSections = [] } = req.body;
      const normalizedSubjectCode = String(subjectCode || '').trim().toUpperCase();
      const normalizedYear = normalizeYear(year);

      // Resolve academicYear and semester from request body first, then fall back to academic period context
      const resolvedAcademicYear =
        String(bodyAcademicYear || '').trim() ||
        req.academicPeriod?.academicYear?.name ||
        '';
      const resolvedSemester =
        String(bodySemester || '').trim() ||
        req.academicPeriod?.academicYearSemester?.semesterType ||
        'ODD'; // default to ODD if nothing resolved

      if (!resolvedAcademicYear) {
        return sendError(res, 'Academic year is required.', 400);
      }

      const existingCourse = await Course.findOne({
        subjectCode: normalizedSubjectCode,
        program: String(program || '').trim(),
        academicYear: resolvedAcademicYear,
        semester: resolvedSemester,
        isDeleted: { $ne: true },
      });
      if (existingCourse) {
        return sendConflict(res, `Course code "${normalizedSubjectCode}" already exists for ${program} in ${resolvedAcademicYear} (${resolvedSemester} semester).`);
      }

      const doc = await Course.create({
        courseId,
        program: String(program || '').trim(),
        courseType: String(courseType || '').trim(),
        year: normalizedYear,
        subjectCode: normalizedSubjectCode,
        subjectName: String(subjectName || '').trim(),
        shortName: String(shortName || '').trim(),
        L: Number(L) || 0,
        T: Number(T) || 0,
        P: Number(P) || 0,
        C: Number(C) || 0,
        department: String(department || 'CSE').trim(),
        academicYear: resolvedAcademicYear,
        semester: resolvedSemester,
        regulations: String(regulations || '').trim(),
        status: status || 'Active',
        description: String(description || '').trim(),
        allocationStatus: allocationStatus || 'Pending',
        isDeleted: false,
        allowedSections: Array.isArray(allowedSections) ? allowedSections.map(s => String(s).trim()).filter(Boolean) : [],
      });
      logger.info('Course created', { courseId: doc.courseId, subjectCode: doc.subjectCode, userId: req.user.id });
      wsHandler.broadcast({
        type: 'courses_updated',
        data: { action: 'create', course: toClient(doc) }
      });
      sendCreated(res, toClient(doc));
    } catch (err) {
      if (err.code === 11000 || err.code === 11001) {
        logger.warn('Course duplicate constraint failed', { userId: req.user.id, error: err.message });
        return sendConflict(res, 'Failed to create course due to duplicate unique identifier.');
      }
      logger.error('Error creating course', { error: err.message, userId: req.user.id });
      next(err);
    }
  }
);

// PUT /api/courses/:id  (admin)
router.put('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const paramId = req.params.id;
    let findQuery;
    if (mongoose.Types.ObjectId.isValid(paramId)) {
      findQuery = { _id: paramId };
    } else if (!isNaN(Number(paramId))) {
      findQuery = { courseId: Number(paramId) };
    } else {
      findQuery = { courseId: paramId };
    }

    const current = await Course.findOne(findQuery).session(session).lean();
    if (!current) {
      await session.abortTransaction();
      session.endSession();
      logger.warn('Course not found for update', { paramId, userId: req.user.id });
      return sendNotFound(res, 'Course not found.');
    }
    const courseId = current.courseId;

    const updates = { ...req.body };
    delete updates._id;
    delete updates.courseId;
    delete updates.__v;
    
    if (updates.subjectCode !== undefined) updates.subjectCode = String(updates.subjectCode || '').trim().toUpperCase();
    if (updates.courseType !== undefined) updates.courseType = String(updates.courseType || '').trim();
    if (updates.year !== undefined) updates.year = normalizeYear(updates.year);
    if (updates.program !== undefined) updates.program = String(updates.program || '').trim();

    const checkSubjectCode = updates.subjectCode !== undefined ? updates.subjectCode : current.subjectCode;
    const checkProgram = updates.program !== undefined ? updates.program : current.program;
    const checkAy = updates.academicYear !== undefined ? updates.academicYear : current.academicYear;
    const checkSem = updates.semester !== undefined ? updates.semester : current.semester;

    if (checkSubjectCode && checkProgram && checkAy && checkSem) {
      const duplicate = await Course.findOne({
        _id: { $ne: current._id },
        courseId: { $ne: courseId },
        subjectCode: checkSubjectCode,
        program: checkProgram,
        academicYear: checkAy,
        semester: checkSem,
        isDeleted: { $ne: true },
      }).session(session);
      if (duplicate) {
        await session.abortTransaction();
        session.endSession();
        return sendConflict(res, `Course code "${checkSubjectCode}" already exists for ${checkProgram} in ${checkAy} (${checkSem} semester).`);
      }
    }

    if (updates.L !== undefined) updates.L = Number(updates.L) || 0;
    if (updates.T !== undefined) updates.T = Number(updates.T) || 0;
    if (updates.P !== undefined) updates.P = Number(updates.P) || 0;
    if (updates.C !== undefined) updates.C = Number(updates.C) || 0;
    
    if (updates.department !== undefined) updates.department = String(updates.department).trim();
    if (updates.academicYear !== undefined) updates.academicYear = String(updates.academicYear).trim();
    if (updates.semester !== undefined) updates.semester = String(updates.semester).trim();
    if (updates.regulations !== undefined) updates.regulations = String(updates.regulations).trim();
    if (updates.status !== undefined) updates.status = updates.status;
    if (updates.description !== undefined) updates.description = String(updates.description).trim();
    if (updates.allocationStatus !== undefined) updates.allocationStatus = updates.allocationStatus;
    if (updates.isDeleted !== undefined) updates.isDeleted = Boolean(updates.isDeleted);
    
    if (updates.allowedSections !== undefined) {
      updates.allowedSections = Array.isArray(updates.allowedSections) 
        ? updates.allowedSections.map(s => String(s).trim()).filter(Boolean) 
        : [];
    }

    const doc = await Course.findOneAndUpdate(
      { _id: current._id },
      { $set: updates },
      { new: true, runValidators: true, session }
    ).lean();
    if (!doc) {
      await session.abortTransaction();
      session.endSession();
      return sendNotFound(res, 'Course not found.');
    }

    // Synchronize all linked CourseOffering records with latest L, T, P, credits
    const offeringUpdates = {};
    if (updates.L !== undefined) offeringUpdates.L = doc.L;
    if (updates.T !== undefined) offeringUpdates.T = doc.T;
    if (updates.P !== undefined) offeringUpdates.P = doc.P;
    if (updates.C !== undefined) offeringUpdates.credits = doc.C;
    if (updates.status !== undefined || updates.isDeleted !== undefined) {
      offeringUpdates.status = (doc.status === 'Inactive' || doc.status === 'Archived' || doc.isDeleted) ? 'Cancelled' : 'Active';
    }

    if (Object.keys(offeringUpdates).length > 0) {
      await CourseOffering.updateMany(
        { courseId: doc._id },
        { $set: offeringUpdates },
        { session }
      );
    }

    const cascadeUpdates = {};
    if (updates.subjectCode !== undefined && updates.subjectCode !== current.subjectCode) cascadeUpdates.subjectCode = updates.subjectCode;
    if (updates.subjectName !== undefined && updates.subjectName !== current.subjectName) cascadeUpdates.subjectName = updates.subjectName;
    if (updates.courseType !== undefined && updates.courseType !== current.courseType) cascadeUpdates.courseType = updates.courseType;
    if (updates.shortName !== undefined && updates.shortName !== current.shortName) cascadeUpdates.shortName = updates.shortName;
    if (updates.program !== undefined && updates.program !== current.program) cascadeUpdates.program = updates.program;
    if (updates.year !== undefined && updates.year !== current.year) cascadeUpdates.year = updates.year;
    if (updates.academicYear !== undefined && updates.academicYear !== current.academicYear) cascadeUpdates.academicYear = updates.academicYear;
    if (updates.semester !== undefined && updates.semester !== current.semester) cascadeUpdates.semester = updates.semester;
    if (updates.C !== undefined && updates.C !== current.C) cascadeUpdates.C = updates.C;
    if (updates.L !== undefined && updates.L !== current.L) cascadeUpdates.fixedL = updates.L;
    if (updates.T !== undefined && updates.T !== current.T) cascadeUpdates.fixedT = updates.T;
    if (updates.P !== undefined && updates.P !== current.P) cascadeUpdates.fixedP = updates.P;

    // Recalculate Workload fixed and manual hours when L, T, or P changes (never assign Lecture hours to TA)
    if (updates.L !== undefined && updates.L !== current.L) {
      await Workload.updateMany({ courseId }, { $set: { fixedL: updates.L } }, { session });
      await Workload.updateMany(
        {
          courseId,
          facultyRole: { $ne: 'TA' },
          $or: [
            { manualL: current.L },
            { manualL: { $exists: false } },
            { manualL: null }
          ]
        },
        { $set: { manualL: updates.L } },
        { session }
      );
    }

    if (updates.T !== undefined && updates.T !== current.T) {
      await Workload.updateMany({ courseId }, { $set: { fixedT: updates.T } }, { session });
      await Workload.updateMany(
        {
          courseId,
          $or: [
            { manualT: current.T },
            { manualT: { $exists: false } },
            { manualT: null }
          ]
        },
        { $set: { manualT: updates.T } },
        { session }
      );
    }

    if (updates.P !== undefined && updates.P !== current.P) {
      await Workload.updateMany({ courseId }, { $set: { fixedP: updates.P } }, { session });
      await Workload.updateMany(
        {
          courseId,
          $or: [
            { manualP: current.P },
            { manualP: { $exists: false } },
            { manualP: null }
          ]
        },
        { $set: { manualP: updates.P } },
        { session }
      );
    }

    if (Object.keys(cascadeUpdates).length > 0) {
      await Workload.updateMany({ courseId }, { $set: cascadeUpdates }, { session });
      
      const allocUpdates = {};
      if (cascadeUpdates.subjectCode !== undefined) allocUpdates.subjectCode = cascadeUpdates.subjectCode;
      if (cascadeUpdates.subjectName !== undefined) allocUpdates.subjectName = cascadeUpdates.subjectName;
      if (cascadeUpdates.shortName !== undefined) allocUpdates.shortName = cascadeUpdates.shortName;
      if (cascadeUpdates.program !== undefined) allocUpdates.program = cascadeUpdates.program;
      if (cascadeUpdates.year !== undefined) allocUpdates.year = cascadeUpdates.year;
      if (cascadeUpdates.academicYear !== undefined) allocUpdates.academicYear = cascadeUpdates.academicYear;
      if (cascadeUpdates.semester !== undefined) allocUpdates.semester = cascadeUpdates.semester;
      if (cascadeUpdates.C !== undefined) allocUpdates.C = cascadeUpdates.C;
      if (cascadeUpdates.fixedL !== undefined) allocUpdates.fixedL = cascadeUpdates.fixedL;
      if (cascadeUpdates.fixedT !== undefined) allocUpdates.fixedT = cascadeUpdates.fixedT;
      if (cascadeUpdates.fixedP !== undefined) allocUpdates.fixedP = cascadeUpdates.fixedP;
      
      if (Object.keys(allocUpdates).length > 0) {
        await CourseAllocation.updateMany({ courseId }, { $set: allocUpdates }, { session });
      }

      // Synchronize slot hours in allocations when course L, T, or P changes
      if (updates.L !== undefined || updates.T !== undefined || updates.P !== undefined) {
        const allocDocs = await CourseAllocation.find({ courseId, isDeleted: { $ne: true } }).session(session);
        for (const a of allocDocs) {
          let modified = false;
          const updateSet = {};
          if (!a.academicYear) {
            let resolvedYear = doc.academicYear || current.academicYear;
            if (!resolvedYear) {
              const activeAY = await AcademicYear.findOne({ $or: [{ isCurrent: true }, { status: 'ACTIVE' }] }).session(session).lean();
              resolvedYear = activeAY?.name || '2026-2027';
            }
            updateSet.academicYear = resolvedYear;
          }
          if (updates.L !== undefined) {
            if (a.lectureSlot && (a.lectureSlot.hours === current.L || !a.lectureSlot.hours)) {
              a.lectureSlot.hours = doc.L;
              updateSet.lectureSlot = a.lectureSlot;
              modified = true;
            }
            if (Array.isArray(a.lectureSlots)) {
              a.lectureSlots.forEach(s => {
                if (s.hours === current.L || !s.hours) {
                  s.hours = doc.L;
                  modified = true;
                }
              });
              updateSet.lectureSlots = a.lectureSlots;
            }
          }
          if (updates.T !== undefined && Array.isArray(a.tutorialSlots)) {
            a.tutorialSlots.forEach((s, idx) => {
              if (s.hours === current.T || !s.hours || idx === 0) {
                s.hours = doc.T;
                modified = true;
              }
            });
            updateSet.tutorialSlots = a.tutorialSlots;
          }
          if (updates.P !== undefined && Array.isArray(a.practicalSlots)) {
            a.practicalSlots.forEach((s, idx) => {
              if (s.hours === current.P || !s.hours || idx === 0) {
                s.hours = doc.P;
                modified = true;
              }
            });
            updateSet.practicalSlots = a.practicalSlots;
          }
          if (modified || Object.keys(updateSet).length > 0) {
            await CourseAllocation.updateOne(
              { _id: a._id },
              { $set: updateSet },
              { session }
            );
          }
        }
      }
      logger.info('Cascaded course changes', { courseId, cascadeUpdates });
    }

    // Recalculate capacity for affected faculty members whenever hours or assignments change
    if (updates.L !== undefined || updates.T !== undefined || updates.P !== undefined || updates.isDeleted !== undefined) {
      const affectedWorkloads = await Workload.find({
        courseId,
        isDeleted: { $ne: true }
      }).session(session).lean();

      const affectedEmpIds = [...new Set(affectedWorkloads.map(w => w.empId).filter(Boolean))];
      for (const fEmpId of affectedEmpIds) {
        try {
          await recalculateCapacity(fEmpId, {
            session,
            semester: doc.semester,
            academicYear: doc.academicYear,
            updatedBy: req.user?.id || 'Admin'
          });
        } catch (capErr) {
          logger.warn('Failed recalculating capacity during course update', { empId: fEmpId, error: capErr.message });
        }
      }
    }

    await session.commitTransaction();
    session.endSession();

    logger.info('Course updated', { courseId, fields: Object.keys(updates), userId: req.user.id });
    wsHandler.broadcast({
      type: 'courses_updated',
      data: { action: 'update', course: toClient(doc) }
    });
    wsHandler.broadcast({ type: 'courses_reload' });
    wsHandler.broadcast({ type: 'workloads_reload' });
    wsHandler.broadcast({ type: 'allocations_reload' });
    sendSuccess(res, toClient(doc), 200);
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    if (err.code === 11000 || err.code === 11001) {
      logger.warn('Course update duplicate constraint failed', { courseId: req.params.id, error: err.message, userId: req.user.id });
      return sendConflict(res, 'Failed to update course due to duplicate unique identifier.');
    }
    logger.error('Error updating course', { error: err.message, courseId: req.params.id, userId: req.user.id });
    next(err);
  }
});

// DELETE /api/courses/:id  (admin)
router.delete('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const paramId = req.params.id;
    let query;
    if (mongoose.Types.ObjectId.isValid(paramId)) {
      query = { _id: paramId, isDeleted: { $ne: true } };
    } else if (!isNaN(Number(paramId))) {
      query = { courseId: Number(paramId), isDeleted: { $ne: true } };
    } else {
      query = { courseId: paramId, isDeleted: { $ne: true } };
    }

    const doc = await Course.findOneAndUpdate(
      query,
      { $set: { isDeleted: true, deletedAt: new Date() } },
      { new: true, session }
    );

    if (!doc) {
      await session.abortTransaction();
      session.endSession();
      logger.warn('Course not found for deletion', { paramId, userId: req.user.id });
      return sendNotFound(res, 'Course not found.');
    }
    const courseId = doc.courseId;

    // Find active workloads to identify affected faculty for capacity recalculation
    const affectedWorkloads = await Workload.find({
      courseId,
      isDeleted: { $ne: true }
    }).session(session).lean();

    // Cascade soft delete workloads with CANCELLED status
    await Workload.updateMany(
      { courseId, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, allocationStatus: 'CANCELLED', deletedAt: new Date() } },
      { session }
    );
    await CourseAllocation.updateMany(
      { courseId, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, deletedAt: new Date() } },
      { session }
    );

    // Cancel CourseOfferings for this course
    await CourseOffering.updateMany(
      { courseId: doc._id, status: { $ne: 'Cancelled' } },
      { $set: { status: 'Cancelled', updatedAt: new Date() } },
      { session }
    );
    try {
      const CourseWorkloadPlan = mongoose.model('CourseWorkloadPlan');
      const offDocs = await CourseOffering.find({ courseId: doc._id }).session(session).lean();
      if (offDocs.length > 0) {
        await CourseWorkloadPlan.deleteMany({ courseOfferingId: { $in: offDocs.map(o => o._id) } }).session(session);
      }
    } catch (_) {}

    // Recalculate capacity for affected faculty members
    const affectedFacultyIds = [...new Set(affectedWorkloads.map(w => w.empId).filter(Boolean))];
    for (const fEmpId of affectedFacultyIds) {
      try {
        await recalculateCapacity(fEmpId, { session, updatedBy: req.user.id });
      } catch (capErr) {
        logger.warn('Failed recalculating capacity during course delete', { empId: fEmpId, error: capErr.message });
      }
    }


    await session.commitTransaction();
    session.endSession();

    logger.info('Course deleted', { courseId, subjectCode: doc.subjectCode, userId: req.user.id });
    wsHandler.broadcast({
      type: 'courses_updated',
      data: { action: 'delete', courseId }
    });
    wsHandler.broadcast({ type: 'workloads_reload' });
    wsHandler.broadcast({ type: 'allocations_reload' });
    sendSuccess(res, { message: 'Course deleted.' }, 200);
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    logger.error('Error deleting course', { error: err.message, courseId: req.params.id, userId: req.user.id });
    next(err);
  }
});

// POST /api/courses/:id/restore  (admin)
router.post('/:id/restore', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const courseId = Number(req.params.id);
    const deletedCourse = await Course.findOne({ courseId, isDeleted: true }).session(session).lean();
    if (!deletedCourse) {
      await session.abortTransaction();
      session.endSession();
      return sendNotFound(res, 'Deleted course not found.');
    }

    if (deletedCourse.subjectCode && deletedCourse.program && deletedCourse.academicYear && deletedCourse.semester) {
      const activeDuplicate = await Course.findOne({
        _id: { $ne: deletedCourse._id },
        courseId: { $ne: courseId },
        subjectCode: String(deletedCourse.subjectCode).trim().toUpperCase(),
        program: String(deletedCourse.program).trim(),
        academicYear: String(deletedCourse.academicYear).trim(),
        semester: String(deletedCourse.semester).trim(),
        isDeleted: { $ne: true },
      }).session(session).lean();
      if (activeDuplicate) {
        await session.abortTransaction();
        session.endSession();
        return sendConflict(res, `Cannot restore: an active course with code "${deletedCourse.subjectCode}" already exists for ${deletedCourse.program} in ${deletedCourse.academicYear} (${deletedCourse.semester}).`);
      }
    }

    const doc = await Course.findOneAndUpdate(
      { courseId, isDeleted: true },
      { $set: { isDeleted: false, deletedAt: null } },
      { new: true, session }
    ).lean();

    if (!doc) {
      await session.abortTransaction();
      session.endSession();
      return sendNotFound(res, 'Deleted course not found.');
    }

    // Cascade restore
    await Workload.updateMany(
      { courseId, isDeleted: true },
      { $set: { isDeleted: false, allocationStatus: 'ALLOCATED', deletedAt: null } },
      { session }
    );
    await CourseAllocation.updateMany(
      { courseId, isDeleted: true },
      { $set: { isDeleted: false, deletedAt: null } },
      { session }
    );
    await CourseOffering.updateMany(
      { courseId: doc._id, status: 'Cancelled' },
      { $set: { status: 'Active', updatedAt: new Date() } },
      { session }
    );


    await session.commitTransaction();
    session.endSession();

    logger.info('Course restored', { courseId, userId: req.user.id });
    wsHandler.broadcast({
      type: 'courses_updated',
      data: { action: 'restore', course: toClient(doc) }
    });
    wsHandler.broadcast({ type: 'workloads_reload' });
    wsHandler.broadcast({ type: 'allocations_reload' });
    sendSuccess(res, toClient(doc), 200, { message: 'Course restored successfully.' });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    logger.error('Error restoring course', { error: err.message, courseId: req.params.id, userId: req.user.id });
    next(err);
  }
});

module.exports = router;

