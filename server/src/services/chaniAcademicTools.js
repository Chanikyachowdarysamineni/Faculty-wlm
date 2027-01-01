'use strict';

/**
 * services/chaniAcademicTools.js
 *
 * Comprehensive read-only Academic Intelligence tools covering:
 * Academic Years, Semesters, Programs, Departments, Student Years, Sections,
 * Courses, Cross-Module Compound Filters, Allocation Coverage, and Faculty Suitability Suggestions.
 *
 * Rules:
 * - Zero database mutations (read-only Mongoose .find/.findOne/.lean queries).
 * - Deduplicates faculty by unique empId and assignments by unique _id (no double-counting).
 * - Honors TA lecture-hour exclusion (facultyRole === 'TA' -> L = 0).
 * - Strict Academic Year & Semester isolation unless explicit comparison requested.
 */

const Course = require('../models/Course');
const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const Section = require('../models/Section');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const SystemConfig = require('../models/SystemConfig');
const HistoricalSnapshot = require('../models/HistoricalSnapshot');
const Setting = require('../models/Setting');
const Submission = require('../models/Submission');
const CourseOffering = require('../models/CourseOffering');
const CourseWorkloadPlan = require('../models/CourseWorkloadPlan');
const { normalizeYear, normalizeCourseTypeKey } = require('../utils/courseUtils');
const { getChaniConfig } = require('../config/chaniConfig');
const { wrapReadOnlyModel, withQueryTimeout } = require('./chaniReadOnlyDb');

const ROMAN_ORDER = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, 'M.Tech_I': 7, 'M.Tech_II': 8 };

const escapeRegex = (val = '') => String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sanitizeText = (val, maxLen = 120) => {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[${}]/g, '')
    .trim()
    .slice(0, maxLen);
};

const clampLimit = (val, fallback = 50, max = 150) => {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, n);
};

const computeWorkloadHours = (w) => {
  const role = String(w.facultyRole || 'Main Faculty').trim();
  const isTa = role === 'TA';
  const L = isTa ? 0 : Number(w.manualL !== undefined && w.manualL !== null ? w.manualL : (w.fixedL || 0));
  const T = Number(w.manualT !== undefined && w.manualT !== null ? w.manualT : (w.fixedT || 0));
  const P = Number(w.manualP !== undefined && w.manualP !== null ? w.manualP : (w.fixedP || 0));
  return { L, T, P, total: L + T + P, role };
};

const normalizeStudentYearInput = (raw = '') => {
  const clean = sanitizeText(raw, 30);
  if (!clean) return '';
  const norm = normalizeYear(clean);
  if (['I', 'II', 'III', 'IV', 'V', 'VI', 'M.Tech_I', 'M.Tech_II'].includes(norm)) return norm;

  const lower = clean.toLowerCase().replace(/[\s_-]+/g, ' ');
  if (/\b(?:first|1st|one|1)\b/.test(lower)) return lower.includes('m.tech') || lower.includes('mtech') ? 'M.Tech_I' : 'I';
  if (/\b(?:second|2nd|two|2)\b/.test(lower)) return lower.includes('m.tech') || lower.includes('mtech') ? 'M.Tech_II' : 'II';
  if (/\b(?:third|3rd|three|3)\b/.test(lower)) return 'III';
  if (/\b(?:fourth|4th|four|4)\b/.test(lower)) return 'IV';
  if (/\b(?:fifth|5th|five|5)\b/.test(lower)) return 'V';
  if (/\b(?:sixth|6th|six|6)\b/.test(lower)) return 'VI';
  return norm;
};

const getSectionsConfigForPeriod = async (period) => {
  const defaults = { I: [], II: [], III: [], IV: [], 'M.Tech_I': ['1'], 'M.Tech_II': ['1'] };
  const roSetting = wrapReadOnlyModel(Setting);
  let doc = await withQueryTimeout(roSetting.findOne({ key: `sections_config_${period.academicYear}_${period.semester}` }).lean());
  if (!doc) doc = await withQueryTimeout(roSetting.findOne({ key: `sections_config_${period.academicYear}` }).lean());
  if (!doc) doc = await withQueryTimeout(roSetting.findOne({ key: 'sections_config' }).lean());
  if (!doc?.value) return defaults;
  try {
    return { ...defaults, ...JSON.parse(doc.value) };
  } catch {
    return defaults;
  }
};

const parseCourseTypeMode = (courseTypeFilter = '', c = {}) => {
  const f = sanitizeText(courseTypeFilter, 40).toLowerCase();
  if (!f) return true;
  if (f === 'lab' || f === 'laboratory' || f === 'practical') return Number(c.P || 0) > 0;
  if (f === 'theory' || f === 'lecture') return Number(c.L || 0) > 0;
  if (f === 'tutorial') return Number(c.T || 0) > 0;
  if (f === 'de' || f === 'department elective') return normalizeCourseTypeKey(c.courseType) === 'DE';
  if (f === 'mandatory') return normalizeCourseTypeKey(c.courseType) === 'MANDATORY';
  return String(c.courseType || '').toLowerCase().includes(f);
};

/**
 * Shared read-only period bundle across Courses, Workloads, Allocations, Sections, SystemConfig & Faculty dataset.
 */
