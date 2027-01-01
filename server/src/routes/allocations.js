/**
 * routes/allocations.js
 *
 * GET    /api/allocations                  — list all (admin)
 * GET    /api/allocations/course/:courseId — get all allocations for a course (admin)
 * POST   /api/allocations                  — upsert one allocation (admin)
 * DELETE /api/allocations/:id              — delete one (admin)
 * GET    /api/allocations/workload-sheets  — generate per-faculty workload sheets (admin)
 * GET    /api/allocations/export/csv       — CSV export (admin)
 */

'use strict';

const express          = require('express');
const CourseAllocation = require('../models/CourseAllocation');
const Course           = require('../models/Course');
const Faculty          = require('../models/Faculty');
const Setting          = require('../models/Setting');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { sendSuccess, sendError, sendValidationError, sendConflict, sendNotFound, sendCreated, sendPaginated } = require('../utils/response');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const requireAcademicPeriod = require('../middleware/academicPeriod');
const { exportLimiter } = require('../middleware/rateLimiters'); // M-12 FIX: add export rate limiter
const logger           = require('../utils/logger');
const { mongoose } = require('../db');
const { recalculateCapacity, recalculateCapacityBatch } = require('../utils/capacityUtils');
const { isTADesignation, isTaDesignationAsync, isTaOnlyDesignationAsync } = require('../utils/designationUtils');
const { syncAllocationDocToWorkload, removeWorkloadsForAllocation, buildSyncContext } = require('../utils/allocationWorkloadSync');
const { getCourseMainFacultyWorkloadData, exportCourseMainFacultyToExcel } = require('../utils/workloadExportUtils');
const wsHandler = require('../websocket');
const cache = require('../utils/cache');
const { recordAudit } = require('../utils/auditLogger');

const router = express.Router();

const sec = (n) => Array.from({ length: n }, (_, i) => String(i + 1));
const DEFAULT_SECTIONS = {
  I: sec(19), II: sec(22), III: sec(19), IV: [...sec(19), ...Array.from({ length: 9 }, (_, i) => String(51 + i))],
  'M.Tech_I': ['1'],
  'M.Tech_II': ['1']
};

// CRITICAL: Normalize year format (numeric or Roman numeral) to canonical form
// Maps: '1' -> 'I', '2' -> 'II', '3' -> 'III', '4' -> 'IV'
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

const getSectionsConfig = async (academicYear, semester) => {
  const sem = String(semester || '').toUpperCase().trim();
  const yr = String(academicYear || '').trim();
  return cache.getOrSet(`sections_config:${yr || 'default'}:${sem || 'default'}`, 300, async () => {
    let doc = null;
    if (yr && sem) {
      doc = await Setting.findOne({ key: `sections_config_${yr}_${sem}` }).lean();
    }
    // Strict period isolation: never cross-pollinate between ODD and EVEN semesters
    if (!doc && yr) {
      doc = await Setting.findOne({ key: `sections_config_${yr}` }).lean();
    }
    if (!doc) {
      doc = await Setting.findOne({ key: 'sections_config' }).lean();
    }
    if (!doc?.value) return DEFAULT_SECTIONS;
    try {
      const parsed = JSON.parse(doc.value);
      return { ...DEFAULT_SECTIONS, ...(parsed || {}) };
    } catch {
      return DEFAULT_SECTIONS;
    }
  });
};

const hasDuplicateEmpId = (slots = []) => {
  const ids = slots.filter(s => s?.empId).map(s => String(s.empId).trim());
  return new Set(ids).size !== ids.length;
};



const emptySlot = () => ({ empId: '', empName: '', designation: '', hours: 0 });

const normalizeSlots = (slots = [], count = 0) => {
  const source = Array.isArray(slots) ? slots : [];
  return Array.from({ length: count }, (_, idx) => {
    const slot = source[idx] || {};
    return {
      empId: String(slot.faculty?.empId || slot.empId || '').trim(),
      empName: String(slot.faculty?.name || slot.empName || '').trim(),
      designation: String(slot.faculty?.designation || slot.designation || '').trim(),
      hours: slot.hours ?? 0,
    };
  });
};

// ── helper ─────────────────────────────────────────────────────────────────
const toClient = (doc) => ({
  id:             doc._id?.toString() || '',
  courseId:       Number(doc.course?.courseId || doc.courseId || 0),
  subjectCode:    String(doc.course?.subjectCode || doc.subjectCode || '').trim(),
  subjectName:    String(doc.course?.subjectName || doc.subjectName || '').trim(),
  shortName:      String(doc.course?.shortName || doc.shortName || '').trim(),
  program:        String(doc.course?.program || doc.program || '').trim() || 'N/A',
  year:           String(doc.sectionRef?.year || doc.year || '').trim() || 'I',
  section:        String(doc.sectionRef?.name || doc.section || '').trim() || '1',
  fixedL:         Number(doc.course?.L ?? doc.fixedL ?? 0),
  fixedT:         Number(doc.course?.T ?? doc.fixedT ?? 0),
  fixedP:         Number(doc.course?.P ?? doc.fixedP ?? 0),
  C:              Number(doc.course?.C || doc.C || 0),
  lectureSlot:    normalizeSlots([doc.lectureSlot], 1)[0] || emptySlot(),
  lectureSlots:   normalizeSlots(doc.lectureSlots, 4),
  tutorialSlots:  normalizeSlots(doc.tutorialSlots, 4),
  practicalSlots: normalizeSlots(doc.practicalSlots, 4),
  createdBy:      String(doc.createdBy || '').trim(),
  createdAt:      doc.createdAt?.toISOString() || null,
  updatedAt:      doc.updatedAt?.toISOString() || null,
  version:        Number(doc.__v ?? 0),
});

