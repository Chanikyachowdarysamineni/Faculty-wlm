'use strict';

/**
 * utils/conflictDetector.js
 *
 * Detects scheduling, role-duplication, overload, and referential-integrity conflicts
 * across workloads, allocations, faculty, and courses for an academic period.
 */

const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const Faculty = require('../models/Faculty');
const Course = require('../models/Course');
const FacultyCapacity = require('../models/FacultyCapacity');

/**
 * Check if two scheduleSlots arrays share any overlapping { day, period } slot.
 */
const findSlotOverlap = (slotsA = [], slotsB = []) => {
  if (!Array.isArray(slotsA) || !Array.isArray(slotsB) || !slotsA.length || !slotsB.length) {
    return null;
  }
  const setA = new Set(
    slotsA
      .filter((s) => s && s.day && s.period !== undefined && s.period !== null)
      .map((s) => `${String(s.day).trim().toUpperCase()}__${String(s.period).trim()}`)
  );
  for (const s of slotsB) {
    if (!s || !s.day || s.period === undefined || s.period === null) continue;
    const key = `${String(s.day).trim().toUpperCase()}__${String(s.period).trim()}`;
    if (setA.has(key)) {
      return { day: String(s.day).trim().toUpperCase(), period: String(s.period).trim() };
    }
  }
  return null;
};

/**
 * Check whether candidate scheduleSlots overlap any existing active workload for empId in period.
 */
const checkTimetableSlotConflict = async ({
  empId,
  academicYear,
  semester,
  scheduleSlots = [],
  excludeWorkloadId = null,
  session = null,
}) => {
  if (!empId || !Array.isArray(scheduleSlots) || scheduleSlots.length === 0) {
    return { hasConflict: false, conflict: null };
  }
  const query = {
    empId: String(empId).trim(),
    isDeleted: { $ne: true },
    allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
    'scheduleSlots.0': { $exists: true },
  };
  if (academicYear) query.academicYear = String(academicYear).trim();
  if (semester) query.semester = String(semester).trim().toUpperCase();
  if (excludeWorkloadId) query._id = { $ne: excludeWorkloadId };

  const q = Workload.find(query).select('subjectCode subjectName year section scheduleSlots').lean();
  if (session) q.session(session);
  const existing = await q.exec();

  for (const w of existing) {
    const overlap = findSlotOverlap(scheduleSlots, w.scheduleSlots);
    if (overlap) {
      return {
        hasConflict: true,
        conflict: {
          day: overlap.day,
          period: overlap.period,
          subjectCode: w.subjectCode,
          subjectName: w.subjectName,
          year: w.year,
          section: w.section,
        },
      };
    }
  }

  return { hasConflict: false, conflict: null };
};

/**
 * Read-only period conflict & referential-integrity audit.
 */
const detectPeriodConflicts = async ({ academicYear, semester }) => {
  const periodFilter = { isDeleted: { $ne: true } };
  if (academicYear) periodFilter.academicYear = String(academicYear).trim();
  if (semester) periodFilter.semester = String(semester).trim().toUpperCase();

  const [workloads, allocations, facultyDocs, courseDocs, capDocs] = await Promise.all([
    Workload.find({ ...periodFilter, allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] } }).lean(),
    CourseAllocation.find(periodFilter).lean(),
    Faculty.find().select('empId name isDeleted').lean(),
    Course.find().select('courseId subjectCode isDeleted').lean(),
    FacultyCapacity.find({
      ...(academicYear ? { academicYear: String(academicYear).trim() } : {}),
      ...(semester ? { semester: String(semester).trim().toUpperCase() } : {}),
    }).lean(),
  ]);

  const activeFacultyMap = new Map();
  facultyDocs.forEach((f) => activeFacultyMap.set(String(f.empId).trim(), f));

  const courseMap = new Map();
  courseDocs.forEach((c) => courseMap.set(Number(c.courseId), c));

  const timetableOverlaps = [];
  const sameCourseMultiRole = [];
  const orphanReferences = [];
  const capacityOverloads = [];

  // 1. Timetable & same-course role checks + referential integrity
  const byEmp = new Map();
  const byEmpCourseSec = new Map();

  for (const w of workloads) {
    const eid = String(w.empId || '').trim();
    const cid = Number(w.courseId || 0);

    // Check referential integrity (soft-deleted or missing faculty/course)
    const fac = activeFacultyMap.get(eid);
    if (eid && (!fac || fac.isDeleted)) {
      orphanReferences.push({
        type: 'FACULTY_DELETED_OR_MISSING',
        workloadId: String(w._id),
        empId: eid,
        subjectCode: w.subjectCode,
        year: w.year,
        section: w.section,
      });
    }
    if (cid > 0) {
      const crs = courseMap.get(cid);
      if (!crs || crs.isDeleted) {
        orphanReferences.push({
          type: 'COURSE_DELETED_OR_MISSING',
          workloadId: String(w._id),
          courseId: cid,
          subjectCode: w.subjectCode,
          year: w.year,
          section: w.section,
        });
      }
    }

    // Track same faculty assigned multiple roles in same course+year+section
    const ecsKey = `${eid}__${cid}__${w.year}__${w.section}`;
    const list = byEmpCourseSec.get(ecsKey) || [];
    list.push(w);
    byEmpCourseSec.set(ecsKey, list);

    // Track timetable slot overlaps per faculty
    if (Array.isArray(w.scheduleSlots) && w.scheduleSlots.length > 0) {
      const empWls = byEmp.get(eid) || [];
      for (const prev of empWls) {
        const overlap = findSlotOverlap(w.scheduleSlots, prev.scheduleSlots);
        if (overlap) {
          timetableOverlaps.push({
            empId: eid,
            empName: w.empName,
            day: overlap.day,
            period: overlap.period,
            first: `${prev.subjectCode} (${prev.year}-${prev.section})`,
            second: `${w.subjectCode} (${w.year}-${w.section})`,
          });
        }
      }
      empWls.push(w);
      byEmp.set(eid, empWls);
    }
  }

  for (const [, group] of byEmpCourseSec.entries()) {
    if (group.length > 1) {
      sameCourseMultiRole.push({
        empId: group[0].empId,
        empName: group[0].empName,
        subjectCode: group[0].subjectCode,
        year: group[0].year,
        section: group[0].section,
        roles: group.map((g) => g.facultyRole),
      });
    }
  }

  for (const c of capDocs) {
    if (Number(c.allocated || 0) > Number(c.capacity || 0)) {
      capacityOverloads.push({
        empId: c.empId,
        capacity: c.capacity,
        allocated: c.allocated,
        excess: Number(c.allocated) - Number(c.capacity),
      });
    }
  }

  return {
    summary: {
      totalWorkloads: workloads.length,
      totalAllocations: allocations.length,
      timetableOverlaps: timetableOverlaps.length,
      sameCourseMultiRole: sameCourseMultiRole.length,
      orphanReferences: orphanReferences.length,
      capacityOverloads: capacityOverloads.length,
    },
    timetableOverlaps,
    sameCourseMultiRole,
    orphanReferences,
    capacityOverloads,
  };
};

module.exports = {
  findSlotOverlap,
  checkTimetableSlotConflict,
  detectPeriodConflicts,
};