const loadAcademicPeriodDataset = async (period, coreTools) => {
  const cfg = getChaniConfig();
  const scope = period.scope || { departments: [], programs: [] };
  const isProgAllowed = (prog) => !scope.programs?.length || scope.programs.some(p => p.toLowerCase() === String(prog || 'B.Tech').trim().toLowerCase());
  const isDeptAllowed = (dept) => !scope.departments?.length || scope.departments.some(d => d.toLowerCase() === String(dept || '').trim().toLowerCase());

  const [
    rawCourses,
    rawWorkloads,
    rawAllocations,
    rawSectionDocs,
    sectionsConfig,
    sysConfig,
    facultyDataset,
  ] = await Promise.all([
    withQueryTimeout(
      wrapReadOnlyModel(Course).find({ ...period.periodFilter, isDeleted: { $ne: true } })
        .select('courseId program courseType year subjectCode subjectName shortName L T P C allowedSections semester academicYear')
        .sort({ program: 1, year: 1, subjectCode: 1 })
        .lean(),
      cfg.queryTimeoutMs
    ),
    withQueryTimeout(
      wrapReadOnlyModel(Workload).find({
        ...period.periodFilter,
        isDeleted: { $ne: true },
        allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
      })
        .select('empId empName designation department courseId courseType subjectCode subjectName shortName program year section C facultyRole fixedL fixedT fixedP manualL manualT manualP isVisible allocationStatus allocationRow scheduleSlots academicYear semester')
        .lean(),
      cfg.queryTimeoutMs
    ),
    withQueryTimeout(
      wrapReadOnlyModel(CourseAllocation).find({ ...period.periodFilter, isDeleted: { $ne: true } })
        .select('courseId subjectCode subjectName shortName program year section fixedL fixedT fixedP C lectureSlot lectureSlots tutorialSlots practicalSlots')
        .lean(),
      cfg.queryTimeoutMs
    ),
    withQueryTimeout(
      wrapReadOnlyModel(Section).find({ isDeleted: { $ne: true }, status: { $ne: 'Inactive' } })
        .select('name code department year displayName sectionType')
        .lean(),
      cfg.queryTimeoutMs
    ),
    getSectionsConfigForPeriod(period),
    withQueryTimeout(wrapReadOnlyModel(SystemConfig).findOne({ singletonFlag: 'config' }).lean(), cfg.queryTimeoutMs),
    coreTools.loadPeriodFacultyDataset(period),
  ]);

  const courses = rawCourses.filter(c => isProgAllowed(c.program || 'B.Tech'));
  const workloads = rawWorkloads.filter(w =>
    isProgAllowed(w.program || 'B.Tech') &&
    (!w.department || isDeptAllowed(w.department))
  );
  const allocations = rawAllocations.filter(a => isProgAllowed(a.program || 'B.Tech'));
  const sectionDocs = rawSectionDocs.filter(sd => !sd.department || isDeptAllowed(sd.department));

  const facultyById = new Map(facultyDataset.rows.map(r => [r.empId, r]));
  const courseById = new Map(courses.map(c => [Number(c.courseId), c]));

  const resolveCourseKeyForSection = (c) => {
    const prog = String(c.program || 'B.Tech').trim();
    const yr = normalizeYear(c.year || 'I');
    if (prog !== 'B.Tech' && yr.startsWith(`${prog}_`)) {
      return { program: prog, studentYear: yr.slice(prog.length + 1), cfgKey: yr };
    }
    return {
      program: prog,
      studentYear: yr,
      cfgKey: prog && prog !== 'B.Tech' ? `${prog}_${yr}` : yr,
    };
  };

  // Discover programs dynamically from DB (strictly respecting configured admin program scope)
  const programsSet = new Set();
  (sysConfig?.programs || []).filter(p => p && p.isActive !== false).forEach(p => {
    const val = String(p.value || p.name || '').trim();
    if (val && isProgAllowed(val)) programsSet.add(val);
  });
  courses.forEach(c => { if (c.program && isProgAllowed(c.program)) programsSet.add(String(c.program).trim()); });
  workloads.forEach(w => { if (w.program && w.program !== 'Other' && isProgAllowed(w.program)) programsSet.add(String(w.program).trim()); });
  if (programsSet.size === 0) programsSet.add(scope.programs?.[0] || 'B.Tech');

  // Helper: get configured sections for (program, studentYear)
  const getSectionsForProgYear = (program, studentYear) => {
    const prog = String(program || 'B.Tech').trim();
    const yr = normalizeYear(studentYear || 'I');
    const cleanYr = prog !== 'B.Tech' && yr.startsWith(`${prog}_`) ? yr.slice(prog.length + 1) : yr;
    const cfgKey = prog && prog !== 'B.Tech' ? `${prog}_${cleanYr}` : cleanYr;
    const list = new Set(sectionsConfig[cfgKey] || (!prog || prog === 'B.Tech' ? sectionsConfig[cleanYr] : []) || []);

    // Include Section collection records matching year (defaulting CSE -> programs if matching)
    sectionDocs.forEach(sd => {
      const sdYr = normalizeYear(sd.year);
      if (sdYr === cleanYr || sdYr === cfgKey) {
        if (!prog || prog === 'B.Tech' || sd.department === prog) {
          list.add(String(sd.name).trim());
        }
      }
    });

    // Include any section appearing in active workloads/courses
    workloads.forEach(w => {
      if (String(w.program || 'B.Tech').trim() === prog && normalizeYear(w.year) === cleanYr && w.section) {
        list.add(String(w.section).trim());
      }
    });

    return Array.from(list).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
  };

  return {
    period,
    courses,
    workloads,
    allocations,
    sectionDocs,
    sectionsConfig,
    sysConfig,
    facultyRows: facultyDataset.rows,
    facultyById,
    courseById,
    programs: Array.from(programsSet).sort(),
    resolveCourseKeyForSection,
    getSectionsForProgYear,
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// Academic Year & Semester Intelligence Tools
// ─────────────────────────────────────────────────────────────────────────────

const getAcademicYearDetails = async ({ academicYear = '' } = {}, periodArg = {}, coreTools) => {
  const period = academicYear
    ? await coreTools.resolveValidatedPeriod({ academicYear, semester: periodArg.semester, scope: periodArg.scope })
    : (periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg));

  const [oddPeriod, evenPeriod] = await Promise.all([
    coreTools.resolveValidatedPeriod({ academicYear: period.academicYear, semester: 'ODD', scope: period.scope }).catch(() => null),
    coreTools.resolveValidatedPeriod({ academicYear: period.academicYear, semester: 'EVEN', scope: period.scope }).catch(() => null),
  ]);

  const [oddDs, evenDs, snapshots] = await Promise.all([
    oddPeriod ? loadAcademicPeriodDataset(oddPeriod, coreTools) : null,
    evenPeriod ? loadAcademicPeriodDataset(evenPeriod, coreTools) : null,
    HistoricalSnapshot.find({ academicYear: period.academicYear })
      .select('academicYear semester snapshotType stats createdAt')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  const buildSemStats = (ds) => {
    if (!ds) return null;
    const totalCourses = ds.courses.length;
    const allocatedCourseIds = new Set(ds.workloads.map(w => Number(w.courseId)).filter(id => id > 0));
    const uniqueSections = new Set();
    ds.programs.forEach(p => {
      const yrs = Array.from(new Set(ds.courses.filter(c => c.program === p).map(c => ds.resolveCourseKeyForSection(c).studentYear)));
      yrs.forEach(y => ds.getSectionsForProgYear(p, y).forEach(s => uniqueSections.add(`${p}__${y}__${s}`)));
    });
    const totalAssigned = ds.facultyRows.reduce((s, f) => s + f.assignedHours, 0);
    const totalTarget = ds.facultyRows.reduce((s, f) => s + f.targetCapacity, 0);
    return {
      semester: ds.period.semester,
      status: ds.period.semesterStatus,
      facultyCount: ds.facultyRows.length,
      programCount: ds.programs.length,
      programs: ds.programs,
      courseCount: totalCourses,
      allocatedCourseCount: allocatedCourseIds.size,
      unallocatedCourseCount: Math.max(0, totalCourses - allocatedCourseIds.size),
      sectionCount: uniqueSections.size,
      totalAssignedHours: totalAssigned,
      totalTargetHours: totalTarget,
      utilizationPercent: totalTarget > 0 ? Math.round((totalAssigned / totalTarget) * 10000) / 100 : 0,
      submittedPreferences: ds.facultyRows.filter(f => f.hasSubmission).length,
    };
  };

  return {
    academicYear: period.academicYear,
    yearStatus: period.yearStatus,
    isCurrentYear: period.isCurrentYear,
    odd: buildSemStats(oddDs),
    even: buildSemStats(evenDs),
    recentSnapshots: snapshots,
  };
};

const compareAcademicYears = async ({ academicYearA = '', academicYearB = '', semester = '' } = {}, periodArg = {}, coreTools) => {
  const allYears = await withQueryTimeout(wrapReadOnlyModel(AcademicYear).find().sort({ startDate: -1 }).lean());
  const basePeriod = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);

  let yrB = academicYearB ? coreTools.normalizeAcademicYearInput(academicYearB) : basePeriod.academicYear;
  let yrA = academicYearA ? coreTools.normalizeAcademicYearInput(academicYearA) : (allYears.find(y => y.name !== yrB)?.name || '');
  if (!yrA || !yrB || yrA === yrB) {
    throw Object.assign(new Error('Two distinct academic years are required for academic year comparison.'), { status: 400 });
  }

  const targetSem = semester || basePeriod.semester || 'ODD';
  const [periodA, periodB] = await Promise.all([
    coreTools.resolveValidatedPeriod({ academicYear: yrA, semester: targetSem, scope: basePeriod.scope }),
    coreTools.resolveValidatedPeriod({ academicYear: yrB, semester: targetSem, scope: basePeriod.scope }),
  ]);

  const [dsA, dsB] = await Promise.all([
    loadAcademicPeriodDataset(periodA, coreTools),
    loadAcademicPeriodDataset(periodB, coreTools),
  ]);

  const summarize = (ds) => {
    const allocatedIds = new Set(ds.workloads.map(w => Number(w.courseId)).filter(id => id > 0));
    const totalAssigned = ds.facultyRows.reduce((s, f) => s + f.assignedHours, 0);
    const totalTarget = ds.facultyRows.reduce((s, f) => s + f.targetCapacity, 0);
    return {
      label: ds.period.label,
      academicYear: ds.period.academicYear,
      semester: ds.period.semester,
      facultyCount: ds.facultyRows.length,
      courseCount: ds.courses.length,
      allocatedCourseCount: allocatedIds.size,
      programCount: ds.programs.length,
      totalAssignedHours: totalAssigned,
      totalTargetHours: totalTarget,
      utilizationPercent: totalTarget > 0 ? Math.round((totalAssigned / totalTarget) * 10000) / 100 : 0,
    };
  };

  const mapFacA = new Map(dsA.facultyRows.map(f => [f.empId, f]));
  const mapFacB = new Map(dsB.facultyRows.map(f => [f.empId, f]));
  const facultyAdded = dsB.facultyRows.filter(f => !mapFacA.has(f.empId)).map(f => ({ empId: f.empId, name: f.name, designation: f.designation }));
  const facultyRemoved = dsA.facultyRows.filter(f => !mapFacB.has(f.empId)).map(f => ({ empId: f.empId, name: f.name, designation: f.designation }));
  const facultyChanged = dsB.facultyRows
    .filter(f => mapFacA.has(f.empId))
    .map(f => {
      const prev = mapFacA.get(f.empId);
      const changedDesig = prev.designation !== f.designation;
      const changedCap = prev.targetCapacity !== f.targetCapacity;
      if (!changedDesig && !changedCap) return null;
      return {
        empId: f.empId,
        name: f.name,
        previousDesignation: prev.designation,
        currentDesignation: f.designation,
        previousCapacity: prev.targetCapacity,
        currentCapacity: f.targetCapacity,
      };
    })
    .filter(Boolean);

  const codesA = new Set(dsA.courses.map(c => String(c.subjectCode).toUpperCase()));
  const introducedCourses = dsB.courses
    .filter(c => !codesA.has(String(c.subjectCode).toUpperCase()))
    .slice(0, 40)
    .map(c => ({ courseId: c.courseId, subjectCode: c.subjectCode, subjectName: c.subjectName, program: c.program, year: c.year, courseType: c.courseType }));

  return {
    summaryA: summarize(dsA),
    summaryB: summarize(dsB),
    facultyDiff: {
      addedCount: facultyAdded.length,
      removedCount: facultyRemoved.length,
      changedCount: facultyChanged.length,
      added: facultyAdded.slice(0, 25),
      removed: facultyRemoved.slice(0, 25),
      changed: facultyChanged.slice(0, 25),
    },
    introducedCoursesCount: introducedCourses.length,
    introducedCourses,
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// Program & Student Year Intelligence Tools
// ─────────────────────────────────────────────────────────────────────────────

const getPrograms = async ({ program = '', department = '' } = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);
  const progFilter = sanitizeText(program, 50).toLowerCase();
  const deptFilter = sanitizeText(department, 50).toLowerCase();

  const programSummaries = [];

  for (const progName of ds.programs) {
    if (progFilter && !progName.toLowerCase().includes(progFilter)) continue;

    const progCourses = ds.courses.filter(c => String(c.program || '').trim() === progName);
    const progWorkloads = ds.workloads.filter(w => String(w.program || '').trim() === progName);
    const yearsSet = new Set();
    progCourses.forEach(c => yearsSet.add(ds.resolveCourseKeyForSection(c).studentYear));
    progWorkloads.forEach(w => { if (w.year) yearsSet.add(normalizeYear(w.year)); });
    if (yearsSet.size === 0) {
      if (progName === 'M.Tech') ['I', 'II'].forEach(y => yearsSet.add(y));
      else ['I', 'II', 'III', 'IV'].forEach(y => yearsSet.add(y));
    }

    const yearsSorted = Array.from(yearsSet).sort((a, b) => (ROMAN_ORDER[a] || 99) - (ROMAN_ORDER[b] || 99));
    const uniqueFacultyIds = new Set();
    const yearBreakdown = [];
    let totalSections = 0;
    let totalAllocatedCourses = 0;
    let totalWorkloadHours = 0;
    let theoryHours = 0;
    let tutorialHours = 0;
    let labHours = 0;

    for (const yr of yearsSorted) {
      const yrCourses = progCourses.filter(c => ds.resolveCourseKeyForSection(c).studentYear === yr);
      const yrWorkloads = progWorkloads.filter(w => {
        const cleanedYr = String(w.year || '').startsWith(`${progName}_`)
          ? String(w.year).slice(progName.length + 1)
          : normalizeYear(w.year);
        return cleanedYr === yr;
      });
      const yrSections = ds.getSectionsForProgYear(progName, yr);
      const yrAllocatedIds = new Set(yrWorkloads.map(w => Number(w.courseId)).filter(id => id > 0));
      const yrFacultyIds = new Set(yrWorkloads.map(w => String(w.empId).trim()).filter(Boolean));
      yrFacultyIds.forEach(id => uniqueFacultyIds.add(id));

      let yrL = 0; let yrT = 0; let yrP = 0;
      yrWorkloads.forEach(w => {
        const hrs = computeWorkloadHours(w);
        yrL += hrs.L; yrT += hrs.T; yrP += hrs.P;
      });
      const yrTotal = yrL + yrT + yrP;

      totalSections += yrSections.length;
      totalAllocatedCourses += yrAllocatedIds.size;
      theoryHours += yrL;
      tutorialHours += yrT;
      labHours += yrP;
      totalWorkloadHours += yrTotal;

      yearBreakdown.push({
        studentYear: yr,
        sectionsCount: yrSections.length,
        sections: yrSections,
        coursesCount: yrCourses.length,
        allocatedCoursesCount: yrAllocatedIds.size,
        pendingCoursesCount: Math.max(0, yrCourses.length - yrAllocatedIds.size),
        assignedFacultyCount: yrFacultyIds.size,
        theoryHours: yrL,
        tutorialHours: yrT,
        labHours: yrP,
        workloadHours: yrTotal,
      });
    }

    const assignedFaculty = Array.from(uniqueFacultyIds)
      .map(id => ds.facultyById.get(id))
      .filter(Boolean)
      .filter(f => !deptFilter || f.department.toLowerCase().includes(deptFilter))
      .map(f => ({
        empId: f.empId,
        name: f.name,
        designation: f.designation,
        department: f.department,
        targetCapacity: f.targetCapacity,
        assignedHours: f.assignedHours,
        remainingHours: f.remainingHours,
        status: f.status,
        statusColor: f.statusColor,
      }));

    programSummaries.push({
      program: progName,
      departments: Array.from(new Set(assignedFaculty.map(f => f.department).filter(Boolean))),
      specializationNote: 'Program curriculum courses (Course schema does not store a separate specialization column).',
      studentYears: yearsSorted,
      totalSections,
      totalCourses: progCourses.length,
      allocatedCoursesCount: new Set(progWorkloads.map(w => Number(w.courseId)).filter(id => id > 0)).size,
      pendingCoursesCount: Math.max(0, progCourses.length - new Set(progWorkloads.map(w => Number(w.courseId)).filter(id => id > 0)).size),
      assignedFacultyCount: assignedFaculty.length,
      totalAllocatedWorkload: totalWorkloadHours,
      theoryHours,
      tutorialHours,
      labHours,
      yearBreakdown,
      assignedFaculty: assignedFaculty.slice(0, 60),
    });
  }

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    count: programSummaries.length,
    programs: programSummaries,
  };
};

const getYearDetails = async ({ program = '', studentYear = '', department = '', courseType = '' } = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);
  const normYr = normalizeStudentYearInput(studentYear);
  const progClean = sanitizeText(program, 50);

  if (!normYr) {
    throw Object.assign(new Error('Please specify a valid student year (e.g., I / First Year, II / Second Year, III / Third Year, IV / Fourth Year).'), { status: 400 });
  }

  const matchesProg = (itemProg) => !progClean || String(itemProg || '').toLowerCase() === progClean.toLowerCase();
  const matchesYr = (rawYr, itemProg) => {
    const clean = String(rawYr || '').startsWith(`${itemProg}_`)
      ? String(rawYr).slice(String(itemProg).length + 1)
      : normalizeYear(rawYr);
    const cleanTarget = progClean && normYr.startsWith(`${progClean}_`) ? normYr.slice(progClean.length + 1) : normYr;
    return clean === cleanTarget || normalizeYear(rawYr) === normYr;
  };

  let yrCourses = ds.courses.filter(c => matchesProg(c.program) && matchesYr(c.year, c.program));
  if (courseType) {
    yrCourses = yrCourses.filter(c => parseCourseTypeMode(courseType, c));
  }
  const matchedCourseIds = new Set(yrCourses.map(c => Number(c.courseId)));

  const yrWorkloads = ds.workloads.filter(w => {
    if (!matchesProg(w.program) || !matchesYr(w.year, w.program)) return false;
    if (courseType) {
      const cObj = ds.courseById.get(Number(w.courseId));
      return cObj ? matchedCourseIds.has(Number(w.courseId)) : parseCourseTypeMode(courseType, { courseType: w.courseType, L: w.fixedL, T: w.fixedT, P: w.fixedP });
    }
    return true;
  });

  const targetPrograms = progClean ? [progClean] : ds.programs.filter(p => yrCourses.some(c => c.program === p) || yrWorkloads.some(w => w.program === p));
  const effectiveProgs = targetPrograms.length > 0 ? targetPrograms : [ds.programs[0] || 'B.Tech'];

  const sections = Array.from(new Set(
    effectiveProgs.flatMap(p => ds.getSectionsForProgYear(p, normYr))
  )).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));

  const courseTypesMap = new Map();
  yrCourses.forEach(c => {
    const ct = c.courseType || 'Other';
    courseTypesMap.set(ct, (courseTypesMap.get(ct) || 0) + 1);
  });

  const facultyIdSet = new Set(yrWorkloads.map(w => String(w.empId).trim()).filter(Boolean));
  const deptClean = sanitizeText(department, 50).toLowerCase();
  const assignedFaculty = Array.from(facultyIdSet)
    .map(id => ds.facultyById.get(id))
    .filter(Boolean)
    .filter(f => !deptClean || f.department.toLowerCase().includes(deptClean))
    .map(f => ({
      empId: f.empId,
      name: f.name,
      designation: f.designation,
      department: f.department,
      targetCapacity: f.targetCapacity,
      assignedHours: f.assignedHours,
      remainingHours: f.remainingHours,
      status: f.status,
      statusColor: f.statusColor,
    }));

  const allocatedCourseIds = new Set(yrWorkloads.map(w => Number(w.courseId)).filter(id => id > 0));
  const unallocatedCourses = yrCourses.filter(c => !allocatedCourseIds.has(Number(c.courseId)));

  let theoryHours = 0; let tutorialHours = 0; let labHours = 0;
  const allocations = yrWorkloads.map(w => {
    const hrs = computeWorkloadHours(w);
    theoryHours += hrs.L; tutorialHours += hrs.T; labHours += hrs.P;
    return {
      id: String(w._id),
      courseId: Number(w.courseId || 0),
      courseCode: w.subjectCode || 'Not available',
      courseName: w.subjectName || 'Not available',
      courseType: w.courseType || 'Other',
      program: w.program || 'B.Tech',
      studentYear: w.year || normYr,
      section: w.section || '',
      empId: w.empId,
      facultyName: w.empName || ds.facultyById.get(w.empId)?.name || w.empId,
      designation: w.designation || ds.facultyById.get(w.empId)?.designation || 'Not available',
      facultyRole: hrs.role,
      theoryHours: hrs.L,
      tutorialHours: hrs.T,
      labHours: hrs.P,
      totalHours: hrs.total,
      status: w.isVisible ? 'Published' : 'Draft',
    };
  });

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    program: progClean || effectiveProgs.join(', '),
    studentYear: normYr,
    courseTypeFilter: courseType || 'All',
    sections,
    totalSections: sections.length,
    totalCourses: yrCourses.length,
    allocatedCoursesCount: allocatedCourseIds.size,
    unallocatedCoursesCount: unallocatedCourses.length,
    coursesOffered: yrCourses.map(c => ({
      courseId: c.courseId,
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      shortName: c.shortName,
      courseType: c.courseType,
      program: c.program,
      year: c.year,
      L: c.L,
      T: c.T,
      P: c.P,
      C: c.C,
      weeklyHours: Number(c.L || 0) + Number(c.T || 0) + Number(c.P || 0),
      isAllocated: allocatedCourseIds.has(Number(c.courseId)),
    })),
    unallocatedCourses: unallocatedCourses.map(c => ({
      courseId: c.courseId,
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      courseType: c.courseType,
      program: c.program,
      year: c.year,
      L: c.L,
      T: c.T,
      P: c.P,
    })),
    courseTypes: Array.from(courseTypesMap.entries()).map(([courseTypeName, count]) => ({ courseType: courseTypeName, count })),
    assignedFacultyCount: assignedFaculty.length,
    assignedFaculty,
    allocations,
    workloadSummary: {
      theoryHours,
      tutorialHours,
      labHours,
      totalWeeklyWorkload: theoryHours + tutorialHours + labHours,
    },
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// Section Intelligence & Ambiguity Disambiguation Tools
// ─────────────────────────────────────────────────────────────────────────────