// GET /api/allocations
// CRITICAL: Returns ALL allocation records matching the filter.
// Uses find() (NOT findOne()) to ensure complete data.
// Supports filtering by courseId, year, and/or section.
// If no filters provided, returns ALL allocations (paginated).
router.get('/', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    // Disable caching to prevent 304 Not Modified responses
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    
    const { page, limit, skip } = parsePagination(req.query);
    const filter = { isDeleted: { $ne: true } };
    
    // MANDATORY: Apply all provided filters (trim for consistency)
    if (req.query.courseId) filter.courseId = Number(req.query.courseId);
    // CRITICAL: Normalize year to canonical format (I/II/III/IV or M.Tech) for consistent filtering
    if (req.query.year) filter.year = normalizeYear(req.query.year);
    if (req.query.section) filter.section = String(req.query.section).trim();
    Object.assign(filter, req.getPeriodFilter());
    
    // CRITICAL: Always use find() — NEVER findOne()
    // This ensures ALL matching records are returned, not just the first one
    const [total, docs] = await Promise.all([
      CourseAllocation.countDocuments(filter),
      CourseAllocation.find(filter)
        .select('course sectionRef courseId subjectCode subjectName shortName program year section fixedL fixedT fixedP C lectureSlot lectureSlots tutorialSlots practicalSlots createdBy createdAt updatedAt')
        .populate('course sectionRef lectureSlot.faculty lectureSlots.faculty tutorialSlots.faculty practicalSlots.faculty')
        .sort({ courseId: 1, year: 1, section: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);
    
    // Logging for data integrity monitoring
    const docsWithData = docs.filter(d => 
      (d.lectureSlots?.some(s => s?.empId)) || 
      (d.lectureSlot?.empId) ||
      (d.tutorialSlots?.some(s => s?.empId)) || 
      (d.practicalSlots?.some(s => s?.empId))
    );
    
    // Log allocation retrieval
    logger.info('Allocations listed', {
      userId: req.user.id,
      filter: JSON.stringify(filter),
      total,
      returned: docs.length,
      withAssignments: docsWithData.length,
      page,
      limit
    });
    
    res.json({ 
      success: true, 
      data: docs.map(toClient), 
      meta: buildMeta({ total, page, limit }),
      stats: { 
        totalRecords: total,
        returnedRecords: docs.length,
        recordsWithAssignments: docsWithData.length,
        filter: Object.keys(filter).length > 0 ? filter : { note: 'NO_FILTERS_APPLIED_RETURNS_ALL' }
      }
    });
  } catch (err) { 
    logger.error('Error listing allocations', { error: err.message, userId: req.user.id });
    next(err); 
  }
});

// GET /api/allocations/workload-sheets  — per-faculty aggregated view
// M-12 FIX: Apply export rate limiter to bulk data endpoints
router.get('/workload-sheets', requireAuth, requireAdmin, exportLimiter, requireAcademicPeriod, async (req, res, next) => {
  try {
    // Disable caching to prevent 304 Not Modified responses
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    
    const filter = { isDeleted: { $ne: true } };
    Object.assign(filter, req.getPeriodFilter());
    const docs = await CourseAllocation.find(filter).lean();

    // Build a map: empId → { faculty info, rows[] }
    const map = {};

    const addRow = (empId, empName, designation, entry) => {
      if (!empId) return;
      if (!map[empId]) map[empId] = { empId, empName, designation, rows: [] };
      map[empId].rows.push(entry);
    };

    docs.forEach(d => {
      const base = {
        courseId:    d.courseId,
        subjectCode: d.subjectCode,
        subjectName: d.subjectName,
        year:        d.year,
        section:     d.section,
      };

      // Lecture — use lectureSlots array, fall back to singular lectureSlot
      const lSlots = d.lectureSlots && d.lectureSlots.length > 0
        ? d.lectureSlots
        : d.lectureSlot?.empId ? [d.lectureSlot] : [];
      lSlots.filter(s => s.empId).forEach((s, i) => {
        addRow(s.empId, s.empName, s.designation,
          { ...base, type: 'L', slot: i + 1, hours: s.hours || d.fixedL });
      });

      // Tutorial slots
      (d.tutorialSlots || []).filter(s => s.empId).forEach(s => {
        addRow(s.empId, s.empName, s.designation,
          { ...base, type: 'T', hours: s.hours || d.fixedT });
      });

      // Practical slots
      (d.practicalSlots || []).filter(s => s.empId).forEach(s => {
        addRow(s.empId, s.empName, s.designation,
          { ...base, type: 'P', hours: s.hours || d.fixedP });
      });
    });

    // Add totals
    const sheets = Object.values(map).map(f => ({
      ...f,
      totalHours: f.rows.reduce((sum, r) => sum + (r.hours || 0), 0),
    })).sort((a, b) => a.empId.localeCompare(b.empId));

    sendSuccess(res, sheets, 200);
  } catch (err) { next(err); }
});

// GET /api/allocations/export/course-main-faculty
// Course-wise Main Faculty Workload Export
router.get('/export/course-main-faculty', requireAuth, requireAdmin, exportLimiter, requireAcademicPeriod, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');

    const academicYear = req.query.academicYear || req.headers['x-academic-year'] || req.academicPeriod?.academicYear?.name || 'All';
    const semester = req.query.semester || req.headers['x-semester'] || req.academicPeriod?.academicYearSemester?.semesterType || 'All';
    const program = req.query.program || 'All';
    const format = String(req.query.format || 'excel').toLowerCase();

    logger.info('Exporting course-wise main faculty workload from allocations route', {
      userId: req.user?.id,
      academicYear,
      semester,
      program,
      format
    });

    const rows = await getCourseMainFacultyWorkloadData({ academicYear, semester, program });

    if (format === 'json') {
      return sendSuccess(res, { count: rows.length, rows }, 200);
    }

    const { filename, content, contentType } = await exportCourseMainFacultyToExcel(rows, {
      academicYear,
      semester,
      program,
      format
    });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(content);
  } catch (err) {
    logger.error('Error exporting course-wise main faculty workload', { error: err.message, userId: req.user?.id });
    next(err);
  }
});

