'use strict';

const express = require('express');
const router = express.Router();
const { sendError, sendValidationError } = require('../utils/response');
const mongoose = require('mongoose');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireAdmin, requireSelfOrAdmin } = require('../middleware/auth');
const Faculty = require('../models/Faculty');
const FacultyCapacity = require('../models/FacultyCapacity');
const AcademicYear = require('../models/AcademicYear');
const { recalculateCapacity, recalculateCapacityBatch } = require('../utils/capacityUtils');
const { getDefaultCapacityAsync } = require('../utils/designationUtils');

const resolvePeriodParams = async (req) => {
  let academicYear = String(req.query.academicYear || req.body?.academicYear || req.headers['x-academic-year'] || '').trim();
  const semester = String(req.query.semester || req.body?.semester || req.headers['x-semester'] || 'ODD').trim().toUpperCase();
  if (!academicYear) {
    const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
    academicYear = currentYear?.name || '';
  }
  return { academicYear, semester };
};

// 1. GET Faculty Capacity (IDOR protected: self or admin)
router.get('/:empId/capacity', requireAuth, requireSelfOrAdmin, async (req, res, next) => {
  try {
    const faculty = await Faculty.findOne({ empId: req.params.empId }).lean();
    if (!faculty) return sendError(res, 'Faculty not found', 404);

    const { academicYear, semester } = await resolvePeriodParams(req);
    const capQuery = { empId: req.params.empId, semester };
    if (academicYear) capQuery.academicYear = academicYear;
    const capDoc = await FacultyCapacity.findOne(capQuery).lean();

    const capacity = capDoc?.capacity ?? faculty.capacity;
    const allocated = capDoc?.allocated ?? (faculty.allocated || 0);
    const remaining = capDoc?.remaining ?? (capacity - allocated);

    return res.json({
      success: true,
      data: {
        capacity,
        allocated,
        remaining,
        workloadPercentage: capDoc?.workloadPercentage ?? (faculty.workloadPercentage || 0),
        status: capDoc?.status || faculty.status || 'Available',
        updatedBy: capDoc?.updatedBy || faculty.updatedBy || 'System',
        updatedAt: capDoc?.updatedAt || faculty.updatedAt
      }
    });
  } catch (err) {
    next(err);
  }
});

// 2. PUT Update Capacity
router.put(
  '/:empId/capacity',
  requireAuth,
  requireAdmin,
  [
    body('capacity').isNumeric().withMessage('Must be a number').notEmpty(),
    body('reason').optional().isString()
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return sendValidationError(res, errors.array());

    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const empId = req.params.empId;
      const { capacity, reason } = req.body;

      if (capacity < 1 || capacity > 60 || !Number.isInteger(Number(capacity))) {
         throw new Error("Capacity must be an integer between 1 and 60.");
      }

      const faculty = await Faculty.findOne({ empId }).session(session);
      if (!faculty) throw new Error('Faculty not found');

      const oldCapacity = faculty.capacity;

      const adminEmpId = req.user.id || req.user.empId || 'system';
      faculty.capacity = Number(capacity);
      faculty.updatedBy = adminEmpId;
      await faculty.save({ session });

      const { academicYear, semester } = await resolvePeriodParams(req);
      await FacultyCapacity.findOneAndUpdate(
        { empId, semester, ...(academicYear ? { academicYear } : {}) },
        { $set: { capacity: Number(capacity), updatedBy: adminEmpId, ...(academicYear ? { academicYear } : {}) } },
        { upsert: true, session }
      );

      // Recalculate
      const updatedFaculty = await recalculateCapacity(empId, { session, updatedBy: adminEmpId, academicYear, semester });



      await session.commitTransaction();
      res.json({ success: true, data: updatedFaculty });
    } catch (err) {
      await session.abortTransaction();
      if (err.message === 'Faculty not found') return sendError(res, err.message, 404);
      if (err.message === 'Capacity must be an integer between 1 and 60.') return sendError(res, err.message, 400);
      next(err);
    } finally {
      session.endSession();
    }
  }
);