const discoverAllSections = (ds) => {
  const map = new Map();
  const addEntry = (program, studentYear, sectionName) => {
    const cleanSec = String(sectionName || '').trim();
    if (!cleanSec) return;
    const key = `${program}__${studentYear}__${cleanSec}`;
    if (!map.has(key)) {
      const secDoc = ds.sectionDocs.find(sd =>
        String(sd.name).trim().toUpperCase() === cleanSec.toUpperCase() &&
        (normalizeYear(sd.year) === studentYear || sd.year === `${program}_${studentYear}`)
      );
      map.set(key, {
        program,
        studentYear,
        section: cleanSec,
        sectionId: secDoc?._id ? String(secDoc._id) : null,
        department: secDoc?.department || ds.facultyRows[0]?.department || 'CSE',
      });
    }
  };

  for (const p of ds.programs) {
    const progYrs = new Set(
      ds.courses.filter(c => String(c.program || '').trim() === p).map(c => ds.resolveCourseKeyForSection(c).studentYear)
    );
    if (progYrs.size === 0) {
      if (p === 'M.Tech') ['I', 'II'].forEach(y => progYrs.add(y));
      else ['I', 'II', 'III', 'IV'].forEach(y => progYrs.add(y));
    }
    progYrs.forEach(yr => ds.getSectionsForProgYear(p, yr).forEach(sec => addEntry(p, yr, sec)));
  }

  ds.workloads.forEach(w => {
    const prog = String(w.program || 'B.Tech').trim();
    const yr = String(w.year || '').startsWith(`${prog}_`) ? String(w.year).slice(prog.length + 1) : normalizeYear(w.year || 'I');
    addEntry(prog, yr, w.section);
  });

  return Array.from(map.values());
};

