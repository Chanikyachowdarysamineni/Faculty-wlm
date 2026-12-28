/**
 * routes/settings.js
 *
 * GET  /api/settings/form-status  — get form open/closed
 * PUT  /api/settings/form-status  — toggle (admin)
 * GET  /api/settings/edit-status  — get edit enabled/disabled
 * PUT  /api/settings/edit-status  — toggle (admin)
 */

'use strict';

const express  = require('express');
const { body, validationResult } = require('express-validator');
const Setting  = require('../models/Setting');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const { mongoose } = require('../db');
const { sendSuccess, sendError, sendValidationError, sendConflict, sendNotFound, sendCreated, sendPaginated } = require('../utils/response');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const requireAcademicPeriod = require('../middleware/academicPeriod');
const wsHandler = require('../websocket');
const cache = require('../utils/cache');

const router = express.Router();

const DEFAULT_SECTIONS = {
  I:   Array.from({ length: 19 }, (_, i) => String(i + 1)),
  II:  Array.from({ length: 22 }, (_, i) => String(i + 1)),
  III: Array.from({ length: 19 }, (_, i) => String(i + 1)),
  // C-5: Year IV has sections 1–19 + 51–59 (matching workloads.js, stats.js and index.js)
  IV:  [...Array.from({ length: 19 }, (_, i) => String(i + 1)), ...Array.from({ length: 9 }, (_, i) => String(51 + i))],
  'M.Tech_I': ['1'],
  'M.Tech_II': ['1']
};

const normalizeSections = (raw) => {
  const base = { ...DEFAULT_SECTIONS };
  if (!raw || typeof raw !== 'object') return base;
  Object.keys(raw).forEach((year) => {
    const list = Array.isArray(raw[year]) ? raw[year] : base[year] || [];
    const cleaned = Array.from(new Set(list.map(v => String(v).trim()).filter(Boolean)));
    base[year] = cleaned.length ? cleaned : (base[year] || []);
  });
  return base;
};

const getSectionsConfig = async (academicYear, semester) => {
  const sem = String(semester || '').toUpperCase().trim();
  const yr = String(academicYear || '').trim();
  const cacheKey = `sections_config:${yr || 'default'}:${sem || 'default'}`;

  return cache.getOrSet(cacheKey, 300, async () => {
    let doc = null;
    if (yr && sem) {
      doc = await Setting.findOne({ key: `sections_config_${yr}_${sem}` }).lean();
    }
    // Strict period isolation: never cross-pollinate between ODD and EVEN semesters
    if (!doc?.value && yr) {
      doc = await Setting.findOne({ key: `sections_config_${yr}` }).lean();
    }
    if (!doc?.value) {
      doc = await Setting.findOne({ key: 'sections_config' }).lean();
    }

    if (!doc?.value) return DEFAULT_SECTIONS;
    try {
      return normalizeSections(JSON.parse(doc.value));
    } catch {
      return DEFAULT_SECTIONS;
    }
  });
};

const saveSectionsConfig = async (sections, academicYear, semester, session = null) => {
  if (!academicYear || !semester) return DEFAULT_SECTIONS;
  const key = `sections_config_${academicYear}_${semester}`;
  const normalized = normalizeSections(sections);
  await Setting.findOneAndUpdate(
    { key },
    { value: JSON.stringify(normalized) },
    { upsert: true, new: true, session }
  );
  await cache.delPrefix('sections_config:');
  return normalized;
};

// GET /api/settings/form-status
router.get('/form-status', requireAuth, async (req, res, next) => {
  try {
    const semester = req.query.semester ;
    let { academicYear } = req.query;
    if (!academicYear) {
      const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
      academicYear = currentYear ? currentYear.name : null;
    }
    const yearDoc = await AcademicYear.findOne({ name: academicYear }).lean();
    if (!yearDoc) return sendSuccess(res, { formEnabled: false }, 200);

    const semDoc = await AcademicYearSemester.findOne({ academicYearId: yearDoc._id, semesterType: semester }).lean();
    sendSuccess(res, { formEnabled: semDoc ? semDoc.formEnabled : false }, 200);
  } catch (err) { next(err); }
});

// PUT /api/settings/form-status  (admin)
router.put(
  '/form-status',
  requireAuth, requireAdmin,
  [body('formEnabled').isBoolean().withMessage('formEnabled must be a boolean.')],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return sendValidationError(res, errors.array());

      const { formEnabled, semester = 'ODD' } = req.body;
      let { academicYear } = req.body;
      if (!academicYear) {
        const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
        academicYear = currentYear ? currentYear.name : null;
      }
      
      const yearDoc = await AcademicYear.findOne({ name: academicYear }).lean();
      if (!yearDoc) return sendNotFound(res, 'Academic year not found');

      await AcademicYearSemester.findOneAndUpdate(
        { academicYearId: yearDoc._id, semesterType: semester },
        { $set: { formEnabled: Boolean(formEnabled) } },
        { upsert: true, new: true }
      );
      await Setting.findOneAndUpdate(
        { key: 'form_enabled' },
        { value: String(Boolean(formEnabled)) },
        { upsert: true }
      );
      await cache.del('academic_years:all');
      wsHandler.broadcast({ type: 'settings_updated', formEnabled: Boolean(formEnabled) });
      sendSuccess(res, { formEnabled: Boolean(formEnabled) }, 200);
    } catch (err) { next(err); }
  }
);