// GET /api/allocations/export/csv
// M-12 FIX: Apply export rate limiter
router.get('/export/csv', requireAuth, requireAdmin, exportLimiter, requireAcademicPeriod, async (req, res, next) => {
  try {
    // Disable caching for dynamic data
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    
    const filter = { isDeleted: { $ne: true } };
    Object.assign(filter, req.getPeriodFilter());
    const docs = await CourseAllocation.find(filter).sort({ courseId: 1, year: 1, section: 1 }).lean();

    const esc = (v) => {
      let s = String(v ?? '');
      if (/^[=+@\-\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const headers = ['Course ID','Subject Code','Subject Name','Year','Section',
      'Type','Slot','Emp ID','Faculty Name','Designation','Hours'];
    const rows = [];

    docs.forEach(d => {
      const pushRow = (type, slotIdx, slot) => {
        if (!slot?.empId) return;
        rows.push([
          d.courseId, d.subjectCode, d.subjectName, d.year, d.section,
          type, slotIdx + 1, slot.empId, slot.empName, slot.designation, slot.hours,
        ].map(esc).join(','));
      };

      const lSlots = d.lectureSlots && d.lectureSlots.length > 0
        ? d.lectureSlots
        : d.lectureSlot?.empId ? [d.lectureSlot] : [];
      lSlots.forEach((s, i) => pushRow('L', i, s));
      (d.tutorialSlots  || []).forEach((s, i) => pushRow('T', i, s));
      (d.practicalSlots || []).forEach((s, i) => pushRow('P', i, s));
    });

    const csv = [headers.map(esc).join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="course_allocations.csv"');
    res.send(csv);
  } catch (err) { next(err); }
});

// POST /api/allocations  — upsert (create or update by courseId+year+section)
// ENHANCED: Implements auto-fill and mirror logic for allocation rules
// R1 Auto-Fill: When L.R1 is set, automatically populate T.R1 and P.R1
// R2-R4 Mirror: When T.R2/R3/R4 is set, mirror to P.R2/R3/R4 and vice versa
router.post('/', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  const session = await CourseAllocation.startSession();
  session.startTransaction();
  try {
    const {
      courseId, year: rawYear, section,
      lectureSlot, lectureSlots, tutorialSlots, practicalSlots, semester
    } = req.body;

    const year = normalizeYear(rawYear);

    const semType = req.academicPeriod?.academicYearSemester?.semesterType || semester || req.query?.semester || req.headers['x-semester'];
    const yearName = req.academicPeriod?.academicYear?.name || req.body?.academicYear || req.query?.academicYear || req.headers['x-academic-year'];
    const semId = req.getSemesterId();

    if (!yearName) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'Validation failed: Academic Year is required', 400);
    }

    const abortAndSend = async (sender) => {
      await session.abortTransaction().catch(() => {});
      return sender();
    };

    const allSlots = [
      ...(Array.isArray(lectureSlots) ? lectureSlots : []),
      ...(Array.isArray(tutorialSlots) ? tutorialSlots : []),
      ...(Array.isArray(practicalSlots) ? practicalSlots : []),
      ...(lectureSlot ? [lectureSlot] : []),
    ];
    // Allow whole integers 0..100 to match Workload schema validators
    const badHours = allSlots.some((slot) => slot && slot.hours !== undefined && slot.hours !== '' && slot.hours !== null && (!Number.isInteger(Number(slot.hours)) || Number(slot.hours) < 0 || Number(slot.hours) > 100));
    if (badHours) {
      return abortAndSend(() => sendError(res, 'Slot hours must be a whole integer between 0 and 100.', 400));
    }

    if (!courseId || !year || !section)
      return abortAndSend(() => sendError(res, 'courseId, year, section required.', 400));

    const course = await Course.findOne({ courseId: Number(courseId) }).session(session).lean();
    if (!course)
      return abortAndSend(() => sendNotFound(res, 'Course not found.'));

    const targetSemester = String(semType || semester || course.semester || '').trim().toUpperCase();
    if (String(course.semester || '').trim().toUpperCase() !== targetSemester) {
      return abortAndSend(() => sendError(res, `Course belongs to ${course.semester} semester, but allocation was requested for ${targetSemester} semester.`, 400));
    }

    const cfgKey = (course.program && course.program !== 'B.Tech' && !String(year).startsWith(`${course.program}_`))
      ? `${course.program}_${year}`
      : year;

    const sectionCfg = await getSectionsConfig(yearName, targetSemester);
    const validSections = sectionCfg[cfgKey] || (!course.program || course.program === 'B.Tech' ? sectionCfg[year] : null);
    if (validSections && !validSections.includes(section)) {
      return abortAndSend(() => sendError(res, `Section "${section}" is not valid for ${cfgKey}.`, 400));
    }

    // Validate/enrich each empId in the slots
    const enrichSlot = async (slot) => {
      if (!slot?.empId) return slot;
      const f = await Faculty.findOne({ empId: slot.empId.trim() }).lean();
      if (!f) {
        const err = new Error(`Faculty not found for empId '${slot.empId}'.`);
        err.status = 404;
        throw err;
      }
      const periodStart = req.academicPeriod?.periodStart || req.academicPeriod?.academicYear?.startDate;
      const periodEnd = req.academicPeriod?.periodEnd || req.academicPeriod?.academicYear?.endDate;
      if (periodEnd && f.joiningDate && new Date(f.joiningDate) > new Date(periodEnd)) {
        const err = new Error(`Faculty ${f.name} (${f.empId}) joined after this semester ends and cannot be allocated.`);
        err.status = 400;
        throw err;
      }
      if (periodStart && f.relievingDate && new Date(f.relievingDate) < new Date(periodStart)) {
        const err = new Error(`Faculty ${f.name} (${f.empId}) was relieved before this semester starts and cannot be allocated.`);
        err.status = 400;
        throw err;
      }
      return { empId: f.empId, empName: f.name, designation: f.designation, hours: slot.hours ?? 0 };
    };

    // Support both lectureSlots (array) and legacy lectureSlot (single).
    // Keep fixed row shape so R2/R3/R4 references remain stable.
    const rawLSlots = lectureSlots && lectureSlots.length > 0
      ? normalizeSlots(lectureSlots, 1)
      : lectureSlot?.empId ? normalizeSlots([lectureSlot], 1) : normalizeSlots([], 1);
    let rawTutorialSlots = normalizeSlots(tutorialSlots, 4);
    let rawPracticalSlots = normalizeSlots(practicalSlots, 4);

    if (hasDuplicateEmpId(rawLSlots) || hasDuplicateEmpId(rawTutorialSlots) || hasDuplicateEmpId(rawPracticalSlots)) {
      return abortAndSend(() => sendConflict(res, 'Duplicate faculty slot detected in allocation data.'));
    }

    const enrichedLSlots = await Promise.all(rawLSlots.map(enrichSlot));
    const enrichedLecture = enrichedLSlots[0] || emptySlot();

    let enrichedTutorials = await Promise.all(rawTutorialSlots.map(enrichSlot));
    let enrichedPracticals = await Promise.all(rawPracticalSlots.map(enrichSlot));

    const existing = await CourseAllocation.findOne({ courseId: Number(courseId), year, section, semester: targetSemester, academicYear: yearName, isDeleted: { $ne: true } }).session(session).lean();

    if (req.body?.expectedVersion !== undefined && existing && Number(req.body.expectedVersion) !== Number(existing.__v ?? 0)) {
      return abortAndSend(() => sendConflict(res, 'This allocation was updated concurrently by another user. Please refresh and try again.'));
    }

    // RULE 1: Validate R1 must be eligible for Main Faculty (not TA-only designation) for all types (L, T, P)
    for (const slot of enrichedLSlots) {
      if (slot?.empId && await isTaOnlyDesignationAsync(slot?.designation)) {
        return abortAndSend(() => sendError(res, 'R1 (Main Faculty slot) cannot be assigned to TA-only designations. Enable Main Faculty Mode in Manage Designations or use R2-R4.', 400));
      }
    }

    // Validate R1 in T and P must not be TA-only designation
    if (enrichedTutorials[0]?.empId && await isTaOnlyDesignationAsync(enrichedTutorials[0]?.designation)) {
      return abortAndSend(() => sendError(res, 'Tutorial R1 (Main Faculty slot) cannot be assigned to TA-only designations.', 400));
    }

    if (enrichedPracticals[0]?.empId && await isTaOnlyDesignationAsync(enrichedPracticals[0]?.designation)) {
      return abortAndSend(() => sendError(res, 'Practical R1 (Main Faculty slot) cannot be assigned to TA-only designations.', 400));
    }

    // ENHANCEMENT 1: AUTO-FILL - If L.R1 is set, auto-populate T.R1 and P.R1
    if (enrichedLSlots[0]?.empId) {
      const mainFacultySlot = enrichedLSlots[0];
      enrichedTutorials[0] = mainFacultySlot;
      enrichedPracticals[0] = mainFacultySlot;
    }

    // TA assignment rules for R2-R4 (row index 1..3):
    // 1) TA-only designations are restricted to R2/R3/R4 of Tutorial/Practical.
    // 2) Same TA cannot appear multiple times for the same subject+section or overlap R1 Main Faculty.
    // 3) If a TA already exists in a TA row position (R2-R4), clear before replacing directly.
    const r1EmpIds = new Set([
      String(enrichedLSlots[0]?.empId || '').trim(),
      String(enrichedTutorials[0]?.empId || '').trim(),
      String(enrichedPracticals[0]?.empId || '').trim(),
    ].filter(Boolean));
    const taEmpIds = [];
    const validateTaRules = async (slots, type, existingSlots = []) => {
      for (let idx = 1; idx < slots.length; idx++) {
        const slot = slots[idx];
        const empId = String(slot?.empId || '').trim();
        if (!empId) continue;

        if (r1EmpIds.has(empId)) {
          const err = new Error(`Same faculty (${slot?.empName || empId}) cannot hold both R1 (Main Faculty) and ${type} R${idx + 1} for the same subject and section.`);
          err.status = 409;
          throw err;
        }

        const existingEmpId = String(existingSlots[idx]?.empId || '').trim();
        const existingIsTa = !!existingEmpId && await isTaDesignationAsync(existingSlots[idx]?.designation);
        if (existingIsTa && existingEmpId !== empId) {
          const rowNo = idx + 1;
          const err = new Error('TA already assigned in ' + type + ' row R' + rowNo + '. Clear the row first before assigning another faculty.');
          err.status = 409;
          throw err;
        }

        const isSlotTa = await isTaDesignationAsync(slot?.designation);
        if (!isSlotTa) continue;

        const inAllowedRow = idx >= 1 && idx <= 3;
        if (!inAllowedRow) {
          const err = new Error('TA can only be assigned in ' + type + ' rows R2, R3, or R4.');
          err.status = 400;
          throw err;
        }

        taEmpIds.push(empId);
      }
    };

    await validateTaRules(enrichedTutorials, 'Tutorial', existing?.tutorialSlots || []);
    await validateTaRules(enrichedPracticals, 'Practical', existing?.practicalSlots || []);

    const duplicateTa = taEmpIds.find((empId, index) => taEmpIds.indexOf(empId) !== index);
    if (duplicateTa) {
      return abortAndSend(() => res.status(409).json({
        success: false,
        message: 'Duplicate TA assignment is not allowed for the same subject and section.',
      }));
    }

    // ENHANCEMENT 2: MIRROR LOGIC - Sync T.R2-R4 with P.R2-R4 and vice versa
    // When T is set, copy to P (unless P is already different and has a TA)
    // When P is set, copy to T (unless T is already different and has a TA)
    for (let idx = 1; idx <= 3; idx++) {
      const tSlot = enrichedTutorials[idx];
      const pSlot = enrichedPracticals[idx];
      const tHasEmpId = !!tSlot?.empId;
      const pHasEmpId = !!pSlot?.empId;

      // If T is set and P is empty, mirror T to P
      if (tHasEmpId && !pHasEmpId) {
        enrichedPracticals[idx] = tSlot;
        console.log(`✅ Mirror: T.R${idx + 1} → P.R${idx + 1}`, { empId: tSlot.empId, empName: tSlot.empName });
      }
      // If P is set and T is empty, mirror P to T
      else if (pHasEmpId && !tHasEmpId) {
        enrichedTutorials[idx] = pSlot;
        console.log(`✅ Mirror: P.R${idx + 1} → T.R${idx + 1}`, { empId: pSlot.empId, empName: pSlot.empName });
      }
      // If both are set but different, and the requestor explicitly wants to override, allow it
      // (already validated above that we won't overwrite existing TA assignments without clearing first)
    }

    const doc = await CourseAllocation.findOneAndUpdate(
      { 
        courseId: Number(courseId), 
        year, 
        section, 
        semester: targetSemester,
        academicYear: yearName
      },
      {
        $set: {
          subjectCode:    course.subjectCode,
          subjectName:    course.subjectName,
          shortName:      course.shortName,
          program:        course.program,
          fixedL:         course.L,
          fixedT:         course.T,
          fixedP:         course.P,
          C:              course.C,
          academicYearSemesterId: semId,
          semester:       targetSemester,
          academicYear:   yearName,
          lectureSlots:   enrichedLSlots,
          lectureSlot:    enrichedLecture,
          tutorialSlots:  enrichedTutorials,
          practicalSlots: enrichedPracticals,
          createdBy:      req.user?.id || '',
          isDeleted:      false,
          deletedAt:      null,
        },
        $inc: { __v: 1 },
      },
      { upsert: true, new: true, session }
    ).lean();

    // Bi-directionally sync allocation to Workload collection (R1 Main Faculty and R2, R3, R4 TAs)
    await syncAllocationDocToWorkload(doc, session);

    // Trigger capacity recalculation in a single batch for all affected faculty
    const affectedEmpIds = Array.from(new Set([
      ...enrichedLSlots.map(s => s?.empId),
      ...enrichedTutorials.map(s => s?.empId),
      ...enrichedPracticals.map(s => s?.empId),
      ...(existing?.lectureSlots || []).map(s => s?.empId),
      ...(existing?.tutorialSlots || []).map(s => s?.empId),
      ...(existing?.practicalSlots || []).map(s => s?.empId),
    ].filter(Boolean)));

    if (affectedEmpIds.length > 0) {
      await recalculateCapacityBatch(affectedEmpIds, {
        session,
        updatedBy: req.user?.id,
        semester: doc.semester,
        academicYear: doc.academicYear,
      });
    }

    await session.commitTransaction();

    recordAudit({
      req,
      action: 'ALLOCATION_SAVE',
      resourceType: 'CourseAllocation',
      resourceId: String(doc._id),
      academicYear: doc.academicYear,
      semester: doc.semester,
      summary: `Saved allocation for ${doc.subjectCode} (${doc.year}-${doc.section})`,
      changes: { courseId: doc.courseId, year: doc.year, section: doc.section },
    });

    wsHandler.broadcast({
      type: 'allocations_updated',
      academicYear: doc.academicYear,
      semester: doc.semester,
      courseId: doc.courseId,
      year: doc.year,
      section: doc.section,
    });

    sendCreated(res, toClient(doc));
  } catch (err) {
    await session.abortTransaction().catch(() => {});
    if (err?.status) {
      return res.status(err.status).json({ success: false, message: err.message || 'Validation failed.' });
    }
    next(err);
  } finally {
    session.endSession();
  }
});

// POST /api/allocations/bulk-save  — Batch save allocations (replaces N sequential POST calls)
router.post('/bulk-save', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { items = [], semester: bodySem } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'items array is required.', 400);
    }

    const semType = bodySem || req.academicPeriod?.academicYearSemester?.semesterType || req.query?.semester;
    const yearName = req.academicPeriod?.academicYear?.name || req.body?.academicYear || req.query?.academicYear;
    const semId = req.getSemesterId();
    if (!yearName || !semType) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'Validation failed: Academic Year and Semester are required.', 400);
    }

    const courseIds = Array.from(new Set(items.map(it => Number(it?.courseId || 0)).filter(Boolean)));
    const empIdsInPayload = Array.from(new Set(
      items.flatMap(it => [
        ...(Array.isArray(it?.lectureSlots) ? it.lectureSlots : []),
        ...(Array.isArray(it?.tutorialSlots) ? it.tutorialSlots : []),
        ...(Array.isArray(it?.practicalSlots) ? it.practicalSlots : []),
        ...(it?.lectureSlot ? [it.lectureSlot] : []),
      ].map(s => String(s?.empId || '').trim()).filter(Boolean))
    ));

    const [courses, facultyDocs, sectionCfg, existingAllocs, syncContext] = await Promise.all([
      Course.find({ courseId: { $in: courseIds } }).session(session).lean(),
      empIdsInPayload.length > 0
        ? Faculty.find({ empId: { $in: empIdsInPayload } }).session(session).lean()
        : Promise.resolve([]),
      getSectionsConfig(yearName, semType),
      CourseAllocation.find({
        courseId: { $in: courseIds },
        academicYear: yearName,
        semester: semType,
        isDeleted: { $ne: true },
      }).session(session).lean(),
      buildSyncContext({ academicYear: yearName, semester: semType, courseIds, session }),
    ]);

    const courseMap = new Map(courses.map(c => [Number(c.courseId), c]));
    const facultyMap = new Map(facultyDocs.map(f => [String(f.empId).trim(), f]));
    const existingMap = new Map(existingAllocs.map(a => [`${a.courseId}__${a.year}__${a.section}`, a]));

    const periodStart = req.academicPeriod?.periodStart || req.academicPeriod?.academicYear?.startDate;
    const periodEnd = req.academicPeriod?.periodEnd || req.academicPeriod?.academicYear?.endDate;

    // Cache designation -> isTA / isTA-only across the whole batch
    const taDesigCache = new Map();
    const checkTa = async (desig = '') => {
      const key = String(desig || '').trim().toLowerCase();
      if (!key) return false;
      if (!taDesigCache.has(key)) {
        taDesigCache.set(key, await isTaDesignationAsync(desig));
      }
      return taDesigCache.get(key);
    };
    const taOnlyDesigCache = new Map();
    const checkTaOnly = async (desig = '') => {
      const key = String(desig || '').trim().toLowerCase();
      if (!key) return false;
      if (!taOnlyDesigCache.has(key)) {
        taOnlyDesigCache.set(key, await isTaOnlyDesignationAsync(desig));
      }
      return taOnlyDesigCache.get(key);
    };

    const errors = [];
    const bulkOps = [];
    const docsToSync = [];
    const affectedEmpIds = new Set();

    for (const item of items) {
      const courseId = Number(item?.courseId || 0);
      const year = normalizeYear(item?.year);
      const section = String(item?.section || '').trim();
      const targetSem = item?.semester || semType;

      if (!courseId || !year || !section) {
        errors.push(`Missing courseId, year, or section.`);
        continue;
      }

      const course = courseMap.get(courseId);
      if (!course) {
        errors.push(`Course not found: ${courseId}`);
        continue;
      }
      if (course.semester && course.semester !== targetSem) {
        errors.push(`${course.subjectCode}: belongs to ${course.semester} semester, not ${targetSem}.`);
        continue;
      }

      const cfgKey = (course.program && course.program !== 'B.Tech') ? `${course.program}_${year}` : year;
      const validSections = sectionCfg[cfgKey] || sectionCfg[year];
      if (validSections && !validSections.includes(section)) {
        errors.push(`${course.subjectCode} Sec ${section}: invalid section for ${cfgKey}.`);
        continue;
      }

      const rawL = (Array.isArray(item.lectureSlots) && item.lectureSlots.length > 0)
        ? normalizeSlots(item.lectureSlots, 1)
        : (item.lectureSlot?.empId ? normalizeSlots([item.lectureSlot], 1) : normalizeSlots([], 1));
      const rawT = normalizeSlots(item.tutorialSlots, 4);
      const rawP = normalizeSlots(item.practicalSlots, 4);

      if (hasDuplicateEmpId(rawL) || hasDuplicateEmpId(rawT) || hasDuplicateEmpId(rawP)) {
        errors.push(`${course.subjectCode} Sec ${section}: duplicate faculty in slot array.`);
        continue;
      }

      let itemErr = null;
      const enrichLocal = (slot) => {
        if (!slot?.empId) return emptySlot();
        const eid = String(slot.empId).trim();
        const f = facultyMap.get(eid);
        if (!f) {
          itemErr = `Faculty not found: ${eid}`;
          return emptySlot();
        }
        if (periodEnd && f.joiningDate && new Date(f.joiningDate) > new Date(periodEnd)) {
          itemErr = `${f.name} joined after this semester ends.`;
          return emptySlot();
        }
        if (periodStart && f.relievingDate && new Date(f.relievingDate) < new Date(periodStart)) {
          itemErr = `${f.name} was relieved before this semester starts.`;
          return emptySlot();
        }
        return { empId: f.empId, empName: f.name, designation: f.designation, hours: slot.hours ?? 0 };
      };

      const enrichedL = rawL.map(enrichLocal);
      const enrichedT = rawT.map(enrichLocal);
      const enrichedP = rawP.map(enrichLocal);
      if (itemErr) {
        errors.push(`${course.subjectCode} Sec ${section}: ${itemErr}`);
        continue;
      }

      let taViolation = false;
      for (const slot of enrichedL) {
        if (slot?.empId && await checkTaOnly(slot.designation)) {
          taViolation = true;
          break;
        }
      }
      if (taViolation || (enrichedT[0]?.empId && await checkTaOnly(enrichedT[0].designation)) || (enrichedP[0]?.empId && await checkTaOnly(enrichedP[0].designation))) {
        errors.push(`${course.subjectCode} Sec ${section}: R1 cannot be assigned to TA-only designations.`);
        continue;
      }

      if (enrichedL[0]?.empId) {
        const mainSlot = enrichedL[0];
        enrichedT[0] = mainSlot;
        enrichedP[0] = mainSlot;
      }

      const existing = existingMap.get(`${courseId}__${year}__${section}`);
      const r1EmpIds = new Set([
        String(enrichedL[0]?.empId || '').trim(),
        String(enrichedT[0]?.empId || '').trim(),
        String(enrichedP[0]?.empId || '').trim(),
      ].filter(Boolean));
      const taEmpIds = [];
      let taLockErr = null;
      const checkTaSlots = async (slots = [], existingSlots = [], label) => {
        for (let idx = 1; idx < slots.length; idx++) {
          const slot = slots[idx];
          const eid = String(slot?.empId || '').trim();
          const prevEid = String(existingSlots?.[idx]?.empId || '').trim();
          const prevIsTa = prevEid ? await checkTa(existingSlots[idx]?.designation) : false;
          if (idx >= 1 && prevEid && prevIsTa && eid && eid !== prevEid) {
            taLockErr = `Existing TA assignment in ${label} R${idx + 1} must be cleared first.`;
            return;
          }
          if (!eid) continue;
          if (r1EmpIds.has(eid)) {
            taLockErr = `Same faculty (${slot?.empName || eid}) cannot hold both R1 (Main Faculty) and ${label} R${idx + 1}.`;
            return;
          }
          if (await checkTa(slot?.designation)) {
            if (idx < 1 || idx > 3) {
              taLockErr = `TA can only be assigned in ${label} R2-R4.`;
              return;
            }
            taEmpIds.push(eid);
          }
        }
      };

      await checkTaSlots(enrichedT, existing?.tutorialSlots || [], 'Tutorial');
      if (!taLockErr) await checkTaSlots(enrichedP, existing?.practicalSlots || [], 'Practical');
      if (taLockErr) {
        errors.push(`${course.subjectCode} Sec ${section}: ${taLockErr}`);
        continue;
      }
      if (taEmpIds.find((e, i) => taEmpIds.indexOf(e) !== i)) {
        errors.push(`${course.subjectCode} Sec ${section}: Duplicate TA assignment.`);
        continue;
      }

      for (let idx = 1; idx <= 3; idx++) {
        if (enrichedT[idx]?.empId && !enrichedP[idx]?.empId) enrichedP[idx] = enrichedT[idx];
        else if (enrichedP[idx]?.empId && !enrichedT[idx]?.empId) enrichedT[idx] = enrichedP[idx];
      }

      const docFields = {
        courseId,
        subjectCode: course.subjectCode,
        subjectName: course.subjectName,
        shortName: course.shortName,
        program: course.program,
        year,
        section,
        fixedL: course.L,
        fixedT: course.T,
        fixedP: course.P,
        C: course.C,
        academicYearSemesterId: semId,
        semester: targetSem,
        academicYear: yearName,
        lectureSlots: enrichedL,
        lectureSlot: enrichedL[0] || emptySlot(),
        tutorialSlots: enrichedT,
        practicalSlots: enrichedP,
        createdBy: req.user?.id || '',
        isDeleted: false,
        deletedAt: null,
      };

      bulkOps.push({
        updateOne: {
          filter: { courseId, year, section, semester: targetSem, academicYear: yearName },
          update: { $set: docFields },
          upsert: true,
        },
      });
      docsToSync.push(docFields);

      [
        ...enrichedL.map(s => s?.empId),
        ...enrichedT.map(s => s?.empId),
        ...enrichedP.map(s => s?.empId),
        ...(existing?.lectureSlots || []).map(s => s?.empId),
        ...(existing?.tutorialSlots || []).map(s => s?.empId),
        ...(existing?.practicalSlots || []).map(s => s?.empId),
      ].filter(Boolean).forEach(eid => affectedEmpIds.add(eid));
    }

    if (bulkOps.length > 0) {
      await CourseAllocation.bulkWrite(bulkOps, { session, ordered: false });
      for (const docFields of docsToSync) {
        await syncAllocationDocToWorkload(docFields, session, syncContext);
      }
      if (affectedEmpIds.size > 0) {
        await recalculateCapacityBatch(Array.from(affectedEmpIds), {
          session,
          updatedBy: req.user?.id,
          semester: semType,
          academicYear: yearName,
        });
      }
    }

    await session.commitTransaction();
    session.endSession();

    if (bulkOps.length > 0) {
      recordAudit({
        req,
        action: 'ALLOCATION_BULK_SAVE',
        resourceType: 'CourseAllocation',
        academicYear: yearName,
        semester: semType,
        summary: `Bulk saved ${bulkOps.length} allocation row(s) affecting ${affectedEmpIds.size} faculty`,
        changes: { savedCount: bulkOps.length, errorCount: errors.length },
      });
      wsHandler.broadcast({ type: 'allocations_updated', academicYear: yearName, semester: semType });
    }

    sendSuccess(res, { savedCount: bulkOps.length, errorCount: errors.length, errors }, 200);
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction();
    session.endSession();
    next(err);
  }
});

