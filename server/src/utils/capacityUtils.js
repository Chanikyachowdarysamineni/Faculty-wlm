'use strict';

const mongoose = require('mongoose');
const Faculty = require('../models/Faculty');
const FacultyCapacity = require('../models/FacultyCapacity');
const Workload = require('../models/Workload');
const wsHandler = require('../websocket'); // Adjust path if needed

/**
 * Recalculate status based on remaining hours and utilization percentage
 * @param {Number} remaining - remaining hours
 * @param {Number} utilization - utilization percentage 
 * @returns {String} status - 'Available', 'Nearly Full', 'Full', 'Overloaded'
 */
const getStatus = (remaining, utilization) => {
  if (remaining < 0) return 'Overloaded';
  if (remaining === 0) return 'Full';
  if (utilization >= 80) return 'Nearly Full';
  return 'Available';
};

/**
 * Calculates and updates faculty capacity.
 * Runs atomically inside a transaction.
 * @param {String} empId - The employee ID
 * @param {Object} options - { session, updatedBy }
 */
const recalculateCapacity = async (empId, options = {}) => {
  const session = options.session;
  if (!empId) return;

  const faculty = await Faculty.findOne({ empId }).session(session);
  if (!faculty) return null;

  // We will recalculate for both semesters, or a specific one if provided
  const semestersToProcess = options.semester ? [options.semester] : ['ODD', 'EVEN'];
  const results = [];

  for (const currentSemester of semestersToProcess) {


    // Ensure we have academicYear
    let currentAcademicYear = options.academicYear;
    if (!currentAcademicYear) {
      const AcademicYear = mongoose.model('AcademicYear');
      const currentYrDoc = await AcademicYear.findOne({ isCurrent: true }).session(session)
        || await AcademicYear.findOne({ status: 'ACTIVE' }).session(session)
        || await AcademicYear.findOne({}).session(session);
      if (currentYrDoc) {
        currentAcademicYear = currentYrDoc.name;
      } else {
        currentAcademicYear = process.env.DEFAULT_ACADEMIC_YEAR || '';
      }
    }

    // C-4: Aggregate total allocated hours — exclude cancelled/unallocated/deleted workloads
    const workloads = await Workload.find({
      empId,
      semester: currentSemester,
      academicYear: currentAcademicYear,
      allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
      isDeleted: { $ne: true },
    }).session(session).lean();
    let lectureHours = 0;
    let tutorialHours = 0;
    let practicalHours = 0;
    let allocated = 0;

    for (const w of workloads) {
      const isTa = String(w.facultyRole || 'Main Faculty') === 'TA';
      lectureHours += isTa ? 0 : Number(w.manualL !== undefined && w.manualL !== null ? w.manualL : (w.fixedL || 0));
      tutorialHours += Number(w.manualT !== undefined && w.manualT !== null ? w.manualT : (w.fixedT || 0));
      practicalHours += Number(w.manualP !== undefined && w.manualP !== null ? w.manualP : (w.fixedP || 0));
    }
    allocated = lectureHours + tutorialHours + practicalHours;

    // Get or create FacultyCapacity record
    let capRecord = await FacultyCapacity.findOne({ empId, semester: currentSemester, academicYear: currentAcademicYear }).session(session);
    if (!capRecord) {
      capRecord = new FacultyCapacity({
        empId,
        semester: currentSemester,
        academicYear: currentAcademicYear,
        capacity: (faculty.capacity !== undefined && faculty.capacity !== null) ? Number(faculty.capacity) : require('./designationUtils').getDefaultCapacity(faculty.designation),
      });
    }

    const capacity = capRecord.capacity;
    let remaining = capacity - allocated;

    let workloadPercentage = 0;
    if (capacity > 0) {
      workloadPercentage = (allocated / capacity) * 100;
    }

    workloadPercentage = Math.round(workloadPercentage * 100) / 100;
    const status = getStatus(remaining, workloadPercentage);

    capRecord.allocated = allocated;
    capRecord.remaining = remaining;
    capRecord.workloadPercentage = workloadPercentage;
    capRecord.status = status;
    capRecord.updatedBy = options.updatedBy || 'System';

    await capRecord.save({ session });
    results.push(capRecord);

    if (wsHandler) {
      wsHandler.broadcast({
        type: 'CAPACITY_UPDATE',
        data: {
          empId,
          semester: currentSemester,
          allocated,
          remaining,
          workloadPercentage,
          status,
          capacity,
        },
      });
    }
  }

  return results.length === 1 ? results[0] : results;
};