// GET /api/settings/sections
router.get('/sections', requireAuth, requireAcademicPeriod, async (req, res, next) => {
  try {
    const acYear = req.academicPeriod?.academicYear?.name || req.query.academicYear;
    const sem = req.academicPeriod?.academicYearSemester?.semesterType || req.query.semester;
    const sections = await getSectionsConfig(acYear, sem);
    sendSuccess(res, sections, 200);
  } catch (err) { next(err); }
});

// PUT /api/settings/sections  (admin) - replace full map
router.put('/sections', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const acYear = req.academicPeriod?.academicYear?.name || req.body.academicYear;
    const sem = req.academicPeriod?.academicYearSemester?.semesterType || req.body.semester;
    const current = await getSectionsConfig(acYear, sem);
    const merged = { ...current, ...(req.body?.sections || {}) };
    const sections = await saveSectionsConfig(merged, acYear, sem);
    wsHandler.broadcast({ type: 'sections_updated', academicYear: acYear, semester: sem });
    sendSuccess(res, sections, 200);
  } catch (err) { next(err); }
});

// POST /api/settings/sections/:year  (admin) - add section
router.post('/sections/:year', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const year = String(req.params.year || '').trim();
    const section = String(req.body?.section || '').trim();
    const acYear = req.academicPeriod?.academicYear?.name || req.body.academicYear || req.query.academicYear;
    const sem = req.academicPeriod?.academicYearSemester?.semesterType || req.body.semester || req.query.semester;
    if (!year || !section) {
      return sendError(res, 'year and section are required.', 400);
    }
    const current = await getSectionsConfig(acYear, sem);
    if (!current[year]) current[year] = [];
    if (current[year].includes(section)) {
      return sendConflict(res, 'Section already exists.');
    }
    current[year].push(section);
    const sections = await saveSectionsConfig(current, acYear, sem);
    wsHandler.broadcast({ type: 'sections_updated', academicYear: acYear, semester: sem });
    sendCreated(res, sections);
  } catch (err) { next(err); }
});

// PUT /api/settings/sections/:year/:section  (admin) - rename section
router.put('/sections/:year/:section', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const currentAcYear = req.academicPeriod?.academicYear?.name || req.body.academicYear || req.query.academicYear;
    const currentSem = req.academicPeriod?.academicYearSemester?.semesterType || req.body.semester || req.query.semester;
    const year = String(req.params.year || '').trim();
    const oldSection = String(req.params.section || '').trim();
    const newSection = String(req.body?.newSection || '').trim();
    if (!year || !oldSection || !newSection) {
      return sendError(res, 'year, section and newSection are required.', 400);
    }
    const current = await getSectionsConfig(currentAcYear, currentSem);
    if (!current[year]) return sendError(res, 'Invalid year.', 400);
    const idx = current[year].indexOf(oldSection);
    if (idx < 0) return sendNotFound(res, 'Section not found.');
    if (current[year].includes(newSection) && newSection !== oldSection) {
      return sendConflict(res, 'Section already exists.');
    }
    session.startTransaction();
    current[year][idx] = newSection;
    const isMTechKey = /^M\.Tech_/i.test(year);
    const dbYear = isMTechKey ? year.replace(/^M\.Tech_/i, '') : year;
    const periodClause = {};
    if (currentAcYear) periodClause.academicYear = currentAcYear;
    if (currentSem) periodClause.semester = currentSem;
    const targetQuery = {
      year: isMTechKey ? { $in: [year, dbYear] } : year,
      ...(isMTechKey ? { program: 'M.Tech' } : { program: { $ne: 'M.Tech' } }),
      section: oldSection,
      ...periodClause,
    };
    await Workload.updateMany(targetQuery, { $set: { section: newSection } }, { session });
    await CourseAllocation.updateMany(targetQuery, { $set: { section: newSection } }, { session });
    const normalized = normalizeSections(current);
    await saveSectionsConfig(normalized, currentAcYear, currentSem, session);
    await session.commitTransaction();
    const sections = normalized;
    wsHandler.broadcast({ type: 'sections_updated', academicYear: currentAcYear, semester: currentSem });
    sendSuccess(res, sections, 200);
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction();
    next(err);
  } finally {
    session.endSession(); // L-4: Always end session — covers both success and error paths
  }
});