// DELETE /api/allocations/:id
router.delete('/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const doc = await CourseAllocation.findById(req.params.id);
    if (!doc || (req.query.semester && doc.semester !== req.query.semester && !(req.query.semester === 'ODD' && !doc.semester))) {
      return sendNotFound(res, 'Allocation not found.');
    }

    // Sync removal to Workload collection
    await removeWorkloadsForAllocation({
      courseId: doc.courseId,
      year: doc.year,
      section: doc.section,
      semester: doc.semester,
      academicYear: doc.academicYear,
    });

    // Soft-delete allocation cleanly so historical audit & recovery stay intact
    await CourseAllocation.findByIdAndUpdate(req.params.id, { $set: { isDeleted: true, deletedAt: new Date() } });

    const affectedEmpIds = Array.from(new Set([
      ...(doc.lectureSlots || []).map(s => s?.empId),
      ...(doc.tutorialSlots || []).map(s => s?.empId),
      ...(doc.practicalSlots || []).map(s => s?.empId),
      doc.lectureSlot?.empId,
    ].filter(Boolean)));

    if (affectedEmpIds.length > 0) {
      await recalculateCapacityBatch(affectedEmpIds, { updatedBy: req.user?.id, semester: doc.semester, academicYear: doc.academicYear });
    }

    recordAudit({
      req,
      action: 'ALLOCATION_DELETE',
      resourceType: 'CourseAllocation',
      resourceId: String(doc._id),
      academicYear: doc.academicYear,
      semester: doc.semester,
      summary: `Removed allocation for ${doc.subjectCode} (${doc.year}-${doc.section})`,
      changes: { courseId: doc.courseId, year: doc.year, section: doc.section },
    });

    wsHandler.broadcast({
      type: 'allocations_updated',
      academicYear: doc.academicYear,
      semester: doc.semester,
      courseId: doc.courseId,
      year: doc.year,
      section: doc.section,
    });

    sendSuccess(res, { message: 'Allocation removed.' }, 200);
  } catch (err) { next(err); }
});

module.exports = router;