const getSectionDetails = async ({ section = '', sections = [], program = '', studentYear = '', courseFilter = '' } = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);

  const secNames = Array.from(new Set([
    ...(Array.isArray(sections) ? sections : []),
    ...(section ? [section] : []),
  ].map(s => sanitizeText(s, 20).toUpperCase()).filter(Boolean)));

  if (secNames.length === 0) {
    throw Object.assign(new Error('Please specify a section name or number (e.g. Section 1, Section A, III-A).'), { status: 400 });
  }

  const progClean = sanitizeText(program, 50);
  const normYr = studentYear ? normalizeStudentYearInput(studentYear) : '';
  const allDiscovered = discoverAllSections(ds);

  const candidateMatches = allDiscovered.filter(item => {
    const secOk = secNames.includes(String(item.section).trim().toUpperCase());
    const progOk = !progClean || String(item.program).toLowerCase() === progClean.toLowerCase();
    const yrOk = !normYr || item.studentYear === normYr;
    return secOk && progOk && yrOk;
  });

  // If querying a single section name that repeats across multiple years/programs and user gave neither program nor year -> disambiguate!
  if (secNames.length === 1 && !normYr && candidateMatches.length > 1) {
    const enrichedMatches = candidateMatches.map(m => {
      const mWorkloads = ds.workloads.filter(w =>
        String(w.program || 'B.Tech').trim() === m.program &&
        normalizeYear(w.year) === m.studentYear &&
        String(w.section).trim().toUpperCase() === m.section.toUpperCase()
      );
      return {
        ...m,
        allocationCount: mWorkloads.length,
        assignedFacultyCount: new Set(mWorkloads.map(w => w.empId).filter(Boolean)).size,
      };
    });
    return {
      ambiguous: true,
      period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
      requestedSection: secNames[0],
      matches: enrichedMatches,
    };
  }

  const resolvedTargets = candidateMatches.length > 0
    ? candidateMatches
    : secNames.map(s => ({
        program: progClean || ds.programs[0] || 'B.Tech',
        studentYear: normYr || 'III',
        section: s,
        sectionId: null,
        department: 'CSE',
      }));

  // Aggregate section details cleanly across resolved targets (supports sections A & B combined or single section)
  const targetKeys = new Set(resolvedTargets.map(t => `${t.program}__${t.studentYear}__${t.section.toUpperCase()}`));

  const applicableCourses = ds.courses.filter(c => {
    const info = ds.resolveCourseKeyForSection(c);
    if (!parseCourseTypeMode(courseFilter, c)) return false;
    const allowed = Array.isArray(c.allowedSections) && c.allowedSections.length > 0
      ? c.allowedSections.map(s => String(s).trim().toUpperCase())
      : null;

    return resolvedTargets.some(t =>
      t.program === info.program &&
      t.studentYear === info.studentYear &&
      (!allowed || allowed.includes(t.section.toUpperCase()))
    );
  });

  const matchedWorkloads = ds.workloads.filter(w => {
    const prog = String(w.program || 'B.Tech').trim();
    const yr = String(w.year || '').startsWith(`${prog}_`) ? String(w.year).slice(prog.length + 1) : normalizeYear(w.year);
    const key = `${prog}__${yr}__${String(w.section || '').trim().toUpperCase()}`;
    if (!targetKeys.has(key)) return false;
    if (courseFilter) {
      const cObj = ds.courseById.get(Number(w.courseId));
      return cObj ? parseCourseTypeMode(courseFilter, cObj) : parseCourseTypeMode(courseFilter, { courseType: w.courseType, L: w.fixedL, T: w.fixedT, P: w.fixedP });
    }
    return true;
  });

  const allocatedKeysByTarget = new Set(
    matchedWorkloads.map(w => `${Number(w.courseId || 0)}__${String(w.section || '').trim().toUpperCase()}`)
  );

  const unallocatedCourses = applicableCourses.filter(c =>
    !resolvedTargets.some(t => allocatedKeysByTarget.has(`${Number(c.courseId)}__${t.section.toUpperCase()}`))
  );

  let theoryHours = 0; let tutorialHours = 0; let labHours = 0;
  const rows = matchedWorkloads.map(w => {
    const hrs = computeWorkloadHours(w);
    theoryHours += hrs.L; tutorialHours += hrs.T; labHours += hrs.P;
    const fac = ds.facultyById.get(String(w.empId).trim());
    return {
      id: String(w._id),
      courseId: Number(w.courseId || 0),
      courseCode: w.subjectCode || 'Not available',
      courseName: w.subjectName || 'Not available',
      courseType: w.courseType || 'Other',
      program: w.program || 'B.Tech',
      studentYear: w.year || '',
      section: w.section || '',
      empId: w.empId,
      facultyName: fac?.name || w.empName || w.empId,
      designation: fac?.designation || w.designation || 'Not available',
      facultyRole: hrs.role,
      theoryHours: hrs.L,
      tutorialHours: hrs.T,
      labHours: hrs.P,
      totalHours: hrs.total,
      status: w.isVisible ? 'Published' : 'Draft',
      facultyTotalAssigned: fac?.assignedHours ?? null,
      facultyTargetCapacity: fac?.targetCapacity ?? null,
      facultyRemainingHours: fac?.remainingHours ?? null,
      facultyStatus: fac?.status ?? null,
      facultyStatusColor: fac?.statusColor ?? null,
    };
  });

  const uniqueFaculty = Array.from(new Set(rows.map(r => r.empId).filter(Boolean)))
    .map(empId => ds.facultyById.get(empId))
    .filter(Boolean)
    .map(f => ({
      empId: f.empId,
      name: f.name,
      designation: f.designation,
      department: f.department,
      targetCapacity: f.targetCapacity,
      assignedHours: f.assignedHours,
      remainingHours: f.remainingHours,
      utilizationPercent: f.utilizationPercent,
      status: f.status,
      statusColor: f.statusColor,
    }));

  const primary = resolvedTargets[0];
  return {
    ambiguous: false,
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    program: primary.program,
    department: primary.department,
    studentYear: primary.studentYear,
    sectionName: resolvedTargets.map(t => t.section).join(', '),
    sectionId: resolvedTargets.length === 1 ? primary.sectionId : null,
    totalCourses: applicableCourses.length,
    allocatedCoursesCount: Math.max(0, applicableCourses.length - unallocatedCourses.length),
    unallocatedCoursesCount: unallocatedCourses.length,
    assignedFacultyCount: uniqueFaculty.length,
    theoryHours,
    tutorialHours,
    labHours,
    totalWeeklyWorkload: theoryHours + tutorialHours + labHours,
    allocations: rows,
    assignedFaculty: uniqueFaculty,
    unallocatedCourses: unallocatedCourses.map(c => ({
      courseId: c.courseId,
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      courseType: c.courseType,
      L: c.L,
      T: c.T,
      P: c.P,
    })),
  };
};

