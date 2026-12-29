const express = require('express');
const router = express.Router();
const { sendError } = require('../utils/response');
const mongoose = require('mongoose');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const requireAcademicPeriod = require('../middleware/academicPeriod');
const CourseWorkloadPlan = require('../models/CourseWorkloadPlan');
const CourseOffering = require('../models/CourseOffering');
const Course = require('../models/Course');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');

// Helper to resolve academic period from context, query, headers, body, or fallback to current DB active
const resolvePeriod = async (req) => {
  let semId = req.getSemesterId ? req.getSemesterId() : null;
  let semType = req.academicPeriod?.academicYearSemester?.semesterType;
  let academicYearId = req.academicPeriod?.academicYear?._id;
  let academicYearName = req.academicPeriod?.academicYear?.name;

  if (semId && semType && academicYearId) {
    return { semId, semType, academicYearId, academicYearName: academicYearName || req.academicPeriod?.academicYear?.name };
  }

  // Resolve from query, body, or headers
  const ayId = req.query.academicYearId || req.body?.academicYearId || req.headers['x-academic-year-id'];
  const ayName = req.query.academicYear || req.body?.academicYear || req.headers['x-academic-year'];
  const semName = req.query.semester || req.body?.semester || req.headers['x-semester'];

  let ayDoc = null;
  if (ayId && mongoose.Types.ObjectId.isValid(ayId)) {
    ayDoc = await AcademicYear.findById(ayId).lean();
  }
  if (!ayDoc && ayName) {
    ayDoc = await AcademicYear.findOne({ name: ayName }).lean();
  }
  if (!ayDoc) {
    ayDoc = await AcademicYear.findOne({ isCurrent: true }).lean() || await AcademicYear.findOne({ status: 'ACTIVE' }).lean();
  }

  if (ayDoc) {
    academicYearId = ayDoc._id;
    academicYearName = ayDoc.name;
    const targetSem = semName ? String(semName).toUpperCase() : 'ODD';
    let semDoc = await AcademicYearSemester.findOne({
      academicYearId: ayDoc._id,
      semesterType: targetSem
    }).lean();

    if (!semDoc) {
      semDoc = await AcademicYearSemester.findOne({
        academicYearId: ayDoc._id,
        status: 'ACTIVE'
      }).lean() || await AcademicYearSemester.findOne({
        academicYearId: ayDoc._id
      }).lean();
    }

    if (semDoc) {
      semId = semDoc._id;
      semType = semDoc.semesterType;
    }
  }

  return { semId, semType, academicYearId, academicYearName };
};