const recalculateCapacityBatch = async (empIds = [], options = {}) => {
  const session = options.session;
  const uniqueIds = Array.from(new Set((empIds || []).map(id => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  const semestersToProcess = options.semester ? [String(options.semester).trim().toUpperCase()] : ['ODD', 'EVEN'];
  let currentAcademicYear = options.academicYear;
  if (!currentAcademicYear) {
    const AcademicYear = mongoose.model('AcademicYear');
    const yrQuery = AcademicYear.findOne({ isCurrent: true }).lean();
    if (session) yrQuery.session(session);
    const currentYrDoc = await yrQuery
      || await AcademicYear.findOne({ status: 'ACTIVE' }).session(session).lean()
      || await AcademicYear.findOne({}).session(session).lean();
    currentAcademicYear = currentYrDoc?.name || process.env.DEFAULT_ACADEMIC_YEAR || '';
  }

  const facultyQuery = Faculty.find({ empId: { $in: uniqueIds } }).select('empId capacity designation').lean();
  const wlQuery = Workload.find({
    empId: { $in: uniqueIds },
    semester: { $in: semestersToProcess },
    academicYear: currentAcademicYear,
    allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
    isDeleted: { $ne: true },
  }).select('empId semester facultyRole manualL manualT manualP fixedL fixedT fixedP').lean();
  const capQuery = FacultyCapacity.find({
    empId: { $in: uniqueIds },
    semester: { $in: semestersToProcess },
    academicYear: currentAcademicYear,
  }).lean();

  if (session) {
    facultyQuery.session(session);
    wlQuery.session(session);
    capQuery.session(session);
  }

  const [facultyRows, workloadRows, existingCapRows] = await Promise.all([facultyQuery, wlQuery, capQuery]);
  if (facultyRows.length === 0) return [];

  const { getDefaultCapacity } = require('./designationUtils');
  const facultyById = new Map(facultyRows.map(f => [String(f.empId).trim(), f]));

  const allocatedMap = new Map(); // `${empId}__${sem}` -> totalHours
  for (const w of workloadRows) {
    const key = `${String(w.empId).trim()}__${String(w.semester || 'ODD').toUpperCase()}`;
    const isTa = String(w.facultyRole || 'Main Faculty') === 'TA';
    const hrs =
      (isTa ? 0 : Number(w.manualL !== undefined && w.manualL !== null ? w.manualL : (w.fixedL || 0))) +
      Number(w.manualT !== undefined && w.manualT !== null ? w.manualT : (w.fixedT || 0)) +
      Number(w.manualP !== undefined && w.manualP !== null ? w.manualP : (w.fixedP || 0));
    allocatedMap.set(key, (allocatedMap.get(key) || 0) + hrs);
  }

  const existingCapMap = new Map(
    existingCapRows.map(c => [`${String(c.empId).trim()}__${String(c.semester).toUpperCase()}`, c])
  );

  const bulkOps = [];
  const broadcasts = [];
  const updatedBy = options.updatedBy || 'System';

  for (const id of uniqueIds) {
    const fac = facultyById.get(id);
    if (!fac) continue;

    for (const sem of semestersToProcess) {
      const key = `${id}__${sem}`;
      const existing = existingCapMap.get(key);
      const capacity = existing?.capacity !== undefined && existing?.capacity !== null
        ? Number(existing.capacity)
        : ((fac.capacity !== undefined && fac.capacity !== null) ? Number(fac.capacity) : getDefaultCapacity(fac.designation));
      const allocated = allocatedMap.get(key) || 0;
      const remaining = capacity - allocated;
      const workloadPercentage = capacity > 0 ? Math.round(((allocated / capacity) * 100) * 100) / 100 : 0;
      const status = getStatus(remaining, workloadPercentage);

      bulkOps.push({
        updateOne: {
          filter: { empId: id, semester: sem, academicYear: currentAcademicYear },
          update: {
            $set: {
              capacity,
              allocated,
              remaining,
              workloadPercentage,
              status,
              updatedBy,
            },
          },
          upsert: true,
        },
      });

      broadcasts.push({
        type: 'CAPACITY_UPDATE',
        data: { empId: id, semester: sem, allocated, remaining, workloadPercentage, status, capacity },
      });
    }
  }

  if (bulkOps.length > 0) {
    await FacultyCapacity.bulkWrite(bulkOps, session ? { session, ordered: false } : { ordered: false });
  }

  if (wsHandler) {
    for (const payload of broadcasts) {
      wsHandler.broadcast(payload);
    }
  }

  return broadcasts.map(b => b.data);
};

module.exports = {
  getStatus,
  recalculateCapacity,
  recalculateCapacityBatch,
};