// 3. POST Reset Capacity
router.post('/:empId/reset-capacity', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const empId = req.params.empId;
    const faculty = await Faculty.findOne({ empId }).session(session);
    if (!faculty) throw new Error('Faculty not found');

    const oldCapacity = faculty.capacity;

    const adminEmpId = req.user.id || req.user.empId || 'system';
    const defaultCap = await getDefaultCapacityAsync(faculty.designation);
    faculty.capacity = defaultCap;
    faculty.updatedBy = adminEmpId;
    await faculty.save({ session });

    const { academicYear, semester } = await resolvePeriodParams(req);
    await FacultyCapacity.findOneAndUpdate(
      { empId, semester, ...(academicYear ? { academicYear } : {}) },
      { $set: { capacity: defaultCap, updatedBy: adminEmpId, ...(academicYear ? { academicYear } : {}) } },
      { upsert: true, session }
    );

    const updatedFaculty = await recalculateCapacity(empId, { session, updatedBy: adminEmpId, academicYear, semester });



    await session.commitTransaction();
    res.json({ success: true, data: updatedFaculty });
  } catch (err) {
    await session.abortTransaction();
    if (err.message === 'Faculty not found') return sendError(res, err.message, 404);
    next(err);
  } finally {
    session.endSession();
  }
});

// 4. POST Bulk Upload Capacity
router.post('/bulk-capacity', requireAuth, requireAdmin, async (req, res, next) => {
  if (!Array.isArray(req.body.data)) {
    return sendError(res, 'Invalid payload, expected { data: [] }', 400);
  }

  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    let successCount = 0;
    const errors = [];
    const { academicYear, semester } = await resolvePeriodParams(req);
    const adminEmpId = req.user.id || req.user.empId || 'system';
    const validEntries = req.body.data.filter(item => item?.empId && item?.capacity != null);
    const empIds = Array.from(new Set(validEntries.map(e => String(e.empId).trim())));

    const existingFac = await Faculty.find({ empId: { $in: empIds } }).select('empId').session(session).lean();
    const existingSet = new Set(existingFac.map(f => String(f.empId).trim()));

    const facBulkOps = [];
    const capBulkOps = [];
    const syncedIds = [];

    for (const item of req.body.data) {
      const empId = item?.empId ? String(item.empId).trim() : '';
      const capacity = item?.capacity;
      if (!empId || capacity == null) {
        errors.push(`Missing data for entry: ${JSON.stringify(item)}`);
        continue;
      }
      if (!existingSet.has(empId)) {
        errors.push(`Faculty not found: ${empId}`);
        continue;
      }
      const capNum = Number(capacity);
      if (!Number.isInteger(capNum) || capNum < 1 || capNum > 60) {
        errors.push(`Invalid capacity "${capacity}" for ${empId}. Must be an integer between 1 and 60.`);
        continue;
      }
      facBulkOps.push({
        updateOne: {
          filter: { empId },
          update: { $set: { capacity: capNum, updatedBy: adminEmpId } },
        },
      });
      capBulkOps.push({
        updateOne: {
          filter: { empId, semester, ...(academicYear ? { academicYear } : {}) },
          update: { $set: { capacity: capNum, updatedBy: adminEmpId, ...(academicYear ? { academicYear } : {}) } },
          upsert: true,
        },
      });
      syncedIds.push(empId);
      successCount++;
    }

    if (facBulkOps.length > 0) {
      await Faculty.bulkWrite(facBulkOps, { session, ordered: false });
      await FacultyCapacity.bulkWrite(capBulkOps, { session, ordered: false });
      await recalculateCapacityBatch(syncedIds, { session, updatedBy: adminEmpId, academicYear, semester });
    }

    await session.commitTransaction();
    res.json({ success: true, message: `Successfully updated ${successCount} faculties.`, errors });
  } catch (err) {
    await session.abortTransaction();
    next(err);
  } finally {
    session.endSession();
  }
});



module.exports = router;