const compareSections = async ({ sectionA, sectionB, program = '', studentYear = '' } = {}, periodArg = {}, coreTools) => {
  const [resA, resB] = await Promise.all([
    getSectionDetails({ section: sectionA, program, studentYear }, periodArg, coreTools),
    getSectionDetails({ section: sectionB, program, studentYear }, periodArg, coreTools),
  ]);
  return {
    period: resA.period,
    sectionA: resA,
    sectionB: resB,
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// Course Intelligence Tools
// ─────────────────────────────────────────────────────────────────────────────

const searchCourses = async ({ query = '', program = '', studentYear = '', courseType = '', onlyUnallocated = false, multiFacultyOnly = false, limit = 60 } = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);

  const qClean = sanitizeText(query, 100);
  const qLower = qClean.toLowerCase();
  const progClean = sanitizeText(program, 50).toLowerCase();
  const normYr = studentYear ? normalizeStudentYearInput(studentYear) : '';

  let plansByCourseObjId = new Map();
  try {
    const offerings = await CourseOffering.find({ academicYearSemesterId: period.semesterId }).select('_id courseId').lean();
    if (offerings.length > 0) {
      const plans = await CourseWorkloadPlan.find({ courseOfferingId: { $in: offerings.map(o => o._id) } }).lean();
      const planMap = new Map(plans.map(p => [String(p.courseOfferingId), p]));
      offerings.forEach(o => {
        const plan = planMap.get(String(o._id));
        if (plan) plansByCourseObjId.set(String(o.courseId), plan);
      });
    }
  } catch {}

  const workloadsByCourseId = new Map();
  for (const w of ds.workloads) {
    const cid = Number(w.courseId || 0);
    if (!workloadsByCourseId.has(cid)) workloadsByCourseId.set(cid, []);
    workloadsByCourseId.get(cid).push(w);
  }

  let courseItems = ds.courses.map(c => {
    const info = ds.resolveCourseKeyForSection(c);
    const cw = workloadsByCourseId.get(Number(c.courseId)) || [];
    const expectedSections = (Array.isArray(c.allowedSections) && c.allowedSections.length > 0)
      ? c.allowedSections
      : ds.getSectionsForProgYear(info.program, info.studentYear);

    const assignedFaculty = cw.map(w => {
      const hrs = computeWorkloadHours(w);
      const fac = ds.facultyById.get(w.empId);
      return {
        empId: w.empId,
        empName: fac?.name || w.empName || w.empId,
        designation: fac?.designation || w.designation || 'Not available',
        section: w.section || '',
        facultyRole: hrs.role,
        theoryHours: hrs.L,
        tutorialHours: hrs.T,
        labHours: hrs.P,
        totalHours: hrs.total,
      };
    });

    const uniqueFacultyCount = new Set(assignedFaculty.map(a => a.empId).filter(Boolean)).size;
    const allocatedSections = new Set(cw.map(w => String(w.section || '').trim()).filter(Boolean));
    const unallocatedSections = expectedSections.filter(s => !allocatedSections.has(String(s).trim()));
    const totalGeneratedWorkload = assignedFaculty.reduce((s, a) => s + a.totalHours, 0);
    const plan = plansByCourseObjId.get(String(c._id));

    return {
      courseId: c.courseId,
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      shortName: c.shortName,
      courseType: c.courseType,
      credits: Number(c.C || 0),
      theoryHours: Number(c.L || 0),
      tutorialHours: Number(c.T || 0),
      labHours: Number(c.P || 0),
      weeklyHoursPerSection: Number(c.L || 0) + Number(c.T || 0) + Number(c.P || 0),
      program: info.program,
      studentYear: info.studentYear,
      semester: c.semester || period.semester,
      applicableSections: expectedSections,
      allocatedSections: Array.from(allocatedSections),
      unallocatedSections,
      assignedFaculty,
      uniqueFacultyCount,
      totalGeneratedWorkload,
      allocationStatus: allocatedSections.size === 0 ? 'Unallocated' : (unallocatedSections.length > 0 ? 'Partial' : 'Allocated'),
      planning: plan ? { tpBatches: plan.tpBatches, noOfSections: plan.noOfSections, studentStrength: plan.studentStrength } : null,
    };
  });

  if (progClean) {
    courseItems = courseItems.filter(c => c.program.toLowerCase().includes(progClean));
  }
  if (normYr) {
    courseItems = courseItems.filter(c => c.studentYear === normYr);
  }
  if (courseType) {
    courseItems = courseItems.filter(c => parseCourseTypeMode(courseType, { courseType: c.courseType, L: c.theoryHours, T: c.tutorialHours, P: c.labHours }));
  }
  if (onlyUnallocated) {
    courseItems = courseItems.filter(c => c.allocatedSections.length === 0 || c.unallocatedSections.length > 0);
  }
  if (multiFacultyOnly) {
    courseItems = courseItems.filter(c => c.uniqueFacultyCount > 1);
  }
  if (qLower) {
    courseItems = courseItems.filter(c =>
      String(c.courseId) === qClean ||
      String(c.subjectCode).toLowerCase().includes(qLower) ||
      String(c.subjectName).toLowerCase().includes(qLower) ||
      String(c.shortName).toLowerCase().includes(qLower)
    );
  }

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    totalCount: courseItems.length,
    courses: courseItems.slice(0, clampLimit(limit, 60)),
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// Cross-Module Compound Query & Faculty Suitability Suggestions
// ─────────────────────────────────────────────────────────────────────────────

const queryFacultyCrossModule = async ({
  program = '',
  studentYear = '',
  exactYears = [],
  section = '',
  sections = [],
  courseType = '',
  courseQuery = '',
  minRemainingHours = null,
  multiProgramOnly = false,
  empIds = null,
  limit = 60,
} = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);

  const progClean = sanitizeText(program, 50).toLowerCase();
  const normYr = studentYear ? normalizeStudentYearInput(studentYear) : '';
  const reqYears = Array.isArray(exactYears) ? exactYears.map(normalizeStudentYearInput).filter(Boolean) : [];
  const secSet = new Set([
    ...(Array.isArray(sections) ? sections : []),
    ...(section ? [section] : []),
  ].map(s => sanitizeText(s, 20).toUpperCase()).filter(Boolean));
  const crsClean = sanitizeText(courseQuery, 80).toLowerCase();
  const empFilterSet = Array.isArray(empIds) ? new Set(empIds.map(String)) : null;

  const matched = [];
  for (const fac of ds.facultyRows) {
    if (empFilterSet && !empFilterSet.has(fac.empId)) continue;
    if (minRemainingHours !== null && Number.isFinite(Number(minRemainingHours)) && fac.remainingHours < Number(minRemainingHours)) {
      continue;
    }

    const allocs = fac.allocations || [];
    const distinctProgs = Array.from(new Set(allocs.map(a => String(a.program || 'B.Tech').trim()).filter(Boolean)));
    const distinctYrs = Array.from(new Set(allocs.map(a => normalizeYear(a.studentYear)).filter(Boolean)));
    const distinctSecs = Array.from(new Set(allocs.map(a => `${a.studentYear}-${a.section}`)));

    if (multiProgramOnly && distinctProgs.length < 2) continue;
    if (reqYears.length > 0 && !reqYears.every(y => distinctYrs.includes(y))) continue;

    if (progClean || normYr || secSet.size > 0 || courseType || crsClean) {
      const hasMatchingAlloc = allocs.some(a => {
        if (progClean && !String(a.program || '').toLowerCase().includes(progClean)) return false;
        if (normYr && normalizeYear(a.studentYear) !== normYr) return false;
        if (secSet.size > 0 && !secSet.has(String(a.section || '').trim().toUpperCase())) return false;
        if (crsClean && !(a.courseName.toLowerCase().includes(crsClean) || a.courseCode.toLowerCase().includes(crsClean))) return false;
        if (courseType) {
          const cObj = ds.courseById.get(Number(a.courseId));
          const ok = cObj
            ? parseCourseTypeMode(courseType, cObj)
            : parseCourseTypeMode(courseType, { courseType: a.courseType, L: a.theoryHours, T: a.tutorialHours, P: a.labHours });
          if (!ok) return false;
        }
        return true;
      });
      if (!hasMatchingAlloc) continue;
    }

    matched.push({
      empId: fac.empId,
      name: fac.name,
      designation: fac.designation,
      department: fac.department,
      targetCapacity: fac.targetCapacity,
      assignedHours: fac.assignedHours,
      remainingHours: fac.remainingHours,
      excessHours: fac.excessHours,
      utilizationPercent: fac.utilizationPercent,
      status: fac.status,
      statusColor: fac.statusColor,
      programs: distinctProgs,
      studentYears: distinctYrs,
      sections: distinctSecs,
      courseCount: fac.courseCount,
      sectionCount: fac.sectionCount,
    });
  }

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    count: matched.length,
    faculty: matched.slice(0, clampLimit(limit, 60)),
  };
};