// DELETE /api/settings/sections/:year/:section  (admin)
router.delete('/sections/:year/:section', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const currentAcYear = req.academicPeriod?.academicYear?.name || req.body.academicYear || req.query.academicYear;
    const currentSem = req.academicPeriod?.academicYearSemester?.semesterType || req.body.semester || req.query.semester;
    const year = String(req.params.year || '').trim();
    const section = String(req.params.section || '').trim();
    const current = await getSectionsConfig(currentAcYear, currentSem);
    if (!current[year]) return sendError(res, 'Invalid year.', 400);
    current[year] = current[year].filter(s => s !== section);
    if (current[year].length === 0) {
      return sendError(res, 'At least one section must remain for a year.', 400);
    }
    session.startTransaction();
    const isMTechDelKey = /^M\.Tech_/i.test(year);
    const dbDelYear = isMTechDelKey ? year.replace(/^M\.Tech_/i, '') : year;
    const delPeriodClause = {};
    if (currentAcYear) delPeriodClause.academicYear = currentAcYear;
    if (currentSem) delPeriodClause.semester = currentSem;
    const delQuery = {
      year: isMTechDelKey ? { $in: [year, dbDelYear] } : year,
      ...(isMTechDelKey ? { program: 'M.Tech' } : { program: { $ne: 'M.Tech' } }),
      section,
      ...delPeriodClause,
    };
    const affectedWorkloads = await Workload.find(delQuery).select('empId').session(session).lean();
    await Workload.updateMany(
      { ...delQuery, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, deletedAt: new Date(), allocationStatus: 'CANCELLED' } },
      { session, skipAllocationSync: true }
    );
    await CourseAllocation.updateMany(
      delQuery,
      { $set: { isDeleted: true, deletedAt: new Date() } },
      { session }
    );
    const normalized = normalizeSections(current);
    await saveSectionsConfig(normalized, currentAcYear, currentSem, session);
    await session.commitTransaction();

    const affectedEmpIds = Array.from(new Set(affectedWorkloads.map(w => String(w.empId || '').trim()).filter(Boolean)));
    if (affectedEmpIds.length > 0) {
      const { recalculateCapacityBatch } = require('../utils/capacityUtils');
      await recalculateCapacityBatch(affectedEmpIds, { updatedBy: req.user?.id, academicYear: currentAcYear, semester: currentSem }).catch(() => {});
    }
    const sections = normalized;
    wsHandler.broadcast({ type: 'sections_updated', academicYear: currentAcYear, semester: currentSem });
    sendSuccess(res, sections, 200);
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction();
    next(err);
  } finally {
    session.endSession();
  }
});

// GET /api/settings/edit-status
router.get('/edit-status', requireAuth, async (req, res, next) => {
  try {
    const semester = req.query.semester ;
    let { academicYear } = req.query;
    if (!academicYear) {
      const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
      academicYear = currentYear ? currentYear.name : null;
    }
    const yearDoc = await AcademicYear.findOne({ name: academicYear }).lean();
    if (!yearDoc) return sendSuccess(res, { editEnabled: false }, 200);

    const semDoc = await AcademicYearSemester.findOne({ academicYearId: yearDoc._id, semesterType: semester }).lean();
    sendSuccess(res, { editEnabled: semDoc ? semDoc.editEnabled : false }, 200);
  } catch (err) { next(err); }
});

// PUT /api/settings/edit-status  (admin)
router.put(
  '/edit-status',
  requireAuth, requireAdmin,
  [body('editEnabled').isBoolean().withMessage('editEnabled must be a boolean.')],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return sendValidationError(res, errors.array());

      const { editEnabled, semester = 'ODD' } = req.body;
      let { academicYear } = req.body;
      if (!academicYear) {
        const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
        academicYear = currentYear ? currentYear.name : null;
      }
      
      const yearDoc = await AcademicYear.findOne({ name: academicYear }).lean();
      if (!yearDoc) return sendNotFound(res, 'Academic year not found');

      await AcademicYearSemester.findOneAndUpdate(
        { academicYearId: yearDoc._id, semesterType: semester },
        { $set: { editEnabled: Boolean(editEnabled) } },
        { upsert: true, new: true }
      );
      await Setting.findOneAndUpdate(
        { key: 'edit_enabled' },
        { value: String(Boolean(editEnabled)) },
        { upsert: true }
      );
      await cache.del('academic_years:all');
      wsHandler.broadcast({ type: 'settings_updated', editEnabled: Boolean(editEnabled) });
      sendSuccess(res, { editEnabled: Boolean(editEnabled) }, 200);
    } catch (err) { next(err); }
  }
);

module.exports = router;

