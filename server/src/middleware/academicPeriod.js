const mongoose = require('mongoose');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');

/**
 * Resolves the academic year and semester from request params.
 * Accepts:
 *   - academicYearId (MongoDB ObjectId) — preferred (sent by global fetch interceptor)
 *   - academicYear (string name like "2026-2027") — fallback, resolved via DB lookup
 *   - semester (ODD | EVEN) — required for semester resolution
 *
 * Attaches req.academicPeriod = { academicYear, academicYearSemester } to request.
 * Always tries to resolve the semester — routes can call req.getSemesterId() safely.
 * Soft-fails: never blocks a request with 400 even if context is incomplete.
 */
const requireAcademicPeriod = async (req, res, next) => {
  try {
    const yearId = req.query.academicYearId || req.body?.academicYearId || req.headers['x-academic-year-id'];
    const yearName = req.query.academicYear || req.body?.academicYear || req.headers['x-academic-year'];
    const semType = req.query.semester || req.body?.semester || req.headers['x-semester'];

    // If explicitly requested ALL, pass through without scoping
    if (yearName === 'ALL' || yearId === 'ALL') {
      req.academicPeriod = null;
      req.getPeriodFilter = () => ({});
      req.getSemesterId = () => null;
      return next();
    }

    let academicYear = null;

    // Resolve by ObjectId first (preferred, sent by interceptor)
    if (yearId && mongoose.Types.ObjectId.isValid(yearId)) {
      academicYear = await AcademicYear.findById(yearId).lean();
    }

    // Fallback: resolve by name string (e.g. "2026-2027")
    if (!academicYear && yearName) {
      academicYear = await AcademicYear.findOne({ name: yearName }).lean();
    }

    // Fallback: if no year was explicitly provided, default to currently active academic year
    if (!academicYear && !yearId && !yearName) {
      academicYear = await AcademicYear.findOne({ isCurrent: true, status: 'ACTIVE' }).lean();
      if (!academicYear) {
        academicYear = await AcademicYear.findOne({ isCurrent: true }).lean();
      }
    }

    if (!academicYear) {
      req.academicPeriod = null;
      req.getPeriodFilter = () => ({});
      req.getSemesterId = () => null;
      return next();
    }

    // Resolve semester
    let academicYearSemester = null;
    if (semType && ['ODD', 'EVEN'].includes(semType)) {
      academicYearSemester = await AcademicYearSemester.findOne({
        academicYearId: academicYear._id,
        semesterType: semType
      }).lean();
    }

    // If semester still not found, try to get the default (first) semester for this year
    if (!academicYearSemester) {
      academicYearSemester = await AcademicYearSemester.findOne({
        academicYearId: academicYear._id
      }).lean();
    }

    const { getSemesterPeriodDates } = require('../utils/academicPeriodUtils');
    const periodDates = getSemesterPeriodDates({
      academicYear,
      semesterType: semType || academicYearSemester?.semesterType,
      academicYearSemester
    });

    req.academicPeriod = {
      academicYear,
      academicYearSemester,
      periodStart: periodDates.periodStart,
      periodEnd: periodDates.periodEnd,
      semester: periodDates.semester
    };

    req.getPeriodDates = () => periodDates;

    // Helper: safely get semester ObjectId or null
    req.getSemesterId = () => academicYearSemester?._id || null;

    // Helper: generate query filter matching both new structure and legacy data
    req.getPeriodFilter = () => {
      const yearNameStr = academicYear.name;
      const semStr = academicYearSemester ? academicYearSemester.semesterType : (semType );
      const sid = req.getSemesterId();
      if (sid) {
        return {
          $or: [
            { academicYearSemesterId: sid },
            { academicYear: yearNameStr, semester: semStr }
          ]
        };
      }
      return { academicYear: yearNameStr, semester: semStr };
    };

    // Prevent write operations on closed/archived periods (and protect non-admin writes on inactive years)
    const isWriteMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (isWriteMethod) {
      if (academicYear.status === 'ARCHIVED') {
        return res.status(403).json({
          success: false,
          message: 'This academic year is archived and is read-only.'
        });
      }
      if (academicYearSemester && academicYearSemester.status === 'CLOSED') {
        return res.status(403).json({
          success: false,
          message: 'This semester is closed and is read-only.'
        });
      }
      const isAdminCaller = req.user && (
        String(req.user.role || '').toLowerCase() === 'admin' ||
        req.user.canAccessAdmin === true
      );
      if (req.user && !isAdminCaller && academicYear.status && academicYear.status !== 'ACTIVE') {
        return res.status(403).json({
          success: false,
          message: 'Only active academic periods allow faculty changes.'
        });
      }
    }

    next();
  } catch (error) {
    console.error('requireAcademicPeriod Error:', error);
    req.academicPeriod = null;
    req.getPeriodFilter = () => ({});
    req.getSemesterId = () => null;
    next(); // Soft-fail — never block a request
  }
};

module.exports = requireAcademicPeriod;