const getFacultyRecommendations = async ({ course = '', minHoursNeeded = 0, limit = 15 } = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);
  const qLower = sanitizeText(course, 100).toLowerCase();

  let targetCourse = null;
  if (qLower) {
    targetCourse = ds.courses.find(c =>
      String(c.courseId) === qLower ||
      String(c.subjectCode).toLowerCase() === qLower ||
      String(c.subjectName).toLowerCase() === qLower
    ) || ds.courses.find(c =>
      String(c.subjectCode).toLowerCase().includes(qLower) ||
      String(c.subjectName).toLowerCase().includes(qLower)
    ) || null;
  }

  const courseHrs = targetCourse
    ? (Number(targetCourse.L || 0) + Number(targetCourse.T || 0) + Number(targetCourse.P || 0))
    : Number(minHoursNeeded || 0);

  const subs = await withQueryTimeout(
    wrapReadOnlyModel(Submission).find({ ...period.periodFilter, isDeleted: { $ne: true } })
      .select('empId prefs')
      .lean()
  );
  const prefsByEmp = new Map(subs.map(s => [String(s.empId).trim(), (s.prefs || []).map(Number)]));

  const candidates = [];
  for (const fac of ds.facultyRows) {
    const needsLectureMain = !targetCourse || Number(targetCourse.L || 0) > 0;
    if (needsLectureMain && !fac.allowMainFaculty) continue;

    if (courseHrs > 0 && fac.remainingHours < courseHrs) continue;
    if (fac.status === 'Overloaded') continue;

    const myPrefs = prefsByEmp.get(fac.empId) || [];
    const prefRank = targetCourse ? myPrefs.indexOf(Number(targetCourse.courseId)) : -1;
    const alreadyTeachesCourse = targetCourse && fac.allocations.some(a => Number(a.courseId) === Number(targetCourse.courseId));

    let score = fac.remainingHours * 2;
    const reasons = [`${fac.remainingHours}h remaining capacity`];
    if (prefRank >= 0) {
      score += (6 - prefRank) * 20;
      reasons.unshift(`Listed as Preference #${prefRank + 1}`);
    }
    if (alreadyTeachesCourse) {
      score += 25;
      reasons.push('Already handles this course in another section');
    }

    candidates.push({
      empId: fac.empId,
      name: fac.name,
      designation: fac.designation,
      department: fac.department,
      targetCapacity: fac.targetCapacity,
      assignedHours: fac.assignedHours,
      remainingHours: fac.remainingHours,
      status: fac.status,
      statusColor: fac.statusColor,
      preferredByFaculty: prefRank >= 0,
      alreadyTeachesCourse,
      score,
      reasons,
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.remainingHours - a.remainingHours);

  return {
    isSuggestionOnly: true,
    notice: 'Suggested candidates based on remaining capacity, designation eligibility, and recorded preferences (suggestions only — not confirmed allocations).',
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    course: targetCourse ? {
      courseId: targetCourse.courseId,
      subjectCode: targetCourse.subjectCode,
      subjectName: targetCourse.subjectName,
      program: targetCourse.program,
      year: targetCourse.year,
      requiredHours: courseHrs,
    } : null,
    recommendations: candidates.slice(0, clampLimit(limit, 15)),
  };
};

const getAllocationCoverage = async (args = {}, periodArg = {}, coreTools) => {
  const period = periodArg.academicYear ? periodArg : await coreTools.resolveValidatedPeriod(periodArg);
  const ds = await loadAcademicPeriodDataset(period, coreTools);
  const progSummary = await getPrograms(args, period, coreTools);

  let expectedSlots = 0;
  let allocatedSlots = 0;
  for (const c of ds.courses) {
    const info = ds.resolveCourseKeyForSection(c);
    const secs = (Array.isArray(c.allowedSections) && c.allowedSections.length > 0)
      ? c.allowedSections
      : ds.getSectionsForProgYear(info.program, info.studentYear);
    const count = Math.max(1, secs.length);
    expectedSlots += count;

    const assignedSecs = new Set(
      ds.workloads
        .filter(w => Number(w.courseId) === Number(c.courseId) && String(w.facultyRole || 'Main Faculty') === 'Main Faculty')
        .map(w => String(w.section || '').trim())
    );
    allocatedSlots += Math.min(count, assignedSecs.size);
  }

  const coveragePercent = expectedSlots > 0 ? Math.round((allocatedSlots / expectedSlots) * 10000) / 100 : 0;
  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    expectedCourseSectionSlots: expectedSlots,
    allocatedCourseSectionSlots: allocatedSlots,
    pendingCourseSectionSlots: Math.max(0, expectedSlots - allocatedSlots),
    coveragePercent,
    programs: progSummary.programs,
  };
};

module.exports = {
  normalizeStudentYearInput,
  loadAcademicPeriodDataset,
  getAcademicYearDetails,
  compareAcademicYears,
  getPrograms,
  getYearDetails,
  getSectionDetails,
  compareSections,
  searchCourses,
  queryFacultyCrossModule,
  getFacultyRecommendations,
  getAllocationCoverage,
};