// GET /api/course-workload-plan
// Fetch all workload plans for the active semester, outer joined with CourseOfferings
router.get('/', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.set('Pragma', 'no-cache');
  try {
    const { semId, semType, academicYearId, academicYearName } = await resolvePeriod(req);
    
    if (!semId || !semType || !academicYearId) {
      return res.json({ success: true, data: [] });
    }

    // Auto-sync: Ensure all active courses for this academic period have a CourseOffering
    if (academicYearName && semType) {
      try {
        const escapedSem = String(semType).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const activeCourses = await Course.find({
          academicYear: academicYearName,
          semester: new RegExp(`^${escapedSem}$`, 'i'),
          isDeleted: { $ne: true }
        }).lean();

        const existingOfferings = await CourseOffering.find({
          academicYearSemesterId: semId
        }).select('courseId').lean();

        const existingCourseIds = new Set(existingOfferings.map(o => o.courseId.toString()));
        const missingOfferings = [];

        for (const ac of activeCourses) {
          if (!existingCourseIds.has(ac._id.toString())) {
            missingOfferings.push({
              academicYearSemesterId: semId,
              courseId: ac._id,
              credits: ac.C || 0,
              L: ac.L || 0,
              T: ac.T || 0,
              P: ac.P || 0,
              status: 'Active'
            });
          } else {
            await CourseOffering.updateOne(
              { academicYearSemesterId: semId, courseId: ac._id },
              { $set: { L: ac.L || 0, T: ac.T || 0, P: ac.P || 0, credits: ac.C || 0, status: 'Active' } }
            );
          }
        }

        if (missingOfferings.length > 0) {
          await CourseOffering.insertMany(missingOfferings);
        }

        // Auto-cancel offerings for deleted courses or courses no longer in this period
        const activeCourseIdsSet = new Set(activeCourses.map(c => c._id.toString()));
        await CourseOffering.updateMany(
          {
            academicYearSemesterId: semId,
            courseId: { $nin: Array.from(activeCourseIdsSet) },
            status: { $ne: 'Cancelled' }
          },
          { $set: { status: 'Cancelled' } }
        );
      } catch (syncErr) {
        console.warn('Course offering sync error:', syncErr.message);
      }
    }

    // Get all active course offerings for this semester
    let offerings = await CourseOffering.find({ 
      academicYearSemesterId: semId, 
      status: { $ne: 'Cancelled' }
    }).populate('courseId').lean();

    // Filter out offerings where the course was deleted, archived, or does not match period
    offerings = offerings.filter(o => {
      if (!o.courseId) return false;
      if (o.courseId.isDeleted === true) return false;
      if (o.courseId.status === 'Archived' || o.courseId.status === 'Inactive') return false;
      if (academicYearName && o.courseId.academicYear && o.courseId.academicYear !== academicYearName) return false;
      if (semType && o.courseId.semester && o.courseId.semester.toUpperCase() !== semType.toUpperCase()) return false;
      return true;
    });

    // Get all plans strictly for active offerings in this academic year + semester
    const activeOfferingIds = offerings.map(o => o._id);
    const plans = await CourseWorkloadPlan.find({
      academicYearId,
      semesterType: semType,
      courseOfferingId: { $in: activeOfferingIds }
    }).lean();

    const planMap = {};
    plans.forEach(p => {
      planMap[p.courseOfferingId.toString()] = p;
    });

    const result = offerings.map(offering => {
      const course = offering.courseId || {};
      const plan = planMap[offering._id.toString()] || {};

      const L = (course.L !== undefined && course.L !== null) ? Number(course.L) : (Number(offering.L) || 0);
      const T = (course.T !== undefined && course.T !== null) ? Number(course.T) : (Number(offering.T) || 0);
      const P = (course.P !== undefined && course.P !== null) ? Number(course.P) : (Number(offering.P) || 0);
      const C = (course.C !== undefined && course.C !== null) ? Number(course.C) : (Number(offering.credits) || 0);

      const tpBatches = plan.tpBatches || 0;
      const noOfSections = plan.noOfSections || 0;
      const studentStrength = plan.studentStrength || 0;

      const totalL = noOfSections * L;
      const totalT = T * tpBatches * noOfSections;
      const totalP = P * tpBatches * noOfSections;
      const total = totalL + totalT + totalP;

      return {
        _id: plan._id || null,
        courseOfferingId: offering._id,
        program: course.program || '',
        year: course.year || '',
        semester: semType,
        subjectName: course.subjectName || '',
        shortName: course.shortName || '',
        subjectCode: course.subjectCode || '',
        courseType: course.courseType || '',
        L,
        T,
        P,
        C,
        tpBatches,
        noOfSections,
        studentStrength,
        totalL,
        totalT,
        totalP,
        total
      };
    });

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

// PUT /api/course-workload-plan/:courseOfferingId
// Upsert a workload plan
router.put('/:courseOfferingId', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const { semType, academicYearId } = await resolvePeriod(req);
    const { courseOfferingId } = req.params;
    const { tpBatches, noOfSections, studentStrength } = req.body;

    if (!semType || !academicYearId) {
      return sendError(res, 'Validation failed: Academic period could not be resolved.', 400);
    }

    const plan = await CourseWorkloadPlan.findOneAndUpdate(
      { academicYearId, semesterType: semType, courseOfferingId },
      {
        $set: {
          tpBatches: Math.max(0, Number(tpBatches) || 0),
          noOfSections: Math.max(0, Number(noOfSections) || 0),
          studentStrength: Math.max(0, Number(studentStrength) || 0),
          updatedBy: req.user?._id?.toString() || 'Admin'
        }
      },
      { new: true, upsert: true }
    );

    res.json({ success: true, message: 'Saved successfully', data: plan });
  } catch (err) {
    next(err);
  }
});

// PUT /api/course-workload-plan/bulk
// Upsert multiple workload plans
router.put('/bulk/update', requireAuth, requireAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const { semType, academicYearId } = await resolvePeriod(req);
    const { items } = req.body;

    if (!semType || !academicYearId) {
      return sendError(res, 'Validation failed: Academic period could not be resolved.', 400);
    }
    
    if (!Array.isArray(items)) {
      return sendError(res, 'Validation failed: items must be an array.', 400);
    }

    const bulkOps = items.map(item => {
      const setFields = {
        updatedBy: req.user?._id?.toString() || 'Admin'
      };
      const setOnInsertFields = {};
      ['tpBatches', 'noOfSections', 'studentStrength'].forEach((field) => {
        if (item[field] !== undefined && item[field] !== null && item[field] !== '') {
          setFields[field] = Math.max(0, Number(item[field]) || 0);
        } else if (item[field] === '') {
          setFields[field] = 0;
        } else {
          setOnInsertFields[field] = 0;
        }
      });

      const updateDoc = { $set: setFields };
      if (Object.keys(setOnInsertFields).length > 0) {
        updateDoc.$setOnInsert = setOnInsertFields;
      }

      return {
        updateOne: {
          filter: {
            academicYearId,
            semesterType: semType,
            courseOfferingId: item.courseOfferingId
          },
          update: updateDoc,
          upsert: true
        }
      };
    });

    if (bulkOps.length > 0) {
      await CourseWorkloadPlan.bulkWrite(bulkOps);
    }

    res.json({ success: true, message: 'Saved successfully' });
  } catch (err) {
    next(err);
  }
});


module.exports = router;
